import type { IPrediction } from '../../../common/transit.interface';
import type { RideConfig, RideSettings, RideStatus } from '../../../common/ride-alerts';
import { departureClock } from '../../../common/departure-alternative';
import { mapIcon } from '../utils/map-icon';
import {
  AlertError, channel, disableRide, enrollRide, openSafari, prepareWorker,
  rideConfig, rideStatus
} from '../utils/ride-channel';

export const canWatchInBackground = (row?: IPrediction) =>
  Boolean(row?.occurrenceId?.startsWith('["prt",') && /^\d{1,12}$/.test(row.stopId));

const label = (route: string, time: number, stop: string) =>
  route + ' · ' + departureClock(time) + ' ET · Stop ' + stop;

function message(error: unknown) {
  if (error instanceof AlertError) {
    if (error.status === 400)
      return 'This browser’s push service is unsupported. Try the iPhone Home Screen app, Chrome or Firefox.';
    if (error.status === 403)
      return 'Notifications are off. Allow ScottyGo in Settings → Notifications, then try again.';
    if (error.status === 409)
      return 'This departure could not be confirmed. Refresh arrivals and choose a live PRT trip within two hours.';
    if (error.status === 429)
      return 'An alert is already pending or there were too many requests. Please wait a minute.';
    if (error.status === 423)
      return 'This device is linked to an earlier alert. Try again when it ends, within two hours.';
    if (error.status === 507)
      return 'Alerts are at capacity. Keep the departure open for updates and try again later.';
  }
  return 'Could not reach the alert service. Check your connection and try again.';
}

function watchSummary(watch: NonNullable<RideStatus['watch']>) {
  const name = label(watch.routeId, watch.eta, watch.stopId);
  if (watch.delivery === 'failed') return 'Delivery stopped · ' + name + '. Enable again to reconnect.';
  const state = watch.delivery === 'retrying' ? 'Retrying delivery' :
    watch.state === 'cancelled' ? 'Cancelled' :
    watch.state !== 'listed' || Date.now() - watch.lastChecked > 90_000 ? 'Awaiting live data' : 'Alerts on';
  return state + ' · ' + name + '. Ends at ' + departureClock(watch.expiresAt) + ' ET.';
}

function testSummary(test: RideStatus['test']) {
  if (!test) return '';
  if (test.state === 'queued') return 'Test queued. Lock your screen now. Look for a sample 61C alert.';
  if (test.state === 'failed') return 'Test failed. Check notification settings and try again in a minute.';
  return 'Push service accepted the test. If it hasn’t appeared, check Lock Screen and Focus settings.';
}

