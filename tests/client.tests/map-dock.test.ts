/** @jest-environment jsdom */
import {
  MAP_POPUP_ID,
  dismissPopup,
  dockPopup,
  hasPopup,
  minimizePopup,
  prepareForNewPopup,
  registerActivePopup
} from '../../client/scripts/utils/map-popup';

const container = () => document.querySelector<HTMLElement>('.map-container')!;
const chips = () =>
  [...document.querySelectorAll<HTMLButtonElement>('.map-popup-tab')].map(
    (chip) => chip.getAttribute('aria-label')
  );
const chip = (type: string) =>
  document.querySelector<HTMLButtonElement>(
    `.map-popup-tab[data-type="${type}"]`
  )!;

/** Put a card on the map the way the controllers do. */
function openCard(type: 'route' | 'stop' | 'bus', label: string, height = 240) {
  prepareForNewPopup(type);
  const card = document.createElement('div');
  card.id = MAP_POPUP_ID;
  card.className = 'map-popup';
  card.innerHTML = `<div class="map-popup__header"><strong>${label}</strong></div>`;
  Object.defineProperty(card, 'offsetHeight', { value: height });
  container().appendChild(card);
  const onRestore = jest.fn();
  registerActivePopup(type, label, onRestore);
  return onRestore;
}

beforeEach(() => {
  document.body.innerHTML =
    '<div class="map-container"><div class="map-dock"></div></div>';
});
afterEach(() => {
  dismissPopup();
  document.body.innerHTML = '';
});

test('chips live in the dock with a visible name and an action label', () => {
  openCard('stop', 'Forbes at Campus');
  openCard('bus', 'Bus 4100');
  const tabs = document.getElementById('map-popup-tabs')!;
  expect(tabs.parentElement).toBe(document.querySelector('.map-dock'));
  expect(tabs.getAttribute('role')).toBe('group');
  expect(chips()).toEqual(['Show Forbes at Campus']);
  const stopIcon = chip('stop').querySelector('svg.map-popup-tab__icon')!;
  expect(stopIcon.getAttribute('aria-hidden')).toBe('true');
  expect(stopIcon.querySelector('path')!.getAttribute('d')).toMatch(/^M/);
  expect(stopIcon.textContent).toBe('');
  expect(chip('stop').querySelector('.map-popup-tab__label')!.textContent).toBe(
    'Forbes at Campus'
  );
});

test('the open card reserves its height so nothing sits underneath it', () => {
  openCard('stop', 'Forbes at Campus', 300);
  expect(container().style.getPropertyValue('--map-card-space')).toBe('308px');
  minimizePopup('stop', 'Forbes at Campus', jest.fn());
  expect(container().style.getPropertyValue('--map-card-space')).toBe('');
});

test('the map hears when a card opens, grows or leaves', () => {
  const heard: number[] = [];
  const listen = () =>
    heard.push(document.getElementById(MAP_POPUP_ID)?.offsetHeight ?? 0);
  document.addEventListener('mapCardChanged', listen);
  try {
    openCard('stop', 'Forbes at Campus', 240);
    expect(heard.at(-1)).toBe(240);
    const count = heard.length;
    // The next card replaces it: the map learns of both steps.
    openCard('bus', 'Bus 4100', 180);
    expect(heard.slice(count)).toEqual([0, 180]);
    dismissPopup('bus');
    expect(heard.at(-1)).toBe(0);
  } finally {
    document.removeEventListener('mapCardChanged', listen);
  }
});

test('a docked selection opens its card only when the rider asks', () => {
  const open = jest.fn();
  dockPopup('route', 'McKeesport', open, '61C', '#1e7a4f');
  expect(hasPopup('route')).toBe(true);
  expect(document.getElementById(MAP_POPUP_ID)).toBeNull();
  expect(chips()).toEqual(['Show 61C McKeesport']);
  expect(
    chip('route').querySelector('.map-popup-tab__badge')!.getAttribute('style')
  ).toContain('background');
  chip('route').click();
  expect(open).toHaveBeenCalledTimes(1);
  expect(chips()).toEqual([]);
});

test('docking again updates the chip without losing a minimized card', () => {
  const restore = openCard('route', 'McKeesport');
  minimizePopup('route', 'McKeesport', restore, '61C');
  const fresh = jest.fn();
  dockPopup('route', 'McKeesport - Downtown', fresh, '61C');
  expect(chips()).toEqual(['Show 61C McKeesport - Downtown']);
  chip('route').click();
  // The minimized card comes back as it was instead of being rebuilt.
  expect(document.getElementById(MAP_POPUP_ID)).not.toBeNull();
  expect(fresh).not.toHaveBeenCalled();
});

test('docking leaves the open card of the same kind alone', () => {
  openCard('route', 'McKeesport');
  dockPopup('route', 'McKeesport', jest.fn(), '61C');
  expect(chips()).toEqual([]);
  expect(document.getElementById(MAP_POPUP_ID)).not.toBeNull();
});

test('a new card replaces an older chip of its own kind', () => {
  openCard('stop', 'Forbes at Campus');
  openCard('bus', 'Bus 4100');
  expect(chips()).toEqual(['Show Forbes at Campus']);
  openCard('stop', 'Fifth at Craig');
  // The bus card moves to the dock; the old stop chip is gone.
  expect(chips()).toEqual(['Show Bus 4100']);
  expect(hasPopup('stop')).toBe(true);
});

test('dismissing a kind removes both its card and its chip', () => {
  dockPopup('route', 'McKeesport', jest.fn(), '61C');
  openCard('stop', 'Forbes at Campus');
  dismissPopup('route');
  expect(hasPopup('route')).toBe(false);
  expect(chips()).toEqual([]);
  expect(document.getElementById(MAP_POPUP_ID)).not.toBeNull();
});
