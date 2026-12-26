import { freshArrivals } from '../../common/arrival-freshness';
import { departureClock, findAlternative } from '../../common/departure-alternative';
import type { IPrediction } from '../../common/transit.interface';
import type { RideNotice, RideSettings, RideStatus } from '../../common/ride-alerts';
import { checkWatchedVisit, parseVisit } from './watched-visit.service';
import updates from './trip-updates.service';

const MINUTE = 60_000;
const HORIZON = 120 * MINUTE;
export const testNotice: RideNotice = {
  kind: 'ride-test', title: 'ScottyGo · Test notification',
  body: 'Example only · 61C cancelled. Next 61C in 12 min. Tap to return to alert settings.'
};

export type RideWatch = NonNullable<RideStatus['watch']> & {
  destination?: string;
  direction?: string;
  limit: number;
  notified: 'listed' | 'cancelled' | 'uncertain';
  restoringAt?: number;
};

export function rideSettings(input: unknown): RideSettings | undefined {
  if (!input || typeof input !== 'object') return;
  const { stopId, occurrenceId, walkMinutes, bufferMinutes } = input as RideSettings;
  if (typeof stopId !== 'string' || !/^\d{1,12}$/.test(stopId) || !parseVisit(occurrenceId) ||
      !(walkMinutes === null || (Number.isInteger(walkMinutes) && walkMinutes >= 0 && walkMinutes <= 90)) ||
      !(bufferMinutes === 2 || bufferMinutes === 5)) return;
  return { stopId, occurrenceId, walkMinutes, bufferMinutes };
}

const currentSnapshot = (now: number) =>
  updates.isHealthy() && freshArrivals(updates.observationTime(), now);

const expiry = (eta: number, limit: number) => Math.min(eta + 5 * MINUTE, limit);

// Resolve all identifying data and the time from this server's live board.
// An old tab cannot enroll a missing, ambiguous or already cancelled visit.
export function startRide(input: RideSettings, now: number): RideWatch | undefined {
  if (!currentSnapshot(now)) return;
  const rows = updates.getPredictions(input.stopId);
  const matches = rows.filter(row => row.occurrenceId === input.occurrenceId && row.stopId === input.stopId);
  if (matches.length !== 1) return;
  const { predictedArrivalTime: eta, routeId, destination, direction, notRunning } = matches[0];
  if (notRunning || !Number.isSafeInteger(eta) || eta <= now || eta > now + HORIZON) return;
  const check = checkWatchedVisit(input.stopId, {
    watchId: input.occurrenceId, watchAt: String(eta), watchRoute: routeId
  }, rows);
  if (check?.state !== 'listed' || check.pendingConfirmation) return;
  const limit = now + HORIZON;
  return {
    ...input, routeId, destination, direction, eta, limit, expiresAt: expiry(eta, limit),
    state: 'listed', notified: 'listed', lastChecked: now
  };
}

function change(watch: RideWatch, rows: IPrediction[], now: number): RideNotice {
  const { stopId, routeId, occurrenceId, eta, destination, direction, walkMinutes, bufferMinutes } = watch;
  const title = routeId + ' · ' + departureClock(eta) + ' ET';
  const kind = 'ride-change';
  const at = 'Stop ' + stopId + ' · ';
  if (watch.state === 'listed') {
    return { kind, stopId, title: title + ' listed again', body: at + 'Check live arrivals before switching back.' };
  }

  const row = { stopId, routeId, occurrenceId, destination, direction,
    predictedArrivalTime: eta, minutes: 0, isDelayed: false };
  // Ignore unverified vehicle assignments and other calls of the same run.
  // Preserve duplicates in the map so the shared selector rejects ambiguity.
  const original = parseVisit(occurrenceId);
  const candidates = new Map(rows.map((item, i) => [String(i), item]));
  const alt = direction && findAlternative({ key: 'original', row }, candidates, {
    now, fetchedAt: updates.observationTime(), buffer: bufferMinutes,
    walk: walkMinutes === null ? null : { minutes: walkMinutes, source: 'planned' },
    revised: key => {
      const visit = parseVisit(candidates.get(key)?.occurrenceId);
      return !visit || visit.trip === original?.trip ||
        !updates.hasRecentService(visit.trip, routeId, now) ||
        !!updates.withdrawal(visit.trip, routeId, visit.date, visit.start, stopId, visit.sequence);
    }
  });
  let advice = 'No confirmed replacement yet. Tap for live arrivals.';
  let adviceUntil: number | undefined;
  if (alt && alt.choice && alt.time <= now + HORIZON) {
    const walk = walkMinutes === null ? 'If at the stop' :
      walkMinutes === 0 ? 'At the stop' : 'With a ' + walkMinutes + ' min walk';
    adviceUntil = alt.time - ((walkMinutes ?? 0) + bufferMinutes) * MINUTE;
    advice = 'Next confirmed ' + routeId + ' at ' + departureClock(alt.time) + ' ET. ' +
      walk + ' + ' + bufferMinutes + ' min buffer. Check before leaving.';
  }
  return { kind, stopId, title: title + ' cancelled', body: at + advice, adviceUntil };
}

/** Re-evaluate on every retry. Disappearing visits, timeouts and an old
 * snapshot are never evidence of cancellation or resumption. */
export function inspectRide(previous: RideWatch, now: number): { watch: RideWatch; notice?: RideNotice } {
  const watch = { ...previous, lastChecked: now };
  const { stopId, occurrenceId, routeId } = watch;
  const rows = currentSnapshot(now) ? updates.getPredictions(stopId) : undefined;
  const match = rows?.find(row => row.occurrenceId === occurrenceId && row.routeId === routeId);
  const check = rows && checkWatchedVisit(stopId, {
    watchId: occurrenceId, watchAt: String(watch.eta), watchRoute: routeId
  }, rows);
  if (!rows || !check || check.pendingConfirmation || check.state === 'unavailable' ||
      check.state === 'missing' || (check.state === 'listed' && !match)) {
    watch.state = check?.state === 'missing' ? 'missing' : 'unavailable';
    delete watch.restoringAt;
    return { watch };
  }
  watch.state = check.state;
  if (check.state === 'listed' && match) {
    watch.eta = match.predictedArrivalTime;
    watch.expiresAt = expiry(watch.eta, watch.limit);
    if (watch.notified !== 'listed') {
      // A single contradictory snapshot must not produce oscillating alerts.
      const at = updates.observationTime()!;
      watch.restoringAt ??= at;
      if (at <= watch.restoringAt) {
        watch.state = 'unavailable';
        return { watch };
      }
    }
  }
  if (watch.state === 'cancelled' || watch.notified === 'listed') delete watch.restoringAt;
  if (watch.state === watch.notified || watch.expiresAt <= now ||
      (watch.state === 'listed' && watch.eta <= now)) return { watch };
  return { watch, notice: change(watch, rows, now) };
}
