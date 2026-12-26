import type { IPrediction, IStop, IWatchedVisit } from '../../../common/transit.interface';
import { keyArrivalRows } from '../utils/arrival-identity';
import { DepartureWatch } from './departure-watch';
import { canWatchInBackground, openRideAlerts } from './ride-alerts';
import { mapIcon } from '../utils/map-icon';
import { walkMargins, type StopWalk } from '../utils/walk-margin';
import { routeBadgeColors } from '../utils/route-badge';
import {
  getDestinationLabel,
  getRouteName,
  NOT_RUNNING_LABEL,
  shortRouteLabel
} from '../utils/route-display';
import { destinationList, walkLabel } from '../utils/stop-label';
import { MapStateManager } from '../state/map-state';

const PAGE_SIZE = 8;
const routes = () => MapStateManager.getInstance().getState().availableRoutes;
const runs = (row: IPrediction): boolean => !row.notRunning;
const localClock = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/New_York'
});

function countdown(timestamp: number, now: number): string {
  const seconds = Math.round((timestamp - now) / 1000);
  if (seconds < -60) return 'Estimate passed';
  if (seconds <= 0) return 'Due';
  return seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)} min`;
}

function validArrivals(rows: IPrediction[]): IPrediction[] {
  return rows.filter(
    (row) =>
      row &&
      typeof row.routeId === 'string' &&
      typeof row.predictedArrivalTime === 'number' &&
      Number.isFinite(new Date(row.predictedArrivalTime).getTime())
  );
}

/** The card and its minimized tab share this state. Filtering changes the
 * visible rows without discarding buses the rider picked for directions. */
export class StopArrivalBoard {
  private host!: HTMLElement;
  private directions!: HTMLButtonElement;
  private selected = new Set<string>();
  private keys: Map<IPrediction, string>;
  private adjustments = new Map<string, number>();
  private view: 'all' | 'first' | 'selected' = 'all';
  private withinMinutes = 0;
  private nextFilterChange = Infinity;
  private route = '';
  private clockTime = false;
  private expanded = false;
  private limit = PAGE_SIZE;
  private checkedAt: number | null;
  private unavailable: boolean;
  private watch?: DepartureWatch;
  private check?: IWatchedVisit;
  private active = true;
  private shown: IPrediction[] = [];

  constructor(
    private predictions: IPrediction[],
    available: boolean,
    private readonly routeColor: (route: string) => string,
    private readonly stop?: Pick<
      IStop,
      'stopId' | 'stopName' | 'destinations'
    >,
    private readonly readWalk?: () => StopWalk | null,
    private fetchedAt?: number,
    private clockOffsetMs = 0
  ) {
    this.predictions = validArrivals(predictions);
    this.keys = keyArrivalRows(this.predictions);
    this.unavailable = !available;
    this.checkedAt = available ? Date.now() : null;
    if (stop) this.watch = new DepartureWatch(stop, () => {
      this.syncWatchMode();
      this.tick();
      const trigger = this.host.querySelector<HTMLButtonElement>('[data-watch-selected]');
      (trigger && !trigger.hidden ? trigger : this.directions).focus({ preventScroll: true });
    }, {
      getWalk: () => this.readWalk?.() ?? null,
      isRevised: key => this.adjustments.has(key),
      onReplacement: (previous, next) => {
        // Keep an independent walking selection intact.
        if (this.selected.size && !this.selected.has(previous)) return;
        this.selected.delete(previous);
        this.selected.add(next);
        this.syncSelection();
      }
    });
  }

  get selectedPredictions(): IPrediction[] {
    return this.predictions.filter((p) => this.selected.has(this.keys.get(p)!));
  }

  get selectedKeys(): string[] {
    return this.selectedPredictions.map(p => this.keys.get(p)!);
  }

  get lastCheckedAt(): number | null {
    return this.checkedAt;
  }

  get hasPredictions(): boolean {
    return this.predictions.length > 0;
  }

  get watched(): IPrediction | undefined { return this.watch?.current; }

  dock(tab: HTMLElement): void {
    this.watch?.dock(tab);
  }

  mount(host: HTMLElement, directions: HTMLButtonElement): void {
    this.host = host;
    this.directions = directions;
    const scrollTop = host.querySelector('ul')?.scrollTop ?? 0;
    host.innerHTML = `
      <div class="arrival-board__bar">
        <details><summary aria-label="Arrivals and filters">Arrivals <span aria-hidden="true">▾</span></summary>
          <div class="arrival-board__options">
            <label data-route-label>Route <select data-route></select></label>
            <label>Show departures <select data-view><option value="all">All trips</option><option value="first">Next per line</option><option value="selected">Selected</option></select></label>
            <label>Time window <select data-within><option value="0">Any time</option><option value="15">Next 15 min</option><option value="30">Next 30 min</option><option value="60">Next hour</option></select></label>
            <label class="arrival-board__clock"><input type="checkbox" data-clock aria-label="Pittsburgh clock time"> Clock time (ET)</label>
            <button type="button" data-walk-info aria-expanded="false" aria-controls="stop-walk-help" hidden>Walk estimates</button>
            <p id="stop-walk-help" data-walk-help hidden>Spare time is the full minutes left after an estimated walk. Under 2 minutes is tight. The estimate uses straight-line distance and may miss hills or crossings.</p>
          </div>
        </details>
        <button type="button" data-lock-screen aria-haspopup="dialog" hidden>${mapIcon('notifications_none')}<span>Lock screen</span></button>
        <button type="button" data-refresh aria-label="Refresh arrival times"><span data-checked></span><span aria-hidden="true">↻</span></button>
      </div>
      <div class="arrival-board__hint">
        <span>Select buses for directions</span>
        <button type="button" data-clear>Clear selection</button>
      </div>
      <ul class="map-popup__list" aria-label="Upcoming arrivals"></ul>
      <p class="map-popup__empty" hidden></p>
      <button type="button" data-reset-view hidden>Show all departures</button>
      <button type="button" data-watch-selected hidden>Watch departure</button>
      <section class="departure-watch" hidden></section>`;
    this.watch?.mount(host.querySelector<HTMLElement>('.departure-watch')!);
    host.querySelector('[data-lock-screen]')!.addEventListener('click', () => {
      openRideAlerts(this.watch?.current, this.readWalk?.()?.minutes ?? null);
    });
    host.querySelector('[data-watch-selected]')!.addEventListener('click', () => {
      const row = this.selectedPredictions;
      if (!this.watch || row.length !== 1) return;
      this.watch.start(this.keys.get(row[0])!, row[0]);
      this.syncWatchMode();
    });
    const info = host.querySelector<HTMLButtonElement>('[data-walk-info]')!;
    const help = host.querySelector<HTMLElement>('[data-walk-help]')!;
    info.addEventListener('click', () => {
      help.hidden = !help.hidden;
      info.setAttribute('aria-expanded', String(!help.hidden));
    });
    const details = host.querySelector('details')!;
    details.open = this.expanded;
    details.addEventListener('toggle', () => {
      this.expanded = details.open;
    });
    const select = host.querySelector<HTMLSelectElement>('[data-route]')!;
    select.addEventListener('change', () => {
      this.route = select.value;
      this.limit = PAGE_SIZE;
      this.render();
    });
    const view = host.querySelector<HTMLSelectElement>('[data-view]')!;
    const within = host.querySelector<HTMLSelectElement>('[data-within]')!;
    view.value = this.view;
    within.value = String(this.withinMinutes);
    const changeView = () => {
      this.view =
        view.value === 'first' || view.value === 'selected'
          ? view.value
          : 'all';
      this.withinMinutes = Number(within.value);
      this.limit = PAGE_SIZE;
      this.render();
    };
    view.addEventListener('change', changeView);
    within.addEventListener('change', changeView);
    host.querySelector('[data-reset-view]')!.addEventListener('click', () => {
      view.value = 'all';
      within.value = '0';
      this.route = '';
      changeView();
      this.host.querySelector<HTMLElement>('[data-key], summary')?.focus();
    });
    const clock = host.querySelector<HTMLInputElement>('[data-clock]')!;
    clock.checked = this.clockTime;
    clock.addEventListener('change', () => {
      this.clockTime = clock.checked;
      this.tick();
    });
    host.querySelector('[data-clear]')!.addEventListener('click', () => {
      this.selected.clear();
      this.render();
      this.directions.focus({ preventScroll: true });
    });
    this.render();
    this.host.querySelector('ul')!.scrollTop = scrollTop;
  }

  refresh(predictions: IPrediction[], fetchedAt?: number, check?: IWatchedVisit, clockOffsetMs = 0): void {
    this.fetchedAt = fetchedAt;
    this.clockOffsetMs = clockOffsetMs;
    this.check = check;
    const previous = new Map(
      this.predictions.map((p) => [this.keys.get(p), p.predictedArrivalTime])
    );
    this.predictions = validArrivals(predictions);
    this.keys = keyArrivalRows(this.predictions);
    const offered = new Set(
      this.predictions.filter(runs).map((p) => this.keys.get(p))
    );
    this.adjustments.clear();
    for (const p of this.predictions) {
      const key = this.keys.get(p)!;
      const oldTime = previous.get(key);
      if (oldTime === undefined || !runs(p)) continue;
      const delta = p.predictedArrivalTime - oldTime;
      if (Math.abs(delta) >= 120_000)
        this.adjustments.set(key, Math.round(delta / 60_000));
    }
    this.selected.forEach((k) => {
      if (!offered.has(k)) this.selected.delete(k);
    });
    this.checkedAt = Date.now();
    this.unavailable = false;
    this.render();
  }

  setUnavailable(value: boolean): void {
    this.unavailable = value;
    this.syncWatchData();
    const empty = this.host.querySelector<HTMLElement>('.map-popup__empty');
    if (empty) empty.hidden = value;
    this.tick();
  }

  tick(): void {
    this.watch?.tick();
    if (this.watch?.isWatching) return;
    const now = Date.now() + this.clockOffsetMs;
    if (!this.unavailable && now >= this.nextFilterChange) {
      this.render();
      return;
    }
    const walk = this.updateWalk();
    const margins = walkMargins(
      this.shown,
      this.active && !document.hidden && !this.unavailable ? walk : null,
      this.fetchedAt,
      now,
      (row) => this.adjustments.has(this.keys.get(row)!)
    );
    const info = this.host.querySelector<HTMLButtonElement>('[data-walk-info]')!;
    const hideInfo = !walk || walk.minutes < 1;
    if (info.hidden !== hideInfo) info.hidden = hideInfo;
    if (hideInfo && info.getAttribute('aria-expanded') === 'true') {
      info.setAttribute('aria-expanded', 'false');
      this.host.querySelector<HTMLElement>('[data-walk-help]')!.hidden = true;
    }
    this.host.querySelectorAll<HTMLButtonElement>('[data-arrival]').forEach((row, index) => {
      const timestamp = Number(row.dataset.arrival);
      const time = row.querySelector('time')!;
      const label =
        this.unavailable || this.clockTime || row.disabled
          ? `${localClock.format(timestamp)} ET`
          : countdown(timestamp, now);
      if (time.textContent !== label) time.textContent = label;
      const badge = row.querySelector<HTMLElement>('[data-margin]')!;
      const margin = margins[index];
      const tone = margin?.tone ?? '';
      if (badge.dataset.margin !== tone) {
        badge.dataset.margin = tone;
        badge.hidden = !margin;
      }
      const text = margin?.label ?? '';
      const copy = badge.querySelector('span')!;
      if (copy.textContent !== text) copy.textContent = text;
    });
  }

  private updateWalk(): StopWalk | null {
    const walk = this.active && !document.hidden ? this.readWalk?.() ?? null : null;
    const label = this.host.closest('.map-popup')?.querySelector<HTMLElement>('[data-walk-label]');
    if (!label) return walk;
    const target = label.parentElement!;
    const hidden = !walk;
    if (target.hidden !== hidden) target.hidden = hidden;
    const text = walk
      ? walkLabel(walk.minutes, walk.source === 'planned')
      : '';
    if (label.textContent !== text) label.textContent = text;
    return walk;
  }

  private visibleDepartures(): IPrediction[] {
    const now =
      (this.unavailable && this.checkedAt !== null ? this.checkedAt : Date.now()) + this.clockOffsetMs;
    this.nextFilterChange = Infinity;
    const windowMs = this.withinMinutes * 60_000;
    const scoped = this.predictions.filter((p) => {
      if (this.route && p.routeId !== this.route) return false;
      if (this.view === 'selected' && !this.selected.has(this.keys.get(p)!))
        return false;
      if (this.view !== 'first' && !windowMs) return true;
      const expires = p.predictedArrivalTime + 60_001;
      if (expires <= now) return false;
      const enters = p.predictedArrivalTime - windowMs;
      if (windowMs && enters > now) {
        this.nextFilterChange = Math.min(this.nextFilterChange, enters);
        return false;
      }
      this.nextFilterChange = Math.min(this.nextFilterChange, expires);
      return true;
    });
    if (this.view !== 'first') return scoped;
    const nextByRoute = new Map<string, IPrediction>();
    for (const p of scoped.filter(runs)) {
      const first = nextByRoute.get(p.routeId);
      if (!first || first.predictedArrivalTime > p.predictedArrivalTime)
        nextByRoute.set(p.routeId, p);
    }
    return [...nextByRoute.values()].sort(
      (a, b) => a.predictedArrivalTime - b.predictedArrivalTime
    );
  }

  private render(): void {
    const list = this.host.querySelector<HTMLUListElement>('ul')!;
    const focused = document.activeElement;
    const moreWasFocused =
      list.contains(focused) &&
      focused?.classList.contains('arrival-board__more');
    const focusedKey =
      focused instanceof HTMLElement && list.contains(focused)
        ? focused.dataset.key
        : undefined;
    const scroll = list.scrollTop;
    const select = this.host.querySelector<HTMLSelectElement>('[data-route]')!;
    const routeIds = [
      ...new Set(this.predictions.map((p) => p.routeId))
    ].sort();
    if (!routeIds.includes(this.route)) this.route = '';
    const values = ['', ...routeIds];
    if (
      values.length !== select.options.length ||
      values.some((v, i) => select.options[i]?.value !== v)
    ) {
      select.replaceChildren(
        ...values.map(
          (v) => new Option(v ? getRouteName(v, routes()) : 'All routes', v)
        )
      );
    }
    select.value = this.route;
    this.host.querySelector<HTMLElement>('[data-route-label]')!.hidden =
      routeIds.length <= 1;
    const filtered = this.visibleDepartures();
    const visible = filtered.slice(0, this.limit);
    this.shown = visible;
    list.replaceChildren(...visible.map((p) => this.createRow(p)));
    if (visible.length < filtered.length) {
      const item = document.createElement('li');
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'arrival-board__more';
      const nextCount = Math.min(PAGE_SIZE, filtered.length - visible.length);
      more.textContent = `Show ${nextCount} later ${nextCount === 1 ? 'arrival' : 'arrivals'}`;
      more.addEventListener('click', () => {
        this.limit += PAGE_SIZE;
        this.render();
        const rows = list.querySelectorAll<HTMLButtonElement>('[data-key]');
        [...rows]
          .slice(visible.length)
          .find((row) => !row.disabled)
          ?.focus();
      });
      item.append(more);
      list.append(item);
    }
    const hint = this.host.querySelector<HTMLElement>('.arrival-board__hint')!;
    hint.hidden = !filtered.some(runs);
    let empty = this.host.querySelector<HTMLElement>('.map-popup__empty');
    if (filtered.length) empty?.remove();
    else {
      if (!empty) {
        empty = document.createElement('p');
        empty.className = 'map-popup__empty';
        this.host.append(empty);
      }
      empty.textContent = this.predictions.length
        ? this.view === 'selected'
          ? 'No selected departures in this view.'
          : 'No departures match these filters.'
        : this.noArrivalsText();
      empty.hidden = this.unavailable;
    }
    this.host.querySelector<HTMLButtonElement>('[data-reset-view]')!.hidden =
      Boolean(filtered.length) || !this.predictions.length;
    const freshness = this.host.querySelector<HTMLElement>('[data-checked]')!;
    freshness.textContent =
      this.checkedAt === null
        ? 'Refresh'
        : `Checked ${localClock.format(this.checkedAt)} ET`;
    this.syncSelection();
    this.syncWatchData();
    this.tick();
    list.scrollTop = scroll;
    if (focusedKey) {
      const rows = Array.from(
        list.querySelectorAll<HTMLButtonElement>('[data-key]:enabled')
      );
      (
        rows.find((row) => row.dataset.key === focusedKey) ?? this.directions
      ).focus({ preventScroll: true });
    } else if (moreWasFocused) {
      (
        list.querySelector<HTMLButtonElement>('.arrival-board__more') ??
        this.directions
      ).focus({ preventScroll: true });
    }
  }

  /** Without a bus to read, the stop still says which way it serves. */
  private noArrivalsText(): string {
    const destinations = destinationList(this.stop?.destinations);
    return destinations
      ? `No upcoming arrivals. Buses here go to ${destinations}.`
      : 'No upcoming arrivals';
  }

  private createRow(p: IPrediction): HTMLElement {
    const li = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'map-popup__arrival map-popup__arrival--selectable';
    // Listed for whoever looks for it, but there is no bus to choose.
    row.disabled = !runs(p);
    row.dataset.arrival = String(p.predictedArrivalTime);
    const key = this.keys.get(p)!;
    row.dataset.key = key;
    const route = document.createElement('span');
    route.className = 'map-popup__route-badge';
    Object.assign(route.style, routeBadgeColors(this.routeColor(p.routeId)));
    route.textContent = shortRouteLabel(p.routeId, routes());
    // Which way the bus goes is what separates it from the one across the road.
    const destination = document.createElement('strong');
    destination.className = 'arrival-board__destination';
    destination.textContent = getDestinationLabel(p, routes());
    const time = document.createElement('time');
    time.className = 'map-popup__minutes';
    time.dateTime = new Date(p.predictedArrivalTime).toISOString();
    const meta = document.createElement('span');
    meta.className = 'map-popup__meta';
    const status = [
      p.vid === 'Scheduled' ? 'Scheduled' : p.vid ? `Bus ${p.vid}` : '',
      p.isDelayed ? 'Delayed' : ''
    ]
      .filter(Boolean)
      .join(' · ');
    meta.textContent = runs(p) ? status : NOT_RUNNING_LABEL;
    const detail = document.createElement('span');
    detail.className = 'arrival-board__detail';
    const margin = document.createElement('span');
    margin.className = 'arrival-board__margin';
    margin.dataset.margin = '';
    margin.hidden = true;
    margin.append(document.createElement('span'));
    const check = document.createElement('span');
    check.className = 'arrival-board__check';
    check.setAttribute('aria-hidden', 'true');
    detail.append(meta, margin);
    row.append(route, destination, time, detail, check);
    const delta = this.adjustments.get(key);
    if (delta !== undefined) {
      const change = document.createElement('small');
      change.className = 'arrival-board__change';
      change.textContent = `Updated · ${Math.abs(delta)} min ${delta < 0 ? 'earlier' : 'later'}`;
      detail.append(change);
    }
    row.addEventListener('click', () => {
      if (this.selected.has(key)) this.selected.delete(key);
      else this.selected.add(key);
      if (this.view === 'selected') this.render();
      else this.syncSelection();
    });
    li.append(row);
    return li;
  }

  private syncSelection(): void {
    this.host.querySelectorAll<HTMLElement>('[data-key]').forEach((row) => {
      const selected = this.selected.has(row.dataset.key!);
      row.setAttribute('aria-pressed', String(selected));
      row.classList.toggle('map-popup__arrival--selected', selected);
    });
    const count = this.selected.size;
    this.host.querySelector<HTMLButtonElement>('[data-watch-selected]')!.hidden = !this.watch || count !== 1;
    this.host.querySelector<HTMLButtonElement>('[data-clear]')!.hidden =
      count === 0;
    this.directions.querySelector('[data-directions-label]')!.textContent =
      count
        ? `Directions (${count} ${count === 1 ? 'bus' : 'buses'})`
        : 'Directions';
  }

  /** A restored/foreground card must fetch current arrivals before reminders resume. */
  setActive(active: boolean): void {
    this.active = active;
    this.watch?.setActive(active);
    if (this.host) this.tick();
  }

  private syncWatchData(): void {
    this.watch?.update(new Map(this.predictions.map(p => [this.keys.get(p)!, p])),
      !this.unavailable, this.checkedAt, this.fetchedAt, this.check, this.clockOffsetMs);
    this.syncWatchMode();
  }

  private syncWatchMode(): void {
    const watching = Boolean(this.watch?.isWatching);
    this.host.dataset.watching = String(watching);
    this.host.querySelector<HTMLButtonElement>('[data-lock-screen]')!.hidden =
      !watching || !canWatchInBackground(this.watch?.current);
    this.host.closest('.map-popup')?.classList.toggle('map-popup--watching', watching);
  }
}
