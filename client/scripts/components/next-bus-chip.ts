// The next bus the rider can still catch nearby, on a map with nothing open.
// Choosing it opens Near me, which lists the same stops and their other buses.

import { haversineMeters, walkMinutes } from '../../../common/geo';
import type { ILatLng } from '../../../common/map.interface';
import { isShuttleStopId } from '../../../common/transit-names';
import type { IPrediction, IStop } from '../../../common/transit.interface';
import { transitApiService } from '../services/transit-api.service';
import { MapStateManager } from '../state/map-state';
import { mapIcon } from '../utils/map-icon';
import { minutesLabel, upcomingDepartures } from '../utils/nearby-departures';
import { createRouteBadge } from '../utils/route-badge';
import { getDestinationLabel } from '../utils/route-display';
import { getStartingPoint } from '../utils/starting-point';
import type { NearbyStopsPanel } from './nearby-stops-panel';

/** A ten-minute walk, the range Near me opens with. */
const RANGE_METERS = 667;
/** Enough for both sides of the nearest corners. */
const STOPS_PER_SYSTEM = 4;
/** GPS drift does not need another list of stops. */
const MOVED_METERS = 100;
const TICK_MS = 10_000;
const REFRESH_MS = 60_000;
/** On a moving bus the stops change, but not faster than this. */
const MOVING_REFRESH_MS = 20_000;
/** Older arrivals could promise a bus that is no longer coming. */
const FRESH_MS = 120_000;
/** Beyond an hour there is no next bus to walk to now. */
const HORIZON_MS = 60 * 60_000;

/** Anything opened on the map comes first; its card or chip has the space. */
const IN_USE = '#map-popup, .map-popup-tab, #directions-panel, dialog[open]';

interface StopArrivals {
  stop: IStop;
  rows: IPrediction[];
}

