// Subscriptions page: saved routes, per-route popup muting, and the
// add-route sheet.

import './components/app-header';
import './components/live-notifications';
import { escapeHtml } from './utils/html';
import { routeMapUrl } from './utils/alert-content';
import { showToast } from './utils/toast';
import {
  getRoutePopupPreference,
  isRouteMuted,
  setRouteMuted,
  setRoutePopupPreference,
  subscribeRoutePopupPreferences,
  type RoutePopupPreference
} from './utils/muted-routes';
import {
  buildRouteDisplayMap,
  getRouteDisplay,
  normalizeRouteId,
  type IRouteDisplayMeta
} from './utils/route-display';
import { authHeaders, getToken, isSameSession } from './services/session';
import { MAX_SUBSCRIPTIONS_PER_USER } from '../../common/limits';
import { describeRiderTime } from './utils/rider-time';

function routeIdsEqual(a: string, b: string): boolean {
  return normalizeRouteId(a) === normalizeRouteId(b);
}

interface Subscription {
  _id?: string;
  routeId: string;
  createdAt: string;
}

// ── State ──────────────────────────────────────────────────────────────────────

let subscriptions: Subscription[] = [];
let allRoutes: IRouteDisplayMeta[] = [];
let routeDisplayById = new Map<string, IRouteDisplayMeta>();
let mutationPending = false;
type LoadState = 'loading' | 'ready' | 'error';
let subscriptionsState: LoadState = 'loading';
let routesState: LoadState = 'loading';
let pendingRouteId: string | null = null;
const pageToken = getToken();
let suspended = false;
let sessionChanged = false;
let pageVersion = 0;
const currentSession = (version = pageVersion) =>
  version === pageVersion &&
  !suspended &&
  !sessionChanged &&
  isSameSession(pageToken);
let stopPreferenceWatch: (() => void) | undefined;
let dateTimer: number | undefined;
let dateEvents: AbortController | undefined;
let lastRemoval: {
  subscription: Subscription;
  preference: RoutePopupPreference;
} | null = null;
const popupClock = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit'
});
/** Most recent notification createdAt per routeId (from last 30 min). */
const latestNotifTime = new Map<string, string>();
const alertScope =
  document.querySelector<HTMLSelectElement>('#saved-alert-scope')!;
const savedOrder =
  document.querySelector<HTMLSelectElement>('#saved-route-order')!;
const sheetSystem = document.querySelector<HTMLSelectElement>('#sheet-system')!;
const hideSaved = document.querySelector<HTMLInputElement>('#sheet-unsaved')!;

function routeSystem(route: IRouteDisplayMeta): string {
  return (
    route.system ??
    (normalizeRouteId(route.id).startsWith('cmu-') ? 'CMU' : 'PRT')
  );
}

function routeSubtitle(
  route: IRouteDisplayMeta | undefined,
  fallback: string
): string {
  if (
    route &&
    routeSystem(route) === 'PRT' &&
    route.name &&
    !routeIdsEqual(route.name, route.id) &&
    !routeIdsEqual(route.name, 'Route ' + route.id)
  )
    return route.name;
  return fallback;
}

// ── API helpers ────────────────────────────────────────────────────────────────

async function fetchSubscriptions(): Promise<void> {
  const lifecycle = pageVersion;
  const res = await fetch('/notifications/subscriptions', {
    headers: authHeaders()
  });
  if (!res.ok) throw new Error('Could not load saved routes.');
  const data = await res.json();
  if (!currentSession(lifecycle)) return;
  subscriptions = data.payload ?? [];
}

async function fetchRecentNotifications(): Promise<void> {
  const lifecycle = pageVersion;
  const res = await fetch('/notifications/notifications', {
    headers: authHeaders()
  });
  if (!res.ok) return;
  const data = await res.json();
  if (!currentSession(lifecycle)) return;
  const notifs: { routeId: string; createdAt: string }[] = data.payload ?? [];
  latestNotifTime.clear();
  // Notifications are sorted newest-first, so first hit per route is the latest
  for (const n of notifs) {
    if (!latestNotifTime.has(n.routeId)) {
      latestNotifTime.set(n.routeId, n.createdAt);
    }
  }
}

async function fetchRoutes(): Promise<void> {
  const lifecycle = pageVersion;
  const res = await fetch('/transit/routes', { headers: authHeaders() });
  if (!res.ok) throw new Error('Could not load routes.');
  const data = await res.json();
  if (!currentSession(lifecycle)) return;
  // Payload is IRoute[] — extract id and name
  allRoutes = (data.payload ?? []).map(
    (r: { id: string; name: string; system?: 'PRT' | 'CMU' }) => ({
      id: r.id,
      name: r.name ?? `Route ${r.id}`,
      system: r.system
    })
  );
  routeDisplayById = buildRouteDisplayMap(allRoutes);
}

