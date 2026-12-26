// One update in the Alerts list: a short row that says what changed, and
// everything else about it once the rider opens the row.

import type {
  INotification,
  IRoute,
  IServiceAlert
} from '../../../common/transit.interface';
import { noticeRoutes } from '../../../common/notice-shorthand';
import { agencyWindowLabels, agencyWindowState } from './agency-window';
import {
  appendLinkedText,
  formatAlertMetadata,
  formatNotificationTime,
  notificationTopics,
  routeMapUrl,
  safeHttpUrl
} from './alert-content';
import { publicStopPath } from './public-stop-path';
import { createRouteBadge } from './route-badge';
import {
  getDirectionLabel,
  getRouteTitle,
  type IRouteDisplayMeta
} from './route-display';
import { readNotice, type ServiceNotice } from './service-notice';

export type CardRoute = IRouteDisplayMeta &
  Partial<Pick<IRoute, 'color' | 'destinations'>>;

export interface CardContext {
  routes: CardRoute[];
  /** The rider's own route IDs in lower case. */
  personal?: ReadonlySet<string>;
}

export interface NotificationCardActions {
  read: boolean;
  /** The rider opens the update, or closes it again. */
  onToggle(open: boolean): void;
  onReadChange(read: boolean): void;
  onShare(trigger: HTMLButtonElement): void;
  saved?: boolean;
  savedCopy?: string;
  onSaveChange?(): void;
}

interface CardParts {
  card: HTMLLIElement;
  /** Shown once the row is open. */
  body: HTMLDivElement;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The routes a notice is about, the rider's own ones first. */
function affectedRoutes(
  alert: IServiceAlert,
  { personal }: CardContext
): string[] {
  const own = (id: string) => Number(!!personal?.has(id.toLowerCase()));
  return noticeRoutes(alert).sort((a, b) => own(b) - own(a));
}

/** Two badges fit under each other; more are counted. */
function routeBadges(ids: string[], routes: CardRoute[]): HTMLElement {
  const badges = element('span', 'notif-badges');
  if (!ids.length) {
    badges.append(element('span', 'map-popup__route-badge', 'PRT'));
    return badges;
  }
  const shown = ids.slice(0, ids.length > 2 ? 1 : 2);
  badges.append(...shown.flatMap((id) => [createRouteBadge(id, routes), ' ']));
  if (ids.length > shown.length)
    badges.append(element('span', 'notif-more', `+${ids.length - 1}`));
  return badges;
}

function createCard(
  kind: 'service' | 'live',
  key: string,
  badges: HTMLElement,
  meta: HTMLElement[],
  title: string,
  brief: string
): CardParts {
  const card = element('li', `notif-card notif-card--${kind}`);
  card.dataset.key = key;
  const details = element('details', 'notif-details');
  const row = element('summary', 'notif-row');
  row.dataset.action = 'open';
  // Spaces between the parts keep the row's accessible name readable.
  const text = element('hgroup', 'notif-text');
  if (meta.length) {
    const line = element('p', 'notif-card-meta');
    line.append(...meta.flatMap((node) => [node, ' ']));
    text.append(line);
  }
  text.append(element('h3', 'notif-title', title));
  if (brief) text.append(' ', element('p', 'notif-brief', brief));
  row.append(badges, ' ', text, ' ');
  const body = element('div', 'notif-content');
  details.append(row, body);
  card.append(details);
  return { card, body };
}

/** Works on a card in place, so opening it never replaces it. */
export function showReadState(card: HTMLElement, read: boolean): void {
  card.classList.toggle('notif-card--read', read);
  card.dataset.read = String(read);
  const state = card.querySelector('.notif-read-state');
  if (state) state.textContent = read ? 'Read' : 'Unread';
  const button = card.querySelector('[data-action="read"]');
  if (button) button.textContent = read ? 'Mark unread' : 'Mark as read';
}

function appendInboxActions(
  { card, body }: CardParts,
  actions?: NotificationCardActions
): void {
  if (!actions) return;
  const row = card.querySelector('summary')!;
  row.append(element('span', 'notif-read-state'));
  row.addEventListener('click', () =>
    // The row opens or closes right after its click.
    actions.onToggle(!row.parentElement!.hasAttribute('open'))
  );
  const button = (action: string, text: string, onClick: () => void) => {
    const node = element('button', `notif-${action}-action`, text);
    node.type = 'button';
    node.dataset.action = action;
    node.addEventListener('click', onClick);
    return node;
  };
  const footer = element('div', 'notif-card-actions');
  const share = button('share', 'Share', () => actions.onShare(share));
  share.setAttribute('aria-label', 'Share update');
  footer.append(
    button('read', '', () =>
      actions.onReadChange(card.dataset.read !== 'true')
    ),
    share
  );
  if (actions.onSaveChange) {
    const save = button(
      'save',
      actions.saved ? 'Saved' : 'Save',
      actions.onSaveChange
    );
    save.setAttribute('aria-pressed', String(!!actions.saved));
    save.setAttribute(
      'aria-label',
      actions.saved ? 'Remove from reading list' : 'Save update to reading list'
    );
    footer.append(save);
  }
  body.append(footer);
  if (actions.savedCopy)
    card.append(element('p', 'notif-saved-copy', actions.savedCopy));
  showReadState(card, actions.read);
}

function appendDescription(body: HTMLElement, text: string): void {
  if (!text) return;
  const paragraph = element('p', 'notif-body');
  appendLinkedText(paragraph, text);
  body.append(paragraph);
}

/** The agency's own words, without the blank lines between them. */
function publishedText(alert: IServiceAlert, notice: ServiceNotice): string {
  const header = (alert.headerText ?? '').trim();
  const text = (alert.descriptionText ?? '').trim();
  const lines = text.split(/\s*\n\s*/).filter(Boolean);
  // The row words some titles differently, and cannot hold a link.
  const retold = notice.title !== header || /https?:/i.test(header);
  if (header && retold && !lines.includes(header))
    lines.splice(0, header.endsWith(lines[0] ?? ' ') ? 1 : 0, header);
  // Trips are listed above already; here they only need to be found again.
  return notice.trips.length
    ? lines.join(' · ').replaceAll(': · ', ': ')
    : lines.join('\n');
}

function routeLink(routeId: string, routes: CardRoute[]): HTMLAnchorElement {
  const title = getRouteTitle(routeId, routes);
  const link = element('a', 'notif-route', title);
  link.href = routeMapUrl(routeId);
  link.setAttribute('aria-label', `View ${title} on map`);
  link.dataset.action = `route:${routeId}`;
  return link;
}

function appendRoutes(
  body: HTMLElement,
  ids: string[],
  routes: CardRoute[]
): void {
  if (ids.length === 0) return;
  const list = element('div', 'notif-routes');
  list.setAttribute('aria-label', 'Affected routes');
  list.append(...ids.slice(0, 6).map((id) => routeLink(id, routes)));
  body.append(list);
  if (ids.length > 6) {
    const details = element('details', 'notif-route-details');
    const summary = element('summary', '', `${ids.length - 6} more routes`);
    summary.dataset.action = 'more-routes';
    const remaining = element('div', 'notif-routes');
    remaining.append(...ids.slice(6).map((id) => routeLink(id, routes)));
    details.append(summary, remaining);
    body.append(details);
  }
}

function dateLabel(timestamp: string): string | null {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short'
  });
}

