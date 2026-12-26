/**
 * Cancelled Trips Service
 *
 * The agency announces a trip that will not run in a service alert, by route,
 * direction, date and the times at its first and last stops. This finds those
 * trips in the timetable. Words that fit no trip, or several, name none.
 */

import {
  DAY_MINUTES,
  HALF_DAY_MINUTES,
  noticeDate,
  noticeRoutes,
  pittsburghTime,
  readOutOfService,
  type Clock,
  type ClockRange
} from '../../common/notice-shorthand';
import alertsService from './alerts.service';
import gtfsService, { type IScheduledTrip } from './gtfs.service';

/** Notices and the timetable can differ by a minute or two at the last stop. */
const LAST_STOP_TOLERANCE = 2;

interface NamedTrip {
  routeIds: string[];
  direction: string;
  times: ClockRange;
}

interface CancelledRun {
  tripId: string;
  routeId: string;
  /** Unix milliseconds at its first stop. */
  departure: number;
}

/** Minutes between a clock time and a timetable minute, the short way round. */
function minutesApart({ minutes, half }: Clock, scheduled: number): number {
  const cycle = half ? DAY_MINUTES : HALF_DAY_MINUTES;
  const apart = Math.abs(scheduled - minutes) % cycle;
  return Math.min(apart, cycle - apart);
}

const fits = ({ from, to }: ClockRange, trip: IScheduledTrip): boolean =>
  minutesApart(from, trip.first) === 0 &&
  minutesApart(to, trip.last) <= LAST_STOP_TOLERANCE;

/** The trips that the notices of one service day name clearly. */
function namedTrips(date: Date): NamedTrip[] {
  return alertsService.getAlerts().flatMap((alert) => {
    const day = noticeDate(alert);
    if (day?.month !== date.getMonth() + 1 || day.day !== date.getDate())
      return [];
    const routeIds = noticeRoutes(alert);
    return (readOutOfService(alert) ?? []).flatMap(({ direction, times }) =>
      times ? [{ routeIds, direction, times }] : []
    );
  });
}

/** GTFS measures time from local noon minus 12 hours, even on DST changes. */
export function serviceDayStart(date: Date): number {
  const afternoon = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 17);
  return afternoon - pittsburghTime(afternoon).minutes * 60_000;
}

function cancelledRuns(date: Date): CancelledRun[] {
  const named = namedTrips(date);
  if (!named.length) return [];
  const trips = gtfsService.getTripsOn(
    date,
    new Set(named.flatMap(({ routeIds }) => routeIds))
  );
  const midnight = serviceDayStart(date);
  return named.flatMap(({ routeIds, direction, times }) => {
    const [trip, another] = trips.filter(
      (item) =>
        routeIds.includes(item.routeId) &&
        item.direction === direction &&
        fits(times, item)
    );
    if (!trip || another) return [];
    const { tripId, routeId, first } = trip;
    return [{ tripId, routeId, departure: midnight + first * 60_000 }];
  });
}

export class CancelledTripsService {
  private runs: CancelledRun[] = [];
  private source: unknown[] = [];

  /** Whether a notice cancels the run of this trip that is due at `time`. */
  isCancelled(tripId: string, routeId: string, time: number): boolean {
    this.refresh();
    return this.runs.some(
      (run) =>
        run.tripId === tripId &&
        run.routeId === routeId &&
        Math.abs(time - run.departure) < HALF_DAY_MINUTES * 60_000
    );
  }

  /** Read the notices again once they or the timetable have been replaced. */
  private refresh(): void {
    const source = [alertsService.getAlerts(), gtfsService.tripRevision];
    if (source.every((item, index) => item === this.source[index])) return;
    this.source = source;
    const { year, month, day } = pittsburghTime(Date.now());
    // Yesterday's buses run past midnight, and tomorrow's notices come early.
    this.runs = [-1, 0, 1].flatMap((offset) =>
      cancelledRuns(new Date(year, month - 1, day + offset))
    );
  }
}

const cancelledTripsService = new CancelledTripsService();
export default cancelledTripsService;
