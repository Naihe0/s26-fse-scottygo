import type { IDatabase, IStoredBusReport, ReportBaseline } from '../db/dac';
import type {
  ILastKnownBusStatus,
  INotification
} from '../../common/transit.interface';
import { NOTIFICATION_RETENTION_MS } from '../../common/limits';
import { createLogger } from '../logger';

const log = createLogger('ReportDelivery');
const labels = {
  crowdedness: 'Crowdedness',
  prioritySeating: 'Priority seating',
  condition: 'Condition'
} satisfies Record<keyof ILastKnownBusStatus, string>;
const fields = Object.keys(labels) as (keyof ILastKnownBusStatus)[];
const deliveries = new WeakMap<IDatabase, ReportDelivery>();

/** The request path and recovery worker must share the same per-bus queue. */
export function deliveryFor(db: IDatabase): ReportDelivery {
  let delivery = deliveries.get(db);
  if (!delivery) {
    delivery = new ReportDelivery(db);
    deliveries.set(db, delivery);
  }
  return delivery;
}

/**
 * A report and its pending flag are one MongoDB insert. A notice is keyed by
 * that report, so a crash after inserting the notice cannot create a second
 * one. This queue orders comparisons on a single Node instance.
 */
export class ReportDelivery {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly baselines = new Map<string, ReportBaseline>();
  private recovering = false;

  constructor(private readonly db: IDatabase) {}

  async recover(broadcast: (event: INotification) => void): Promise<void> {
    if (this.recovering) return;
    this.recovering = true;
    try {
      // Newer observations supersede older ones on the same field. Keep
      // failures isolated so one bad record cannot stop the rest of a batch.
      for (const report of await this.db.pendingBusReports(50)) {
        try {
          const notice = await this.publish(report);
          if (notice) broadcast(notice);
        } catch {
          log.warn('A pending bus report will be retried.');
        }
      }
    } finally {
      this.recovering = false;
    }
  }

  async publish(report: IStoredBusReport): Promise<INotification | null> {
    if (!report.notificationPending || !report._id) return null;
    const key = JSON.stringify([report.routeId, report.vid.toLowerCase()]);
    const previous = this.tails.get(key);
    let release!: () => void;
    const tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.tails.set(key, tail);
    try {
      if (previous) await previous;
      const notice = await this.compareAndSave(key, report, report._id);
      // If this last acknowledgement fails, a future sweep only needs to
      // finish the receipt. Still deliver the newly inserted notice now.
      await this.db
        .finishBusReport(report._id)
        .catch(() => log.warn('Bus report acknowledgement will be retried.'));
      return notice;
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key);
      release();
    }
  }

  private async compareAndSave(
    key: string,
    report: IStoredBusReport,
    reportId: string
  ): Promise<INotification | null> {
    const { vid, routeId, createdAt } = report;
    const since = new Date(
      Date.now() - NOTIFICATION_RETENTION_MS
    ).toISOString();
    if (createdAt < since) return null;
    const last =
      this.baselines.get(key) ??
      (await this.db.recentBusConditions(vid, routeId));
    const next = { ...last };
    const changedFields: string[] = [];
    const parts: string[] = [];
    for (const field of fields) {
      const value = report[field];
      const previous = last[field];
      if (!value || (previous && previous.at > createdAt)) continue;
      // Even a confirmation of the same value supersedes an older draft
      // which may still have been waiting for comment moderation.
      next[field] = { value, at: createdAt };
      if (previous && previous.at >= since && previous.value === value)
        continue;
      changedFields.push(field);
      parts.push(`${labels[field]} changed to ${value}`);
    }
    let notice: INotification | null = null;
    if (changedFields.length) {
      if (report.comment && !report.moderationFlag)
        parts.push(`Comment: "${report.comment}"`);
      notice = await this.db.saveNotification({
        _id: reportId,
        reportId,
        routeId,
        vid,
        changedFields,
        createdAt,
        message: `Bus #${vid} on Route ${routeId} — ${parts.join(', ')}`
      });
    }
    // Eviction is safe because the last completed answers live in MongoDB.
    this.baselines.delete(key);
    if (this.baselines.size >= 1024)
      this.baselines.delete(this.baselines.keys().next().value!);
    this.baselines.set(key, next);
    return notice;
  }
}
