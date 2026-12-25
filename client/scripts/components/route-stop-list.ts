// One direction of a route as a line: its stops in travel order, the one
// nearest to the rider, and each bus just before the stop it reaches next.

import type {
  IRoute,
  IStop,
  IVehicle
} from '../../../common/transit.interface';
import { mapIcon } from '../utils/map-icon';
import { minutesLabel } from '../utils/nearby-departures';
import { shortRouteLabels } from '../utils/route-display';
import { stopNumberLabel } from '../utils/stop-label';
import { getVehicleStop } from '../utils/vehicle-stop';
import { createRouteStopActions } from './route-stop-actions';

/** The rest are named under the stop's own actions. */
const TRANSFERS_SHOWN = 4;

export interface StopRowOptions {
  routeId: string;
  routes: IRoute[];
  onSelect: (stop: IStop) => void;
  onExploreRoute: (routeId: string, stop: IStop) => void;
  announce: (message: string) => void;
}

function transferLabel(stop: IStop, routeId: string, routes: IRoute[]): string {
  const others = (stop.routes ?? [])
    .filter((id) => id !== routeId)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const names = shortRouteLabels(others, routes);
  if (!names.length) return '';
  const more = names.length - TRANSFERS_SHOWN;
  const listed = names.slice(0, TRANSFERS_SHOWN).join(', ');
  // Joined with a no-break space: "+2" means nothing on a line of its own.
  return `Transfer to ${listed}${more > 0 ? `\u00a0+${more}` : ''}`;
}

export function createStopRow(
  stop: IStop,
  options: StopRowOptions
): HTMLLIElement {
  const { routeId, routes } = options;
  const row = document.createElement('li');
  row.dataset.stopId = stop.stopId;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.explorerStop = stop.stopId;
  const name = document.createElement('strong');
  name.textContent = stop.stopName;
  const detail = document.createElement('span');
  detail.textContent = [
    stopNumberLabel(stop.stopId),
    transferLabel(stop, routeId, routes)
  ]
    .filter(Boolean)
    .join(' · ');
  button.append(name, detail);
  button.addEventListener('click', () => options.onSelect(stop));
  row.append(
    button,
    createRouteStopActions(
      stop,
      routeId,
      routes,
      options.onExploreRoute,
      (message) => {
        if (row.isConnected) options.announce(message);
      }
    )
  );
  return row;
}

/** Changes only the marked rows, so open menus and keyboard focus stay. */
export function markNearestStop(
  list: HTMLElement,
  stopId: string | undefined,
  label: string
): void {
  for (const row of list.querySelectorAll<HTMLElement>('[data-stop-id]')) {
    const nearest = row.dataset.stopId === stopId;
    row.toggleAttribute('data-nearest', nearest);
    let mark = row.querySelector<HTMLElement>('.route-explorer__nearest');
    if (!nearest) {
      mark?.remove();
      continue;
    }
    if (!mark) {
      mark = document.createElement('span');
      mark.className = 'route-explorer__nearest';
      row.querySelector('button')!.append(mark);
    }
    if (mark.textContent !== label) mark.textContent = label;
  }
}

function createBusRow(
  vid: string,
  onSelect: (vid: string) => void
): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'route-explorer__bus';
  row.dataset.bus = vid;
  const button = document.createElement('button');
  button.type = 'button';
  button.innerHTML = mapIcon('directions_bus');
  const name = document.createElement('strong');
  name.textContent = `Bus ${vid}`;
  button.append(name, ' ', document.createElement('span'));
  button.addEventListener('click', () => onSelect(vid));
  row.append(button);
  return row;
}

/** Rows that come and go above the first visible stop must not move it. */
function holdPosition(
  scroller: HTMLElement,
  list: HTMLElement,
  change: () => void
): void {
  const top = scroller.getBoundingClientRect().top;
  const anchor = [...list.querySelectorAll<HTMLElement>('[data-stop-id]')].find(
    (row) => row.getBoundingClientRect().bottom > top
  );
  const before = anchor?.getBoundingClientRect().top;
  change();
  if (anchor && before !== undefined && scroller.scrollTop > 0)
    scroller.scrollTop += anchor.getBoundingClientRect().top - before;
}

/** A focused bus keeps the focus where it goes, or leaves it to its stop. */
function keepBusFocus(list: HTMLElement, change: () => void): void {
  const active = document.activeElement as HTMLElement | null;
  const row = active?.closest<HTMLElement>('[data-bus]');
  if (!active || !row || !list.contains(row)) return change();
  let stop = row.nextElementSibling;
  while (stop && !stop.matches('[data-stop-id]'))
    stop = stop.nextElementSibling;
  change();
  if (document.activeElement === active) return;
  const target = active.isConnected ? active : stop?.querySelector('button');
  target?.focus({ preventScroll: true });
}

/** Put every bus before its next stop. Buses without one are left out. */
export function placeBuses(
  list: HTMLElement,
  scroller: HTMLElement,
  buses: IVehicle[],
  onSelect: (vid: string) => void
): void {
  const stops = new Map(
    [...list.querySelectorAll<HTMLElement>('[data-stop-id]')].map((row) => [
      row.dataset.stopId,
      row
    ])
  );
  const unused = new Map(
    [...list.querySelectorAll<HTMLElement>('[data-bus]')].map((row) => [
      row.dataset.bus,
      row
    ])
  );
  // Buses heading for the same stop line up behind the one that is closest.
  const placed = buses
    .flatMap((bus) => {
      const at = getVehicleStop(bus);
      const stop = at && stops.get(at.stopId);
      return stop ? [{ vid: bus.vid, stop, time: at.arrivalTime ?? 0 }] : [];
    })
    .sort((a, b) => a.time - b.time);
  const place = () => {
    const front = new Map<HTMLElement, HTMLElement>();
    for (const { vid, stop, time } of placed) {
      const row = unused.get(vid) ?? createBusRow(vid, onSelect);
      unused.delete(vid);
      const minutes = minutesLabel(time);
      const detail = minutes === 'Due' ? 'now at' : `${minutes} from`;
      row.querySelector('span')!.textContent = `${detail} the next stop`;
      const next = front.get(stop) ?? stop;
      if (next.previousElementSibling !== row) next.before(row);
      front.set(stop, row);
    }
    unused.forEach((row) => row.remove());
  };
  keepBusFocus(list, () => holdPosition(scroller, list, place));
}
