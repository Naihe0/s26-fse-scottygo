import type { INotification } from '../../../common/transit.interface';
import { NOTIFICATION_RETENTION_MS } from '../../../common/limits';
import { notificationKey } from '../utils/notification-card';
import { NotificationReadStore } from '../utils/notification-inbox';

const MIN_INTERVAL = 10_000;
const REQUEST_TIMEOUT = 8_000;
// A stalled transport may only be detected at the next failed heartbeat.
const HEARTBEAT_LOOKBACK = 60_000;

/** One page and session. No credentials or rider messages are saved to disk. */
export class RiderCatchUp {
  private gap?: { since: number; routes: Set<string> };
  private joinedAt = new Map<string, number>();
  private seen = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private request?: AbortController;
  private lastCheck = 0;

  constructor(
    private readonly eligible: (route: string) => boolean,
    private readonly present: (updates: INotification[]) => void
  ) {}

  joined(route: string): void {
    this.gap?.routes.add(route);
    if (!this.joinedAt.has(route)) this.joinedAt.set(route, Date.now());
  }

  /** A report may land between unmuting a route and the room join. Check
   * only after the join, from this route's own most recent opt-in time. */
  coverRejoin(route: string): void {
    const since = this.joinedAt.get(route);
    if (since === undefined || !this.eligible(route)) return;
    this.pause();
    const gap = this.gap ??= { since, routes: new Set<string>() };
    gap.routes.add(route);
    gap.since = Math.min(gap.since, since);
  }

  /** Keep the original boundary across a hide, a socket outage and a failed retry. */
  away(routes: Set<string>, lostTransport = false): void {
    this.pause();
    const since = Date.now() - (lostTransport ? HEARTBEAT_LOOKBACK : 0);
    if (!this.gap && routes.size) this.gap = { since, routes: new Set(routes) };
    else if (this.gap) this.gap.since = Math.min(this.gap.since, since);
  }

  forget(route: string): void {
    this.joinedAt.delete(route);
    this.gap?.routes.delete(route);
    if (this.gap?.routes.size === 0) this.resetGap();
  }

  remember(notice: INotification): boolean {
    const key = notificationKey(notice);
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > 500)
      this.seen.delete(this.seen.values().next().value!);
    return true;
  }

  resume(): void {
    if (!this.gap || document.hidden || this.timer || this.request) return;
    const delay = Math.max(150, MIN_INTERVAL - (Date.now() - this.lastCheck));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.check(true);
    }, delay);
  }

  destroy(): void {
    this.resetGap();
    this.seen.clear();
    this.joinedAt.clear();
    this.lastCheck = 0;
  }

  private pause(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.request?.abort();
    this.request = undefined;
  }

  private resetGap(): void {
    this.gap = undefined;
    this.pause();
  }

  private async check(retry: boolean): Promise<void> {
    const gap = this.gap;
    if (!gap || document.hidden || this.request) return;
    const request = new AbortController();
    this.request = request;
    this.lastCheck = Date.now();
    const timeout = setTimeout(() => request.abort(), REQUEST_TIMEOUT);
    request.signal.addEventListener('abort', () => clearTimeout(timeout), {
      once: true
    });
    try {
      // One public, time-limited feed snapshot for all saved routes.
      const response = await fetch('/notifications/notifications', {
        signal: request.signal,
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('Updates unavailable');
      const { payload } = await response.json();
      if (!Array.isArray(payload)) throw new Error('Invalid update list');
      if (this.request !== request || request.signal.aborted || document.hidden)
        return;
      const now = Date.now();
      const serverTime = Date.parse(response.headers?.get('date') ?? '');
      // HTTP dates have one-second resolution. Use them only for meaningful clock skew.
      const offset =
        Number.isFinite(serverTime) && Math.abs(serverTime - now) > 2_000
          ? serverTime - now
          : 0;
      const since = Math.max(gap.since, now - NOTIFICATION_RETENTION_MS);
      const read = new NotificationReadStore();
      const updates = (payload as INotification[]).filter((notice) => {
        if (
          !notice ||
          !gap.routes.has(notice.routeId) ||
          !this.eligible(notice.routeId)
        )
          return false;
        const time = Date.parse(notice.createdAt);
        const start = Math.max(since, this.joinedAt.get(notice.routeId) ?? 0);
        return (
          time >= start + offset &&
          time <= now + offset + 1_000 &&
          typeof notice.message === 'string' &&
          Array.isArray(notice.changedFields) &&
          !read.isRead({ kind: 'live', value: notice }) &&
          this.remember(notice)
        );
      });
      this.gap = undefined;
      if (updates.length)
        this.present(
          updates.sort(
            (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
          )
        );
    } catch {
      // Keep the boundary. Retry once, then wait for a real reconnect.
      if (retry && this.request === request && !document.hidden) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          void this.check(false);
        }, MIN_INTERVAL);
      }
    } finally {
      clearTimeout(timeout);
      if (this.request === request) this.request = undefined;
    }
  }
}
