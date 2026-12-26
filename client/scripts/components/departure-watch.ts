import type { IPrediction, IStop, IWatchedVisit } from '../../../common/transit.interface';
import { shareDepartureSummary } from '../utils/share-departure';
import { showToast } from '../utils/toast';
import { getDepartureTitle, NOT_RUNNING_LABEL } from '../utils/route-display';
import { MapStateManager } from '../state/map-state';
import { departureClock, findAlternative, laterVisits, type VisitChoice } from '../utils/departure-alternative';
import { freshArrivals, type StopWalk } from '../utils/walk-margin';
import { OptionAnnouncement } from './departure-announcements';
import { activeRide } from '../utils/ride-channel';
import { pendingRestoration } from '../utils/arrival-identity';

const departureTitle = (row: IPrediction) =>
  getDepartureTitle(row, MapStateManager.getInstance().getState().availableRoutes);
const setText = (node: Element, text: string) => {
  if (node.textContent !== text) node.textContent = text;
};

interface WatchContext {
  getWalk: () => StopWalk | null;
  isRevised: (key: string) => boolean;
  onReplacement: (previous: string, next: string) => void;
}

/** A watch belongs to a visit. It survives ETA changes and minimizing the
 * stop, but only a deliberate tap can move it to a different visit. */
export class DepartureWatch {
  private host?: HTMLElement;
  private tab?: HTMLElement;
  private watched?: VisitChoice;
  private rows = new Map<string, IPrediction>();
  private available = false;
  private checkedAt: number | null = null;
  private fetchedAt?: number;
  private clockOffsetMs = 0;
  private check?: IWatchedVisit;
  private active = true;
  private reminder = 0;
  private fired = false;
  private reminderNeedsReceipt = false;
  private announcedCancellation = false;
  private option = new OptionAnnouncement();
  private reinstated = false;
  private offered?: VisitChoice;

  constructor(
    private stop: Pick<IStop, 'stopId' | 'stopName'>,
    private onBack: () => void,
    private context: WatchContext
  ) {}

  get isWatching(): boolean { return Boolean(this.watched); }
  get current(): IPrediction | undefined { return this.watched?.row; }

