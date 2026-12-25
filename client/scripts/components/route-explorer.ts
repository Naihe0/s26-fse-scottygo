import { mapIcon } from '../utils/map-icon';
import type { ILatLng } from '../../../common/map.interface';
import type {
  IRoute,
  IStop,
  IVehicle
} from '../../../common/transit.interface';
import { MapStateManager, type IMapState } from '../state/map-state';
import { transitApiService } from '../services/transit-api.service';
import { routeBadgeColors } from '../utils/route-badge';
import { getDirectionLabel, getRouteTitle } from '../utils/route-display';
import { haversineMeters } from '../../../common/geo';
import { refreshRouteStopActions } from './route-stop-actions';
import { createStopRow, markNearestStop, placeBuses } from './route-stop-list';
import { focusInMenu } from '../utils/map-menu';
import { stopDistanceLabel, stopNumberLabel } from '../utils/stop-label';
import { subscribeRiderShortcuts } from '../utils/rider-shortcuts';
import { minutesLabel } from '../utils/nearby-departures';
import { getVehicleDirection, getVehicleStop } from '../utils/vehicle-stop';

export interface RouteExplorerConfiguration {
  getOrigin: () => ILatLng | null;
  onSelectStop: (stop: IStop) => void;
  /** Completes "Nearest to …": "you", or the name of a place. */
  getOriginLabel?: () => string;
  onSelectRoute?: (routeId: string) => void;
}

interface ExplorerVisit {
  routeId: string;
  direction: string;
  query: string;
  scroll: number;
  stopId: string;
}

/** Closer than about a minute's walk, a distance says nothing. */
const WALK_WORTH_NAMING_M = 40;

/** Great-circle distance is a comparison aid, not a walking-route estimate. */
function distanceMeters(a: ILatLng, stop: IStop): number {
  return haversineMeters(a, { lat: stop.lat, lng: stop.lon });
}

