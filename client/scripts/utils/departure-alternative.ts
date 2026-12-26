import type { IPrediction } from '../../../common/transit.interface';
import { freshArrivals, type StopWalk } from './walk-margin';

const MINUTE = 60_000;
const clock = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'
});
export const departureClock = (time: number) => clock.format(time);

const normal = (value?: string) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';

export interface VisitChoice {
  key: string;
  row: IPrediction;
}

export interface Alternative {
  choice?: VisitChoice;
  time: number;
  note: string;
  mode: 'walk' | 'at-stop' | 'schedule' | 'uncertain';
  earlier?: string;
}

/** Ordinary Next advances past the watched visit. After a cancellation,
 * consider every future bus the rider can still reach, even an earlier one. */
export function laterVisits(
  original: VisitChoice, rows: Map<string, IPrediction>, now: number, replacing = false
): VisitChoice[] {
  const { key, row } = original;
  const destination = normal(row.destination);
  const direction = normal(row.direction);
  const after = replacing ? now : Math.max(now, row.predictedArrivalTime);
  const choices: VisitChoice[] = [];
  for (const [other, candidate] of rows) {
    if (other === key || candidate.notRunning || candidate.routeId !== row.routeId ||
        candidate.stopId !== row.stopId || !Number.isFinite(candidate.predictedArrivalTime) ||
        candidate.predictedArrivalTime <= after ||
        (row.occurrenceId && candidate.occurrenceId === row.occurrenceId) ||
        (destination && normal(candidate.destination) !== destination) ||
        (direction && normal(candidate.direction) !== direction)) continue;
    choices.push({ key: other, row: candidate });
  }
  return choices.sort((a, b) => a.row.predictedArrivalTime - b.row.predictedArrivalTime);
}

interface Options {
  now: number;
  fetchedAt?: number;
  walk: StopWalk | null;
  /** When already walking, use the actual walking directions ETA. */
  walkArrival?: number;
  buffer?: number;
  revised?: (key: string) => boolean;
  scheduled?: number[];
}

/** Prioritize an actionable live alternative. Do not round a marginal walk up
 * to a catchable one. A timetable hint never doubles as a live watch target. */
export function findAlternative(
  original: VisitChoice, rows: Map<string, IPrediction>, options: Options
): Alternative | undefined {
  const { now, fetchedAt, walk, revised, scheduled } = options;
  if (!freshArrivals(fetchedAt, now) ||
      !normal(original.row.destination) || !original.row.occurrenceId) return;
  const known = walk && Number.isFinite(walk.minutes) && walk.minutes >= 0;
  const arrival = known ? (options.walkArrival ?? now + walk.minutes * MINUTE) : now;
  const earliest = Math.max(arrival, now) + (options.buffer ?? 2) * MINUTE;
  if (!Number.isFinite(earliest)) return;
  const visits = laterVisits(original, rows, now, true);
  const counts = new Map<string, number>();
  for (const row of rows.values()) {
    if (row.occurrenceId)
      counts.set(row.occurrenceId, (counts.get(row.occurrenceId) ?? 0) + 1);
  }
  const eligible = visits.filter(({ row }) => row.predictedArrivalTime >= earliest &&
    row.occurrenceId && counts.get(row.occurrenceId) === 1);
  const choice = eligible.find(({ key, row }) => !revised?.(key) &&
    !row.isDelayed && normal(row.vid) && normal(row.vid) !== 'scheduled');
  const timetable = scheduled?.find(value =>
    Number.isSafeInteger(value) && value >= earliest &&
    value <= now + 120 * MINUTE);
  const first = eligible[0];
  let hint: Alternative | undefined;
  if (first && first !== choice) {
    const time = first.row.predictedArrivalTime;
    const uncertain = first.row.isDelayed || revised?.(first.key);
    const note = first.row.isDelayed ? 'Delayed · Check arrivals' :
      uncertain ? 'Time just changed · Check arrivals' : 'Timetable only · Check for live updates';
    hint = { time, mode: uncertain ? 'uncertain' : 'schedule', note };
  }
  if (timetable !== undefined && (!hint || timetable < hint.time))
    hint = { time: timetable, mode: 'schedule',
      note: known ? 'Timetable only · Check for live updates' : 'Timetable only · Walk time unknown' };
  if (choice) {
    const time = choice.row.predictedArrivalTime;
    const earlier = hint && hint.time < time
      ? departureClock(hint.time) + ' · ' + hint.note.split(' · ')[0] : undefined;
    if (!known) return { choice, time, earlier, mode: 'at-stop', note: 'If already at the stop · Walk time unknown' };
    const spare = Math.floor((time - Math.max(arrival, now)) / MINUTE);
    const walkLabel = walk.minutes === 0 ? 'At stop' :
      (walk.source === 'planned' ? 'Planned walk ' : 'Walk ') + walk.minutes + ' min';
    return { choice, time, earlier, mode: 'walk', note: walkLabel + ' · ~' + spare + ' min spare' };
  }
  return hint;
}
