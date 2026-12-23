/** @jest-environment jsdom */
import {
  clearLocationFeedback,
  showLocationFeedback,
  showLocationProgress
} from '../../client/scripts/components/location-feedback';
import type { LocationFailure } from '../../client/scripts/services/geolocation-controller';

const card = () => document.querySelector<HTMLElement>('#location-feedback');
const retry = () =>
  document.querySelector<HTMLButtonElement>('.location-feedback__retry')!;
const dismiss = () =>
  document.querySelector<HTMLButtonElement>('.location-feedback__dismiss')!;
const help = () =>
  document.querySelector<HTMLDetailsElement>('.location-feedback__help')!;

function withHeader(): HTMLButtonElement {
  document.body.insertAdjacentHTML(
    'afterbegin',
    '<app-header><span class="app-page-context">Map</span></app-header>'
  );
  showLocationFeedback('denied', jest.fn());
  return document.querySelector<HTMLButtonElement>('.location-status')!;
}

beforeEach(() => {
  document.body.innerHTML =
    '<main class="map-container"><button id="recenter-btn">My location</button></main><button id="elsewhere">Other action</button>';
});

afterEach(() => {
  clearLocationFeedback();
  jest.restoreAllMocks();
});

test.each<[LocationFailure, string]>([
  ['denied', 'Location access is blocked'],
  ['unavailable', 'Your location is temporarily unavailable'],
  ['timeout', 'Finding your location took too long'],
  ['unsupported', 'Location is not supported here']
])('explains %s with a distinct polite message', (kind, title) => {
  showLocationFeedback(kind, jest.fn());
  expect(card()?.parentElement?.className).toBe('map-container');
  expect(card()?.querySelector('h2')?.textContent).toBe(title);
  expect(card()?.getAttribute('role')).not.toBe('alert');
  const status = card()?.querySelector('[role="status"]');
  expect(status?.getAttribute('aria-live')).toBe('polite');
  expect(status?.getAttribute('aria-atomic')).toBe('true');
  expect(status?.querySelector('button, details')).toBeNull();
  expect(card()?.textContent).toContain(
    'You can still browse routes or choose a starting point.'
  );
  if (kind === 'timeout') {
    expect(status?.textContent).not.toMatch(/denied|blocked|permission/i);
    expect(help().hidden).toBe(true);
  }
});

test('shows recovery guidance only for denied access and keeps it collapsed', () => {
  showLocationFeedback('denied', jest.fn());
  expect(help().hidden).toBe(false);
  expect(help().open).toBe(false);
  expect(help().querySelector('summary')?.textContent).toBe(
    'Location settings help'
  );
  expect(help().textContent).toContain('Safari Websites');
  expect(help().textContent).toContain('Website Settings → Location');
  expect(help().textContent).toContain('If it already says Allow');
  help().open = true;
  showLocationFeedback('timeout', jest.fn());
  expect(help().hidden).toBe(true);
  expect(help().open).toBe(false);
});

test('passive failures leave the map interactive and update a single header button', () => {
  const other = document.getElementById('elsewhere')!;
  other.focus();
  const button = withHeader();
  expect(button.textContent).toBe('GPS blocked');
  expect(button.getAttribute('aria-controls')).toBe(card()?.id);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(card()?.hidden).toBe(true);
  expect(document.activeElement).toBe(other);
  for (const [failure, label] of [
    ['timeout', 'GPS timeout'], ['unavailable', 'No GPS fix'], ['unsupported', 'No GPS']
  ] as const) {
    showLocationFeedback(failure, jest.fn());
    expect(button.textContent).toBe(label);
    expect(card()?.hidden).toBe(true);
  }
  expect(document.querySelectorAll('.location-status')).toHaveLength(1);
  button.click();
  expect(retry().hidden).toBe(true);
  expect(help().hidden).toBe(true);
});