export function openRideAlerts(row?: IPrediction, walk: number | null = null, buffer = 2) {
  if (document.querySelector('#ride-sheet')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'ride-sheet';
  dialog.className = 'ride-sheet';
  dialog.setAttribute('aria-labelledby', 'ride-title');
  dialog.innerHTML = `
    <header>
      <span class="ride-sheet__icon">${mapIcon('notifications_none')}</span>
      <h2 id="ride-title">Lock screen alerts</h2>
      <button type="button" data-close aria-label="Close alert settings" autofocus>${mapIcon('close')}</button>
    </header>
    <div class="ride-sheet__body">
      <p data-intro>Get a cancellation alert and the next confirmed bus that fits your walk, even with ScottyGo closed.</p>
      <section class="ride-sheet__install" hidden>
        <h3>Set up on iPhone</h3>
        <ol>
          <li>In Safari, tap ${mapIcon('ios_share')} <b>Share</b> → <b>Add to Home Screen</b>.</li>
          <li>Keep <b>Open as Web App</b> on if shown. Tap <b>Add</b> and open the ScottyGo icon.</li>
          <li>Tap ${mapIcon('tune')} <b>Map options</b> → <b>Lock screen alerts</b> to send a test.</li>
        </ol>
        <p>Requires iOS 16.4 or later. Choose your departure from the Home Screen app.</p>
        <button type="button" class="ride-sheet__primary" data-safari hidden>Open in browser</button>
      </section>
      <div class="ride-sheet__card" data-active hidden>
        <span></span>
        <button type="button" data-open-stop>View stop</button>
      </div>
      <form hidden>
        <h3 data-trip></h3>
        <div class="ride-sheet__fields">
          <label>Walk in minutes<input type="number" min="0" max="90" step="1" inputmode="numeric" placeholder="Unknown" /></label>
          <label>Extra time<select><option value="2">2 min</option><option value="5">5 min</option></select></label>
        </div>
        <p>Enter 0 at the stop. Leave blank for suggestions that assume you’re already there.</p>
        <button class="ride-sheet__primary" type="submit">Enable for this trip</button>
      </form>
      <p data-guide hidden>At a stop, select one PRT departure, tap <b>Watch departure</b>, then <b>Lock screen</b>.</p>
      <button type="button" class="ride-sheet__test" data-test hidden>Send test in 15s</button>
      <p data-result role="status" aria-atomic="true"></p>
      <p data-feedback role="status" aria-atomic="true">Checking availability…</p>
      <button type="button" data-retry hidden>Try again</button>
      <button type="button" data-off hidden>Turn off alerts on this device</button>
      <small hidden>One trip on this device, for up to two hours. Closing the map keeps alerts on. No background GPS.</small>
    </div>`;
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const button = (selector: string) => get<HTMLButtonElement>(selector);
  const form = get<HTMLFormElement>('form');
  const input = get<HTMLInputElement>('input');
  const select = get<HTMLSelectElement>('select');
  const submit = button('[type="submit"]');
  const test = button('[data-test]');
  const off = button('[data-off]');
  const feedback = get('[data-feedback]');
  const result = get('[data-result]');
  const active = get('[data-active]');
  const activeText = get('[data-active] span');
  const openStop = button('[data-open-stop]');
  const retry = button('[data-retry]');
  const install = get('.ride-sheet__install');
  const safari = button('[data-safari]');
  input.value = walk === null || walk > 90 ? '' : String(Math.max(0, Math.ceil(walk)));
  select.value = buffer === 5 ? '5' : '2';
  if (row) get('[data-trip]').textContent = label(row.routeId, row.predictedArrivalTime, row.stopId);

  let registration: ServiceWorkerRegistration | undefined;
  let config: RideConfig | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let generation = 0;
  let status: RideStatus = {};

  function render() {
    const { watch, test: sample } = status;
    const same = watch && watch.occurrenceId === row?.occurrenceId && row?.stopId === watch.stopId;
    const summary = watch ? watchSummary(watch) : '';
    active.hidden = !summary;
    if (activeText.textContent !== summary) activeText.textContent = summary;
    openStop.hidden = !watch || watch.stopId === row?.stopId;
    get('[data-trip]').hidden = Boolean(same);
    const text = testSummary(sample);
    if (result.textContent !== text) result.textContent = text;
    submit.textContent = !watch ? 'Enable for this trip' : same ? 'Update this alert' : 'Replace current alert';
    test.disabled = busy || !!sample;
    submit.disabled = off.disabled = busy;
    off.hidden = !watch && !sample;
    get('[data-guide]').hidden = !form.hidden || !install.hidden || !config || !!watch;
    get('small').hidden = !install.hidden || (!config && !watch);
    if (registration && Notification.permission === 'denied') {
      feedback.textContent = message(new AlertError(403));
      submit.disabled = test.disabled = true;
    } else if (registration && Notification.permission === 'granted' &&
        feedback.textContent === message(new AlertError(403)))
      feedback.textContent = '';
  }

  async function refresh(initial = false) {
    const id = ++generation;
    clearTimeout(timer);
    try {
      const value = await rideStatus();
      if (!dialog.open || id !== generation) return;
      status = value;
      if (initial && row && value.watch && value.watch.occurrenceId === row.occurrenceId &&
          value.watch.stopId === row.stopId) {
        input.value = value.watch.walkMinutes === null ? '' : String(value.watch.walkMinutes);
        select.value = String(value.watch.bufferMinutes);
      }
      render();
    } catch (error) {
      if (id === generation) {
        feedback.textContent = message(error);
        retry.hidden = false;
      }
    }
    if (dialog.open && id === generation && (status.test || status.watch))
      timer = setTimeout(() => void refresh(), status.test?.state === 'queued' ? 3500 : 15000);
  }

  async function load() {
    retry.hidden = true;
    feedback.textContent = 'Checking availability…';
    try {
      const mode = channel(true);
      if (mode === 'install' || mode === 'safari') {
        install.hidden = false;
        safari.hidden = mode === 'install';
        feedback.textContent = '';
        return;
      }
      const info = await rideConfig();
      if (!dialog.open) return;
      const provider = channel(info.native);
      if (provider === 'safari') {
        install.hidden = safari.hidden = false;
        feedback.textContent = '';
        // A suspended APNs configuration must not prevent opt-out.
        await refresh();
        return;
      }
      if (provider === 'unavailable') {
        feedback.textContent = 'Open ScottyGo in a browser with push notifications. On iPhone use the Home Screen app on iOS 16.4 or later.';
        await refresh();
        return;
      }
      if (provider === 'web') registration = await prepareWorker();
      if (!dialog.open) return;
      config = info;
      feedback.textContent = '';
      await refresh(true);
      test.textContent = 'Send test in ' + info.testDelaySeconds + 's';
      test.hidden = false;
      form.hidden = !canWatchInBackground(row) || !!row?.notRunning;
      render();
    } catch (error) {
      feedback.textContent = message(error);
      retry.hidden = false;
      await refresh();
    }
  }

  async function perform(action: 'off' | 'test' | 'watch', settings?: RideSettings) {
    if (busy || (action !== 'off' && !config)) return;
    busy = true;
    ++generation;
    clearTimeout(timer);
    feedback.textContent = action === 'off' ? 'Turning alerts off…' : 'Setting up alerts…';
    render();
    try {
      if (action === 'off') {
        await disableRide(registration);
        status = {};
      } else await enrollRide(config!, registration, settings);
      feedback.textContent = action === 'off' ? 'Alerts are off on this device.' :
        action === 'test' ? 'Lock your screen now.' : '';
    } catch (error) {
      feedback.textContent = message(error);
    } finally {
      busy = false;
      await refresh();
      render();
      if (status.test && feedback.textContent === 'Lock your screen now.') feedback.textContent = '';
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (row?.occurrenceId && form.reportValidity()) void perform('watch', {
      stopId: row.stopId, occurrenceId: row.occurrenceId,
      walkMinutes: input.value === '' ? null : input.valueAsNumber,
      bufferMinutes: select.value === '5' ? 5 : 2
    });
  };
  test.onclick = () => void perform('test');
  off.onclick = () => void perform('off');
  openStop.onclick = () => {
    const stop = status.watch?.stopId;
    if (!stop || !/^\d{1,12}$/.test(stop)) return;
    dialog.close();
    window.location.hash = '#/map?stop=' + stop;
  };
  retry.onclick = () => void load();
  safari.onclick = openSafari;
  button('[data-close]').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  const resume = () => { if (!document.hidden && !busy && config) void refresh(); };
  document.addEventListener('visibilitychange', resume);
  dialog.onclose = () => {
    ++generation;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', resume);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  void load();
  return dialog;
}
