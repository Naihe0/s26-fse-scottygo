import type { IPrediction } from '../../../common/transit.interface';
import { departureClock, type VisitChoice } from '../utils/departure-alternative';

/** Keep urgent changes separate from a moving estimate. A walking estimate
 * can hover near the boarding threshold. Show that visually right away, but
 * only speak a changed option after it survives a second arrival check. */
export class OptionAnnouncement {
  private offered?: string;
  private pending?: { key?: string; checkedAt: number };
  private get region() { return document.getElementById('departure-option-update'); }

  reset(next?: VisitChoice): void {
    this.offered = next?.key;
    this.pending = undefined;
    const region = this.region;
    if (region?.textContent) region.textContent = '';
  }

  update(next: VisitChoice | undefined, checkedAt: number | null): void {
    if (next?.key === this.offered || checkedAt === null) {
      this.pending = undefined;
      return;
    }
    if (!this.pending || next?.key !== this.pending.key) {
      this.pending = { key: next?.key, checkedAt };
      return;
    }
    if (checkedAt <= this.pending.checkedAt) return;
    this.reset(next);
    const region = this.region;
    if (region) region.textContent = next
      ? 'New option for ' + next.row.routeId + ' at ' + departureClock(next.row.predictedArrivalTime) + ' ET.'
      : 'The previous option is no longer confirmed. Check arrivals.';
  }
}

const id = (row: IPrediction) => JSON.stringify([row.stopId, row.routeId, row.occurrenceId]);
const trip = (row: IPrediction) => row.routeId + ' at ' + departureClock(row.predictedArrivalTime) + ' ET';

/** The walking panel is replaced on every update. Keep announcements in
 * the page outside it and report only visits whose status actually changed. */
export class WalkingAnnouncements {
  private cancelled = new Set<string>();
  private option = new OptionAnnouncement();

  clear(): void {
    this.cancelled.clear();
    this.option.reset();
    const region = document.getElementById('walk-service-update');
    if (region) region.textContent = '';
  }

  update(rows: IPrediction[], next: VisitChoice | undefined, checkedAt: number | null,
    switched?: IPrediction): void {
    const region = document.getElementById('walk-service-update');
    if (!region) return;
    if (switched) {
      this.clear();
      region.textContent = 'Now walking to ' + trip(switched) + '.';
      return;
    }
    const changes: string[] = [];
    for (const row of rows) {
      if (!row.occurrenceId) continue;
      const key = id(row);
      if (row.notRunning && !this.cancelled.has(key)) {
        this.cancelled.add(key);
        changes.push(trip(row) + ' cancelled.');
      } else if (!row.notRunning && this.cancelled.delete(key)) {
        changes.push(trip(row) + ' listed again.');
      }
    }
    if (changes.length) {
      this.option.reset(next);
      if (next) changes.push('Next option at ' + departureClock(next.row.predictedArrivalTime) + ' ET.');
      else if (this.cancelled.size) changes.push('Check arrivals.');
      region.textContent = changes.join(' ');
    } else if (this.cancelled.size) this.option.update(next, checkedAt);
  }
}