async function apiSubscribe(routeId: string): Promise<{
  ok: boolean;
  subscription?: Subscription;
  error?: string;
  errorName?: string;
}> {
  const res = await fetch('/notifications/subscriptions', {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ routeId })
  }).catch(() => {
    throw new Error('Could not save this route. Please try again.');
  });
  const data = await res.json();
  if (res.status === 201) return { ok: true, subscription: data.payload };
  return {
    ok: false,
    error: data.message ?? 'Failed to subscribe.',
    errorName: data.name
  };
}

async function apiUnsubscribe(routeId: string): Promise<{ ok: boolean }> {
  const res = await fetch(
    `/notifications/subscriptions/${encodeURIComponent(routeId)}`,
    {
      method: 'DELETE',
      headers: authHeaders()
    }
  );
  return { ok: res.ok || res.status === 404 };
}

// ── SVG icons ──────────────────────────────────────────────────────────────────

const busIconSVG = `
  <svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="currentColor">
    <path d="M240-120q-17 0-28.5-11.5T200-160v-82q-18-20-29-44.5T160-340v-380q0-83 77-121.5T480-880q172 0 246 37t74 123v380q0 29-11 53.5T760-242v82q0 17-11.5 28.5T720-120h-40q-17 0-28.5-11.5T640-160v-40H320v40q0 17-11.5 28.5T280-120h-40Zm242-640h224-448 224Zm158 280H240h480-80Zm-400-80h480v-120H240v120Zm142.5 222.5Q400-355 400-380t-17.5-42.5Q365-440 340-440t-42.5 17.5Q280-405 280-380t17.5 42.5Q315-320 340-320t42.5-17.5Zm280 0Q680-355 680-380t-17.5-42.5Q645-440 620-440t-42.5 17.5Q560-405 560-380t17.5 42.5Q595-320 620-320t42.5-17.5ZM258-760h448q-15-17-64.5-28.5T482-800q-107 0-156.5 12.5T258-760Zm62 480h320q33 0 56.5-23.5T720-360v-120H240v120q0 33 23.5 56.5T320-280Z"/>
  </svg>`;

const bellOnSVG = `
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
    <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
  </svg>`;

const bellOffSVG = `
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
    <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
    <line x1="1" y1="1" x2="23" y2="23"></line>
  </svg>`;

const removeSVG = `
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"></path>
  </svg>`;

// ── Render ─────────────────────────────────────────────────────────────────────

function updateCount(): void {
  const btn = document.getElementById('add-route-btn') as HTMLButtonElement;
  const labelEl = btn.querySelector('span:first-child')!;
  const countEl = document.getElementById('route-count')!;
  const dividerEl = btn.querySelector('.add-route-divider') as HTMLElement;
  const atLimit = subscriptions.length >= MAX_SUBSCRIPTIONS_PER_USER;

  countEl.textContent =
    subscriptionsState === 'ready'
      ? `${subscriptions.length}/${MAX_SUBSCRIPTIONS_PER_USER}`
      : '—';
  labelEl.textContent = atLimit ? 'Limit reached' : '+ Add route';
  dividerEl.style.display = atLimit ? 'none' : '';
  btn.disabled = atLimit || subscriptionsState !== 'ready';
  btn.classList.toggle('is-disabled', btn.disabled);
}

