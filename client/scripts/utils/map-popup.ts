import { mapIcon, type MapIconName } from './map-icon';
/**
 * Shared map-popup utilities — unified minimize / restore / dismiss lifecycle.
 *
 * Each popup type ('route' | 'stop' | 'bus') maintains its own cache slot so
 * multiple minimized chips can coexist in the map dock simultaneously.
 * Only one full popup is visible at a time; opening a new type auto-minimizes
 * the current one rather than dismissing it. The open card's height is
 * published as --map-card-space so the dock and the map buttons sit above it.
 */

import { escapeHtml } from './html';
import { routeBadgeStyle } from './route-badge';

export type PopupType = 'route' | 'stop' | 'bus';

/** The single id used for every map overlay popup. */
export const MAP_POPUP_ID = 'map-popup';

interface SlotState {
  /** Null for a chip whose card has not been opened yet. */
  html: string | null;
  scrollTop: number;
  onRestore: (() => void) | null;
  label: string;
  badgeText?: string;
  badgeColor?: string;
}

// Per-type cached state (used for tabs and restore)
const slotCache = new Map<PopupType, SlotState>();

// Which type's full popup is currently shown
let activeType: PopupType | null = null;

// Minimize params for the currently active popup (for auto-minimize)
let activeParams: Omit<SlotState, 'html' | 'scrollTop'> | null = null;

// Follows the open card while its content loads, expands or wraps
let cardObserver: ResizeObserver | null = null;

/** Told whenever a card opens, closes or changes its height. */
const announceCard = () =>
  document.dispatchEvent(new CustomEvent('mapCardChanged'));

/**
 * Reserve the open card's height for the controls that sit above it. The walk
 * to a stop has a card of its own.
 */
export function trackCardSpace(): void {
  cardObserver?.disconnect();
  cardObserver = null;
  const container = document.querySelector<HTMLElement>('.map-container');
  const card =
    document.getElementById(MAP_POPUP_ID) ??
    document.getElementById('directions-panel');
  if (!container) return;
  if (!card) {
    container.style.removeProperty('--map-card-space');
    announceCard();
    return;
  }
  const title = card.querySelector<HTMLElement>('#map-stop-name');
  const toggle = card.querySelector<HTMLButtonElement>('.map-popup__name-toggle');
  // Minimized cards restore from markup. Rebind once on every restore and
  // reuse the existing resize observer for wrapping and font changes.
  if (toggle) {
    toggle.onclick = () => {
      const expand = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(expand));
      toggle.setAttribute('aria-label', expand ? 'Collapse stop name' : 'Show full stop name');
      if (expand) card.scrollTop = 0;
      measure();
    };
  }
  const measure = (): void => {
    // A closed card reports zero; its removal already cleared the space.
    if (!card.isConnected) return;
    if (title && toggle && toggle.getAttribute('aria-expanded') !== 'true') {
      // The button takes room from the name, so measure without it. A focused
      // one stays: hiding it would lose the keyboard's place.
      if (document.activeElement !== toggle) toggle.hidden = true;
      toggle.hidden = title.scrollHeight <= title.clientHeight + 1;
    }
    container.style.setProperty(
      '--map-card-space',
      `${card.offsetHeight + 8}px`
    );
    announceCard();
  };
  measure();
  if (typeof ResizeObserver !== 'function') return;
  cardObserver = new ResizeObserver(measure);
  cardObserver.observe(card);
  if (title) cardObserver.observe(title);
}

// ── Popup Shell ─────────────────────────────────────────────────────

/**
 * Create a bare popup shell with a header row.
 * Returns { popup, subheader } ready to be populated by the caller.
 *
 * @param iconModifier  BEM modifier for the icon span, e.g. 'stop' or 'bus'
 * @param iconName      Map icon name, e.g. 'place' or 'directions_bus'
 * @param titleText     Text for the bold title element
 * @param minimizeTitle Optional title attribute on the minimize button
 */
export function createMapPopup(
  iconModifier: PopupType,
  iconName: MapIconName,
  titleText: string,
  minimizeTitle?: string
): { popup: HTMLDivElement; subheader: HTMLDivElement } {
  const popup = document.createElement('div');
  popup.id = MAP_POPUP_ID;
  popup.className = 'map-popup';

  const header = document.createElement('div');
  header.className = 'map-popup__header';
  const titleAttr = minimizeTitle ? ` title="${minimizeTitle}"` : '';
  const title = iconModifier === 'stop'
    ? `<div class="map-popup__stop-name">
         <strong class="map-popup__title" id="map-stop-name">${escapeHtml(titleText)}</strong>
         <button type="button" class="map-popup__name-toggle" hidden
           aria-label="Show full stop name" aria-controls="map-stop-name"
           aria-expanded="false">${mapIcon('expand_more')}<span>Collapse</span></button>
       </div>`
    : `<strong class="map-popup__title">${escapeHtml(titleText)}</strong>`;
  header.innerHTML = `
    ${mapIcon(iconName, `map-popup__icon map-popup__icon--${iconModifier}`)}
    ${title}
    <button type="button" class="map-popup__minimize" aria-label="Minimize"${titleAttr}>&ndash;</button>
    <button type="button" class="map-popup__close" aria-label="Close">&times;</button>
  `;
  popup.appendChild(header);

  const subheader = document.createElement('div');
  subheader.className = 'map-popup__subheader';
  popup.appendChild(subheader);

  return { popup, subheader };
}

