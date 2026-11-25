import type { ILatLng } from '../../../common/map.interface';
import type {
  INearbyStop,
  IPrediction,
  IStop
} from '../../../common/transit.interface';
import { MapStateManager } from '../state/map-state';
import { transitApiService } from '../services/transit-api.service';
import { getRouteTitle } from '../utils/route-display';
import { focusInMenu } from '../utils/map-menu';
import { showToast } from '../utils/toast';
import { nearbyBearing, nearbySaveButton } from './nearby-stop-actions';

export interface NearbyStopsContext {
  getCenter(): ILatLng;
  getOrigin(): { position: ILatLng; label: string } | null;
  onSelectStop(stop: IStop): void | Promise<void>;
}

const CAMPUS = { lat: 40.4433, lng: -79.9436 };
const ARRIVAL_LIMIT = 5;
const MAX_PREVIEWS = 15;
const ARRIVAL_CONCURRENCY = 3;
const REFRESH_MS = 30_000;

function walkMinutes(distanceMeters: number): number {
  return Math.ceil((distanceMeters * 15) / 1000);
}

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
  private origin = CAMPUS;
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
        <span class="material-icons-outlined" aria-hidden="true">near_me</span>
        <span class="rider-tools__label">Near me<small>Stops and arrivals within a short walk</small></span>
      </button>
      <dialog id="nearby-stops-sheet" class="nearby-stops__sheet" aria-labelledby="nearby-stops-title">
        <header class="nearby-stops__header"><div><p class="nearby-stops__eyebrow">EXPLORE</p><h2 id="nearby-stops-title">Nearby stops</h2></div><button type="button" class="nearby-stops__close" aria-label="Close nearby stops">×</button></header>
        <details class="nearby-stops__settings"><summary>Search settings <span class="nearby-stops__origin"></span><span data-settings-summary></span></summary>
        <div class="nearby-stops__area-actions"><button type="button" data-action="area">Search this area</button><button type="button" data-action="origin">Use my starting point</button></div>
        <fieldset class="nearby-stops__range"><legend>Walking range estimate</legend><div>${[5, 10, 15].map((minutes) => `<button type="button" data-range="${minutes}" aria-pressed="${minutes === 10}">${minutes} min</button>`).join('')}</div></fieldset>
        <div class="nearby-stops__scope" role="group" aria-label="Routes serving nearby stops"><button type="button" data-scope="all" aria-pressed="true">All routes</button><button type="button" data-scope="route" aria-pressed="false" hidden></button></div>
        <label class="nearby-stops__setting">Order stops<select data-nearby-order><option value="distance">Shortest walk</option><option value="boarding">Soonest after walking</option></select></label>
        <label class="nearby-stops__setting">Connections<select data-nearby-connections><option value="all">All stops</option><option value="transfer">Two or more routes</option></select></label>
        <p class="nearby-stops__note">Distances are straight-line estimates. Map transit systems apply.</p></details>
        <div class="nearby-stops__tools" hidden><input type="search" aria-label="Filter nearby stops" placeholder="Street, stop number or route" autocomplete="off"><button type="button" data-refresh>Refresh arrivals</button></div>
        <p class="nearby-stops__status" role="status" aria-live="polite"></p>
        <button type="button" class="nearby-stops__retry" hidden>Try again</button>
        <div class="nearby-stops__comparison" hidden><span data-preview-summary></span> <span data-checked></span></div>
        <button type="button" class="nearby-stops__more" data-preview-more hidden></button>
        <ol class="nearby-stops__list" aria-label="Nearby stops ordered by distance"></ol>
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
      this.updatePreviewControls();
      this.orderRows();
    });
    this.querySelector<HTMLSelectElement>('[data-nearby-connections]')!.addEventListener('change', e => {
      this.transfersOnly = (e.currentTarget as HTMLSelectElement).value === 'transfer';
      this.updateControls();
      this.changeResults();
      void this.refreshArrivals();
    });
    this.querySelector('[data-preview-more]')!.addEventListener('click', () => {
      if (this.arrivalRequest) return;
      const previous = this.previewLimit;
      this.previewLimit = Math.min(this.previewLimit + ARRIVAL_LIMIT, MAX_PREVIEWS);
      this.updatePreviewControls();
      void this.refreshArrivals(previous);
    });
    this.querySelector('input')!.addEventListener('input', () => {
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

  open(): void {
    if (this.opened || !this.isConnected) return;
    this.opened = true;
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
    if (wasOpen && restoreFocus) focusInMenu(launch);
  }

  private useStartingPoint(): void {
    const origin = this.context?.getOrigin();
    if (origin && validPosition(origin.position)) {
      this.origin = { ...origin.position };
      this.originLabel = origin.label;
    } else {
      this.origin = { ...CAMPUS };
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
    selectedRoute.hidden = !routeId;
    selectedRoute.textContent = routeId ? this.routeTitle(routeId) : '';
    selectedRoute.setAttribute('aria-pressed', String(this.routeOnly));
    this.querySelector('[data-settings-summary]')!.textContent =
      ' · ' +
      this.minutes +
      ' min · ' +
      (this.routeOnly && routeId ? this.routeTitle(routeId) : 'All routes') +
      (this.transfersOnly ? ' · Connections' : '') +
      (this.orderByBoarding ? ' · Earliest boarding' : '');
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
    this.querySelector<HTMLElement>('.nearby-stops__tools')!.hidden = true;
    this.querySelector<HTMLElement>('.nearby-stops__comparison')!.hidden = true;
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
    const list = this.querySelector('.nearby-stops__list')!;
    const query = this.querySelector('input')!.value.trim().toLowerCase();
    this.matchingStops = this.stops.filter(({ stop, routesServingStop }) => {
      const routes = routesServingStop ?? stop.routes ?? [];
      return (!this.transfersOnly || new Set(routes).size > 1) && [
        stop.stopId,
        stop.stopName,
        ...routes
      ].some((value) => value.toLowerCase().includes(query));
    });
    this.querySelector<HTMLElement>('.nearby-stops__tools')!.hidden =
      !this.stops.length;
    this.querySelector<HTMLElement>('.nearby-stops__comparison')!.hidden =
      !this.matchingStops.length;
    this.querySelector<HTMLButtonElement>('[data-refresh]')!.disabled =
      !this.matchingStops.length;
    this.querySelector('[data-checked]')!.textContent = '';
    this.querySelector('.nearby-stops__status')!.textContent = !this.stops
      .length
      ? 'No stops in this range. Open Search settings to widen your search.'
      : query || this.transfersOnly
        ? `${this.matchingStops.length} of ${this.stops.length} stops match`
        : `${this.stops.length} ${this.stops.length === 1 ? 'stop' : 'stops'} within about ${this.minutes} minutes’ walk`;
    list.replaceChildren();
    this.matchingStops.forEach((item, index) => {
      const li = document.createElement('li');
      li.dataset.place = item.stop.stopId;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'nearby-stops__stop';
      button.dataset.stopId = item.stop.stopId;
      const title = document.createElement('strong');
      title.textContent = item.stop.stopName;
      const distance = document.createElement('span');
      distance.className = 'nearby-stops__distance';
      const walking = walkMinutes(item.distanceMeters);
      distance.textContent = walking
        ? `${Math.round(item.distanceMeters)} m · ~${walking} min walk`
        : 'At the starting point';
      distance.textContent = `Stop ${item.stop.stopId} · ${distance.textContent}`;
      const bearing = nearbyBearing(this.origin, item.stop, item.distanceMeters);
      if (bearing) distance.append(` · ${bearing} of start`);
      const routes = document.createElement('span');
      routes.className = 'nearby-stops__routes';
      const suppliedRoutes = item.routesServingStop ?? item.stop.routes ?? [];
      const routeIds = [
        ...new Set(
          Array.isArray(suppliedRoutes)
            ? suppliedRoutes.filter((id) => typeof id === 'string')
            : []
        )
      ];
      routeIds.slice(0, 5).forEach((id) => {
        const badge = document.createElement('span');
        badge.textContent = this.routeTitle(id);
        routes.append(badge);
      });
      const arrival = document.createElement('span');
      arrival.className = 'nearby-stops__arrival';
      arrival.dataset.arrivalStop = item.stop.stopId;
      arrival.textContent =
        index < this.previewLimit ? 'Checking next arrival…' : 'Tap for arrivals';
      button.append(title, distance, routes, arrival);
      button.addEventListener('click', () => {
        this.close(false);
        Promise.resolve()
          .then(() => this.context?.onSelectStop(item.stop))
          .catch(() => showToast('Could not open this stop. Try again.'));
      });
      li.append(button, nearbySaveButton(item.stop));
      if (routeIds.length > 5) {
        const details = document.createElement('details');
        details.className = 'nearby-stops__transfers';
        const summary = document.createElement('summary');
        summary.textContent = `All ${routeIds.length} routes`;
        const names = document.createElement('p');
        names.textContent = routeIds
          .map((id) => this.routeTitle(id))
          .join(' · ');
        details.append(summary, names);
        li.append(details);
      }
      list.append(li);
    });
    this.updatePreviewControls();
    this.orderRows();
  }

  private updatePreviewControls(): void {
    const count = Math.min(this.previewLimit, this.matchingStops.length);
    const next = Math.min(ARRIVAL_LIMIT, MAX_PREVIEWS - count, this.matchingStops.length - count);
    const more = this.querySelector<HTMLButtonElement>('[data-preview-more]')!;
    more.hidden = next <= 0;
    more.disabled = this.arrivalRequest !== null;
    more.textContent = `Check ${next} more ${next === 1 ? 'stop' : 'stops'}`;
    this.querySelector('[data-preview-summary]')!.textContent =
      `Arrival previews for ${count} of ${this.matchingStops.length} stops. ` +
      (this.orderByBoarding ? 'Reachable arrivals first. ' : '') +
      (count === MAX_PREVIEWS && count < this.matchingStops.length ? 'Filter the list to check others.' : '');
  }

  private orderRows(): void {
    const list = this.querySelector<HTMLOListElement>('.nearby-stops__list')!;
    list.setAttribute('aria-label', this.orderByBoarding ? 'Nearby stops ordered by earliest reachable preview' : 'Nearby stops ordered by distance');
    const now = Date.now();
    const reachableTime = (stop: INearbyStop): number => {
      const threshold = now + walkMinutes(stop.distanceMeters) * 60_000;
      let earliest = Infinity;
      for (const p of this.previews.get(stop.stop.stopId) ?? []) {
        if (p.predictedArrivalTime >= threshold) earliest = Math.min(earliest, p.predictedArrivalTime);
      }
      return earliest;
    };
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
    this.updatePreviewControls();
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
        const target = [
          ...this.querySelectorAll<HTMLElement>('[data-arrival-stop]')
        ].find((element) => element.dataset.arrivalStop === stop.stopId);
        if (target)
          this.renderArrival(
            target,
            predictions,
            walkMinutes(candidate.distanceMeters)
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
      this.updatePreviewControls();
      this.orderRows();
      this.querySelector('[data-checked]')!.textContent =
        'Checked ' +
        new Date().toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit'
        });
    }
  }

  private renderArrival(
    target: HTMLElement,
    predictions: IPrediction[] | null,
    walking: number
  ): void {
    const now = Date.now();
    const upcoming = (predictions ?? [])
      .filter(
        (item) =>
          typeof item?.routeId === 'string' &&
          Number.isFinite(item.predictedArrivalTime) &&
          item.predictedArrivalTime >= now - 30_000
      )
      .sort((a, b) => a.predictedArrivalTime - b.predictedArrivalTime);
    const next = upcoming[0];
    if (!next) {
      target.textContent = predictions
        ? 'No upcoming arrivals'
        : 'Arrival unavailable · tap to retry';
      return;
    }
    target.textContent = this.arrivalLabel(next, now);
    const walkEnds = now + walking * 60_000;
    if (!walking || next.predictedArrivalTime >= walkEnds) return;
    const later = upcoming.find(
      (item) => item.predictedArrivalTime >= walkEnds
    );
    const note = document.createElement('span');
    note.className = 'nearby-stops__walk-note';
    note.textContent = later
      ? `After the ~${walking} min walk · ${this.arrivalLabel(later, now)}`
      : 'May arrive before you reach the stop. No later arrival listed.';
    target.append(note);
  }

  private arrivalLabel(next: IPrediction, now: number): string {
    const minutes = Math.max(
      0,
      Math.ceil((next.predictedArrivalTime - now) / 60_000)
    );
    return `${this.routeTitle(next.routeId)} · ${minutes === 0 ? 'Due' : `${minutes} min`}${next.vid === 'Scheduled' ? ' · scheduled' : ''}${next.isDelayed ? ' · delayed' : ''}`;
  }
}

customElements.define('nearby-stops-panel', NearbyStopsPanel);
