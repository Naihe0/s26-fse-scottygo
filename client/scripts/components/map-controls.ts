import { mapIcon, type MapIconName } from '../utils/map-icon';
/**
 * Map Controls Component
 * One button beside search opens the route, system and direction filters and
 * the map's zoom, appearance, sharing and key. Each row shows its current
 * value, the button is marked while a filter narrows the map, and Clear
 * appears only then.
 */

import { MapStateManager, type IMapState } from '../state/map-state';
import { URLSyncManager } from '../state/url-sync';
import { copyViewLink } from '../utils/copy-view-link';
import { MapMenu } from '../utils/map-menu';
import { getRouteTitle } from '../utils/route-display';
import { shareTransitLink } from '../utils/share-transit-link';
import { showToast } from '../utils/toast';
import type { MapKey } from './map-key';
import './map-key';
import { openRideAlerts } from './ride-alerts';

type FilterPart = { label: string; active: boolean };
type FilterSummary = {
  route: FilterPart;
  system: FilterPart;
  direction: FilterPart;
  narrowed: boolean;
};

export function summarizeFilters(state: Readonly<IMapState>): FilterSummary {
  const routeId = state.selectedRouteId;
  const routeTitle = routeId
    ? getRouteTitle(
        routeId,
        state.availableRoutes.map(({ id, name, system }) => ({
          id,
          name,
          system
        }))
      )
    : '';
  const { prt, cmu } = state.selectedSystems;
  const { inbound, outbound } = state.selectedDirections;
  const systemLabel =
    prt && cmu
      ? 'PRT and CMU shuttles'
      : prt
        ? 'PRT only'
        : cmu
          ? 'CMU shuttles only'
          : 'no transit system';
  const directionLabel =
    inbound && outbound
      ? 'both directions'
      : inbound
        ? 'inbound only'
        : outbound
          ? 'outbound only'
          : 'no direction';
  const route = {
    label: routeId ? routeTitle : 'all routes',
    active: Boolean(routeId)
  };
  const system = { label: systemLabel, active: !(prt && !cmu) };
  const direction = { label: directionLabel, active: !(inbound && outbound) };
  return {
    route,
    system,
    direction,
    narrowed:
      route.active ||
      system.active ||
      direction.active ||
      Boolean(state.selectedDate || state.selectedTime)
  };
}

const sentenceCase = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1);

const filterRow = (
  id: string,
  key: string,
  iconName: MapIconName,
  name: string
): string => `
  <button type="button" class="map-menu__row" id="${id}">
    ${mapIcon(iconName)}
    <span class="map-menu__name" aria-hidden="true">${name}</span>
    <span class="map-menu__value" data-filter-value="${key}" aria-hidden="true"></span>
    ${mapIcon('chevron_right', 'map-menu__chevron')}
  </button>`;

export class MapControls extends HTMLElement {
  private unsubscribe: (() => void) | null = null;
  private clearRequestedAt = 0;
  private menu: MapMenu | null = null;

  connectedCallback(): void {
    this.renderControls();
    this.menu = new MapMenu(
      this.querySelector<HTMLButtonElement>('#map-menu-btn')!,
      this.querySelector<HTMLElement>('#map-menu')!,
      () => this.querySelector<MapKey>('map-key')?.close(false)
    );
    this.menu.connect();
    this.bindControlEvents();
    const state = MapStateManager.getInstance();
    this.unsubscribe?.();
    this.unsubscribe = state.subscribe((next) => this.syncFilterState(next));
    this.syncFilterState(state.getState());
  }