// ── Active Popup Registration ────────────────────────────────────────

/**
 * Register the currently-shown popup so the utility knows how to
 * auto-minimize it if a different popup type is opened.
 * Call this after showing the popup and binding its minimize button.
 */
export function registerActivePopup(
  type: PopupType,
  label: string,
  onRestore: () => void,
  badgeText?: string,
  badgeColor?: string
): void {
  activeType = type;
  activeParams = { label, onRestore, badgeText, badgeColor };
  trackCardSpace();
}

/** Whether a selection of this type is open or waiting as a chip. */
export function hasPopup(type: PopupType): boolean {
  return isOpen(type) || slotCache.has(type);
}

/** Walking directions remove the card itself, so check that it is on screen. */
function isOpen(type: PopupType): boolean {
  return activeType === type && !!document.getElementById(MAP_POPUP_ID);
}

/**
 * Keep a selection reachable as a chip before its card has been opened, for
 * example a route chosen by link. Choosing the chip calls `onOpen`.
 */
export function dockPopup(
  type: PopupType,
  label: string,
  onOpen: () => void,
  badgeText?: string,
  badgeColor?: string
): void {
  if (isOpen(type)) return;
  // A minimized card keeps its content; only its chip wording may be newer.
  const cached = slotCache.get(type);
  slotCache.set(type, {
    html: cached?.html ?? null,
    scrollTop: cached?.scrollTop ?? 0,
    onRestore: cached?.html ? cached.onRestore : onOpen,
    label,
    badgeText,
    badgeColor
  });
  removeTabForType(type);
  _createTab(type, label, badgeText, badgeColor);
}

/**
 * Call at the start of each popup-show function instead of dismissPopup().
 * - Same type: dismisses existing popup/tab for that type (clean replacement).
 * - Different type: auto-minimizes the active popup to a tab, leaving it
 *   accessible while the new popup opens.
 */
export function prepareForNewPopup(incomingType: PopupType): void {
  // The new card replaces any older chip of its own type.
  removeTabForType(incomingType);
  slotCache.delete(incomingType);
  if (!activeType) return;

  if (
    activeType !== incomingType &&
    activeParams &&
    document.getElementById(MAP_POPUP_ID)
  ) {
    // Different type: auto-minimize current popup so its tab is preserved
    _minimizeActive(activeType, activeParams);
  } else {
    closeMapPopup();
  }
  activeType = null;
  activeParams = null;
}

/** Internal: minimize the active popup to a tab without changing activeType/Params. */
function _minimizeActive(
  type: PopupType,
  params: Omit<SlotState, 'html' | 'scrollTop'>
): void {
  cachePopupState(type, params);

  closeMapPopup();
  _createTab(type, params.label, params.badgeText, params.badgeColor);
}

// ── Minimize → Docked Tab ───────────────────────────────────────────

/**
 * Minimize the current popup into a small docked tab at the bottom.
 *
 * @param type       Popup type owning this tab slot
 * @param label      Short text summarising the popup (e.g. stop name)
 * @param onRestore  Callback invoked when the user clicks the tab to restore
 * @param badgeText  Optional badge text (route id)
 * @param badgeColor Optional badge background colour (route colour)
 */
export function minimizePopup(
  type: PopupType,
  label: string,
  onRestore: () => void,
  badgeText?: string,
  badgeColor?: string
): void {
  cachePopupState(type, {
    onRestore,
    label,
    badgeText,
    badgeColor
  });

  closeMapPopup();
  removeTabForType(type);
  _createTab(type, label, badgeText, badgeColor);

  if (activeType === type) {
    activeType = null;
    activeParams = null;
  }
}

const TAB_ORDER: PopupType[] = ['route', 'stop', 'bus'];
const TAB_ICONS: Record<PopupType, MapIconName> = {
  route: 'route',
  stop: 'place',
  bus: 'directions_bus'
};

function cachePopupState(
  type: PopupType,
  params: Omit<SlotState, 'html' | 'scrollTop'>
): void {
  const popup = document.getElementById(MAP_POPUP_ID);
  const scrollTop = popup?.querySelector('.map-popup__list')?.scrollTop ?? 0;
  const html = popup?.innerHTML ?? '';

  slotCache.set(type, {
    html,
    scrollTop,
    onRestore: params.onRestore,
    label: params.label,
    badgeText: params.badgeText,
    badgeColor: params.badgeColor
  });
}