/** A clock time; the date only when it was not today. */
function reportTime(time: number): string {
  const captured = new Date(time);
  const today = captured.toDateString() === new Date().toDateString();
  return captured.toLocaleString([], {
    ...(today ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  });
}

function validStop(stop: IStop): boolean {
  return (
    !!stop &&
    typeof stop.stopId === 'string' &&
    typeof stop.stopName === 'string' &&
    Number.isFinite(stop.lat) &&
    Math.abs(stop.lat) <= 90 &&
    Number.isFinite(stop.lon) &&
    Math.abs(stop.lon) <= 180
  );
}

/** A route's stops in the order its buses reach them, and where the buses are. */
export class RouteExplorer extends HTMLElement {
  private static nextId = 0;
  private readonly panelId = `route-explorer-${++RouteExplorer.nextId}`;
  private readonly stateManager = MapStateManager.getInstance();
  private configuration: RouteExplorerConfiguration = {
    getOrigin: () => this.stateManager.getEffectiveLocation(),
    onSelectStop: () => undefined
  };
  private unsubscribe: (() => void) | null = null;
  private stopShortcuts?: () => void;
  private visits: ExplorerVisit[] = [];
  private navigation?: {
    routeId: string;
    restore?: ExplorerVisit;
    stop?: IStop;
  };
  private restoreAfterLoad?: ExplorerVisit;
  private routeCatalog: IRoute[] | null = null;
  private selectedRoute: string | null = null;
  private direction = '';
  private view: 'stops' | 'buses' = 'stops';
  private directionTabsKey = '';
  private stops: IStop[] = [];
  private request = 0;
  private requestTimer: ReturnType<typeof setTimeout> | null = null;
  private stopRequest: AbortController | null = null;
  private resolveCancelledRequest: (() => void) | null = null;
  private isLoading = false;
  private hasError = false;
  private loaded = false;
  private opener: HTMLElement | null = null;

  configure(configuration: RouteExplorerConfiguration): void {
    this.configuration = configuration;
    if (this.isConnected) this.updateNearestStop();
  }

  connectedCallback(): void {
    this.renderShell();
    this.unsubscribe?.();
    this.unsubscribe = this.stateManager.subscribe((state) =>
      this.updateState(state)
    );
    this.updateState(this.stateManager.getState());
    this.stopShortcuts = subscribeRiderShortcuts(() =>
      refreshRouteStopActions(this)
    );
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.stopShortcuts?.();
    this.stopShortcuts = undefined;
    this.cancelRequest();
    this.close(false);
    this.selectedRoute = null;
  }

  open(): void {
    if (!this.selectedRoute) return;
    const dialog = this.querySelector<HTMLDialogElement>('dialog')!;
    if (dialog.open) return;
    // The route card and the Explore menu both open this; return to either.
    this.opener =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    this.trigger.setAttribute('aria-expanded', 'true');
    this.querySelector<HTMLButtonElement>('[data-close]')!.focus();
    this.renderVehicles(this.stateManager.getState().activeVehicles);
    this.updateNearestStop();
    if (!this.loaded && !this.isLoading) void this.loadStops();
    else if (!this.query) this.scrollToNearestStop();
  }

  close(restoreFocus = true): void {
    const dialog = this.querySelector<HTMLDialogElement>('dialog');
    if (!dialog?.open) return;
    if (dialog.close) dialog.close();
    else dialog.removeAttribute('open');
    this.trigger.setAttribute('aria-expanded', 'false');
    this.cancelRequest();
    this.visits = [];
    this.navigation = undefined;
    this.restoreAfterLoad = undefined;
    this.updateBackAction();
    if (restoreFocus && this.isConnected && !this.hidden)
      focusInMenu(this.opener?.isConnected ? this.opener : this.trigger);
    this.opener = null;
  }

  private get body(): HTMLElement {
    return this.querySelector<HTMLElement>('.route-explorer__body')!;
  }

  private get stopList(): HTMLElement {
    return this.querySelector<HTMLElement>('[data-stops]')!;
  }

  private get query(): string {
    return this.querySelector('input')!.value.trim();
  }

  private get trigger(): HTMLButtonElement {
    return this.querySelector<HTMLButtonElement>('.route-explorer__trigger')!;
  }

  private renderShell(): void {
    this.innerHTML = `
      <button type="button" class="route-explorer__trigger" aria-expanded="false" aria-controls="${this.panelId}">
        ${mapIcon('route')}
        <span class="rider-tools__label">Stops and buses<small data-trigger-route></small></span>
      </button>
      <dialog id="${this.panelId}" class="route-explorer__dialog" aria-labelledby="${this.panelId}-title">
        <header class="route-explorer__header">
          <div><h2 id="${this.panelId}-title"></h2><span data-route-name class="route-explorer__route-name"></span></div>
          <button type="button" data-close aria-label="Close route explorer">×</button>
        </header>
        <div class="route-explorer__views" role="tablist" aria-label="Route details">
          <button type="button" role="tab" data-view="buses" id="${this.panelId}-buses-tab" aria-controls="${this.panelId}-buses-view" aria-selected="false" tabindex="-1">Buses <span data-bus-count></span></button>
        </div>
        <div class="route-explorer__body">
          <div role="tabpanel" id="${this.panelId}-stops-view">
          <button type="button" data-route-back hidden></button>
          <p data-connection-context class="route-explorer__note" hidden></p>
          <div class="route-explorer__searchbar"><label class="route-explorer__field route-explorer__search"><span class="route-explorer__sr-only">Search route stops</span><input type="search" placeholder="Street, stop number or transfer route" aria-label="Search route stops" autocomplete="off" /></label><button type="button" data-clear-stops aria-label="Clear stop search" hidden>Clear</button></div>
          <p data-status role="status"></p>
          <p data-action-status role="status" class="route-explorer__note"></p>
          <button type="button" data-retry hidden>Retry loading stops</button>
          <button type="button" data-refresh-empty hidden>Refresh stops</button>
          <ol data-stops aria-label="Stops"></ol>
          <button type="button" data-overview>Show full route on the map</button>
          </div>
          <div role="tabpanel" id="${this.panelId}-buses-view" aria-labelledby="${this.panelId}-buses-tab" hidden>
            <section class="route-explorer__vehicles" aria-labelledby="${this.panelId}-buses">
              <div class="route-explorer__bus-heading"><h3 id="${this.panelId}-buses">Buses shown on map</h3><button type="button" data-overview data-bus-overview>Show full route</button></div>
              <details data-vehicle-tools><summary>Find a bus</summary>
                <label class="route-explorer__field">Find bus or reported stop<input type="search" data-bus-query placeholder="Bus number, stop ID or name" autocomplete="off"></label>
                <label class="route-explorer__field">Order buses<select data-bus-order><option value="feed">Agency order</option><option value="near">Closest to start</option><option value="recent">Newest GPS first</option></select></label>
                <label class="vehicle-recent"><input type="checkbox" data-recent-gps> Recent GPS only</label>
                <small>Recent means measured within 90 seconds. Distances are straight-line from your starting point. List filters leave map markers in place.</small>
              </details>
              <label class="route-explorer__field" data-bus-filter hidden>Bus direction<select aria-label="Bus direction"><option value="">All directions</option><option value="INBOUND">Inbound</option><option value="OUTBOUND">Outbound</option><option value="OTHER">Other or unreported</option></select></label>
              <p data-bus-results class="route-explorer__note" role="status" hidden></p>
              <ul data-buses></ul><p data-no-buses class="route-explorer__note">No buses shown for the current map filters.</p>
              <button type="button" data-bus-reset hidden>Reset bus list</button>
            </section>
          </div>
        </div>
      </dialog>`;
    const tabList = this.querySelector<HTMLElement>('[role="tablist"]')!;
    tabList.addEventListener('click', (event) => {
      const tab = (event.target as Element).closest<HTMLElement>(
        '[role="tab"]'
      );
      if (tab) this.openTab(tab);
    });
    tabList.addEventListener('keydown', (event) => {
      const tabs = [...tabList.querySelectorAll<HTMLElement>('[role="tab"]')];
      const index = tabs.indexOf(event.target as HTMLElement);
      const keys: Record<string, number> = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1
      };
      const target = tabs[keys[event.key]];
      if (!target) return;
      event.preventDefault();
      this.openTab(target);
      target.focus();
    });
    this.trigger.addEventListener('click', () => this.open());
    this.querySelector('[data-close]')!.addEventListener('click', () =>
      this.close()
    );
    this.querySelector('dialog')!.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
    this.querySelector('dialog')!.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    });
    const showOverview = () => {
      const routeId = this.selectedRoute;
      this.close(false);
      this.dispatchEvent(
        new CustomEvent('routeOverview', {
          detail: { routeId },
          bubbles: true,
          composed: true
        })
      );
    };
    this.querySelectorAll('[data-overview]').forEach((button) =>
      button.addEventListener('click', showOverview)
    );
    const search = () => {
      this.restoreAfterLoad = undefined;
      this.querySelector('[data-action-status]')!.textContent = '';
      this.renderStops();
      if (this.query) this.body.scrollTop = 0;
      else this.scrollToNearestStop();
    };
    this.querySelector('input')!.addEventListener('input', search);
    this.querySelector('[data-clear-stops]')!.addEventListener('click', () => {
      this.querySelector('input')!.value = '';
      search();
      this.querySelector('input')!.focus({ preventScroll: true });
    });
    this.querySelector('[data-route-back]')!.addEventListener('click', () =>
      this.goBack()
    );
    this.querySelector('[data-refresh-empty]')!.addEventListener(
      'click',
      () => {
        if (!this.isLoading) void this.loadStops();
      }
    );
    this.querySelector('[data-bus-filter] select')!.addEventListener(
      'change',
      () => this.renderVehicles(this.stateManager.getState().activeVehicles)
    );
    const updateBuses = () =>
      this.renderVehicles(this.stateManager.getState().activeVehicles);
    this.querySelector('[data-bus-query]')!.addEventListener(
      'input',
      updateBuses
    );
    this.querySelector('[data-bus-order]')!.addEventListener(
      'change',
      updateBuses
    );
    this.querySelector('[data-recent-gps]')!.addEventListener(
      'change',
      updateBuses
    );
    this.querySelector('[data-bus-reset]')!.addEventListener('click', () => {
      this.resetBusTools();
      updateBuses();
      this.querySelector<HTMLElement>('[data-vehicle-tools] summary')!.focus();
    });
    this.querySelector('[data-retry]')!.addEventListener(
      'click',
      () => void this.loadStops()
    );
  }

  private openTab(tab: HTMLElement): void {
    const { direction } = tab.dataset;
    this.view = direction ? 'stops' : 'buses';
    const turned = !!direction && direction !== this.direction;
    if (turned) this.direction = direction;
    this.syncTabs();
    if (turned) {
      this.restoreAfterLoad = undefined;
      void this.loadStops();
    } else if (direction && !this.query) this.scrollToNearestStop();
    else this.body.scrollTop = 0;
  }

  private syncTabs(): void {
    for (const tab of this.querySelectorAll<HTMLElement>('[role="tab"]')) {
      const selected =
        this.view === 'buses'
          ? !tab.dataset.direction
          : tab.dataset.direction === this.direction;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected)
        this.querySelector(
          `#${tab.getAttribute('aria-controls')}`
        )!.setAttribute('aria-labelledby', tab.id);
    }
    for (const view of ['stops', 'buses'])
      this.querySelector<HTMLElement>(`#${this.panelId}-${view}-view`)!.hidden =
        view !== this.view;
  }

  /** One tab per way the route runs, named by where its buses go. */
  private renderDirectionTabs(
    directions: string[],
    route: IRoute | undefined
  ): void {
    const tabList = this.querySelector<HTMLElement>('[role="tablist"]')!;
    const focused = tabList.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.direction
      : undefined;
    tabList
      .querySelectorAll('[data-direction]')
      .forEach((previous) => previous.remove());
    const tabs = directions.map((direction) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.id = `${this.panelId}-${direction.toLowerCase()}-tab`;
      tab.dataset.view = 'stops';
      tab.dataset.direction = direction;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', `${this.panelId}-stops-view`);
      if (directions.length === 1) tab.textContent = 'Stops';
      else {
        const destination = route?.destinations?.[direction];
        const caption = document.createElement('small');
        caption.textContent = destination ? 'Stops to' : 'Stops';
        const name = document.createElement('span');
        name.textContent = destination ?? getDirectionLabel(direction);
        tab.append(caption, ' ', name);
        tab.title = tab.textContent!;
      }
      return tab;
    });
    tabList.prepend(...tabs);
    if (focused) tabs.find((tab) => tab.dataset.direction === focused)?.focus();
    const filter = this.querySelector('[data-bus-filter] select')!;
    for (const option of filter.querySelectorAll('option'))
      if (option.value === 'INBOUND' || option.value === 'OUTBOUND')
        option.textContent = getDirectionLabel(option.value, route);
  }

  private updateState(state: Readonly<IMapState>): void {
    const catalogChanged = this.routeCatalog !== state.availableRoutes;
    this.routeCatalog = state.availableRoutes;
    this.hidden = !state.selectedRouteId;
    const routeChanged = this.selectedRoute !== state.selectedRouteId;
    const navigation =
      routeChanged && this.navigation?.routeId === state.selectedRouteId
        ? this.navigation
        : undefined;
    if (routeChanged) {
      this.querySelector('[data-action-status]')!.textContent = '';
      if (!navigation) this.visits = [];
      this.navigation = undefined;
      this.restoreAfterLoad = navigation?.restore;
      this.cancelRequest();
      this.selectedRoute = state.selectedRouteId;
      this.stops = [];
      this.loaded = false;
      this.hasError = false;
      this.view = 'stops';
      this.querySelector('input')!.value = '';
      const context = this.querySelector<HTMLElement>(
        '[data-connection-context]'
      )!;
      context.hidden = !navigation?.stop;
      context.textContent = navigation?.stop
        ? `Connection at ${navigation.stop.stopName} · ${stopNumberLabel(navigation.stop.stopId)}. Check the listed direction.`
        : '';
      this.querySelector<HTMLElement>('.route-explorer__body')!.scrollTop = 0;
      this.resetBusTools();
      if (!this.selectedRoute) {
        this.close(false);
        return;
      }
    }
    if (!this.selectedRoute) return;
    const route = state.availableRoutes.find(
      (item) => item.id === this.selectedRoute
    );
    const directions = [
      ...new Set(
        route?.directions?.length ? route.directions : ['INBOUND', 'OUTBOUND']
      )
    ];
    const directionTabsKey = JSON.stringify([directions, route?.destinations]);
    const previousDirection = this.direction;
    if (routeChanged || directionTabsKey !== this.directionTabsKey) {
      this.directionTabsKey = directionTabsKey;
      this.direction =
        !routeChanged && directions.includes(this.direction)
          ? this.direction
          : (directions.find(
              (value) =>
                (state.selectedDirections.inbound && value === 'INBOUND') ||
                (state.selectedDirections.outbound && value === 'OUTBOUND')
            ) ?? directions[0]);
      this.renderDirectionTabs(directions, route);
    }
    if (navigation) {
      const restore = navigation.restore;
      if (restore && directions.includes(restore.direction))
        this.direction = restore.direction;
      this.querySelector('input')!.value =
        restore?.query ?? navigation.stop?.stopId ?? '';
    }
    this.syncTabs();
    const colors = routeBadgeColors(route?.color);
    this.stopList.style.setProperty('--route-color', colors.backgroundColor);
    this.stopList.style.setProperty('--route-ink', colors.color);
    this.updateBackAction();
    if (
      this.querySelector('dialog')!.open &&
      (routeChanged || previousDirection !== this.direction)
    )
      void this.loadStops();
    this.querySelector('h2')!.textContent = getRouteTitle(
      this.selectedRoute,
      state.availableRoutes
    );
    this.querySelector('[data-trigger-route]')!.textContent =
      this.querySelector('h2')!.textContent;
    const name = this.querySelector<HTMLElement>('[data-route-name]')!;
    name.textContent =
      route?.name && route.name !== this.querySelector('h2')!.textContent
        ? route.name
        : '';
    name.hidden = !name.textContent;
    if (this.querySelector('dialog')!.open) {
      if (catalogChanged && !this.isLoading) this.renderStops();
      this.renderVehicles(state.activeVehicles);
      this.updateNearestStop();
    }
  }

  private cancelRequest(): void {
    this.request++;
    this.stopRequest?.abort();
    this.stopRequest = null;
    this.resolveCancelledRequest?.();
    this.resolveCancelledRequest = null;
    if (this.requestTimer) clearTimeout(this.requestTimer);
    this.requestTimer = null;
    this.isLoading = false;
  }

  private async loadStops(): Promise<void> {
    if (!this.selectedRoute) return;
    this.cancelRequest();
    const request = this.request;
    const routeId = this.selectedRoute;
    const direction = this.direction;
    this.stopRequest = new AbortController();
    const signal = this.stopRequest.signal;
    this.isLoading = true;
    this.loaded = false;
    this.hasError = false;
    this.stops = [];
    this.renderStops();
    try {
      const timeout = new Promise<null>((resolve) => {
        this.resolveCancelledRequest = () => resolve(null);
        this.requestTimer = setTimeout(() => resolve(null), 15_000);
      });
      const result = await Promise.race([
        transitApiService.getStops(routeId, direction, signal),
        timeout
      ]);
      if (request !== this.request || !this.isConnected) return;
      this.hasError = result === null;
      // The server lists stops in travel order; that order is the answer.
      const seen = new Set<string>();
      this.stops = (result ?? []).filter(
        (stop) =>
          validStop(stop) && !seen.has(stop.stopId) && seen.add(stop.stopId)
      );
      this.loaded = !this.hasError;
    } catch {
      if (request !== this.request || !this.isConnected) return;
      this.hasError = true;
    } finally {
      if (request === this.request && this.isConnected) {
        if (this.requestTimer) clearTimeout(this.requestTimer);
        this.requestTimer = null;
        this.resolveCancelledRequest = null;
        this.stopRequest?.abort();
        this.stopRequest = null;
        this.isLoading = false;
        this.renderStops();
        this.renderVehicles(this.stateManager.getState().activeVehicles);
        const restore = this.restoreAfterLoad;
        if (!restore) {
          if (this.view === 'stops' && !this.query) this.scrollToNearestStop();
        } else if (restore.routeId === this.selectedRoute) {
          this.restoreAfterLoad = undefined;
          const item = [
            ...this.querySelectorAll<HTMLElement>('[data-explorer-stop]')
          ]
            .find((node) => node.dataset.explorerStop === restore.stopId)
            ?.closest('li');
          const details = item?.querySelector<HTMLDetailsElement>(
            '.route-stop-actions'
          );
          if (details) details.open = true;
          item
            ?.querySelector<HTMLElement>('summary')
            ?.focus({ preventScroll: true });
          this.body.scrollTop = restore.scroll;
        }
      }
    }
  }

  private selectStop(stop: IStop): void {
    this.close(false);
    this.configuration.onSelectStop(stop);
  }

  private matchingStops(): IStop[] {
    const query = this.query.toLocaleLowerCase();
    return this.stops.filter((stop) =>
      [stop.stopName, stop.stopId, ...(stop.routes ?? [])].some((text) =>
        text.toLowerCase().includes(query)
      )
    );
  }

  private exploreConnection(routeId: string, stop: IStop): void {
    if (!this.selectedRoute || routeId === this.selectedRoute) return;
    this.visits.push({
      routeId: this.selectedRoute,
      direction: this.direction,
      query: this.querySelector('input')!.value,
      scroll: this.body.scrollTop,
      stopId: stop.stopId
    });
    this.visits = this.visits.slice(-8);
    this.navigation = { routeId, stop };
    if (this.configuration.onSelectRoute)
      this.configuration.onSelectRoute(routeId);
    else this.stateManager.updateFilter('selectedRouteId', routeId);
  }

  private goBack(): void {
    const restore = this.visits.pop();
    if (!restore) return;
    this.navigation = { routeId: restore.routeId, restore };
    if (this.configuration.onSelectRoute)
      this.configuration.onSelectRoute(restore.routeId);
    else this.stateManager.updateFilter('selectedRouteId', restore.routeId);
  }

  private updateBackAction(): void {
    const button = this.querySelector<HTMLButtonElement>('[data-route-back]');
    if (!button) return;
    const previous = this.visits.at(-1);
    button.hidden = !previous;
    button.textContent = previous
      ? 'Back to ' +
        getRouteTitle(
          previous.routeId,
          this.stateManager.getState().availableRoutes
        )
      : '';
  }

  private renderStops(): void {
    const { query } = this;
    this.querySelector<HTMLElement>('[data-clear-stops]')!.hidden = !query;
    const visible = this.matchingStops();
    const count = `${visible.length} ${visible.length === 1 ? 'stop' : 'stops'}`;
    this.querySelector<HTMLElement>('[data-status]')!.textContent = this
      .isLoading
      ? 'Loading stops…'
      : this.hasError
        ? 'Stops could not be loaded. Please retry.'
        : visible.length
          ? count + (query ? '' : ' in travel order')
          : query
            ? 'No stops match your search.'
            : 'No stops available in this direction.';
    this.querySelector<HTMLButtonElement>('[data-retry]')!.hidden =
      !this.hasError;
    this.querySelector<HTMLButtonElement>('[data-refresh-empty]')!.hidden =
      this.isLoading || this.hasError || this.stops.length > 0 || !this.loaded;
    this.querySelector<HTMLElement>('[data-stops] ~ [data-overview]')!.hidden =
      !visible.length;
    const list = this.stopList;
    const openActions = new Set(
      [...list.querySelectorAll<HTMLDetailsElement>('details[open]')].map(
        (details) => details.closest('li')?.dataset.stopId
      )
    );
    const restoreFocus = this.rememberStopFocus();
    list.setAttribute('aria-busy', String(this.isLoading));
    // Matches are not next to each other on the route; do not join them.
    list.toggleAttribute('data-filtered', !!query);
    list.replaceChildren(
      ...visible.map((stop) => {
        const row = createStopRow(stop, {
          routeId: this.selectedRoute!,
          routes: this.stateManager.getState().availableRoutes,
          onSelect: (chosen) => this.selectStop(chosen),
          onExploreRoute: (id, platform) =>
            this.exploreConnection(id, platform),
          announce: (message) => {
            this.querySelector('[data-action-status]')!.textContent = message;
          }
        });
        if (openActions.has(stop.stopId))
          row.querySelector('details')!.open = true;
        return row;
      })
    );
    restoreFocus();
    this.updateNearestStop();
    this.placeBuses(this.stateManager.getState().activeVehicles);
  }

  /** The same control on the same stop, once its row has been rebuilt. */
  private rememberStopFocus(): () => void {
    const active = document.activeElement as HTMLElement | null;
    const stopId =
      active?.closest<HTMLElement>('li[data-stop-id]')?.dataset.stopId;
    if (!active || !stopId) return () => undefined;
    const transfer = active.dataset.exploreTransfer;
    const selector = active.hasAttribute('data-explorer-save')
      ? '[data-explorer-save]'
      : active.hasAttribute('data-explorer-share')
        ? '[data-explorer-share]'
        : transfer
          ? '[data-explore-transfer]'
          : active.tagName === 'SUMMARY'
            ? 'summary'
            : '[data-explorer-stop]';
    return () => {
      const row = [
        ...this.stopList.querySelectorAll<HTMLElement>('[data-stop-id]')
      ].find((item) => item.dataset.stopId === stopId);
      [...(row?.querySelectorAll<HTMLElement>(selector) ?? [])]
        .find((control) => control.dataset.exploreTransfer === transfer)
        ?.focus({ preventScroll: true });
    };
  }

  private updateNearestStop(): void {
    const origin = this.configuration.getOrigin();
    const usable =
      origin &&
      Number.isFinite(origin.lat) &&
      Math.abs(origin.lat) <= 90 &&
      Number.isFinite(origin.lng) &&
      Math.abs(origin.lng) <= 180;
    const nearest = usable
      ? this.matchingStops()
          .map((stop) => ({ stop, meters: distanceMeters(origin, stop) }))
          .sort((a, b) => a.meters - b.meters)[0]
      : undefined;
    const place = this.configuration.getOriginLabel?.() ?? 'your start';
    markNearestStop(
      this.stopList,
      nearest?.stop.stopId,
      nearest
        ? [
            `Nearest to ${place}`,
            nearest.meters >= WALK_WORTH_NAMING_M &&
              stopDistanceLabel(nearest.meters)
          ]
            .filter(Boolean)
            .join(' · ')
        : ''
    );
  }

  /** Start where the rider is; the stops before that are one scroll away. */
  private scrollToNearestStop(): void {
    const { body } = this;
    const row = this.stopList.querySelector('[data-nearest]');
    body.scrollTop = row
      ? body.scrollTop +
        row.getBoundingClientRect().top -
        body.getBoundingClientRect().top -
        body.clientHeight / 3
      : 0;
  }

  /** Only on the whole list, and only for buses going this way. */
  private placeBuses(vehicles: IVehicle[]): void {
    const oneWay =
      this.querySelectorAll('[role="tab"][data-direction]').length === 1;
    placeBuses(
      this.stopList,
      this.body,
      this.query
        ? []
        : vehicles.filter(
            ({ routeId, direction }) =>
              routeId === this.selectedRoute &&
              (direction ? direction === this.direction : oneWay)
          ),
      (vid) => this.selectBus(vid)
    );
  }

  private selectBus(vid: string): void {
    this.close(false);
    this.dispatchEvent(
      new CustomEvent('selectBus', {
        detail: { vid, routeId: this.selectedRoute },
        bubbles: true,
        composed: true
      })
    );
  }

  private resetBusTools(): void {
    this.querySelector<HTMLInputElement>('[data-bus-query]')!.value = '';
    this.querySelector<HTMLSelectElement>('[data-bus-order]')!.value = 'feed';
    this.querySelector<HTMLInputElement>('[data-recent-gps]')!.checked = false;
    this.querySelector<HTMLSelectElement>('[data-bus-filter] select')!.value =
      '';
  }

  private renderVehicles(vehicles: IVehicle[]): void {
    this.placeBuses(vehicles);
    const list = this.querySelector<HTMLElement>('[data-buses]')!;
    const { selectedDirections: directions, availableRoutes } =
      this.stateManager.getState();
    const route = availableRoutes.find(({ id }) => id === this.selectedRoute);
    const focused = list.contains(document.activeElement)
      ? (document.activeElement as HTMLElement)
      : null;
    const onMap = [
      ...new Map(
        vehicles
          .filter(
            (vehicle) =>
              vehicle.routeId === this.selectedRoute &&
              (vehicle.direction === 'INBOUND'
                ? directions.inbound
                : vehicle.direction === 'OUTBOUND'
                  ? directions.outbound
                  : true)
          )
          .map((vehicle) => [vehicle.vid, vehicle])
      ).values()
    ];
    const busDirection = this.querySelector<HTMLSelectElement>(
      '[data-bus-filter] select'
    )!;
    const group = (v: IVehicle) =>
      v.direction === 'INBOUND' || v.direction === 'OUTBOUND'
        ? v.direction
        : 'OTHER';
    this.querySelector<HTMLElement>('[data-bus-filter]')!.hidden =
      !busDirection.value && new Set(onMap.map(group)).size < 2;
    const origin = this.configuration.getOrigin();
    const canRank =
      origin &&
      Number.isFinite(origin.lat) &&
      Number.isFinite(origin.lng) &&
      Math.abs(origin.lat) <= 90 &&
      Math.abs(origin.lng) <= 180;
    const distances = new Map(
      onMap.map((v) => [
        v.vid,
        canRank &&
        Number.isFinite(v.lat) &&
        Number.isFinite(v.lon) &&
        Math.abs(v.lat) <= 90 &&
        Math.abs(v.lon) <= 180
          ? haversineMeters(origin, { lat: v.lat, lng: v.lon })
          : Infinity
      ])
    );
    const query = this.querySelector<HTMLInputElement>('[data-bus-query]')!
      .value.trim()
      .toLowerCase();
    const order = this.querySelector<HTMLSelectElement>('[data-bus-order]')!;
    order.querySelector<HTMLOptionElement>('[value="near"]')!.disabled =
      !canRank;
    if (!canRank && order.value === 'near') order.value = 'feed';
    const freshOnly =
      this.querySelector<HTMLInputElement>('[data-recent-gps]')!.checked;
    const listed = new Map(
      this.stops.map((stop) => [stop.stopId, stop.stopName])
    );
    const stopName = (stopId = '') =>
      listed.get(stopId) ??
      onMap.find(({ nextStop }) => nextStop?.stopId === stopId)?.nextStop
        ?.stopName;
    const now = Date.now();
    const relevant = onMap.filter((v) => {
      const age = now - Date.parse(v.lastUpdate);
      return (
        (!busDirection.value || group(v) === busDirection.value) &&
        (!freshOnly || (v.source === 'live' && age >= 0 && age <= 90000)) &&
        (!query ||
          [
            v.vid,
            getVehicleStop(v)?.stopId,
            stopName(getVehicleStop(v)?.stopId)
          ].some((text) => text?.toLowerCase().includes(query)))
      );
    });
    if (order.value === 'near')
      relevant.sort((a, b) => distances.get(a.vid)! - distances.get(b.vid)!);
    if (order.value === 'recent') {
      const time = (v: IVehicle) => Date.parse(v.lastUpdate) || 0;
      relevant.sort((a, b) => time(b) - time(a));
    }
    const active = Boolean(query || freshOnly || busDirection.value);
    const count = this.querySelector<HTMLElement>('[data-bus-results]')!;
    count.hidden = !active;
    const resultText = `${relevant.length} of ${onMap.length} buses shown`;
    if (count.textContent !== resultText) count.textContent = resultText;
    this.querySelector<HTMLButtonElement>('[data-bus-reset]')!.hidden =
      !active && order.value === 'feed';
    const previous = new Map(
      [...list.querySelectorAll<HTMLLIElement>('li')].map((item) => [
        item.dataset.vid,
        item
      ])
    );
    for (const [index, vehicle] of relevant.entries()) {
      let item = previous.get(vehicle.vid);
      if (!item) {
        item = document.createElement('li');
        item.dataset.vid = vehicle.vid;
        const button = document.createElement('button');
        button.type = 'button';
        const { vid } = vehicle;
        button.addEventListener('click', () => this.selectBus(vid));
        item.appendChild(button);
      }
      const captured = Date.parse(vehicle.lastUpdate);
      const timestamp = Number.isFinite(captured)
        ? `${vehicle.source === 'static' ? 'Cached report' : 'Reported'} ${reportTime(captured)}${now - captured > 90_000 ? ' · delayed' : ''}`
        : 'Report time unavailable';
      const direction =
        getVehicleDirection(vehicle, route) || 'Direction unavailable';
      const status = {
        STOPPED_AT: 'Stopped at a stop',
        INCOMING_AT: 'Approaching a stop',
        IN_TRANSIT_TO: 'Between stops'
      };
      const title = [
        `Bus ${vehicle.vid}`,
        direction,
        vehicle.isDetoured && 'Detour',
        vehicle.currentStatus && status[vehicle.currentStatus]
      ]
        .filter(Boolean)
        .join(' · ');
      const meters = distances.get(vehicle.vid)!;
      const stop = getVehicleStop(vehicle);
      const platform =
        stop &&
        [
          stop.relation,
          stopName(stop.stopId) ?? stopNumberLabel(stop.stopId),
          stop.arrivalTime && minutesLabel(stop.arrivalTime)
        ]
          .filter(Boolean)
          .join(' · ');
      const distance =
        Number.isFinite(meters) &&
        (meters < 1000
          ? Math.round(meters) + ' m'
          : (meters / 1000).toFixed(1) + ' km') + ' from start';
      const lines = [
        platform,
        [distance, timestamp].filter(Boolean).join(' · ')
      ].filter((line): line is string => !!line);
      const button = item.querySelector('button')!;
      if (button.textContent !== title + lines.join('')) {
        const primary = document.createElement('strong');
        primary.textContent = title;
        button.replaceChildren(
          primary,
          ...lines.map((line) => {
            const detail = document.createElement('span');
            detail.textContent = line;
            return detail;
          })
        );
      }
      if (list.children[index] !== item)
        list.insertBefore(item, list.children[index] ?? null);
      previous.delete(vehicle.vid);
    }
    previous.forEach((item) => item.remove());
    if (focused?.isConnected && document.activeElement !== focused)
      focused.focus();
    else if (focused && !focused.isConnected)
      this.querySelector<HTMLButtonElement>('[data-close]')!.focus();
    this.querySelector('[data-bus-count]')!.textContent = `(${onMap.length})`;
    const empty = this.querySelector<HTMLElement>('[data-no-buses]')!;
    empty.hidden = relevant.length > 0;
    empty.textContent =
      query || freshOnly
        ? 'No buses match these list filters.'
        : busDirection.value
          ? 'No buses shown in this direction.'
          : 'No buses shown for the current map filters.';
  }
}

customElements.define('route-explorer', RouteExplorer);