function createCard(sub: Subscription): HTMLLIElement {
  const muted = isRouteMuted(sub.routeId);
  const popupPreference = getRoutePopupPreference(sub.routeId);
  const popupState =
    popupPreference.mode === 'paused'
      ? `Paused until ${popupClock.format(popupPreference.resumeAt)}`
      : muted
        ? 'Popups muted'
        : 'Popups on while open';
  const display = getRouteDisplay(sub.routeId, routeDisplayById);
  const route = routeDisplayById.get(normalizeRouteId(sub.routeId));
  const routeId = route?.id ?? sub.routeId;
  const system =
    route?.system ??
    (normalizeRouteId(routeId).startsWith('cmu-') ? 'CMU' : 'PRT');
  const li = document.createElement('li');
  li.classList.add('subscription-card');
  li.dataset.routeId = sub.routeId;

  const notifTime = latestNotifTime.get(sub.routeId);
  const timestamp = notifTime || sub.createdAt;
  const date = timestamp ? describeRiderTime(timestamp) : null;
  const dateLabel = notifTime ? 'Updated' : 'Saved';
  const dateId = `route-date-${encodeURIComponent(routeId)}`;
  const dateMarkup = date
    ? `<button type="button" class="card-time-toggle" data-date-label="${dateLabel}" aria-expanded="false" aria-controls="${dateId}">${dateLabel} ${escapeHtml(date.label)}</button><time class="card-time-exact" id="${dateId}" datetime="${date.iso}" hidden>${dateLabel} ${escapeHtml(date.absolute)}</time>`
    : timestamp
      ? '<span class="card-last-updated">Date unavailable</span>'
      : '';

  li.innerHTML = `
    <div class="card-icon-circle" aria-hidden="true">${busIconSVG}</div>
    <div class="card-info">
      <h2 class="card-route-title">${escapeHtml(display.title)}</h2>
      <div class="card-last-updated">${escapeHtml(routeSubtitle(route, display.subtitle))}</div>
      ${dateMarkup}
      <div class="card-popup-state" data-mode="${popupPreference.mode}">${escapeHtml(popupState)}</div>
    </div>
    <div class="card-actions">
      <button class="card-bell ${muted ? 'muted' : ''}" aria-label="${muted ? 'Unmute' : 'Mute'} notifications for ${escapeHtml(display.title)}" aria-pressed="${muted}">
        ${muted ? bellOffSVG : bellOnSVG}
      </button>
      <button class="card-remove" title="Remove saved route" aria-label="Remove ${escapeHtml(display.title)} from saved routes">${removeSVG}</button>
    </div>
    <div class="card-destinations">
      <a class="card-route-link" href="${escapeHtml(routeMapUrl(routeId, system))}" aria-label="View ${escapeHtml(display.title)} on the live map">Live map</a>
      <a class="card-updates-link" href="/notifications?route=${encodeURIComponent(routeId)}" aria-label="View updates for ${escapeHtml(display.title)}">Route updates</a>
    </div>
    <details class="card-popup-options">
      <summary class="card-popup-summary" aria-label="Popup options for ${escapeHtml(display.title)}">Popup options</summary>
      <div><button type="button" class="card-pause-popups">Pause for 1 hour</button>
      <button type="button" class="card-resume-popups" ${muted ? '' : 'hidden'}>Resume popups now</button></div>
      <p>Applies to your account in this browser while ScottyGo is open. Route updates stay available.</p>
    </details>
  `;

  li.querySelector<HTMLButtonElement>('.card-time-toggle')?.addEventListener(
    'click',
    (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      const expanded = button.getAttribute('aria-expanded') !== 'true';
      button.setAttribute('aria-expanded', String(expanded));
      li.querySelector<HTMLElement>('.card-time-exact')!.hidden = !expanded;
    }
  );

  // Remove subscription (A7)
  li.querySelector<HTMLButtonElement>('.card-remove')!.addEventListener(
    'click',
    async () => {
      const lifecycle = pageVersion;
      if (mutationPending || !currentSession(lifecycle)) return;
      mutationPending = true;
      const button = li.querySelector<HTMLButtonElement>('.card-remove')!;
      const cardIndex = subscriptions.findIndex((s) =>
        routeIdsEqual(s.routeId, sub.routeId)
      );
      updateMutationControls();
      let removed = false;
      try {
        const { ok } = await apiUnsubscribe(sub.routeId);
        if (!currentSession(lifecycle)) return;
        if (!ok) throw new Error('Unsubscribe failed');
        lastRemoval = {
          subscription: sub,
          preference: getRoutePopupPreference(sub.routeId)
        };
        subscriptions = subscriptions.filter(
          (s) => !routeIdsEqual(s.routeId, sub.routeId)
        );
        removed = true;
        document.dispatchEvent(
          new CustomEvent('notifRouteLeave', {
            detail: { routeId: sub.routeId }
          })
        );
        showToast(`${display.title} removed.`);
        renderUndo();
      } catch {
        if (currentSession(lifecycle))
          showToast('Failed to remove subscription. Please try again.');
      } finally {
        refreshAfterPriorLifecycle(lifecycle);
        if (currentSession(lifecycle)) {
          mutationPending = false;
          const restoreFocus =
            document.activeElement === button ||
            document.activeElement === document.body;
          if (removed) {
            renderList();
            if (restoreFocus) {
              const buttons =
                document.querySelectorAll<HTMLButtonElement>('.card-remove');
              (
                buttons[Math.min(cardIndex, buttons.length - 1)] ??
                document.getElementById('add-route-btn')
              )?.focus({ preventScroll: true });
            }
          }
          updateMutationControls();
        }
      }
    }
  );

  // Bell toggle — mute/unmute popups (A6), no server call
  const bellBtn = li.querySelector<HTMLButtonElement>('.card-bell')!;
  bellBtn.addEventListener('click', () => {
    if (!currentSession()) return;
    const nowMuted = !isRouteMuted(sub.routeId);
    setRouteMuted(sub.routeId, nowMuted);
    showToast(`${display.title} alerts ${nowMuted ? 'muted' : 'unmuted'}.`);
    if (alertScope.value !== 'all') {
      renderList();
      if (!li.isConnected) alertScope.focus({ preventScroll: true });
    }
  });
  li.querySelector('.card-pause-popups')!.addEventListener('click', () => {
    if (!currentSession()) return;
    setRoutePopupPreference(sub.routeId, {
      mode: 'paused',
      resumeAt: Date.now() + 60 * 60_000
    });
    showToast(`${display.title} popups paused for 1 hour.`);
  });
  li.querySelector('.card-resume-popups')!.addEventListener('click', () => {
    if (!currentSession()) return;
    setRouteMuted(sub.routeId, false);
    showToast(`${display.title} popups resumed.`);
  });

  li.querySelector<HTMLButtonElement>('.card-remove')!.disabled =
    mutationPending || !currentSession();
  return li;
}