function _createTab(
  type: PopupType,
  label: string,
  badgeText?: string,
  badgeColor?: string
): void {
  const container = getOrCreateTabContainer();
  if (!container) return;

  const tab = document.createElement('div');
  tab.className = 'map-popup-tab';
  tab.dataset.type = type;
  tab.setAttribute('role', 'button');
  tab.tabIndex = 0;
  tab.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      tab.click();
    }
  });

  // A route shows its own number; a stop or bus shows what kind it is.
  const style = badgeColor ? ` style="${routeBadgeStyle(badgeColor)}"` : '';
  const marker = badgeText
    ? `<span class="map-popup-tab__badge"${style}>${escapeHtml(badgeText)}</span>`
    : `${mapIcon(TAB_ICONS[type], 'map-popup-tab__icon')}`;
  tab.innerHTML = `${marker}<span class="map-popup-tab__label">${escapeHtml(label)}</span>`;
  tab.setAttribute(
    'aria-label',
    `Show ${badgeText ? `${badgeText} ` : ''}${label}`
  );

  tab.addEventListener('click', () => {
    restorePopup(type);
  });

  // Insert in stable order (route → stop → bus) rather than appending
  const typeRank = TAB_ORDER.indexOf(type);
  const after = Array.from(container.children).find((el) => {
    const rank = TAB_ORDER.indexOf(
      (el as HTMLElement).dataset.type as PopupType
    );
    return rank > typeRank;
  });
  if (after) {
    container.insertBefore(tab, after);
  } else {
    container.appendChild(tab);
  }
}

// ── Restore from Tab ────────────────────────────────────────────────

/**
 * Restore a minimized popup from its docked tab.
 * If a different popup type is currently shown, it is auto-minimized first.
 */
export function restorePopup(type: PopupType): void {
  // Auto-minimize the currently active popup if it's a different type
  if (activeType && activeType !== type && activeParams) {
    _minimizeActive(activeType, activeParams);
    activeType = null;
    activeParams = null;
  } else if (activeType && activeType !== type) {
    closeMapPopup();
    activeType = null;
    activeParams = null;
  }

  removeTabForType(type);

  const cached = slotCache.get(type);
  if (!cached) return;
  if (cached.html === null) {
    slotCache.delete(type);
    cached.onRestore?.();
    return;
  }

  const container = document.querySelector('.map-container');
  if (!container) return;

  const popup = document.createElement('div');
  popup.id = MAP_POPUP_ID;
  popup.className = 'map-popup';
  popup.innerHTML = cached.html;
  container.appendChild(popup);

  const scrollableList = popup.querySelector('.map-popup__list');
  if (scrollableList) {
    scrollableList.scrollTop = cached.scrollTop;
  }

  if (cached.onRestore) {
    cached.onRestore();
  }

  slotCache.delete(type);
  activeType = type;
  activeParams = {
    label: cached.label,
    onRestore: cached.onRestore ?? undefined,
    badgeText: cached.badgeText,
    badgeColor: cached.badgeColor
  } as Omit<SlotState, 'html' | 'scrollTop'>;
  trackCardSpace();
}

// ── Close / Dismiss ─────────────────────────────────────────────────

/**
 * Remove the currently-visible map popup, if any.
 */
export function closeMapPopup(): void {
  const existing = document.getElementById(MAP_POPUP_ID);
  if (existing) existing.remove();
  trackCardSpace();
}

/**
 * Fully dismiss a specific popup type (popup + tab + cached state).
 * Called with no argument to dismiss everything (navigation, route reset).
 */
export function dismissPopup(type?: PopupType): void {
  if (type) {
    if (activeType === type) {
      closeMapPopup();
      activeType = null;
      activeParams = null;
    }
    removeTabForType(type);
    slotCache.delete(type);
  } else {
    // Dismiss all
    closeMapPopup();
    removeAllTabs();
    slotCache.clear();
    activeType = null;
    activeParams = null;
  }
}

// ── Helpers ─────────────────────────────────────────────────────────

function removeTabForType(type: PopupType): void {
  const container = document.getElementById('map-popup-tabs');
  if (!container) return;
  const tab = container.querySelector<HTMLElement>(
    `.map-popup-tab[data-type="${type}"]`
  );
  if (tab) tab.remove();
  // Remove container if now empty
  if (!container.hasChildNodes()) container.remove();
}

function removeAllTabs(): void {
  const container = document.getElementById('map-popup-tabs');
  if (container) container.remove();
}

function getOrCreateTabContainer(): HTMLElement | null {
  const existing = document.getElementById('map-popup-tabs');
  if (existing) return existing;

  const dock =
    document.querySelector('.map-dock') ??
    document.querySelector('.map-container');
  if (!dock) return null;

  const container = document.createElement('div');
  container.id = 'map-popup-tabs';
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', 'Open selections');
  dock.appendChild(container);
  return container;
}