function appendWindows(
  body: HTMLElement,
  periods: IServiceAlert['activePeriods'] = []
): void {
  const windows = periods.flatMap((period) => {
    const start = dateLabel(period.start);
    const end = dateLabel(period.end);
    if (!start && !end) return [];
    return [
      start && end
        ? `${start} – ${end}`
        : start
          ? `From ${start}; end not provided`
          : `Until ${end}`
    ];
  });
  if (windows.length === 0) return;
  const details = element('details', 'notif-window');
  const summary = element('summary', '', 'Alert window');
  summary.dataset.action = 'window';
  details.append(summary);
  windows.forEach((window) => details.append(element('p', '', window)));
  details.append(
    element(
      'p',
      'notif-window-note',
      'Pittsburgh time. These are the agency’s publication dates. Service disruption times may differ.'
    )
  );
  body.append(details);
}

/** The trips that do not run, one line for each way the buses go. */
function appendTrips(
  body: HTMLElement,
  { trips }: ServiceNotice,
  route?: CardRoute
): void {
  if (!trips.length) return;
  const list = element('ul', 'notif-trips');
  list.append(
    ...trips.map(({ direction, times }) => {
      const line = element('li', '');
      const way = direction ? getDirectionLabel(direction, route) : 'Trips';
      line.append(
        element('strong', '', way),
        ' ',
        element('span', '', times.join(', '))
      );
      return line;
    })
  );
  body.append(
    list,
    element(
      'p',
      'notif-note',
      'Each time is one trip, from the first stop to the last. This notice does not affect other trips.'
    )
  );
}