function renderEmptyState(): void {
  const list = document.getElementById('subscription-list')!;
  let empty = document.getElementById('subscription-empty');
  if (subscriptionsState === 'ready' && subscriptions.length === 0) {
    if (!empty) {
      empty = document.createElement('p');
      empty.id = 'subscription-empty';
      empty.className = 'subscription-empty';
      empty.textContent =
        'Save your everyday routes to keep their alerts together. Tap Add route to get started.';
      list.insertAdjacentElement('afterend', empty);
    }
  } else {
    empty?.remove();
  }
}

function renderList(): void {
  const list = document.getElementById('subscription-list')!;
  const active = document.activeElement as HTMLElement | null;
  const focusedRoute = list.contains(active)
    ? active?.closest<HTMLElement>('.subscription-card')?.dataset.routeId
    : undefined;
  const focusedClass = [
    'card-remove',
    'card-bell',
    'card-updates-link',
    'card-route-link',
    'card-time-toggle',
    'card-popup-summary',
    'card-pause-popups',
    'card-resume-popups'
  ].find((name) => active?.classList.contains(name));
  const expanded = new Set(
    [
      ...list.querySelectorAll<HTMLDetailsElement>('.card-popup-options[open]')
    ].map(
      (detail) =>
        detail.closest<HTMLElement>('[data-route-id]')!.dataset.routeId
    )
  );
  const content = document.querySelector<HTMLElement>('main')!;
  const expandedDates = new Set(
    [
      ...list.querySelectorAll<HTMLButtonElement>(
        '.card-time-toggle[aria-expanded="true"]'
      )
    ].map(
      (button) =>
        button.closest<HTMLElement>('[data-route-id]')!.dataset.routeId
    )
  );
  const scrollTop = content.scrollTop;
  list.innerHTML = '';
  const visible = subscriptions.filter(
    (sub) =>
      alertScope.value === 'all' ||
      isRouteMuted(sub.routeId) === (alertScope.value === 'muted')
  );
  if (savedOrder.value === 'route' || savedOrder.value === 'recent') {
    const time = (id: string) => Date.parse(latestNotifTime.get(id) || '') || 0;
    visible.sort(
      (a, b) =>
        (savedOrder.value === 'recent'
          ? time(b.routeId) - time(a.routeId)
          : 0) ||
        a.routeId.localeCompare(b.routeId, undefined, { numeric: true })
    );
  }
  visible.forEach((sub) => list.appendChild(createCard(sub)));
  list.querySelectorAll<HTMLElement>('.subscription-card').forEach((card) => {
    if (expanded.has(card.dataset.routeId))
      card.querySelector<HTMLDetailsElement>('details')!.open = true;
    if (expandedDates.has(card.dataset.routeId)) {
      card
        .querySelector('.card-time-toggle')
        ?.setAttribute('aria-expanded', 'true');
      const exact = card.querySelector<HTMLElement>('.card-time-exact');
      if (exact) exact.hidden = false;
    }
  });
  document.getElementById('saved-route-options')!.hidden =
    !subscriptions.length;
  updateCount();
  renderEmptyState();
  const status = document.getElementById('subscription-status')!;
  status.textContent =
    subscriptionsState === 'loading'
      ? 'Loading your saved routes…'
      : subscriptionsState === 'error'
        ? 'Your saved routes could not be loaded.'
        : !visible.length && subscriptions.length
          ? 'No saved routes match this alert setting.'
          : '';
  list.setAttribute('aria-busy', String(subscriptionsState === 'loading'));
  document.getElementById('subscriptions-retry')!.hidden =
    subscriptionsState !== 'error';
  if (focusedRoute && focusedClass) {
    const card = Array.from(
      list.querySelectorAll<HTMLElement>('.subscription-card')
    ).find((card) => card.dataset.routeId === focusedRoute);
    const target =
      card?.querySelector<HTMLElement>(`.${focusedClass}:not([hidden])`) ??
      card?.querySelector<HTMLElement>('.card-popup-summary');
    (target ?? alertScope).focus({ preventScroll: true });
  }
  content.scrollTop = scrollTop;
}