  mount(host: HTMLElement): void {
    this.tab = undefined;
    this.host = host;
    host.className = 'departure-watch';
    host.innerHTML = `
      <div class="departure-watch__heading"><strong data-watch-title></strong><button type="button" data-watch-back>All arrivals</button></div>
      <p class="departure-watch__caption" data-watch-caption></p>
      <strong class="departure-watch__countdown" data-watch-countdown aria-live="off" tabindex="-1"></strong>
      <p class="departure-watch__clock" data-watch-clock></p>
      <p class="departure-watch__status" data-watch-status role="status" aria-atomic="true"></p>
      <p class="departure-watch__alternative" data-watch-alternative hidden><strong></strong><span></span><small hidden></small></p>
      <label class="departure-watch__reminder">On-screen reminder<select data-watch-reminder><option value="0">Off</option><option value="2">2 min before</option><option value="5">5 min before</option></select></label>
      <div class="departure-watch__actions"><button type="button" data-watch-next>Next departure</button><button type="button" data-watch-share>Share departure</button></div>
      <p class="departure-watch__note">Keep this card open for timed reminders.</p>`;
    host.querySelector('[data-watch-back]')!.addEventListener('click', () => this.close());
    host.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && this.watched) {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    });
    const select = host.querySelector<HTMLSelectElement>('[data-watch-reminder]')!;
    select.value = String(this.reminder);
    select.addEventListener('change', () => {
      const minutes = select.value === '2' ? 2 : select.value === '5' ? 5 : 0;
      if (minutes !== this.reminder) { this.fired = false; this.reminderNeedsReceipt = false; }
      this.reminder = minutes;
      this.tick();
    });
    host.querySelector('[data-watch-next]')!.addEventListener('click', () => {
      const shown = this.offered;
      this.tick(); // A walk, ETA or freshness boundary may have changed since paint.
      if (!this.watched || !shown || this.offered?.key !== shown.key || !this.ready()) return;
      const previous = this.watched;
      this.choose(this.offered);
      if (previous.row.notRunning) this.context.onReplacement(previous.key, shown.key);
    });
    const share = host.querySelector<HTMLButtonElement>('[data-watch-share]')!;
    share.addEventListener('click', () => {
      if (!this.watched) return;
      void shareDepartureSummary(this.watched.row, this.stop, {
        available: this.ready(), missing: !this.rows.has(this.watched.key),
        checkedAt: this.checkedAt
      }, share, showToast);
    });
    this.tick();
  }

  /** Announce in the visible tab, never in the detached card. */
  dock(tab: HTMLElement): void {
    if (!this.watched || this.tab === tab) return;
    this.tab = tab;
    if (this.fired) this.reminderNeedsReceipt = true;
    this.tick();
  }

  start(key: string, row: IPrediction): void {
    this.reminder = 0;
    if (this.host) this.host.querySelector<HTMLSelectElement>('[data-watch-reminder]')!.value = '0';
    this.choose({ key, row });
  }

  private choose(visit: VisitChoice): void {
    this.watched = visit;
    this.check = undefined;
    this.announcedCancellation = false;
    this.option.reset();
    this.reinstated = false;
    this.fired = false;
    this.reminderNeedsReceipt = false;
    const live = document.querySelector('[data-watch-live]');
    if (live) setText(live, '');
    this.tick();
    this.host?.querySelector<HTMLElement>('[data-watch-countdown]')?.focus();
  }

  close(): void {
    this.option.reset();
    const live = document.querySelector('[data-watch-live]');
    if (live) setText(live, '');
    this.watched = undefined;
    this.reminder = 0;
    this.fired = false;
    this.reminderNeedsReceipt = false;
    this.tick();
    this.onBack();
  }

  update(rows: Map<string, IPrediction>, available: boolean, checkedAt: number | null,
    fetchedAt?: number, check?: IWatchedVisit, clockOffsetMs = 0): void {
    this.rows = rows;
    this.available = available;
    this.checkedAt = checkedAt;
    this.fetchedAt = fetchedAt;
    this.clockOffsetMs = clockOffsetMs;
    this.check = check && check.occurrenceId === this.current?.occurrenceId ? check : undefined;
    const current = this.watched && rows.get(this.watched.key);
    if (this.fired && (!available || !current || current.predictedArrivalTime !== this.current?.predictedArrivalTime))
      this.reminderNeedsReceipt = true;
    if (this.watched && available && this.check?.state !== 'unavailable' &&
        (fetchedAt === undefined || freshArrivals(fetchedAt, Date.now() + clockOffsetMs))) {
      const previous = this.watched.row;
      if (current && !pendingRestoration(previous, this.check))
        this.watched.row = current;
      else if (this.check?.state === 'cancelled')
        this.watched.row = { ...previous, notRunning: true, vid: undefined };
      else if (this.check?.state === 'missing' && previous.notRunning)
        this.watched.row = { ...previous, notRunning: false };
    }
    this.tick();
  }

  setActive(active: boolean): void {
    if (!active && this.fired) this.reminderNeedsReceipt = true;
    this.active = active;
    this.tick();
  }

  private ready(): boolean {
    return this.active && this.available && Boolean((this.tab ?? this.host)?.isConnected) &&
      !document.hidden && navigator.onLine !== false && this.check?.state !== 'unavailable' &&
      !(this.current && pendingRestoration(this.current, this.check)) &&
      freshArrivals(this.checkedAt ?? undefined, Date.now()) &&
      (this.fetchedAt === undefined || freshArrivals(this.fetchedAt, Date.now() + this.clockOffsetMs));
  }

  private announce(current: VisitChoice, ready: boolean, missing: boolean, next?: VisitChoice): void {
    const { row } = current;
    if (!ready || !row.occurrenceId || this.fetchedAt === undefined) return;
    const cancelled = Boolean(row.notRunning);
    const live = document.querySelector('[data-watch-live]');
    if (this.announcedCancellation === cancelled) {
      if (cancelled) this.option.update(next, this.checkedAt);
      return;
    }
    if (!cancelled && missing) return;
    this.announcedCancellation = cancelled;
    this.option.reset(next);
    this.reinstated = !cancelled;
    const trip = `${departureTitle(row)}, ${departureClock(row.predictedArrivalTime)} ET`;
    if (live) setText(live, cancelled ?
      `${trip} will not run. ${next ? 'Next option at ' + departureClock(next.row.predictedArrivalTime) + ' ET.' : 'Check arrivals.'}` :
      `${trip} is listed again. Check the updated time.`);
  }

  tick(): void {
    const host = this.host;
    if (!host) return;
    host.hidden = !this.watched;
    if (!this.watched) return;
    const { key, row } = this.watched;
    const missing = !this.rows.has(key);
    const cancelled = Boolean(row.notRunning);
    const fresh = this.ready();
    const ready = fresh && !missing && !cancelled;
    const now = Date.now() + this.clockOffsetMs;
    const alternative = cancelled && fresh ? findAlternative(this.watched, this.rows, {
      now, fetchedAt: this.fetchedAt, walk: this.context.getWalk(),
      revised: this.context.isRevised, scheduled: this.check?.scheduled
    }) : undefined;
    this.announce(this.watched, fresh, missing, alternative?.choice);
    if (this.tab) {
      const label = this.tab.querySelector('.map-popup-tab__label');
      const mode = cancelled ? 'cancelled' : this.reinstated && ready ? 'listed' : 'watching';
      if (mode === 'cancelled' && this.tab.dataset.watch !== mode && this.tab.parentElement)
        this.tab.parentElement.scrollLeft = 0;
      this.tab.dataset.watch = mode;
      const detail = cancelled
        ? alternative?.choice ? 'Next ' + departureClock(alternative.time)
          : !fresh ? 'Check updates' : 'See options'
        : !fresh ? 'Checking updates' : missing ? 'Check arrivals'
          : (this.reinstated ? 'Back · ' : '') + departureClock(row.predictedArrivalTime);
      const title = cancelled ? row.routeId + ' cancelled' : 'Watching ' + row.routeId;
      if (label) setText(label, title + '\n' + detail);
      this.tab.setAttribute('aria-label', `${title}. ${detail}. Show ${this.stop.stopName}`);
      return;
    }
    if (!ready && this.fired) this.reminderNeedsReceipt = true;
    const remaining = row.predictedArrivalTime - now;
    const seconds = Math.ceil(remaining / 1000);
    const time = seconds < -60 ? 'Estimate passed' : seconds <= 0 ? 'Due' :
      seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)} min`;
    const title = departureTitle(row);
    host.dataset.cancelled = String(cancelled);
    setText(host.querySelector('[data-watch-title]')!, `${title}${row.vid && row.vid !== 'Scheduled' ? ' · Bus ' + row.vid : ''}`);
    setText(host.querySelector('[data-watch-caption]')!, cancelled ? 'Scheduled arrival' : 'Estimated arrival');
    setText(host.querySelector('[data-watch-countdown]')!, cancelled ? NOT_RUNNING_LABEL : ready ? time : '—');
    setText(host.querySelector('[data-watch-clock]')!, `${ready || cancelled ? '' : 'Last shown · '}${departureClock(row.predictedArrivalTime)} ET${row.vid === 'Scheduled' ? ' · Scheduled' : ''}`);
    const reminder = host.querySelector<HTMLSelectElement>('[data-watch-reminder]')!;
    reminder.disabled = !ready;
    const lock = activeRide();
    const enabled = lock && lock.occurrenceId === row.occurrenceId && lock.stopId === row.stopId;
    const label = host.parentElement?.querySelector('[data-lock-screen] span');
    if (label) setText(label, enabled ? 'Alerts on' : 'Lock screen');
    let status = cancelled ? !fresh ? 'Last notice · Waiting for fresh updates.' : 'This trip will not run.' :
      missing ? 'No longer in the latest arrivals. Choose another departure or refresh.' :
      !ready ? `Waiting for fresh arrival times.${this.reminder ? ' Reminder paused.' : ''}` :
      this.fired ? this.reminderNeedsReceipt ? 'Reminder already shown. Check the updated estimate above.' : `${title} is expected within ${this.reminder} min.` :
      this.reminder ? `Reminder set for ${this.reminder} min before the estimate.` :
      row.occurrenceId?.startsWith('["prt",') ?
        enabled ? 'Cancellation alerts stay on when you close the map.' :
        lock ? 'Lock screen alerts are still on for ' + lock.routeId + ' at ' + departureClock(lock.eta) + ' ET.' :
        'Tap Lock screen to get cancellation alerts with the map closed.' :
        'Times may change as the bus approaches.';
    if (ready && this.reminder && !this.fired && remaining >= 0 && remaining <= this.reminder * 60_000) {
      this.fired = true;
      status = `${title} is expected within ${this.reminder} min.`;
    }
    if (ready && remaining < -60_000) status = 'This estimate has passed. Check the latest arrivals.';
    if (ready && this.reinstated) status = 'Listed again. ' + status;
    const statusNode = host.querySelector<HTMLElement>('[data-watch-status]')!;
    statusNode.dataset.reminded = String(this.fired && ready);
    statusNode.setAttribute('aria-live', cancelled ? 'off' : 'polite');
    statusNode.hidden = cancelled && fresh;
    setText(statusNode, status);
    const panel = host.querySelector<HTMLElement>('[data-watch-alternative]')!;
    const button = host.querySelector<HTMLButtonElement>('[data-watch-next]')!;
    // Legacy rows without a branch still allow a manual same-line browse,
    // never a claim that an unidentified trip is reachable.
    const browse = !cancelled || (!row.destination && this.fetchedAt === undefined);
    this.offered = !fresh ? undefined : browse ? laterVisits(this.watched, this.rows, now)[0] : alternative?.choice;
    panel.hidden = !cancelled || !fresh;
    panel.dataset.mode = alternative?.mode ?? 'none';
    setText(panel.querySelector('strong')!, alternative ?
      (alternative.choice ? (alternative.earlier ? 'Live ' : 'Next ') + row.routeId :
        alternative.mode === 'uncertain' ? 'Check time' : 'Scheduled') + ' · ' + departureClock(alternative.time) + ' ET'
      : 'No confirmed alternative yet');
    setText(panel.querySelector('span')!, alternative?.note ?? 'Check all arrivals or refresh for later buses.');
    const earlier = panel.querySelector('small')!;
    earlier.hidden = !alternative?.earlier;
    setText(earlier, alternative?.earlier ?? '');
    button.disabled = !this.offered;
    button.hidden = cancelled && !this.offered;
    setText(button, alternative?.choice ? 'Watch ' + departureClock(alternative.time) : 'Next departure');
  }
}