test('help expands explicitly, closes on Escape and stays closed on another denial', () => {
  const button = withHeader();
  button.click();
  expect(document.activeElement).toBe(dismiss());
  expect(button.getAttribute('aria-expanded')).toBe('true');
  help().open = true;
  retry().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(card()?.hidden).toBe(true);
  expect(help().open).toBe(false);
  expect(document.activeElement).toBe(button);
  showLocationFeedback('denied', jest.fn());
  expect(card()?.hidden).toBe(true);
  showLocationProgress();
  expect(document.querySelector('.location-status')?.textContent).toBe('Finding GPS…');
  showLocationFeedback('denied', jest.fn());
  expect(card()?.hidden).toBe(false);
  dismiss().click();
  expect(card()?.hidden).toBe(true);
  expect(document.activeElement).toBe(document.querySelector('.location-status'));
  clearLocationFeedback();
  expect(button.isConnected).toBe(false);
  expect(document.activeElement?.id).toBe('recenter-btn');
});

test.each(['pointerdown', 'keydown', 'focusin', 'input'])(
  'a newer %s leaves a delayed error collapsed',
  (event) => {
    withHeader();
    showLocationProgress();
    document.getElementById('elsewhere')!.dispatchEvent(new Event(event, { bubbles: true }));
    showLocationFeedback('denied', jest.fn());
    expect(card()?.hidden).toBe(true);
    expect(document.querySelector('.location-status')?.textContent).toBe('GPS blocked');
    expect(document.activeElement).not.toBe(dismiss());
  }
);

test('expanded recovery help pauses toasts until the panel is closed', () => {
  const button = withHeader();
  const toast = document.createElement('div');
  toast.className = 'toast-notification';
  document.body.append(toast);
  button.click();
  expect(toast.hidden).toBe(true);
  dismiss().click();
  expect(toast.hidden).toBe(false);
  button.click();
  clearLocationFeedback();
  expect(toast.hidden).toBe(false);
});

test('tapping or tabbing away dismisses the explanation without taking focus', () => {
  const button = withHeader();
  const other = document.getElementById('elsewhere')!;
  button.click();
  other.focus();
  expect(card()?.hidden).toBe(true);
  expect(document.activeElement).toBe(other);
  button.click();
  retry().dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(card()?.hidden).toBe(false);
  other.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(card()?.hidden).toBe(true);
  button.click();
  button.click();
  expect(card()?.hidden).toBe(true);
});

test('replacing the header or map removes stale controls and listeners', () => {
  const old = withHeader();
  old.click();
  card()!.remove();
  showLocationFeedback('denied', jest.fn());
  const current = document.querySelector<HTMLButtonElement>('.location-status')!;
  expect(current).not.toBe(old);
  expect(old.isConnected).toBe(false);
  old.click();
  expect(card()?.hidden).toBe(true);
  current.click();
  expect(card()?.hidden).toBe(false);
  current.remove();
  showLocationFeedback('denied', jest.fn());
  expect(document.querySelectorAll('#location-feedback')).toHaveLength(1);
  expect(card()?.hidden).toBe(true);
});

test('retry removes the card before invoking the callback synchronously', () => {
  const onRetry = jest.fn(() => expect(card()).toBeNull());
  showLocationFeedback('timeout', onRetry);
  retry().focus();
  retry().click();
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(document.activeElement?.id).toBe('recenter-btn');
});

test('choosing an origin opens the picker synchronously and keeps the opening tap inside it', () => {
  const picker = document.createElement('location-search');
  picker.innerHTML = '<h2 tabindex="-1" data-start-heading>Starting point</h2>';
  const open = jest.fn();
  Object.assign(picker, { open });
  document.querySelector('.map-container')!.append(picker);
  const onRetry = jest.fn();
  const outside = jest.fn();
  document.addEventListener('click', outside);
  try {
    showLocationFeedback('denied', onRetry);
    card()!.querySelector<HTMLButtonElement>('[data-choose-start]')!.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(picker.firstElementChild);
    expect(outside).not.toHaveBeenCalled();
    expect(onRetry).not.toHaveBeenCalled();
  } finally {
    document.removeEventListener('click', outside);
  }
});