function renderUndo(message?: string): void {
  const panel = document.getElementById('subscription-undo')!;
  panel.hidden = !lastRemoval || !currentSession();
  if (!lastRemoval || panel.hidden) return;
  document.getElementById('subscription-undo-label')!.textContent =
    message ??
    `${getRouteDisplay(lastRemoval.subscription.routeId, routeDisplayById).title} removed.`;
  (document.getElementById('undo-remove-btn') as HTMLButtonElement).disabled =
    mutationPending;
}

async function undoRemoval(): Promise<void> {
  const lifecycle = pageVersion;
  const removed = lastRemoval;
  if (!removed || mutationPending || !currentSession(lifecycle)) return;
  if (subscriptions.length >= MAX_SUBSCRIPTIONS_PER_USER) {
    renderUndo('Remove another saved route before undoing.');
    return;
  }
  mutationPending = true;
  updateMutationControls();
  renderUndo('Restoring route…');
  try {
    const result = await apiSubscribe(removed.subscription.routeId);
    if (!currentSession(lifecycle) || lastRemoval !== removed) return;
    if (result.ok)
      subscriptions.push(result.subscription ?? removed.subscription);
    else if (
      result.errorName === 'DuplicateSubscription' ||
      result.error?.includes('already subscribed')
    ) {
      await fetchSubscriptions();
      if (!currentSession(lifecycle) || lastRemoval !== removed) return;
      if (
        !subscriptions.some((s) =>
          routeIdsEqual(s.routeId, removed.subscription.routeId)
        )
      )
        throw new Error('Could not confirm the saved route. Try again.');
    } else
      throw new Error(
        result.error ?? 'Could not restore this route. Try again.'
      );
    document.dispatchEvent(
      new CustomEvent('notifRouteJoin', {
        detail: { routeId: removed.subscription.routeId }
      })
    );
    setRoutePopupPreference(removed.subscription.routeId, removed.preference);
    lastRemoval = null;
    renderList();
    renderUndo();
    const card = [
      ...document.querySelectorAll<HTMLElement>('.subscription-card')
    ].find((c) =>
      routeIdsEqual(c.dataset.routeId!, removed.subscription.routeId)
    );
    card
      ?.querySelector<HTMLElement>('.card-route-link')
      ?.focus({ preventScroll: true });
    showToast('Saved route restored.');
  } catch (error) {
    if (currentSession(lifecycle) && lastRemoval === removed)
      renderUndo(
        error instanceof Error
          ? error.message
          : 'Could not restore this route. Try again.'
      );
  } finally {
    refreshAfterPriorLifecycle(lifecycle);
    if (currentSession(lifecycle)) {
      mutationPending = false;
      updateMutationControls();
      (
        document.getElementById('undo-remove-btn') as HTMLButtonElement
      ).disabled = false;
    }
  }
}

function getFilteredRoutes(query: string): IRouteDisplayMeta[] {
  const lowerQ = query.toLowerCase();
  return allRoutes.filter(
    (route) =>
      (sheetSystem.value === 'all' ||
        routeSystem(route) === sheetSystem.value) &&
      (!hideSaved.checked ||
        !subscriptions.some((sub) => routeIdsEqual(sub.routeId, route.id))) &&
      (route.id.toLowerCase().includes(lowerQ) ||
        route.name.toLowerCase().includes(lowerQ))
  );
}

