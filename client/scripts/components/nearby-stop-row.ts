// One stop in the Near me list: how far it is and what leaves it next.

import { walkMinutes } from '../../../common/geo';
import type { ILatLng } from '../../../common/map.interface';
import { isShuttleStopId } from '../../../common/transit-names';
import type {
  INearbyStop,
  IPrediction
} from '../../../common/transit.interface';
import { MapStateManager } from '../state/map-state';
import {
  departureTime,
  previewDepartures,
  upcomingDepartures,
  type NearbyDeparture
} from '../utils/nearby-departures';
import { createRouteBadge } from '../utils/route-badge';
import { getDestinationLabel, getRouteName } from '../utils/route-display';
import {
  stopDirectionLabel,
  stopNumberLabel,
  walkLabel
} from '../utils/stop-label';
import { nearbyBearing, nearbySaveButton } from './nearby-stop-actions';

const DEPARTURE_LIMIT = 3;
const routes = () => MapStateManager.getInstance().getState().availableRoutes;

function span(className: string, text: string): HTMLSpanElement {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  return element;
}

export function nearbyRouteIds({ routesServingStop, stop }: INearbyStop) {
  const supplied: unknown = routesServingStop ?? stop.routes;
  return Array.isArray(supplied)
    ? [...new Set(supplied.filter((id) => typeof id === 'string'))]
    : [];
}

/** Spaces between the parts keep the button's accessible name readable. */
export function createNearbyStopRow(
  item: INearbyStop,
  origin: ILatLng,
  onSelect: () => void
): HTMLLIElement {
  const { stop, distanceMeters } = item;
  const row = document.createElement('li');
  row.dataset.place = stop.stopId;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'nearby-stops__stop';
  button.dataset.stopId = stop.stopId;
  const name = document.createElement('strong');
  name.textContent = stop.stopName;
  const minutes = walkMinutes(distanceMeters);
  const walk = minutes
    ? `${walkLabel(minutes)} ${nearbyBearing(origin, stop, distanceMeters)}`
    : 'At the starting point';
  const departures = span('nearby-stops__departures', '');
  departures.dataset.arrivalStop = stop.stopId;
  button.append(
    name,
    ' ',
    span(
      'nearby-stops__distance',
      `${walk.trim()} · ${stopNumberLabel(stop.stopId)}`
    ),
    ' ',
    departures,
    ' ',
    span('nearby-stops__routes', '')
  );
  button.addEventListener('click', onSelect);
  row.append(button, nearbySaveButton(stop));
  const routeIds = nearbyRouteIds(item);
  if (isShuttleStopId(stop.stopId) && routeIds.length) {
    // Shuttle names are long, and several can share one stop.
    const details = document.createElement('details');
    details.className = 'nearby-stops__shuttles';
    const summary = document.createElement('summary');
    summary.textContent = `${routeIds.length} shuttle ${routeIds.length === 1 ? 'route' : 'routes'}`;
    const names = document.createElement('p');
    names.textContent = routeIds
      .map((id) => getRouteName(id, routes()))
      .join(' · ');
    details.append(summary, names);
    row.append(details);
  }
  return row;
}

function departureLine({ row, warning }: NearbyDeparture): HTMLElement {
  const line = span('nearby-stops__departure', '');
  line.classList.toggle('is-missed', !!warning);
  line.classList.toggle('is-cancelled', !!row.notRunning);
  const destination = span(
    'nearby-stops__destination',
    getDestinationLabel(row, routes())
  );
  const status = [
    row.vid === 'Scheduled' ? 'Scheduled' : '',
    row.isDelayed ? 'Delayed' : ''
  ];
  const notes = [...(row.notRunning ? [] : status), warning].filter(Boolean);
  if (notes.length) {
    const note = document.createElement('small');
    note.textContent = notes.join(' · ');
    destination.append(' ', note);
  }
  const time = document.createElement('time');
  time.dateTime = new Date(row.predictedArrivalTime).toISOString();
  time.textContent = departureTime(row);
  line.append(
    createRouteBadge(row.routeId, routes()),
    ' ',
    destination,
    ' ',
    time
  );
  return line;
}

/** Fill in the next buses, or say which way they go when none is listed. */
export function showNearbyDepartures(
  row: HTMLElement,
  item: INearbyStop,
  predictions: IPrediction[] | string
): void {
  const { stop, distanceMeters } = item;
  const shown = Array.isArray(predictions)
    ? previewDepartures(
        upcomingDepartures(predictions, walkMinutes(distanceMeters)),
        DEPARTURE_LIMIT
      )
    : [];
  const direction = stopDirectionLabel(stop.destinations);
  const lines = shown.length
    ? shown.map(departureLine)
    : [
        ...(direction ? [span('nearby-stops__direction', direction), ' '] : []),
        span(
          'nearby-stops__empty',
          Array.isArray(predictions) ? 'No upcoming arrivals' : predictions
        )
      ];
  row.querySelector('.nearby-stops__departures')!.replaceChildren(...lines);
  if (isShuttleStopId(stop.stopId)) return;
  const listed = new Set(shown.map((departure) => departure.row.routeId));
  const others = nearbyRouteIds(item).filter((id) => !listed.has(id));
  row.querySelector('.nearby-stops__routes')!.textContent = others.length
    ? `${listed.size ? 'Also' : 'Routes'} ${others.join(', ')}`
    : '';
}
