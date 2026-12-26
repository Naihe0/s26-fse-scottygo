// On a route's card: when it next leaves the stop nearest to the rider, one
// line per direction. Choosing a line opens that stop.

import { haversineMeters, walkMinutes } from '../../../common/geo';
import type { ILatLng } from '../../../common/map.interface';
import type {
  IPrediction,
  IRoute,
  IStop
} from '../../../common/transit.interface';
import { transitApiService } from '../services/transit-api.service';
import { MapStateManager } from '../state/map-state';
import {
  departureTime,
  previewDepartures,
  upcomingDepartures,
  type NearbyDeparture
} from '../utils/nearby-departures';
import { getDirectionLabel, NOT_RUNNING_LABEL } from '../utils/route-display';
import { getStartingPoint, startingPlaceName } from '../utils/starting-point';
import { LONGEST_WALK_MINUTES, stopDistanceLabel } from '../utils/stop-label';

const TICK_MS = 10_000;
const REFRESH_MS = 30_000;
/** Older arrivals could promise a bus that is no longer coming. */
const FRESH_MS = 120_000;
/** GPS drift does not need another look for the nearest stop. */
const MOVED_METERS = 50;
const DEPARTURES_SHOWN = 2;

export interface RouteDeparturesConfiguration {
  routeId: string;
  getStops: (direction: string) => Promise<IStop[]>;
}

interface DirectionRow {
  direction: string;
  stop: IStop;
  button: HTMLButtonElement;
  /** Unknown until the first answer, and again when the feed fails. */
  departures?: IPrediction[];
  checkedAt: number;
  asked: boolean;
}