async function saveRoute(routeId: string): Promise<void> {
  const lifecycle = pageVersion;
  if (!currentSession(lifecycle)) return;
  const { ok, subscription, error } = await apiSubscribe(routeId);
  if (!currentSession(lifecycle)) return;
  if (ok) {
    subscriptions.push(
      subscription ?? { routeId, createdAt: new Date().toISOString() }
    );
    document.dispatchEvent(
      new CustomEvent('notifRouteJoin', { detail: { routeId } })
    );
    setSheetFeedback(
      `${getRouteDisplay(routeId, routeDisplayById).title} saved.`
    );
    return;
  }

  if (error?.includes('already subscribed')) {
    await fetchSubscriptions();
    if (!currentSession(lifecycle)) return;
    setSheetFeedback('This route is already saved.');
    return;
  }

  throw new Error(error ?? 'Could not save this route. Please try again.');
}

function setSheetFeedback(message: string, error = false): void {
  const feedback = document.getElementById('sheet-feedback')!;
  feedback.textContent = message;
  feedback.classList.toggle('is-error', error);
}

/** Update controls in place so saving never resets the list or its focus. */
function updateMutationControls(): void {
  const undo = document.getElementById(
    'undo-remove-btn'
  ) as HTMLButtonElement | null;
  if (undo) undo.disabled = mutationPending || !currentSession();
  document
    .querySelectorAll<HTMLButtonElement>('.card-remove')
    .forEach((button) => {
      button.disabled = mutationPending || !currentSession();
    });
  const atLimit = subscriptions.length >= MAX_SUBSCRIPTIONS_PER_USER;
  document
    .querySelectorAll<HTMLLIElement>('.sheet-result-item')
    .forEach((item) => {
      const routeId = item.dataset.routeId!;
      const saved = subscriptions.some((s) =>
        routeIdsEqual(s.routeId, routeId)
      );
      const pending = mutationPending && pendingRouteId === routeId;
      const button = item.querySelector<HTMLButtonElement>('.result-add-btn')!;
      button.classList.toggle('subscribed', saved);
      button.textContent = pending ? 'Saving…' : saved ? '✓ Saved' : '+ Save';
      // Native disabling blurs the active button in browsers. Keep the saving
      // control in place and use aria-disabled plus the mutation guard.
      button.disabled = mutationPending && !pending;
      // Keep a newly saved control focusable; repeated activation is a no-op.
      button.setAttribute(
        'aria-disabled',
        String(saved || atLimit || mutationPending)
      );
      button.setAttribute('aria-busy', String(pending));
      const title = getRouteDisplay(routeId, routeDisplayById).title;
      button.setAttribute(
        'aria-label',
        saved
          ? `${title} saved`
          : atLimit
            ? `Save ${title}, limit reached`
            : `Save ${title}`
      );
    });
  updateCount();
  updateSheetStatus();
}

function refreshAfterPriorLifecycle(version: number): void {
  if (version === pageVersion || !currentSession()) return;
  void loadSubscriptions();
  document.dispatchEvent(new Event('notifSubscriptionsRefresh'));
}

function currentQuery(): string {
  return (
    document.getElementById('route-search-input') as HTMLInputElement
  ).value.trim();
}

function updateSheetStatus(): void {
  const status = document.getElementById('sheet-status')!;
  const query = currentQuery();
  const count = getFilteredRoutes(query).length;
  status.textContent =
    routesState === 'loading'
      ? 'Loading routes…'
      : routesState === 'error'
        ? 'Routes could not be loaded. Try again.'
        : count === 0
          ? query
            ? `No routes match “${query}”. Try a route number or name.`
            : allRoutes.length
              ? 'No routes match these filters.'
              : 'No routes are available yet. Try again shortly.'
          : subscriptions.length >= MAX_SUBSCRIPTIONS_PER_USER
            ? '10 routes saved. Remove a route from your saved list to add another.'
            : `${count} ${count === 1 ? 'route' : 'routes'} · ${subscriptions.length} of ${MAX_SUBSCRIPTIONS_PER_USER} saved`;
  document.getElementById('routes-retry')!.hidden =
    routesState !== 'error' &&
    !(routesState === 'ready' && allRoutes.length === 0);
  document
    .getElementById('sheet-results')!
    .setAttribute('aria-busy', String(routesState === 'loading'));
}

