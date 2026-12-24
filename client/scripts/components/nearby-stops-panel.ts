import { mapIcon } from '../utils/map-icon';
import type { ILatLng } from '../../../common/map.interface';
import type {
  INearbyStop,
  IPrediction,
  IStop
} from '../../../common/transit.interface';
import { walkMinutes } from '../../../common/geo';
import { MapStateManager } from '../state/map-state';
import { transitApiService } from '../services/transit-api.service';
import { getRouteTitle } from '../utils/route-display';
import { CAMPUS_CENTER } from '../utils/campus';
import { focusInMenu } from '../utils/map-menu';
import { upcomingDepartures } from '../utils/nearby-departures';
import { showToast } from '../utils/toast';
import {
  createNearbyStopRow,
  nearbyRouteIds,
  showNearbyDepartures
} from './nearby-stop-row';

export interface NearbyStopsContext {
  getCenter(): ILatLng;
  getOrigin(): { position: ILatLng; label: string } | null;
  onSelectStop(stop: IStop): void | Promise<void>;
}

const ARRIVAL_LIMIT = 5;
const MAX_PREVIEWS = 15;
const ARRIVAL_CONCURRENCY = 3;
const REFRESH_MS = 30_000;

function validPosition(point: ILatLng | undefined): point is ILatLng {
  return (
    !!point &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lng) <= 180
  );
}