  disconnectedCallback(): void {
    this.menu?.disconnect();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  closeMenu(): void {
    this.menu?.close();
  }

  private renderControls(): void {
    const canShare = typeof navigator.share === 'function';
    const shareLabel = canShare ? 'Share map view' : 'Copy view link';
    this.innerHTML = `
      <button type="button" class="map-menu__toggle" id="map-menu-btn" title="Filters and map options" aria-label="Filters and map options">
        ${mapIcon('tune')}
      </button>
      <section class="map-menu" id="map-menu" aria-label="Filters and map options">
        <h2 class="map-menu__heading">Show on map</h2>
        ${filterRow('route-filter-btn', 'route', 'directions_bus', 'Route')}
        ${filterRow('system-filter-btn', 'system', 'commute', 'System')}
        ${filterRow('direction-filter-btn', 'direction', 'sync_alt', 'Direction')}
        <button type="button" class="map-menu__row map-menu__clear" id="clear-filters-btn" hidden>
          ${mapIcon('filter_alt_off')}
          <span class="map-menu__name">Clear all filters</span>
        </button>
        <h2 class="map-menu__heading">Map</h2>
        <div class="map-menu__zoom" role="group" aria-label="Zoom">
          ${mapIcon('zoom_in')}
          <span class="map-menu__name" aria-hidden="true">Zoom</span>
          <button type="button" data-zoom="zoomOut" aria-label="Zoom out">${mapIcon('remove')}</button>
          <button type="button" data-zoom="zoomIn" aria-label="Zoom in">${mapIcon('add')}</button>
        </div>
        <button type="button" class="map-menu__row" id="layers-btn" aria-label="Map appearance" aria-haspopup="dialog" aria-expanded="false" disabled>
          ${mapIcon('layers')}
          <span class="map-menu__name" aria-hidden="true">Map appearance</span>
        </button>
        <button type="button" class="map-menu__row" id="ride-alerts-btn" aria-haspopup="dialog">
          ${mapIcon('notifications_none')}
          <span class="map-menu__name">Lock screen alerts</span>
        </button>
        <button type="button" class="map-menu__row" id="copy-view-link-btn" aria-label="${shareLabel}">
          ${mapIcon(canShare ? 'ios_share' : 'link')}
          <span class="map-menu__name" aria-hidden="true">${shareLabel}</span>
        </button>
        <map-key></map-key>
      </section>
      <span class="view-link-status" role="status" aria-live="polite"></span>
    `;
  }

  /** Read the committed filters, never a panel's unsaved draft. */
  private syncFilterState(state: Readonly<IMapState>): void {
    const summary = summarizeFilters(state);
    const parts = [
      ['route', 'Route filter', summary.route],
      ['system', 'Transit system filter', summary.system],
      ['direction', 'Direction filter', summary.direction]
    ] as const;
    for (const [key, name, part] of parts) {
      const value = this.querySelector<HTMLElement>(
        `[data-filter-value="${key}"]`
      );
      const button = value?.closest('button');
      if (!value || !button) continue;
      value.textContent = sentenceCase(part.label);
      button.setAttribute('aria-label', `${name}: ${part.label}`);
      button.classList.toggle('is-filtered', part.active);
    }
    this.syncToggle(
      summary.narrowed,
      parts.filter(([, , part]) => part.active).map(([, , part]) => part.label)
    );
    this.syncClear(summary.narrowed);
  }

  private syncToggle(narrowed: boolean, active: string[]): void {
    const toggle = this.querySelector<HTMLButtonElement>('#map-menu-btn');
    toggle?.classList.toggle('is-filtered', narrowed);
    toggle?.setAttribute(
      'aria-label',
      ['Filters and map options', active.join(', ')].filter(Boolean).join(': ')
    );
  }

  private syncClear(narrowed: boolean): void {
    const clear = this.querySelector<HTMLButtonElement>('#clear-filters-btn');
    if (!clear) return;
    // Move focus before hiding the row so keyboard riders keep their place.
    if (!narrowed && document.activeElement === clear)
      this.querySelector<HTMLButtonElement>('#route-filter-btn')?.focus();
    clear.hidden = !narrowed;
    if (!narrowed && Date.now() - this.clearRequestedAt < 3000) {
      this.clearRequestedAt = 0;
      showToast('Filters cleared. Showing all PRT routes.');
    }
  }

  private bindControlEvents(): void {
    // Close first so a panel hands focus back to the button beside search.
    const launch = (selector: string, eventName: string): void =>
      this.querySelector(selector)?.addEventListener('click', () => {
        this.menu?.close(true);
        this.emit(eventName);
      });
    launch('#route-filter-btn', 'filterRoute');
    launch('#system-filter-btn', 'filterSystem');
    launch('#direction-filter-btn', 'filterDirection');
    launch('#layers-btn', 'toggleLayers');
    this.querySelector('#ride-alerts-btn')!.addEventListener('click', () => {
      this.menu?.close(true);
      openRideAlerts();
    });
    this.querySelector('#clear-filters-btn')?.addEventListener('click', () => {
      this.clearRequestedAt = Date.now();
    });
    launch('#clear-filters-btn', 'clearFilters');
    this.querySelectorAll<HTMLElement>('[data-zoom]').forEach((button) =>
      button.addEventListener('click', () => this.emit(button.dataset.zoom!))
    );
    const copyBtn = this.querySelector<HTMLButtonElement>(
      '#copy-view-link-btn'
    )!;
    copyBtn.addEventListener('click', () => {
      const url = URLSyncManager.getInstance().getViewLink(
        MapStateManager.getInstance().getState()
      );
      void shareTransitLink(url, 'ScottyGo map', copyBtn, () =>
        copyViewLink(url, copyBtn, (message) => {
          this.querySelector('.view-link-status')!.textContent = message;
          showToast(message);
        })
      );
    });
  }

  private emit(eventName: string): void {
    this.dispatchEvent(new CustomEvent(eventName, { bubbles: true }));
  }
}

customElements.define('map-controls', MapControls);
