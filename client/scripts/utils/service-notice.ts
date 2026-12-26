// What the agency's notices say to a rider. PRT writes them in its dispatchers'
// shorthand, which common/notice-shorthand.ts reads. Whatever it cannot read
// stays word for word as the agency published it.

import {
  DAY_MINUTES,
  HALF_DAY_MINUTES,
  noticeDate,
  pittsburghTime,
  readClockRange,
  readOutOfService,
  textLines,
  type Clock,
  type NoticeTrip
} from '../../../common/notice-shorthand';
import type { IRoute, IServiceAlert } from '../../../common/transit.interface';
import { getDirectionLabel } from './route-display';

type RouteEnds = Pick<IRoute, 'destinations'>;

export interface NoticeTrips {
  /** INBOUND, OUTBOUND, or empty when the agency named none. */
  direction: string;
  /** "9:34 – 9:59 PM", or the agency's own words where they are unclear. */
  times: string[];
}

export interface ServiceNotice {
  title: string;
  /** What the title leaves out, on one line. */
  brief: string;
  /** Scheduled trips that do not run; empty for any other notice. */
  trips: NoticeTrips[];
  /** Every trip it names was due earlier: nothing left to plan around. */
  over: boolean;
}

/** "12/23 - 12/31, 9a - 2p" or "12/2 @ 7am - Unknown Date" */
const DATES =
  /^(\d{1,2}\/\d{1,2})(?:\s*[@:]\s*[\d:]+\s*[ap]m?)?[\s,:–-]+(?:(\d{1,2}\/\d{1,2})(?:[\s,:@]+(.+))?|(unknown(?: date)?|tba|until further notice))$/i;

/** The buses of one evening run into the small hours of the next day. */
const SERVICE_DAY_START = 4 * 60;
/** A trip can still be under way for a while after its last planned stop. */
const LATE_MINUTES = 15;
const DAY_MS = DAY_MINUTES * 60_000;
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

function clockText({ minutes }: Clock, half = ''): string {
  const hour = Math.floor((minutes % HALF_DAY_MINUTES) / 60) || 12;
  const minute = String(minutes % 60).padStart(2, '0');
  return `${hour}:${minute}${half && ` ${half}`}`;
}

/** "9:34 – 9:59 PM", or the same words where they are unclear. */
function timesText(text: string, times = readClockRange(text)): string {
  if (!times) return text;
  const { from, to } = times;
  return [
    clockText(from, from.half === to.half ? '' : from.half),
    clockText(to, to.half)
  ].join(' – ');
}

function byDirection(named: NoticeTrip[]): NoticeTrips[] {
  const trips: NoticeTrips[] = [];
  for (const { direction, text, times } of named) {
    const label = timesText(text, times);
    const group = trips.find((item) => item.direction === direction);
    if (group) group.times.push(label);
    else trips.push({ direction, times: [label] });
  }
  return trips;
}

/** Compare Pittsburgh dates as calendar days, even across a change of UTC offset. */
function noticeAge(
  alert: IServiceAlert,
  { year, month, day }: ReturnType<typeof pittsburghTime>
): number | undefined {
  const date = noticeDate(alert);
  if (!date) return undefined;
  const today = Date.UTC(year, month - 1, day);
  // The agency omits the year. Use the nearest valid date either side of Jan 1.
  let nearest: number | undefined;
  for (const y of [year, year - 1, year + 1]) {
    const candidate = new Date(Date.UTC(y, date.month - 1, date.day));
    if (
      candidate.getUTCMonth() + 1 !== date.month ||
      candidate.getUTCDate() !== date.day
    )
      continue;
    const days = (today - candidate.getTime()) / DAY_MS;
    if (nearest === undefined || Math.abs(days) < Math.abs(nearest))
      nearest = days;
  }
  return nearest;
}

/** Whether every trip has ended on a clock that runs from 4 AM to 4 AM. */
function isOver(named: NoticeTrip[], minutes: number, age = 0): boolean {
  const serviceTime = (time: number) =>
    time < SERVICE_DAY_START ? time + DAY_MINUTES : time;
  const serviceDays = minutes < SERVICE_DAY_START ? age - 1 : age;
  if (serviceDays) return serviceDays > 0;
  return (
    named.length > 0 &&
    named.every(
      ({ times }) =>
        // Unless it says which half of the day, it may still be to come.
        times?.to.half &&
        serviceTime(times.to.minutes) + LATE_MINUTES < serviceTime(minutes)
    )
  );
}

function dayText(age?: number): string {
  if (age === 0) return ' today';
  return age !== undefined && age < 0 ? ' on a later day' : '';
}

/** "To Downtown 5:06 – 6:19 · To McKeesport 6:19 – 7:34" */
function tripsBrief(trips: NoticeTrips[], route?: RouteEnds): string {
  return trips
    .map(({ direction, times }) => {
      const way = direction && `${getDirectionLabel(direction, route)} `;
      return way + times.join(', ');
    })
    .join(' · ');
}

function outOfServiceNotice(
  alert: IServiceAlert,
  named: NoticeTrip[],
  route: RouteEnds | undefined,
  now: number
): ServiceNotice {
  const trips = byDirection(named);
  const today = pittsburghTime(now);
  const { minutes } = today;
  const age = noticeAge(alert, today);
  const count =
    named.length === 1 ? '1 trip' : `${named.length || 'Some'} trips`;
  return {
    title: `${count} not running${dayText(age)}`,
    brief: tripsBrief(trips, route),
    trips,
    // Without a date, the notice is about the buses of this service day.
    over: isOver(named, minutes, age ?? (minutes < SERVICE_DAY_START ? 1 : 0))
  };
}

const dateText = (date: string): string => {
  const [month, day] = date.split('/').map(Number);
  return MONTHS[month - 1] ? `${MONTHS[month - 1]} ${day}` : date;
};

/** "Dec 23 – Dec 31, 9:00 AM – 2:00 PM"; "From Oct 29, no end date yet" */
function readDates(line: string): string {
  const match = DATES.exec(line);
  if (!match) return line;
  const [, start, end, hours, open] = match;
  if (open)
    return `From ${dateText(start)}, ${/notice/i.test(open) ? 'until further notice' : 'no end date yet'}`;
  const times = hours && timesText(hours.trim());
  return `${dateText(start)} – ${dateText(end)}${times ? `, ${times}` : ''}`;
}

const comparable = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** The lines that add something to the title and the route numbers. */
function noticeBrief(alert: IServiceAlert): string {
  const routes = new Set((alert.routeIds ?? []).map(comparable));
  const namesOnlyRoutes = (line: string) =>
    line
      .split(/[\s,&/]+/)
      .every(
        (word) => routes.has(comparable(word)) || /^mult?iple$/i.test(word)
      );
  return textLines(alert.descriptionText)
    .filter(
      (line) =>
        comparable(line) !== comparable(alert.headerText) &&
        !namesOnlyRoutes(line) &&
        !/^https?:\S+$/i.test(line)
    )
    .map(readDates)
    .join(' · ');
}

/** What a notice says to a rider. `route` names where each direction goes. */
export function readNotice(
  alert: IServiceAlert,
  route?: RouteEnds,
  now = Date.now()
): ServiceNotice {
  const named = readOutOfService(alert);
  if (named) return outOfServiceNotice(alert, named, route, now);
  const title = (alert.headerText ?? '').trim();
  return {
    title:
      // The other notices spell this out.
      title.replace(/^stop disc:/i, 'Stop discontinued:') || 'Service alert',
    brief: noticeBrief(alert),
    trips: [],
    over: false
  };
}