function span(className: string, text: string): HTMLSpanElement {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

const runs = ({ row }: NearbyDeparture): boolean => !row.notRunning;

/** "4 min · 19 min", with what to know about the first one. */
function timesOf(departures: NearbyDeparture[]): HTMLSpanElement {
  const times = span('route-departures__times', '');
  const shown = previewDepartures(departures.filter(runs), DEPARTURES_SHOWN);
  if (!shown.length) {
    times.textContent = 'No upcoming arrivals';
    return times;
  }
  // The first one the walk leaves time for is the one to look at.
  const next = shown.find(({ warning }) => !warning) ?? shown[0];
  for (const departure of shown) {
    const time = document.createElement('time');
    time.textContent = departureTime(departure.row);
    time.classList.toggle('is-next', departure === next);
    time.classList.toggle('is-missed', !!departure.warning);
    if (times.childNodes.length) times.append(' · ');
    times.append(time);
  }
  const note = next.row.isDelayed
    ? 'delayed'
    : next.row.vid === 'Scheduled'
      ? 'scheduled'
      : next.warning.toLowerCase();
  if (note) {
    const small = document.createElement('small');
    small.textContent = note;
    times.append(' ', small);
  }
  return times;
}

/** "5:21 PM not running today", for a trip due before the last time shown. */
function cancelledNote(departures: NearbyDeparture[]): string {
  const last = departures.filter(runs)[DEPARTURES_SHOWN - 1];
  const times = departures
    .slice(0, last && departures.indexOf(last))
    .filter((departure) => !runs(departure))
    .map(({ row }) => departureTime(row));
  return times.length
    ? `${times.join(', ')} ${NOT_RUNNING_LABEL.toLowerCase()}`
    : '';
}

function metersTo(position: ILatLng, stop: IStop): number {
  return haversineMeters(position, { lat: stop.lat, lng: stop.lon });
}

export class RouteDepartures extends HTMLElement {
  private readonly state = MapStateManager.getInstance();
  private configuration: RouteDeparturesConfiguration | null = null;
  private unsubscribe: (() => void) | null = null;
  private timer: number | null = null;
  private request: AbortController | null = null;
  private rows: DirectionRow[] = [];
  /** What the listed stops were chosen for, and from where. */
  private choice = '';
  private origin: ILatLng | null = null;
  private requestedAt = -Infinity;

  /** The card is rebuilt from its markup when it returns from the dock. */
  configure(configuration: RouteDeparturesConfiguration): void {
    this.configuration = configuration;
    this.choice = '';
    this.rows = [];
    this.replaceChildren();
    this.hidden = true;
    if (this.isConnected) this.update();
  }

  connectedCallback(): void {
    this.unsubscribe = this.state.subscribe(this.update);
    this.timer = window.setInterval(this.update, TICK_MS);
    document.addEventListener('visibilitychange', this.update);
    this.update();
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
    this.request?.abort();
    if (this.timer !== null) window.clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.update);
  }

  private get route(): IRoute | undefined {
    const { routeId } = this.configuration ?? {};
    return this.state
      .getState()
      .availableRoutes.find(({ id }) => id === routeId);
  }

  /** Count down from what is known and check again when that is due. */
  private readonly update = (): void => {
    if (!this.configuration || !this.route) return;
    const { position, source, label } = getStartingPoint();
    const { inbound, outbound } = this.state.getState().selectedDirections;
    const choice = [source, label, inbound, outbound].join('|');
    if (
      choice !== this.choice ||
      !this.origin ||
      haversineMeters(this.origin, position) > MOVED_METERS
    ) {
      this.choice = choice;
      this.origin = position;
      void this.findStops(position);
      return;
    }
    this.renderRows();
    if (
      this.rows.length &&
      !document.hidden &&
      Date.now() - this.requestedAt >= REFRESH_MS
    )
      void this.refresh();
  };

  private async findStops(position: ILatLng): Promise<void> {
    const { route, configuration, choice } = this;
    if (!route || !configuration) return;
    const { inbound, outbound } = this.state.getState().selectedDirections;
    const found = await Promise.all(
      route.directions
        .filter(
          (way) =>
            (way !== 'INBOUND' || inbound) && (way !== 'OUTBOUND' || outbound)
        )
        .map(async (direction) => {
          const stops = await configuration
            .getStops(direction)
            .catch((): IStop[] => []);
          // Nobody boards where the trip ends; a shuttle loop goes on.
          const boarding =
            route.directions.length > 1 ? stops.slice(0, -1) : stops;
          const stop = boarding.reduce<IStop | undefined>(
            (nearest, item) =>
              nearest && metersTo(position, nearest) <= metersTo(position, item)
                ? nearest
                : item,
            undefined
          );
          return stop ? [{ direction, stop }] : [];
        })
    );
    // A newer route, filter or starting point has its own stops coming.
    if (configuration !== this.configuration || choice !== this.choice) return;
    const known = this.rows;
    this.rows = found
      .flat()
      .map(
        ({ direction, stop }) =>
          known.find(
            (row) =>
              row.direction === direction && row.stop.stopId === stop.stopId
          ) ?? this.createRow(direction, stop)
      );
    this.renderList();
    if (this.rows.some((row) => !row.asked)) await this.refresh();
  }

  private createRow(direction: string, stop: IStop): DirectionRow {
    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', () =>
      this.dispatchEvent(
        new CustomEvent('selectStop', {
          detail: stop,
          bubbles: true,
          composed: true
        })
      )
    );
    return { direction, stop, button, checkedAt: -Infinity, asked: false };
  }

  /** What is already shown stays until newer arrivals replace it. */
  private async refresh(): Promise<void> {
    const { rows, configuration } = this;
    if (!configuration) return;
    this.request?.abort();
    this.request = new AbortController();
    const { signal } = this.request;
    this.requestedAt = Date.now();
    await Promise.all(
      rows.map(async (row) => {
        const departures = await transitApiService.getPredictionsResult(
          row.stop.stopId,
          configuration.routeId,
          signal
        );
        if (signal.aborted) return;
        row.asked = true;
        if (departures) {
          row.departures = departures;
          row.checkedAt = Date.now();
        }
        this.renderRow(row);
      })
    );
  }

  private renderList(): void {
    this.hidden = !this.rows.length;
    const caption = document.createElement('p');
    caption.textContent = `Next departures near ${startingPlaceName(getStartingPoint())}`;
    const list = document.createElement('ul');
    list.append(
      ...this.rows.map(({ button }) => {
        const item = document.createElement('li');
        item.append(button);
        return item;
      })
    );
    this.renderRows();
    this.replaceChildren(caption, list);
  }

  private renderRows(): void {
    this.rows.forEach((row) => this.renderRow(row));
  }

  private renderRow(row: DirectionRow): void {
    const { button, direction, stop } = row;
    const { route } = this;
    const { position, source } = getStartingPoint();
    const meters = metersTo(position, stop);
    const minutes = walkMinutes(meters);
    // From the campus default, nobody knows how far the rider has to walk.
    const known = source !== 'campus';
    // A shuttle loop has no direction to name; its stop comes first instead.
    const named =
      route && (route.directions.length > 1 || route.destinations?.[direction]);
    const [title, ...place] = [
      named ? getDirectionLabel(direction, route) : '',
      stop.stopName,
      known ? stopDistanceLabel(meters) : ''
    ].filter(Boolean);
    const departures = this.departuresOf(
      row,
      known && minutes <= LONGEST_WALK_MINUTES ? minutes : 0
    );
    const cancelled = departures && cancelledNote(departures);
    const content = [
      span('route-departures__title', title),
      departures
        ? timesOf(departures)
        : span(
            'route-departures__times',
            row.asked ? 'Times unavailable' : 'Checking…'
          ),
      span('route-departures__place', place.join(' · ')),
      ...(cancelled ? [span('route-departures__cancelled', cancelled)] : [])
    ];
    // Leave an unchanged button alone, also while it is being pressed.
    if (button.innerHTML === content.map((node) => node.outerHTML).join(' '))
      return;
    button.replaceChildren(
      ...content.flatMap((node, index) => (index ? [' ', node] : [node]))
    );
  }

  /** What leaves this stop in the row's direction; undefined until known. */
  private departuresOf(
    row: DirectionRow,
    walk: number
  ): NearbyDeparture[] | undefined {
    if (!row.departures || Date.now() - row.checkedAt > FRESH_MS)
      return undefined;
    return upcomingDepartures(
      // A stop can serve both directions of a route.
      row.departures.filter(
        ({ direction = row.direction }) => direction === row.direction
      ),
      walk
    );
  }
}

customElements.define('route-departures', RouteDepartures);
