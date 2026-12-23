import type { INotification } from '../../../common/transit.interface';
import {
  FEEDBACK_CHANGED,
  syncFeedbackVisibility
} from '../utils/feedback-visibility';
import {
  appendLinkedText,
  formatNotificationTime,
  notificationTopics,
  routeMapUrl
} from '../utils/alert-content';

const READING_TIME_MS = 30_000;
const MAX_CARDS = 3;
const MAX_REMEMBERED = 200;

interface PopupEntry {
  card: HTMLElement;
  remaining: number;
  startedAt: number;
  timer?: ReturnType<typeof setTimeout>;
  hovered: boolean;
  focused: boolean;
  createdAt: string;
  routes: string[];
  summary?: INotification[];
}

/** Owns popup timers and DOM; socket/reconnection logic stays in its component. */
export class LiveNotificationStack {
  private container: HTMLElement | null = null;
  private announcer: HTMLElement | null = null;
  private entries: PopupEntry[] = [];
  private readonly seen = new Set<string>();

  constructor(
    private readonly routeTitle: (routeId: string) => string,
    private readonly formatMessage: (message: string) => string
  ) {
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  show(notification: INotification): void {
    const key =
      notification._id ||
      JSON.stringify([
        notification.routeId,
        notification.vid,
        notification.createdAt,
        notification.message
      ]);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > MAX_REMEMBERED)
      this.seen.delete(this.seen.values().next().value!);

    const title = this.routeTitle(notification.routeId);
    const message = this.formatMessage(notification.message);
    this.mount(
      this.createCard(notification, title, message),
      [notification.routeId],
      notification.createdAt,
      READING_TIME_MS,
      `${title}. Rider report. ${message.slice(0, 300)}`
    );
  }

  showSummary(updates: INotification[]): void {
    if (!updates.length) return;
    const current = this.entries.find((entry) => entry.summary);
    if (current) {
      this.fillSummary(current, [...updates, ...current.summary!]);
      return;
    }
    const card = document.createElement('article');
    card.className = 'live-notif-card live-notif-summary';
    card.innerHTML =
      '<a class="live-summary-link"><span class="live-summary-icon" aria-hidden="true">' +
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5M12 7v5l3 2"/></svg></span>' +
      '<span class="live-summary-copy"><strong></strong><span><bdi></bdi> · <time></time></span></span>' +
      '<span class="live-summary-cta">View unread</span></a>' +
      '<button type="button" class="live-notif-dismiss" aria-label="Dismiss missed updates">×</button>';
    const entry = this.mount(card, [], updates[0].createdAt, 10_000, '');
    if (entry) this.fillSummary(entry, updates);
  }

  private fillSummary(entry: PopupEntry, updates: INotification[]): void {
    const { card } = entry;
    this.pause(entry);
    entry.summary = updates;
    entry.remaining = 10_000;
    entry.createdAt = updates[0].createdAt;
    const routes = [...new Set(updates.map((n) => n.routeId))];
    entry.routes = routes;
    const title = `${updates.length} missed update${updates.length === 1 ? '' : 's'}`;
    const names =
      routes.slice(0, 2).map(this.routeTitle).join(', ') +
      (routes.length > 2 ? ` +${routes.length - 2}` : '');
    const params = new URLSearchParams({ type: 'live', unread: '1' });
    if (routes.length === 1) params.set('route', routes[0]);
    else params.set('saved', '1');
    card.querySelector('a')!.href = '/notifications?' + params;
    card.querySelector('strong')!.textContent = title;
    card.querySelector('bdi')!.textContent = names;
    card.querySelector('time')!.dateTime = updates[0].createdAt;
    this.resume(entry);
    this.announce(`${title}. ${names}. View unread in Alerts.`);
  }

  forgetRoute(route: string): void {
    for (const entry of [...this.entries]) {
      if (!entry.routes.includes(route)) continue;
      const kept = entry.summary?.filter((notice) => notice.routeId !== route);
      if (kept?.length) this.fillSummary(entry, kept);
      else this.remove(entry, true);
    }
  }