function serviceMeta(alert: IServiceAlert): HTMLElement[] {
  const meta: HTMLElement[] = [];
  const severity = formatAlertMetadata(alert.severityLevel);
  if (severity) {
    const label = element('span', 'notif-severity', severity);
    label.dataset.severity = alert.severityLevel!;
    meta.push(label);
  }
  const window = agencyWindowState(alert.activePeriods);
  if (window !== 'unknown')
    meta.push(
      element('span', 'notif-window-state', agencyWindowLabels[window])
    );
  return meta;
}

export function createServiceAlertCard(
  alert: IServiceAlert,
  context: CardContext,
  actions?: NotificationCardActions
): HTMLLIElement {
  const { routes } = context;
  const ids = affectedRoutes(alert, context);
  const route =
    ids.length === 1 ? routes.find(({ id }) => id === ids[0]) : undefined;
  const notice = readNotice(alert, route);
  const parts = createCard(
    'service',
    `alert:${alertKey(alert)}`,
    routeBadges(ids, routes),
    serviceMeta(alert),
    notice.title,
    notice.brief
  );
  const { card, body } = parts;
  appendTrips(body, notice, route);
  const topics = [
    formatAlertMetadata(alert.effect),
    formatAlertMetadata(alert.cause)
  ].filter((label): label is string => !!label);
  body.append(
    element(
      'p',
      'notif-topics',
      ['Published by PRT', ...new Set(topics)].join(' · ')
    )
  );
  appendDescription(body, publishedText(alert, notice));
  appendRoutes(body, ids, routes);
  appendAffectedStops(body, alert.stopIds);
  appendWindows(body, alert.activePeriods);
  const url = alert.url ? safeHttpUrl(alert.url) : null;
  if (url) {
    const source = element('a', 'notif-source', 'Agency details ↗');
    source.href = url;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.dataset.action = 'source';
    source.setAttribute('aria-label', 'Agency details (opens in a new tab)');
    body.append(source);
  }
  appendInboxActions(parts, actions);
  return card;
}

function appendAffectedStops(body: HTMLElement, ids: string[] = []): void {
  const links = [...new Set(ids)].flatMap((id) => {
    const url = publicStopPath(id);
    if (!url) return [];
    const link = element('a', 'notif-route', `Stop #${id}`);
    link.href = url;
    link.dataset.action = `stop:${id}`;
    link.setAttribute('aria-label', `View affected stop ${id} on map`);
    return [link];
  });
  if (!links.length) return;
  const stops = element('div', 'notif-routes');
  stops.setAttribute('aria-label', 'Affected stops');
  stops.append(...links);
  if (links.length <= 3) {
    body.append(stops);
    return;
  }
  const details = element('details', 'notif-route-details');
  const summary = element('summary', '', `${links.length} affected stops`);
  summary.dataset.action = 'affected-stops';
  details.append(summary, stops);
  body.append(details);
}

/** Some feeds leave the ID empty; the title then tells notices apart. */
export function alertKey(alert: IServiceAlert): string {
  return alert.id || alert.headerText;
}

export function notificationKey(notif: INotification): string {
  return (
    notif._id ??
    `${notif.routeId}:${notif.vid}:${notif.createdAt}:${notif.message}`
  );
}

function timeLabel(createdAt: string): HTMLTimeElement {
  const time = element('time', 'notif-time', formatNotificationTime(createdAt));
  const date = new Date(createdAt);
  if (Number.isFinite(date.getTime())) {
    time.dateTime = date.toISOString();
    time.title = date.toLocaleString();
  }
  return time;
}

export function createLiveUpdateCard(
  notif: INotification,
  context: CardContext,
  formatMessage: (text: string) => string,
  actions?: NotificationCardActions
): HTMLLIElement {
  const { routes } = context;
  const message = formatMessage(notif.message);
  const parts = createCard(
    'live',
    `notification:${notificationKey(notif)}`,
    routeBadges([notif.routeId], routes),
    [element('span', 'notif-kind', 'Rider update'), timeLabel(notif.createdAt)],
    notif.vid ? `Bus #${notif.vid}` : getRouteTitle(notif.routeId, routes),
    // The badge and the title already name the route and the bus.
    message.replace(/^Bus #\S+ on Route .+? — /, '')
  );
  const topics = notificationTopics(notif.changedFields);
  if (topics.length)
    parts.body.append(element('p', 'notif-topics', topics.join(' · ')));
  appendDescription(parts.body, message.trim());
  appendRoutes(parts.body, [notif.routeId], routes);
  appendInboxActions(parts, actions);
  return parts.card;
}
