import { pittsburghTime } from '../../common/notice-shorthand';
import type { IPrediction, IWatchedVisit } from '../../common/transit.interface';
import alerts from './alerts.service';
import cancellations, { serviceDayStart } from './cancelled-trips.service';
import gtfs, { toGtfsDate } from './gtfs.service';
import updates from './trip-updates.service';

const MINUTE = 60_000;
const HORIZON = 120 * MINUTE;

function parseVisit(value: unknown) {
  if (typeof value !== 'string' || value.length > 200) return;
  try {
    const tuple: unknown = JSON.parse(value);
    if (!Array.isArray(tuple) || tuple.length !== 5) return;
    const [provider, trip, date, start, sequence] = tuple;
    if (provider !== 'prt' || typeof trip !== 'string' || !trip ||
        typeof date !== 'string' || (date && !/^\d{8}$/.test(date)) ||
        typeof start !== 'string' || (start && !/^\d{1,2}:[0-5]\d:[0-5]\d$/.test(start)) ||
        !Number.isSafeInteger(sequence) || sequence < 0) return;
    return { trip, date, start, sequence };
  } catch {
    return;
  }
}

/** Resolve an exact visit even if a cancelled trip has vanished from GTFS-RT.
 * The phone sends a public visit ID and its last ETA, never a location.
 * The server keeps no watch list, so a restart cannot lose a subscription. */
export function checkWatchedVisit(
  stopId: string,
  query: { watchId?: unknown; watchAt?: unknown; watchRoute?: unknown },
  rows: IPrediction[],
  filter?: string
): IWatchedVisit | undefined {
  const { watchId, watchAt, watchRoute: route } = query;
  const now = Date.now();
  if (typeof watchId !== 'string' || typeof route !== 'string' || !route ||
      route.length > 40 || (filter && filter !== route) ||
      typeof watchAt !== 'string' || !/^\d{13}$/.test(watchAt)) return;
  const eta = Number(watchAt);
  const id = parseVisit(watchId);
  if (!id) return;
  const result = (state: IWatchedVisit['state']): IWatchedVisit =>
    ({ occurrenceId: watchId, state });
  if (!updates.isHealthy()) return result('unavailable');
  const matching = rows.filter(row => row.occurrenceId === watchId &&
    row.routeId === route && row.stopId === stopId);
  if (matching.length > 1) return result('unavailable');
  if (eta > now + HORIZON && matching[0]?.notRunning && alerts.isHealthy() && gtfs.isLoaded())
    return result('cancelled');
  if (eta < now - 30 * MINUTE || eta > now + HORIZON)
    return matching.length && !matching[0].notRunning
      ? { ...result('listed'), pendingConfirmation: true } : result('unavailable');
  if (matching.length && !matching[0].notRunning) {
    const pending = (!gtfs.isLoaded() || !alerts.isHealthy()) &&
      !updates.hasRecentService(id.trip, route, now);
    return pending ? { ...result('listed'), pendingConfirmation: true } : result('listed');
  }
  if (!gtfs.isLoaded()) return result('unavailable');
  if (matching.length && !alerts.isHealthy()) return result('unavailable');

  // A visit after midnight may still belong to yesterday's timetable.
  const { year, month, day } = pittsburghTime(now);
  const calls = [-1, 0, 1].flatMap(offset => {
    const date = new Date(year, month - 1, day + offset);
    const service = toGtfsDate(date);
    const base = serviceDayStart(date);
    return gtfs.getBoardingsOn(date, route, stopId).map(call => ({
      ...call, service, time: base + call.seconds * 1000
    }));
  });
  const runs = calls.filter(call => call.tripId === id.trip &&
    (!id.date || id.date === call.service));
  // PRT can renumber calls after a detour. Only forgive a sequence mismatch
  // when the trip has a single boarding at this exact stop on that day.
  const found = runs.filter(call => Math.abs(call.time - eta) < HORIZON &&
    (call.sequence === id.sequence || (!call.repeated &&
      runs.filter(run => run.service === call.service).length === 1)));
  if (found.length !== 1) return result(matching.length ? 'cancelled' : 'missing');
  const original = found[0];
  const withdrawal = updates.withdrawal(id.trip, route, original.service, id.start,
    stopId, id.sequence, !original.repeated);
  if (!alerts.isHealthy() && withdrawal?.kind !== 'cancelled') return result('unavailable');
  if (!matching.length) {
    // A deletion or skipped call is insufficient on its own. It also cannot
    // revoke an independent notice that explicitly cancels the whole run.
    const cancelled = withdrawal?.kind === 'cancelled' ||
      cancellations.isCancelled(id.trip, route, original.time);
    const since = withdrawal?.kind === 'cancelled' ? withdrawal.measuredAt ?? withdrawal.firstSeenAt : undefined;
    if (!cancelled || updates.hasRecentService(id.trip, route, now, since))
      return result('missing');
  }

  const direction = gtfs.getTripDirection(id.trip, route);
  const destination = gtfs.getTripDestination(id.trip, route);
  if (!direction || !destination || !alerts.isHealthy()) return result('cancelled');
  // Never present a timetable copy of an already reported or skipped bus.
  const reported = new Set(rows.map(row => parseVisit(row.occurrenceId)?.trip));
  const scheduled = calls.filter(call =>
    call.time > now && call.time <= now + HORIZON &&
    call.tripId !== id.trip && !reported.has(call.tripId) &&
    gtfs.getTripDirection(call.tripId, route) === direction &&
    gtfs.getTripDestination(call.tripId, route) === destination &&
    !updates.withdrawal(call.tripId, route, call.service, '', stopId, call.sequence, !call.repeated) &&
    !cancellations.isCancelled(call.tripId, route, call.time) &&
    !updates.hasRecentService(call.tripId, route, now)
  ).map(call => call.time);
  return { ...result('cancelled'), scheduled: [...new Set(scheduled)].sort((a, b) => a - b).slice(0, 12) };
}

/** A single stop refresh may cover several selected trips during a walk.
 * Bound work per request and keep all checks on the same feed snapshot. */
export function checkWalkingVisits(
  stopId: string, raw: unknown, rows: IPrediction[], filter?: string
): IWatchedVisit[] | undefined {
  if (typeof raw !== 'string' || raw.length > 2400) return;
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return; }
  if (!Array.isArray(list) || list.length > 8) return;
  const checked: IWatchedVisit[] = [];
  for (const tuple of list) {
    if (!Array.isArray(tuple) || tuple.length !== 3) continue;
    const [watchId, watchRoute, watchAt] = tuple;
    if (typeof watchAt !== 'number') continue;
    const check = checkWatchedVisit(stopId, { watchId, watchRoute, watchAt: String(watchAt) }, rows, filter);
    if (check) checked.push(check);
  }
  return checked;
}