/** A list-based discovery path that never changes the rider's GPS or plan. */
export class NearbyStopsPanel extends HTMLElement {
  private context: NearbyStopsContext | null = null;
  private readonly state = MapStateManager.getInstance();
  private unsubscribe: (() => void) | null = null;
  private opened = false;
  private opener: HTMLElement | null = null;
  private origin: ILatLng = CAMPUS_CENTER;
  private originLabel = 'CMU Campus · default area';
  private minutes = 10;
  private routeOnly = false;
  private stops: INearbyStop[] = [];
  private matchingStops: INearbyStop[] = [];
  private previewLimit = ARRIVAL_LIMIT;
  private previews = new Map<string, IPrediction[] | null>();
  private orderByBoarding = false;
  private transfersOnly = false;
  private filterTimer: number | null = null;
  private version = 0;
  private request: AbortController | null = null;
  private arrivalRequest: AbortController | null = null;
  private refreshTimer: number | null = null;
  private loading = false;
  private filterSignature = '';
  private readonly onEscape = (event: KeyboardEvent): void => {
    if (this.opened && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  };
  private readonly onVisibility = (): void => {
    if (document.hidden) {
      this.arrivalRequest?.abort();
      this.arrivalRequest = null;
    } else if (this.opened && !this.loading) {
      void this.refreshArrivals();
    }
  };

  configure(context: NearbyStopsContext): void {
    this.context = context;
  }

  connectedCallback(): void {
    this.innerHTML = `
      <button type="button" class="nearby-stops__launch" aria-expanded="false" aria-controls="nearby-stops-sheet">
        ${mapIcon('near_me')}
        <span class="rider-tools__label">Near me<small>Stops and arrivals within a short walk</small></span>
      </button>
      <dialog id="nearby-stops-sheet" class="nearby-stops__sheet" aria-labelledby="nearby-stops-title">
        <header class="nearby-stops__header"><div><h2 id="nearby-stops-title">Nearby stops</h2><p class="nearby-stops__origin"></p></div><button type="button" data-refresh aria-label="Refresh arrivals">↻</button><button type="button" class="nearby-stops__close" aria-label="Close nearby stops">×</button></header>
        <details class="nearby-stops__settings"><summary>${mapIcon('tune')}<span data-settings-summary></span>${mapIcon('expand_more')}</summary>
        <input type="search" aria-label="Filter nearby stops" placeholder="Street, stop number or route" autocomplete="off">
        <div class="nearby-stops__area-actions"><button type="button" data-action="area">Search this area</button><button type="button" data-action="origin">Use my starting point</button></div>
        <fieldset class="nearby-stops__range"><legend>Walking range estimate</legend><div>${[5, 10, 15].map((minutes) => `<button type="button" data-range="${minutes}" aria-pressed="${minutes === 10}">${minutes} min</button>`).join('')}</div></fieldset>
        <div class="nearby-stops__scope" role="group" aria-label="Routes serving nearby stops" hidden><button type="button" data-scope="all" aria-pressed="true">All routes</button><button type="button" data-scope="route" aria-pressed="false"></button></div>
        <label class="nearby-stops__setting">Order stops<select data-nearby-order><option value="distance">Shortest walk</option><option value="boarding">Soonest after walking</option></select></label>
        <label class="nearby-stops__setting">Connections<select data-nearby-connections><option value="all">All stops</option><option value="transfer">Two or more routes</option></select></label>
        <p class="nearby-stops__note">Walks are straight-line estimates. The PRT and CMU filter on the map applies here too.</p></details>
        <div class="nearby-stops__summary"><p class="nearby-stops__status" role="status" aria-live="polite"></p><span data-checked></span></div>
        <button type="button" class="nearby-stops__retry" hidden>Try again</button>
        <ol class="nearby-stops__list" aria-label="Nearby stops ordered by distance"></ol>
        <button type="button" class="nearby-stops__more" data-preview-more hidden></button>
      </dialog>`;
    this.querySelector('.nearby-stops__launch')?.addEventListener(
      'click',
      () => (this.opened ? this.close() : this.open())
    );
    this.querySelector('.nearby-stops__close')?.addEventListener('click', () =>
      this.close()
    );
    this.querySelector('dialog')?.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
    this.querySelector('[data-action="area"]')?.addEventListener(
      'click',
      () => {
        const center = this.context?.getCenter();
        if (!validPosition(center)) return;
        this.origin = { ...center };
        this.originLabel = 'Current map area';
        void this.loadStops();
      }
    );
    this.querySelector('[data-action="origin"]')?.addEventListener(
      'click',
      () => {
        this.useStartingPoint();
        void this.loadStops();
      }
    );
    this.querySelectorAll<HTMLButtonElement>('[data-range]').forEach(
      (button) => {
        button.addEventListener('click', () => {
          this.minutes = Number(button.dataset.range);
          void this.loadStops();
        });
      }
    );
    this.querySelectorAll<HTMLButtonElement>('[data-scope]').forEach(
      (button) => {
        button.addEventListener('click', () => {
          this.routeOnly = button.dataset.scope === 'route';
          void this.loadStops();
        });
      }
    );
    this.querySelector('.nearby-stops__retry')?.addEventListener(
      'click',
      () => void this.loadStops()
    );
    this.querySelector('[data-refresh]')!.addEventListener(
      'click',
      () => void this.refreshArrivals()
    );
    this.querySelector<HTMLSelectElement>('[data-nearby-order]')!.addEventListener('change', e => {
      this.orderByBoarding = (e.currentTarget as HTMLSelectElement).value === 'boarding';
      this.updateControls();
      this.orderRows();
    });
    this.querySelector<HTMLSelectElement>('[data-nearby-connections]')!.addEventListener('change', e => {
      this.transfersOnly = (e.currentTarget as HTMLSelectElement).value === 'transfer';
      this.updateControls();
      this.changeResults();
      void this.refreshArrivals();
    });
    this.querySelector('[data-preview-more]')!.addEventListener('click', () =>
      this.showMore()
    );
    this.querySelector('input')!.addEventListener('input', () => {
      this.updateControls();
      this.changeResults();
      if (this.filterTimer !== null) window.clearTimeout(this.filterTimer);
      this.filterTimer = window.setTimeout(
        () => void this.refreshArrivals(),
        250
      );
    });
    this.filterSignature = this.currentFilterSignature();
    this.unsubscribe = this.state.subscribe(() => {
      const signature = this.currentFilterSignature();
      if (signature === this.filterSignature) return;
      this.filterSignature = signature;
      if (!this.state.getState().selectedRouteId) this.routeOnly = false;
      if (this.opened) void this.loadStops();
    });
    document.addEventListener('keydown', this.onEscape);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  private changeResults(): void {
    this.arrivalRequest?.abort();
    this.arrivalRequest = null;
    this.previewLimit = ARRIVAL_LIMIT;
    this.previews.clear();
    this.renderStops();
  }

  disconnectedCallback(): void {
    this.close(false);
    this.unsubscribe?.();
    this.unsubscribe = null;
    document.removeEventListener('keydown', this.onEscape);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  /** Focus returns to the opener, or to the Explore menu without one. */
  open(opener: HTMLElement | null = null): void {
    if (this.opened || !this.isConnected) return;
    this.opened = true;
    this.opener = opener;
    this.querySelector('input')!.value = '';
    this.useStartingPoint();
    this.routeOnly = !!this.state.getState().selectedRouteId;
    const sheet = this.querySelector<HTMLDialogElement>(
      '.nearby-stops__sheet'
    )!;
    if (typeof sheet.showModal === 'function') sheet.showModal();
    else sheet.setAttribute('open', '');
    this.querySelector('.nearby-stops__launch')!.setAttribute(
      'aria-expanded',
      'true'
    );
    this.querySelector<HTMLButtonElement>('.nearby-stops__close')!.focus({
      preventScroll: true
    });
    this.refreshTimer = window.setInterval(() => {
      if (!document.hidden && !this.loading) void this.refreshArrivals();
    }, REFRESH_MS);
    void this.loadStops();
  }

  close(restoreFocus = true): void {
    const wasOpen = this.opened;
    this.opened = false;
    this.cancelRequests();
    if (this.refreshTimer !== null) window.clearInterval(this.refreshTimer);
    this.refreshTimer = null;
    const sheet = this.querySelector<HTMLDialogElement>('.nearby-stops__sheet');
    if (sheet?.open) {
      if (typeof sheet.close === 'function') sheet.close();
      else sheet.removeAttribute('open');
    }
    const launch = this.querySelector<HTMLButtonElement>(
      '.nearby-stops__launch'
    );
    launch?.setAttribute('aria-expanded', 'false');
    if (!wasOpen || !restoreFocus) return;
    this.opener?.focus({ preventScroll: true });
    if (!this.opener || document.activeElement !== this.opener)
      focusInMenu(launch);
  }

  private useStartingPoint(): void {
    const origin = this.context?.getOrigin();
    if (origin && validPosition(origin.position)) {
      this.origin = { ...origin.position };
      this.originLabel = origin.label;
    } else {
      this.origin = CAMPUS_CENTER;
      this.originLabel = 'CMU Campus · default area';
    }
  }

  private currentFilterSignature(): string {
    const { selectedSystems, selectedRouteId } = this.state.getState();
    return JSON.stringify([selectedSystems, selectedRouteId]);
  }

  private cancelRequests(): void {
    if (this.filterTimer !== null) window.clearTimeout(this.filterTimer);
    this.filterTimer = null;
    this.version++;
    this.request?.abort();
    this.arrivalRequest?.abort();
    this.request = null;
    this.arrivalRequest = null;
    this.loading = false;
  }

  private updateControls(): void {
    const routeId = this.state.getState().selectedRouteId;
    this.querySelector('.nearby-stops__origin')!.textContent = this.originLabel;
    this.querySelectorAll<HTMLElement>('[data-range]').forEach((button) => {
      button.setAttribute(
        'aria-pressed',
        String(Number(button.dataset.range) === this.minutes)
      );
    });
    this.querySelector('[data-scope="all"]')!.setAttribute(
      'aria-pressed',
      String(!this.routeOnly)
    );
    const selectedRoute = this.querySelector<HTMLButtonElement>(
      '[data-scope="route"]'
    )!;
    // "All routes" is only a choice while the map has one route selected.
    selectedRoute.parentElement!.hidden = !routeId;
    selectedRoute.textContent = routeId ? this.routeTitle(routeId) : '';
    selectedRoute.setAttribute('aria-pressed', String(this.routeOnly));
    const query = this.query;
    this.querySelector('[data-settings-summary]')!.textContent = [
      `${this.minutes} min walk`,
      this.routeOnly && routeId ? this.routeTitle(routeId) : 'All routes',
      this.transfersOnly ? 'Connections' : '',
      this.orderByBoarding ? 'Soonest first' : '',
      query && `“${query}”`
    ]
      .filter(Boolean)
      .join(' · ');
  }

  private get query(): string {
    return this.querySelector('input')!.value.trim();
  }

  private routeTitle(routeId: string): string {
    return getRouteTitle(routeId, this.state.getState().availableRoutes);
  }

  private async loadStops(): Promise<void> {
    if (!this.opened) return;
    this.cancelRequests();
    const version = this.version;
    this.updateControls();
    const list = this.querySelector<HTMLOListElement>('.nearby-stops__list')!;
    const status = this.querySelector<HTMLElement>('.nearby-stops__status')!;
    const retry = this.querySelector<HTMLButtonElement>(
      '.nearby-stops__retry'
    )!;
    list.replaceChildren();
    this.stops = [];
    this.matchingStops = [];
    this.previews.clear();
    this.previewLimit = ARRIVAL_LIMIT;
    this.querySelector<HTMLButtonElement>('[data-preview-more]')!.hidden = true;
    this.querySelector<HTMLButtonElement>('[data-refresh]')!.disabled = true;
    this.querySelector('[data-checked]')!.textContent = '';
    retry.hidden = true;
    const { selectedSystems, selectedRouteId } = this.state.getState();
    if (!selectedSystems.prt && !selectedSystems.cmu) {
      status.textContent =
        'Turn on PRT or CMU in the map filters to find nearby stops.';
      list.setAttribute('aria-busy', 'false');
      return;
    }
    const system =
      selectedSystems.prt && selectedSystems.cmu
        ? undefined
        : selectedSystems.prt
          ? 'PRT'
          : 'CMU';
    const routeId = this.routeOnly ? (selectedRouteId ?? undefined) : undefined;
    const radiusMeters = Math.round((this.minutes * 1000) / 15);
    const request = new AbortController();
    this.request = request;
    this.loading = true;
    status.textContent = 'Finding nearby stops…';
    list.setAttribute('aria-busy', 'true');
    try {
      const data = await transitApiService.getNearbyStops(
        this.origin.lat,
        this.origin.lng,
        system,
        {
          radiusMeters,
          routeId,
          signal: request.signal
        }
      );
      if (!this.opened || version !== this.version) return;
      if (!data || !Array.isArray(data.stops))
        throw new Error('Nearby stops unavailable');
      const seen = new Set<string>();
      this.stops = data.stops
        .filter((item) => {
          if (
            !item?.stop?.stopId ||
            typeof item.stop.stopName !== 'string' ||
            !validPosition({ lat: item.stop.lat, lng: item.stop.lon }) ||
            !Number.isFinite(item.distanceMeters) ||
            item.distanceMeters < 0 ||
            item.distanceMeters > radiusMeters ||
            seen.has(item.stop.stopId)
          )
            return false;
          seen.add(item.stop.stopId);
          return true;
        })
        .sort(
          (a, b) =>
            a.distanceMeters - b.distanceMeters ||
            a.stop.stopName.localeCompare(b.stop.stopName)
        );
      this.renderStops();
      void this.refreshArrivals();
    } catch {
      if (!this.opened || version !== this.version) return;
      status.textContent =
        'Nearby stops could not load. Check your connection and try again.';
      retry.hidden = false;
    } finally {
      if (version === this.version) {
        this.loading = false;
        list.setAttribute('aria-busy', 'false');
        this.request = null;
      }
    }
  }

  private renderStops(): void {
    const query = this.query.toLowerCase();
    this.matchingStops = this.stops.filter((item) => {
      const routes = nearbyRouteIds(item);
      return (
        (!this.transfersOnly || routes.length > 1) &&
        [item.stop.stopId, item.stop.stopName, ...routes].some((value) =>
          value.toLowerCase().includes(query)
        )
      );
    });
    this.querySelector<HTMLButtonElement>('[data-refresh]')!.disabled =
      !this.matchingStops.length;
    this.querySelector('[data-checked]')!.textContent = '';
    // Nothing to read below, so show the settings that can change that.
    if (!this.stops.length) this.querySelector('details')!.open = true;
    this.querySelector('.nearby-stops__status')!.textContent = !this.stops
      .length
      ? `No stops within a ${this.minutes} min walk. Change the walk or routes above.`
      : query || this.transfersOnly
        ? `${this.matchingStops.length} of ${this.stops.length} stops match`
        : `${this.stops.length} ${this.stops.length === 1 ? 'stop' : 'stops'} in range`;
    this.querySelector('.nearby-stops__list')!.replaceChildren(
      ...this.matchingStops.map((item, index) => {
        const row = createNearbyStopRow(item, this.origin, () => {
          this.close(false);
          Promise.resolve()
            .then(() => this.context?.onSelectStop(item.stop))
            .catch(() => showToast('Could not open this stop. Try again.'));
        });
        showNearbyDepartures(
          row,
          item,
          index < MAX_PREVIEWS ? 'Checking arrivals…' : 'Tap for arrivals'
        );
        return row;
      })
    );
    this.updateRows();
    this.orderRows();
  }

  private rowFor(stopId: string): HTMLElement | undefined {
    const list = this.querySelector('.nearby-stops__list')!;
    return (Array.from(list.children) as HTMLElement[]).find(
      (row) => row.dataset.place === stopId
    );
  }

  /** Stops appear with their arrivals; the last batch brings all the others. */
  private updateRows(): void {
    const total = this.matchingStops.length;
    const shown = this.previewLimit < MAX_PREVIEWS ? this.previewLimit : total;
    this.matchingStops.forEach(({ stop }, index) => {
      this.rowFor(stop.stopId)!.hidden = index >= shown;
    });
    const more = this.querySelector<HTMLButtonElement>('[data-preview-more]')!;
    const next = Math.min(ARRIVAL_LIMIT, total - shown);
    more.hidden = next <= 0;
    more.textContent =
      this.previewLimit + ARRIVAL_LIMIT < MAX_PREVIEWS || shown + next === total
        ? `Show ${next} more ${next === 1 ? 'stop' : 'stops'}`
        : `Show all ${total} stops`;
  }

  private showMore(): void {
    const previous = this.previewLimit;
    // A refresh already running only knows the stops that were listed then.
    const restart = this.arrivalRequest !== null;
    this.arrivalRequest?.abort();
    this.arrivalRequest = null;
    this.previewLimit = Math.min(previous + ARRIVAL_LIMIT, MAX_PREVIEWS);
    this.updateRows();
    this.rowFor(this.matchingStops[previous]?.stop.stopId)
      ?.querySelector('button')
      ?.focus({ preventScroll: true });
    void this.refreshArrivals(restart ? 0 : previous);
  }

  private orderRows(): void {
    const list = this.querySelector<HTMLOListElement>('.nearby-stops__list')!;
    list.setAttribute('aria-label', this.orderByBoarding ? 'Nearby stops ordered by earliest reachable preview' : 'Nearby stops ordered by distance');
    const reachableTime = ({ stop, distanceMeters }: INearbyStop): number =>
      upcomingDepartures(
        this.previews.get(stop.stopId) ?? [],
        walkMinutes(distanceMeters)
      ).find(({ warning }) => !warning)?.row.predictedArrivalTime ?? Infinity;
    const desired = this.orderByBoarding
      ? [...this.matchingStops].map(item => ({ item, time: reachableTime(item) }))
          .sort((a,b) => a.time - b.time || a.item.distanceMeters - b.item.distanceMeters)
          .map(value => value.item)
      : this.matchingStops;
    const rows = Array.from(list.children) as HTMLElement[];
    const byId = new Map(rows.map(row => [row.dataset.place, row]));
    const sorted = desired.map(item => byId.get(item.stop.stopId)!);
    if (sorted.every((row, index) => row === rows[index])) return;
    const focus = list.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    list.append(...sorted);
    focus?.focus({preventScroll:true});
  }

  private async refreshArrivals(start = 0): Promise<void> {
    if (
      !this.opened ||
      document.hidden ||
      !this.matchingStops.length ||
      this.arrivalRequest
    )
      return;
    const version = this.version;
    const request = new AbortController();
    this.arrivalRequest = request;
    const candidates = this.matchingStops.slice(start, this.previewLimit);
    const routeId = this.routeOnly
      ? (this.state.getState().selectedRouteId ?? undefined)
      : undefined;
    let cursor = 0;
    const current = () =>
      this.opened && version === this.version && !request.signal.aborted;
    const worker = async () => {
      while (current() && cursor < candidates.length) {
        const candidate = candidates[cursor++];
        const stop = candidate.stop;
        let predictions: IPrediction[] | null;
        try {
          predictions = await transitApiService.getPredictionsResult(
            stop.stopId,
            routeId,
            request.signal
          );
        } catch {
          predictions = null;
        }
        if (!current()) return;
        this.previews.set(stop.stopId, predictions);
        const row = this.rowFor(stop.stopId);
        if (row)
          showNearbyDepartures(
            row,
            candidate,
            predictions ?? 'Arrivals unavailable · tap to retry'
          );
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(ARRIVAL_CONCURRENCY, candidates.length) },
        () => worker()
      )
    );
    if (this.arrivalRequest === request) {
      this.arrivalRequest = null;
      this.orderRows();
      this.querySelector('[data-checked]')!.textContent =
        'Checked ' +
        new Date().toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit'
        });
    }
  }
}

customElements.define('nearby-stops-panel', NearbyStopsPanel);