  private mount(
    card: HTMLElement,
    routes: string[],
    createdAt: string,
    remaining: number,
    announcement: string
  ): PopupEntry | undefined {
    const container = this.getContainer();
    if (this.entries.length >= MAX_CARDS) {
      const oldestIdle = this.entries.find(
        (entry) => !entry.focused && !entry.hovered
      );
      // Do not pull an action out from under the rider's pointer or keyboard.
      if (!oldestIdle) {
        this.announce('More route updates are available in Alerts.');
        return;
      }
      this.remove(oldestIdle);
    }

    const entry: PopupEntry = {
      card,
      routes,
      remaining,
      startedAt: 0,
      hovered: false,
      focused: false,
      createdAt
    };
    this.entries.push(entry);
    container.querySelector('.live-notif-items')!.append(card);
    card
      .querySelector('button')!
      .addEventListener('click', () => this.remove(entry, true));
    card.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      entry.hovered = true;
      this.pause(entry);
    });
    card.addEventListener('pointerleave', () => {
      entry.hovered = false;
      this.resume(entry);
    });
    card.addEventListener('focusin', () => {
      entry.focused = true;
      this.pause(entry);
    });
    card.addEventListener('focusout', (event) => {
      if (
        event.relatedTarget instanceof Node &&
        card.contains(event.relatedTarget)
      )
        return;
      entry.focused = false;
      this.resume(entry);
    });
    this.resume(entry);
    if (announcement) this.announce(announcement);
    return entry;
  }

  destroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.entries.forEach((entry) => clearTimeout(entry.timer));
    this.entries = [];
    this.seen.clear();
    this.unmount();
  }

  private unmount(): void {
    // Losing focus during removal can synchronously trigger releaseIfEmpty.
    const container = this.container;
    this.container = null;
    this.announcer = null;
    container?.remove();
    syncFeedbackVisibility();
  }

  private getContainer(): HTMLElement {
    if (this.container) return this.container;
    const container = document.createElement('section');
    container.className = 'live-notif-container';
    container.setAttribute('aria-label', 'Live route updates');
    container.innerHTML =
      '<div class="live-notif-items"></div>' +
      '<a class="live-notif-all" href="/notifications?type=live">Open alert center <span aria-hidden="true">↗</span></a>' +
      '<span class="live-notif-announcer" role="status" aria-live="polite" aria-atomic="true"></span>';
    document.body.append(container);
    this.container = container;
    this.announcer = container.querySelector('.live-notif-announcer');
    container.addEventListener(FEEDBACK_CHANGED, this.onVisibilityChange);
    container.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      container.setAttribute('data-reading', '');
      syncFeedbackVisibility();
    });
    container.addEventListener('pointerleave', () => {
      container.removeAttribute('data-reading');
      syncFeedbackVisibility();
    });
    container.addEventListener('focusin', syncFeedbackVisibility);
    container.addEventListener('focusout', (event) => {
      if (
        event.relatedTarget instanceof Node &&
        container.contains(event.relatedTarget)
      )
        return;
      this.releaseIfEmpty();
    });
    syncFeedbackVisibility();
    return container;
  }

  private createCard(
    notification: INotification,
    title: string,
    message: string
  ): HTMLElement {
    const card = document.createElement('article');
    card.className = 'live-notif-card';
    card.setAttribute('aria-label', `${title} rider update`);
    card.innerHTML =
      '<button type="button" class="live-notif-dismiss" aria-label="Dismiss notification">×</button>' +
      '<div class="live-notif-header"><span class="live-notif-icon" aria-hidden="true">↗</span>' +
      '<span class="live-notif-title"></span></div>' +
      '<p class="live-notif-subtitle"></p><p class="live-notif-body"></p>' +
      '<div class="live-notif-footer"><span class="live-notif-tag"></span><time class="live-notif-time"></time></div>' +
      '<div class="live-notif-actions"><a class="live-notif-map">View route</a><a class="live-notif-history">Read updates</a></div>';
    card.querySelector('.live-notif-title')!.textContent = title;
    card.querySelector('.live-notif-subtitle')!.textContent = notification.vid
      ? `Bus ${notification.vid} · Rider report`
      : 'Rider report';
    appendLinkedText(
      card.querySelector<HTMLElement>('.live-notif-body')!,
      message
    );
    card.querySelector('.live-notif-tag')!.textContent =
      notificationTopics(notification.changedFields).join(' · ') ||
      'Community update';
    const time = card.querySelector('time')!;
    const date = new Date(notification.createdAt);
    if (Number.isFinite(date.getTime())) {
      time.dateTime = date.toISOString();
      time.title = date.toLocaleString();
    }
    time.textContent = formatNotificationTime(notification.createdAt);
    card.querySelector<HTMLAnchorElement>('.live-notif-map')!.href =
      routeMapUrl(notification.routeId);
    card.querySelector<HTMLAnchorElement>('.live-notif-history')!.href =
      `/notifications?${new URLSearchParams({ route: notification.routeId, type: 'live' })}`;
    return card;
  }

  private pause(entry: PopupEntry): void {
    if (entry.timer === undefined) return;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.remaining = Math.max(
      0,
      entry.remaining - (Date.now() - entry.startedAt)
    );
  }

  private resume(entry: PopupEntry): void {
    if (!this.entries.includes(entry)) return;
    entry.card.querySelector('time')!.textContent = formatNotificationTime(
      entry.createdAt
    );
    if (
      entry.timer !== undefined ||
      entry.focused ||
      entry.hovered ||
      this.container?.hasAttribute('data-waiting') ||
      document.hidden
    )
      return;
    entry.startedAt = Date.now();
    entry.timer = setTimeout(() => this.remove(entry), entry.remaining);
  }

  private remove(entry: PopupEntry, restoreFocus = false): void {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    this.entries = this.entries.filter((other) => other !== entry);
    if (restoreFocus && entry.card.contains(document.activeElement)) {
      this.container
        ?.querySelector<HTMLAnchorElement>('.live-notif-all')
        ?.focus();
    }
    entry.card.remove();
    this.releaseIfEmpty();
  }

  private releaseIfEmpty(): void {
    // Keep the history action while focused; otherwise an empty stack needs no space.
    if (!this.container) return;
    if (
      !this.entries.length &&
      !this.container.contains(document.activeElement)
    )
      this.unmount();
    else syncFeedbackVisibility();
  }

  private announce(message: string): void {
    if (this.announcer) this.announcer.textContent = message;
  }

  private readonly onVisibilityChange = (): void => {
    const paused =
      document.hidden || this.container?.hasAttribute('data-waiting');
    this.entries.forEach((entry) =>
      paused ? this.pause(entry) : this.resume(entry)
    );
  };
}
