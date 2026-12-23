import type { LocationFailure } from '../services/geolocation-controller';
import { syncFeedbackVisibility } from '../utils/feedback-visibility';
import type { ILocationSearchElement } from './location-search';

interface LocationFeedback {
  card: HTMLElement;
  toggle: HTMLButtonElement | null;
  listeners: AbortController;
  title: HTMLElement;
  message: HTMLElement;
  fallback: HTMLElement;
  help: HTMLDetailsElement;
  retry: HTMLButtonElement;
  dismiss: HTMLButtonElement;
  onRetry: () => void;
}

let feedback: LocationFeedback | null = null;
let progress: { status: HTMLElement; intent: AbortController } | null = null;

const shortLabel: Record<LocationFailure, string> = {
  denied: 'GPS blocked',
  timeout: 'GPS timeout',
  unavailable: 'No GPS fix',
  unsupported: 'No GPS'
};

// Passive failures belong outside the map. A shared stop, search results and
// the walking panel must remain usable even on a short landscape screen.
function createToggle(card: HTMLElement): HTMLButtonElement | null {
  const context = document.querySelector('app-header .app-page-context');
  if (!context) return null;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'location-status';
  toggle.setAttribute('aria-controls', card.id);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-live', 'polite');
  toggle.setAttribute('aria-atomic', 'true');
  context.before(toggle);
  card.hidden = true;
  return toggle;
}

function setExpanded(entry: LocationFeedback, open: boolean, focus = true): void {
  if (feedback !== entry || !entry.toggle) return;
  entry.card.hidden = !open;
  entry.toggle.setAttribute('aria-expanded', String(open));
  if (open) entry.card.scrollTop = 0;
  else entry.help.open = false;
  syncFeedbackVisibility();
  if (focus) (open ? entry.dismiss : entry.toggle).focus({ preventScroll: true });
}

function failureCopy(kind: LocationFailure): [string, string] {
  switch (kind) {
    case 'denied':
      return [
        'Location access is blocked',
        'Your browser or device is not allowing this site to use your location. Check location settings, then try again.'
      ];
    case 'timeout':
      return [
        'Finding your location took too long',
        'Your device may need more time to find you. Try again in a moment.'
      ];
    case 'unsupported':
      return [
        'Location is not supported here',
        'This browser cannot provide your location. Open ScottyGo in a browser with location support.'
      ];
    default:
      return [
        'Your location is temporarily unavailable',
        'Your device could not determine your location. Check your connection and try again.'
      ];
  }
}

function createFeedback(container: Element): LocationFeedback {
  const card = document.createElement('section');
  card.id = 'location-feedback';
  card.className = 'location-feedback';
  card.setAttribute('aria-labelledby', 'location-feedback-title');

  const status = document.createElement('div');
  status.className = 'location-feedback__status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const title = document.createElement('h2');
  title.id = 'location-feedback-title';
  const message = document.createElement('p');
  status.append(title, message);

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'location-feedback__dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss location message');
  dismiss.textContent = '×';

  const fallback = document.createElement('p');
  fallback.className = 'location-feedback__fallback';

  const help = document.createElement('details');
  help.className = 'location-feedback__help';
  const summary = document.createElement('summary');
  summary.textContent = 'Location settings help';
  const instructions = document.createElement('ol');
  for (const text of [
    'On iPhone, open Settings → Privacy & Security → Location Services and make sure Location Services is on.',
    'In Location Services, select Safari Websites and allow access while using the app.',
    'In Safari, open this site’s Page Menu → Website Settings → Location and choose Allow. If it already says Allow, check the device settings above.',
    'Return to ScottyGo and choose Try again. In other browsers, check this site’s location permission and your device’s location settings.'
  ]) {
    const step = document.createElement('li');
    step.textContent = text;
    instructions.append(step);
  }
  help.append(summary, instructions);

  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'location-feedback__retry';
  retry.textContent = 'Try again';
  const choose = document.createElement('button');
  choose.type = 'button';
  choose.dataset.chooseStart = '';
  choose.textContent = 'Choose a starting point';
  const picker = container.querySelector<ILocationSearchElement>('location-search');
  choose.hidden = typeof picker?.open !== 'function';

  const entry: LocationFeedback = {
    card,
    toggle: createToggle(card),
    listeners: new AbortController(),
    title,
    message,
    fallback,
    help,
    retry,
    dismiss,
    onRetry: () => {}
  };
  const { toggle } = entry;
  if (toggle) {
    toggle.addEventListener('click', () => setExpanded(entry, card.hidden));
    const outside = (event: Event) => {
      if (card.hidden || !(event.target instanceof Node)) return;
      if (!card.contains(event.target) && !toggle.contains(event.target))
        setExpanded(entry, false, false);
    };
    const options = { capture: true, signal: entry.listeners.signal };
    document.addEventListener('pointerdown', outside, options);
    document.addEventListener('focusin', outside, options);
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(entry, false);
    });
  }
  dismiss.addEventListener('click', () => {
    if (toggle) setExpanded(entry, false);
    else if (feedback === entry) clearLocationFeedback();
  });
  retry.addEventListener('click', () => {
    if (feedback !== entry || retry.hidden) return;
    const onRetry = entry.onRetry;
    clearLocationFeedback();
    // Keep this synchronous so browser permission requests retain the gesture.
    onRetry();
  });
  choose.addEventListener('click', event => {
    event.stopPropagation();
    if (feedback !== entry || !picker?.isConnected || typeof picker.open !== 'function') return;
    if (toggle) setExpanded(entry, false, false);
    else clearLocationFeedback();
    picker.open();
    picker.querySelector<HTMLElement>('[data-start-heading]')?.focus({preventScroll:true});
  });
  const actions = document.createElement('div');
  actions.className = 'location-feedback__actions';
  actions.append(retry, choose);
  card.append(status, dismiss, fallback, help, actions);
  container.append(card);
  return entry;
}

