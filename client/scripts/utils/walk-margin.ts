import type { IPrediction } from '../../../common/transit.interface';

import { freshArrivals, type StopWalk } from '../../../common/arrival-freshness';
export { freshArrivals, type StopWalk };

export type WalkMargin = {
  tone: 'short' | 'tight' | 'spare';
  label: string;
};

const MINUTE = 60_000;

/**
 * A deficit under a minute can display the same rounded time on both sides.
 * Preserve the warning without declaring a close call impossible.
 */
export function missedWalkLabel(marginMs: number): string {
  return marginMs > -MINUTE ? 'May miss it' : 'Walk takes longer';
}

/** Compare the raw ETA to an approximate walk. Never use rounded-up countdown text. */
export function walkMargins(
  rows: IPrediction[],
  walk: StopWalk | null,
  fetchedAt: number | undefined,
  now: number,
  recentlyRevised: (row: IPrediction) => boolean = () => false
): (WalkMargin | null)[] {
  if (
    !walk ||
    !Number.isFinite(walk.minutes) ||
    walk.minutes < 1 ||
    !freshArrivals(fetchedAt, now)
  )
    return rows.map(() => null);

  // A route ID alone does not identify a branch or destination. Compare
  // each visit independently and leave the choice with the rider.
  return rows.map((row): WalkMargin | null => {
    const remaining = row.predictedArrivalTime - now;
    if (
      // Show major ETA changes in place of a less reliable comparison.
      recentlyRevised(row) ||
      row.notRunning ||
      typeof row.vid !== 'string' ||
      !row.vid.trim() ||
      row.vid.trim().toLowerCase() === 'scheduled' ||
      row.isDelayed ||
      !Number.isFinite(remaining) ||
      remaining <= 0
    )
      return null;
    const marginMs = remaining - walk.minutes * MINUTE;
    if (marginMs < 0)
      return { tone: 'short', label: missedWalkLabel(marginMs) };
    const spare = Math.floor(marginMs / MINUTE);
    if (spare < 2) return { tone: 'tight', label: 'Tight walk' };
    return { tone: 'spare', label: '~' + spare + ' min spare' };
  });
}