test('dismiss restores focus without starting a retry or removing other UI', () => {
  const onRetry = jest.fn();
  showLocationFeedback('denied', onRetry);
  const unrelated = document.createElement('div');
  unrelated.id = 'unrelated';
  document.querySelector('.map-container')!.append(unrelated);
  expect(dismiss().getAttribute('aria-label')).toBe('Dismiss location message');
  dismiss().focus();
  dismiss().click();
  expect(card()).toBeNull();
  expect(document.activeElement?.id).toBe('recenter-btn');
  expect(onRetry).not.toHaveBeenCalled();
  expect(unrelated.isConnected).toBe(true);
});

test('repeated failures reuse one card, keep focus, and replace the callback', () => {
  const firstRetry = jest.fn();
  const latestRetry = jest.fn();
  showLocationFeedback('denied', firstRetry);
  const initial = card();
  const summary = help().querySelector('summary')!;
  help().open = true;
  summary.focus();
  showLocationFeedback('denied', latestRetry, true);
  expect(document.querySelectorAll('#location-feedback')).toHaveLength(1);
  expect(card()).toBe(initial);
  expect(document.activeElement).toBe(summary);
  expect(help().open).toBe(true);
  expect(card()?.textContent).toContain('Showing your last known location.');
  retry().click();
  expect(firstRetry).not.toHaveBeenCalled();
  expect(latestRetry).toHaveBeenCalledTimes(1);
});

test('unsupported location hides retry and moves focus off the hidden control', () => {
  const onRetry = jest.fn();
  showLocationFeedback('unavailable', onRetry);
  retry().focus();
  showLocationFeedback('unsupported', onRetry);
  expect(retry().hidden).toBe(true);
  expect(help().hidden).toBe(true);
  expect(document.activeElement).toBe(dismiss());
  retry().click();
  expect(onRetry).not.toHaveBeenCalled();
});

test('detached controls cannot retry again or clear newer feedback', () => {
  const onRetry = jest.fn();
  showLocationFeedback('timeout', onRetry);
  const oldRetry = retry();
  const oldDismiss = dismiss();
  oldRetry.click();
  showLocationFeedback('unavailable', jest.fn());
  oldRetry.click();
  oldDismiss.click();
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(card()?.querySelector('h2')?.textContent).toBe(
    'Your location is temporarily unavailable'
  );
});

test('changing away from denied does not leave focus inside hidden help', () => {
  showLocationFeedback('denied', jest.fn());
  help().querySelector('summary')!.focus();
  showLocationFeedback('unavailable', jest.fn());
  expect(document.activeElement).toBe(retry());
});

test('uses DOM text nodes and safely handles an unexpected failure value', () => {
  const htmlSetter = jest
    .spyOn(Element.prototype, 'innerHTML', 'set')
    .mockImplementation(() => {
      throw new Error('Feedback must not parse HTML');
    });
  showLocationFeedback(
    '<img src=x onerror=alert(1)>' as LocationFailure,
    jest.fn()
  );
  expect(htmlSetter).not.toHaveBeenCalled();
  expect(card()?.querySelector('img, script, svg')).toBeNull();
  expect(card()?.querySelector('h2')?.textContent).toBe(
    'Your location is temporarily unavailable'
  );
});

test('clearing is idempotent and does not steal focus from another action', () => {
  showLocationFeedback('timeout', jest.fn());
  document.querySelector<HTMLButtonElement>('#elsewhere')!.focus();
  clearLocationFeedback();
  clearLocationFeedback();
  expect(document.activeElement?.id).toBe('elsewhere');
});

test('clearing tolerates a missing recenter button without leaving a card', () => {
  showLocationFeedback('timeout', jest.fn());
  retry().focus();
  document.querySelector('#recenter-btn')!.remove();
  expect(clearLocationFeedback).not.toThrow();
  expect(card()).toBeNull();
});

test('showing without a map is safe and can recover after the map mounts', () => {
  document.querySelector('.map-container')!.remove();
  showLocationFeedback('timeout', jest.fn());
  expect(card()).toBeNull();
  const container = document.createElement('div');
  container.className = 'map-container';
  document.body.append(container);
  showLocationFeedback('timeout', jest.fn());
  expect(card()?.parentElement).toBe(container);
});