function renderSheetResults(query: string): void {
  const results = document.getElementById('sheet-results')!;
  const filteredRoutes =
    routesState === 'ready' ? getFilteredRoutes(query) : [];

  results.innerHTML = '';
  filteredRoutes.forEach((route) => {
    const display = getRouteDisplay(route.id, routeDisplayById);
    const li = document.createElement('li');
    li.classList.add('sheet-result-item');
    li.dataset.routeId = route.id;
    li.innerHTML = `
      <div class="result-icon-circle">${busIconSVG}</div>
      <div class="result-info">
        <div class="result-name">${escapeHtml(display.title)}</div>
        <div class="result-destination">${escapeHtml(routeSubtitle(route, display.subtitle))}</div>
      </div>
      <button class="result-add-btn" type="button"></button>
    `;

    const addBtn = li.querySelector<HTMLButtonElement>('.result-add-btn')!;
    addBtn.addEventListener('click', async () => {
      const lifecycle = pageVersion;
      if (
        !currentSession(lifecycle) ||
        mutationPending ||
        subscriptionsState !== 'ready' ||
        subscriptions.some((s) => routeIdsEqual(s.routeId, route.id)) ||
        subscriptions.length >= MAX_SUBSCRIPTIONS_PER_USER
      )
        return;
      mutationPending = true;
      pendingRouteId = route.id;
      setSheetFeedback('');
      updateMutationControls();
      try {
        await saveRoute(route.id);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'Could not save this route. Please try again.';
        if (currentSession(lifecycle)) setSheetFeedback(message, true);
      } finally {
        refreshAfterPriorLifecycle(lifecycle);
        if (currentSession(lifecycle)) {
          mutationPending = false;
          pendingRouteId = null;
          renderList();
          if (
            hideSaved.checked &&
            subscriptions.some((sub) => routeIdsEqual(sub.routeId, route.id))
          ) {
            const restoreFocus = document.activeElement === addBtn;
            renderSheetResults(currentQuery());
            if (restoreFocus)
              document
                .getElementById('route-search-input')
                ?.focus({ preventScroll: true });
          } else updateMutationControls();
        }
      }
    });

    results.appendChild(li);
  });
  updateMutationControls();
}

// ── Bottom sheet ───────────────────────────────────────────────────────────────

function initSheet(): void {
  const addBtn = document.getElementById('add-route-btn')!;
  const overlay = document.getElementById('sheet-overlay')!;
  const sheet = document.getElementById('bottom-sheet')!;
  const input = document.getElementById(
    'route-search-input'
  ) as HTMLInputElement;

  function openSheet(): void {
    overlay.classList.add('is-active');
    sheet.classList.add('is-active');
    sheet.removeAttribute('inert');
    sheetSystem.value = 'all';
    hideSaved.checked = false;
    renderSheetResults('');
    setSheetFeedback('');
    input.focus();
  }

  function closeSheet(): void {
    overlay.classList.remove('is-active');
    sheet.classList.remove('is-active');
    sheet.setAttribute('inert', '');
    input.value = '';
    // Reaching the limit while this dialog is open disables its opener.
    const target = (addBtn as HTMLButtonElement).disabled
      ? document.querySelector<HTMLElement>('.card-route-link')
      : addBtn;
    target?.focus();
  }

  addBtn.addEventListener('click', () => {
    if (subscriptions.length >= MAX_SUBSCRIPTIONS_PER_USER) return;
    openSheet();
  });
  overlay.addEventListener('click', closeSheet);
  document.getElementById('sheet-close')?.addEventListener('click', closeSheet);
  sheet.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSheet();
    } else if (event.key === 'Tab') {
      const focusable = Array.from(
        sheet.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]'
        )
      ).filter((element) => !element.closest('[hidden], [inert]'));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  });
  input.addEventListener('input', () => {
    setSheetFeedback('');
    renderSheetResults(input.value.trim());
  });
  for (const field of [sheetSystem, hideSaved])
    field.addEventListener('change', () => renderSheetResults(currentQuery()));
  for (const field of [alertScope, savedOrder])
    field.addEventListener('change', renderList);
}

// ── Init ───────────────────────────────────────────────────────────────────────

async function loadSubscriptions(): Promise<void> {
  const lifecycle = pageVersion;
  if (!currentSession(lifecycle)) return;
  const retry = document.getElementById('subscriptions-retry')!;
  const restoreFocus = document.activeElement === retry;
  subscriptionsState = 'loading';
  renderList();
  try {
    await fetchSubscriptions();
    if (!currentSession(lifecycle)) return;
    subscriptionsState = 'ready';
  } catch {
    if (!currentSession(lifecycle)) return;
    subscriptionsState = 'error';
  }
  renderList();
  if (
    restoreFocus &&
    (document.activeElement === retry ||
      document.activeElement === document.body)
  ) {
    (subscriptionsState === 'ready'
      ? (document.querySelector<HTMLElement>('.card-route-link') ??
        document.getElementById('add-route-btn'))
      : retry
    )?.focus();
  }
}