/** A newer map action takes precedence over a delayed permission error. */
export function cancelPendingLocationHelp(): void {
  progress?.intent.abort();
}

/** A pending retry must not leave a timed toast over its own result. */
export function showLocationProgress(): void {
  clearLocationFeedback();
  const context = document.querySelector('app-header .app-page-context');
  if (!context) return;
  const status = document.createElement('span');
  status.className = 'location-status';
  status.setAttribute('role', 'status');
  context.before(status);
  status.textContent = 'Finding GPS…';
  const intent = new AbortController();
  progress = { status, intent };
  for (const type of ['pointerdown', 'keydown', 'focusin', 'input']) {
    document.addEventListener(type, cancelPendingLocationHelp, {
      capture: true, signal: intent.signal
    });
  }
}

/** Nonmodal feedback: the map stays available while location recovers. */
export function showLocationFeedback(
  kind: LocationFailure,
  onRetry: () => void,
  hasLastKnown = false
): void {
  const container = document.querySelector('.map-container');
  if (!container) return;
  const expand = progress && !progress.intent.signal.aborted;
  if (!feedback?.card.isConnected || feedback.toggle?.isConnected === false) {
    clearLocationFeedback();
    feedback = createFeedback(container);
  }
  const entry = feedback;
  entry.onRetry = onRetry;

  const [title, message] = failureCopy(kind);
  const label = shortLabel[kind] || shortLabel.unavailable;
  if (entry.toggle && entry.toggle.textContent !== label) {
    entry.toggle.textContent = label;
    entry.toggle.setAttribute('aria-label', label + '. Location help');
  }
  if (entry.title.textContent !== title) entry.title.textContent = title;
  if (entry.message.textContent !== message)
    entry.message.textContent = message;
  entry.fallback.textContent = hasLastKnown
    ? 'Showing your last known location.'
    : 'You can still browse routes or choose a starting point.';

  const focusInHelp = entry.help.contains(document.activeElement);
  const focusOnRetry = document.activeElement === entry.retry;
  entry.help.hidden = kind !== 'denied';
  entry.retry.hidden = kind === 'unsupported';
  if (entry.help.hidden) entry.help.open = false;
  if (expand && entry.card.hidden) setExpanded(entry, true);
  if (
    (focusInHelp && entry.help.hidden) ||
    (focusOnRetry && entry.retry.hidden)
  )
    (entry.retry.hidden ? entry.dismiss : entry.retry).focus({
      preventScroll: true
    });
}

export function clearLocationFeedback(): void {
  cancelPendingLocationHelp();
  progress?.status.remove();
  progress = null;
  const entry = feedback;
  if (!entry) return;
  const restoreFocus =
    entry.card.contains(document.activeElement) || entry.toggle === document.activeElement;
  // Release ownership before focusing: a focus handler may show fresh feedback.
  feedback = null;
  entry.listeners.abort();
  entry.toggle?.remove();
  entry.card.remove();
  syncFeedbackVisibility();
  if (restoreFocus)
    document
      .querySelector<HTMLElement>('#recenter-btn')
      ?.focus({ preventScroll: true });
}