function element(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export class NextBusChip extends HTMLElement {
  private readonly state = MapStateManager.getInstance();
  private readonly button = document.createElement('button');
  private unsubscribe: (() => void) | null = null;
  private timer: number | null = null;
  private request: AbortController | null = null;
  /** Filter and starting point the stops belong to, and where they were found. */
  private choice = '';
  private origin: ILatLng | null = null;
  private stops: IStop[] = [];
  private arrivals: StopArrivals[] = [];
  private requestedAt = -Infinity;
  private checkedAt = -Infinity;
  private shown = '';

  connectedCallback(): void {
    this.hidden = true;
    this.button.type = 'button';
    this.button.className = 'next-bus';
    this.button.addEventListener('click', this.onOpen);
    this.append(this.button);
    this.unsubscribe = this.state.subscribe(this.update);
    this.timer = window.setInterval(this.update, TICK_MS);
    document.addEventListener('visibilitychange', this.update);
    document.addEventListener('mapCardChanged', this.update);
    this.update();
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.request?.abort();
    if (this.timer !== null) window.clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.update);
    document.removeEventListener('mapCardChanged', this.update);
    this.button.removeEventListener('click', this.onOpen);
  }

  private readonly onOpen = (): void => {
    document
      .querySelector<NearbyStopsPanel>('nearby-stops-panel')
      ?.open(this.button);
  };

  /** Count down from what is known and check again when that is due. */
  private readonly update = (): void => {
    // Until GPS answers or fails, campus would only be a guess.
    if (!this.state.getEffectiveLocation()) return;
    const start = getStartingPoint();
    const system = this.selectedSystem();
    const choice = [system, start.source, start.label].join('|');
    if (choice !== this.choice) {
      this.choice = choice;
      this.request?.abort();
      this.origin = null;
      this.arrivals = [];
      this.requestedAt = -Infinity;
    }
    this.render();
    if (!system || document.hidden || document.querySelector(IN_USE)) return;
    const age = Date.now() - this.requestedAt;
    if (
      age >= REFRESH_MS ||
      (age >= MOVING_REFRESH_MS && this.hasMoved(start.position))
    )
      void this.refresh(system, start.position);
  };

  private selectedSystem(): string {
    const { prt, cmu } = this.state.getState().selectedSystems;
    return prt && cmu ? 'both' : prt ? 'PRT' : cmu ? 'CMU' : '';
  }

  private hasMoved(position: ILatLng): boolean {
    return (
      !this.origin || haversineMeters(this.origin, position) > MOVED_METERS
    );
  }

  /** What is already shown stays until newer arrivals replace it. */
  private async refresh(system: string, position: ILatLng): Promise<void> {
    this.request?.abort();
    this.request = new AbortController();
    const { signal } = this.request;
    this.requestedAt = Date.now();
    if (this.hasMoved(position)) {
      const stops = await this.findStops(position, system, signal);
      if (signal.aborted || !stops) return;
      this.stops = stops;
      this.origin = position;
    }
    const arrivals = await Promise.all(
      this.stops.map(async (stop) => ({
        stop,
        rows: await transitApiService.getPredictionsResult(
          stop.stopId,
          undefined,
          signal
        )
      }))
    );
    const known = arrivals.filter((item): item is StopArrivals => !!item.rows);
    if (signal.aborted || !known.length) return;
    this.arrivals = known;
    this.checkedAt = Date.now();
    this.render();
  }

  private async findStops(
    { lat, lng }: ILatLng,
    system: string,
    signal: AbortSignal
  ): Promise<IStop[] | null> {
    const found = await transitApiService.getNearbyStops(
      lat,
      lng,
      system === 'both' ? undefined : system,
      { radiusMeters: RANGE_METERS, signal }
    );
    if (!Array.isArray(found?.stops)) return null;
    const nearest = [...found.stops]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .map(({ stop }) => stop);
    // Shuttle stops cluster on campus and must not crowd out the bus stops.
    return [false, true].flatMap((shuttle) =>
      nearest
        .filter(({ stopId }) => isShuttleStopId(stopId) === shuttle)
        .slice(0, STOPS_PER_SYSTEM)
    );
  }

  /** The soonest departure that still leaves time for the walk. */
  private nextBus(from: ILatLng) {
    const now = Date.now();
    if (now - this.checkedAt > FRESH_MS) return undefined;
    return this.arrivals
      .flatMap(({ stop, rows }) => {
        const meters = haversineMeters(from, { lat: stop.lat, lng: stop.lon });
        if (meters > RANGE_METERS + MOVED_METERS) return [];
        const walk = walkMinutes(meters);
        return upcomingDepartures(rows, walk, now)
          .filter(({ warning }) => !warning)
          .map(({ row }) => ({ row, stop, walk }));
      })
      .filter(({ row }) => row.predictedArrivalTime - now <= HORIZON_MS)
      .sort(
        (a, b) =>
          a.row.predictedArrivalTime - b.row.predictedArrivalTime ||
          a.walk - b.walk
      )[0];
  }

  private render(): void {
    const start = getStartingPoint();
    const next = this.nextBus(start.position);
    this.hidden = !next;
    if (!next) return;
    const { row, stop, walk } = next;
    const routes = this.state.getState().availableRoutes;
    const [area, here] = {
      gps: ['near you', 'right here'],
      planned: [`near ${start.label}`, 'at chosen start'],
      campus: ['near campus', 'near campus']
    }[start.source];
    const text = element('span', 'next-bus__text');
    const detail = element('small', '');
    detail.append(
      element('time', '', minutesLabel(row.predictedArrivalTime)),
      ' · '
    );
    if (row.vid === 'Scheduled') detail.append('scheduled');
    // From the campus default, nobody knows how far the rider has to walk.
    else if (!walk || start.source === 'campus') detail.append(here);
    else {
      detail.insertAdjacentHTML('beforeend', mapIcon('directions_walk'));
      detail.append(`~${walk} min`, element('span', 'next-bus__hint', ' walk'));
    }
    text.append(
      element('strong', '', getDestinationLabel(row, routes)),
      ' ',
      detail
    );
    const content = [
      element('span', 'next-bus__hint', `Next bus ${area}:`),
      createRouteBadge(row.routeId, routes),
      text,
      element(
        'span',
        'next-bus__hint',
        `from ${stop.stopName}. Show nearby stops`
      )
    ];
    // Leave an unchanged button alone, also while it is being pressed.
    const shown = content.map((node) => node.outerHTML).join(' ');
    if (shown === this.shown) return;
    this.shown = shown;
    this.button.replaceChildren(...content.flatMap((node) => [node, ' ']));
  }
}

customElements.define('next-bus-chip', NextBusChip);