async function loadRoutes(): Promise<void> {
  const lifecycle = pageVersion;
  if (!currentSession(lifecycle)) return;
  const retry = document.getElementById('routes-retry')!;
  const restoreFocus = document.activeElement === retry;
  routesState = 'loading';
  renderSheetResults(currentQuery());
  try {
    await fetchRoutes();
    if (!currentSession(lifecycle)) return;
    routesState = 'ready';
  } catch {
    if (!currentSession(lifecycle)) return;
    routesState = 'error';
  }
  renderList();
  renderSheetResults(currentQuery());
  if (
    restoreFocus &&
    (document.activeElement === retry ||
      document.activeElement === document.body)
  ) {
    (routesState === 'ready'
      ? document.getElementById('route-search-input')
      : retry
    )?.focus();
  }
}

/** Saved routes belong to an account; a guest sees what one adds instead. */
function showGuestGate(): void {
  document.getElementById('saved-guest')!.hidden = false;
  for (const selector of ['.page-intro', '.subscription-state', '#add-route-btn'])
    document.querySelector<HTMLElement>(selector)?.setAttribute('hidden', '');
  // A sign-in in another tab brings this account's routes in.
  window.addEventListener('storage', (event) => {
    if ((event.key === 'token' || event.key === null) && getToken())
      window.location.reload();
  });
}

async function init(): Promise<void> {
  const lifecycle = pageVersion;
  if (!getToken()) {
    showGuestGate();
    return;
  }

  initSheet();
  watchPopupPreferences();
  startDateClock();
  document
    .getElementById('undo-remove-btn')!
    .addEventListener('click', () => void undoRemoval());
  document
    .getElementById('subscriptions-retry')!
    .addEventListener('click', () => {
      if (sessionChanged) {
        window.location.reload();
        return;
      }
      void loadSubscriptions();
    });
  document.getElementById('routes-retry')!.addEventListener('click', () => {
    void loadRoutes();
  });
  await Promise.allSettled([
    loadSubscriptions(),
    loadRoutes(),
    fetchRecentNotifications().then(() => {
      if (currentSession(lifecycle)) renderList();
    })
  ]);
}

function refreshDateLabels(): void {
  if (!currentSession() || document.hidden) return;
  document
    .querySelectorAll<HTMLButtonElement>('.card-time-toggle')
    .forEach((button) => {
      const time = document.getElementById(
        button.getAttribute('aria-controls')!
      ) as HTMLTimeElement | null;
      const date = time && describeRiderTime(time.dateTime);
      if (date)
        button.textContent = `${button.dataset.dateLabel} ${date.label}`;
    });
}

function stopDateClock(): void {
  if (dateTimer !== undefined) window.clearInterval(dateTimer);
  dateTimer = undefined;
  dateEvents?.abort();
  dateEvents = undefined;
}

function startDateClock(): void {
  stopDateClock();
  dateEvents = new AbortController();
  document.addEventListener('visibilitychange', refreshDateLabels, {
    signal: dateEvents.signal
  });
  dateTimer = window.setInterval(refreshDateLabels, 60_000);
  refreshDateLabels();
}

function watchPopupPreferences(): void {
  stopPreferenceWatch?.();
  stopPreferenceWatch = subscribeRoutePopupPreferences((reason) => {
    if (suspended) return;
    if (reason === 'session' || !isSameSession(pageToken)) {
      stopDateClock();
      sessionChanged = true;
      pageVersion++;
      lastRemoval = null;
      subscriptions = [];
      allRoutes = [];
      latestNotifTime.clear();
      subscriptionsState = 'error';
      routesState = 'error';
      document.getElementById('sheet-close')?.click();
      renderUndo();
      renderList();
      document.getElementById('subscription-status')!.textContent =
        'Your account changed. Reload saved routes to continue.';
      document.getElementById('subscriptions-retry')!.textContent =
        'Reload saved routes';
      return;
    }
    renderList();
  });
}

window.addEventListener('pagehide', () => {
  stopDateClock();
  suspended = true;
  pageVersion++;
  mutationPending = false;
  pendingRouteId = null;
  const undo = document.getElementById('subscription-undo');
  if (undo) undo.hidden = true;
  stopPreferenceWatch?.();
  stopPreferenceWatch = undefined;
  lastRemoval = null;
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  suspended = false;
  if (!isSameSession(pageToken)) {
    window.location.reload();
    return;
  }
  if (!pageToken) return;
  watchPopupPreferences();
  startDateClock();
  void loadSubscriptions();
  void loadRoutes();
  void fetchRecentNotifications();
});

init();
