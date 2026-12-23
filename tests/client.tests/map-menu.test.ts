/** @jest-environment jsdom */
import '../../client/scripts/components/map-controls';
import '../../client/scripts/components/explore-menu';
import { focusInMenu } from '../../client/scripts/utils/map-menu';

const byId = <T extends HTMLElement = HTMLButtonElement>(id: string) =>
  document.getElementById(id) as T;
const isOpen = (id: string) =>
  byId(id).getAttribute('aria-expanded') === 'true';
const pointerdown = (target: Element) =>
  target.dispatchEvent(new Event('pointerdown', { bubbles: true }));

beforeEach(() => {
  document.body.innerHTML = `
    <map-controls></map-controls>
    <explore-menu>
      <button type="button" id="explore-btn">Explore</button>
      <div id="explore-menu">
        <button type="button" id="near-me">Near me</button>
        <dialog id="tool-dialog"><button type="button" id="inside">Choose</button></dialog>
      </div>
    </explore-menu>
    <button type="button" id="elsewhere">Map</button>`;
});
afterEach(() => {
  document.body.innerHTML = '';
});

test('the filter menu opens beside search and closes on outside interaction', () => {
  const panel = byId<HTMLElement>('map-menu');
  expect(panel.dataset.open).toBe('false');
  expect(byId('map-menu-btn').getAttribute('aria-controls')).toBe('map-menu');
  byId('map-menu-btn').click();
  expect(isOpen('map-menu-btn')).toBe(true);
  expect(panel.dataset.open).toBe('true');
  pointerdown(byId('route-filter-btn'));
  expect(isOpen('map-menu-btn')).toBe(true);
  const elsewhere = byId('elsewhere');
  elsewhere.focus();
  pointerdown(elsewhere);
  expect(isOpen('map-menu-btn')).toBe(false);
  // Closing from outside never takes focus from what the rider chose.
  expect(document.activeElement).toBe(elsewhere);
});

test('Escape closes the menu and returns focus to its button', () => {
  byId('map-menu-btn').click();
  byId('system-filter-btn').focus();
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  );
  expect(isOpen('map-menu-btn')).toBe(false);
  expect(document.activeElement).toBe(byId('map-menu-btn'));
});

test('an open map key takes the first Escape, and closing the menu folds it', () => {
  byId('map-menu-btn').click();
  const keyToggle =
    document.querySelector<HTMLButtonElement>('.map-key__toggle')!;
  keyToggle.click();
  document.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true
    })
  );
  expect(keyToggle.getAttribute('aria-expanded')).toBe('false');
  expect(isOpen('map-menu-btn')).toBe(true);
  keyToggle.click();
  byId('map-menu-btn').click();
  expect(keyToggle.getAttribute('aria-expanded')).toBe('false');
});

test.each([
  ['route-filter-btn', 'filterRoute'],
  ['system-filter-btn', 'filterSystem'],
  ['direction-filter-btn', 'filterDirection']
])('%s closes the menu before its panel opens', (id, eventName) => {
  const opened = jest.fn(() => {
    expect(isOpen('map-menu-btn')).toBe(false);
  });
  document.addEventListener(eventName, opened, { once: true });
  byId('map-menu-btn').click();
  byId(id).click();
  expect(opened).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(byId('map-menu-btn'));
});

test('zoom buttons in the menu keep the menu open for repeated taps', () => {
  const zoomIn = jest.fn();
  document.addEventListener('zoomIn', zoomIn);
  byId('map-menu-btn').click();
  const button = document.querySelector<HTMLButtonElement>(
    '[data-zoom="zoomIn"]'
  )!;
  button.click();
  button.click();
  expect(zoomIn).toHaveBeenCalledTimes(2);
  expect(isOpen('map-menu-btn')).toBe(true);
  document.removeEventListener('zoomIn', zoomIn);
});

test('only one map menu is open at a time', () => {
  byId('map-menu-btn').click();
  byId('explore-btn').click();
  expect(isOpen('explore-btn')).toBe(true);
  expect(isOpen('map-menu-btn')).toBe(false);
  byId('map-menu-btn').click();
  expect(isOpen('explore-btn')).toBe(false);
});

test('choosing an Explore tool closes Explore, but its dialog does not', () => {
  byId('explore-btn').click();
  byId('inside').click();
  expect(isOpen('explore-btn')).toBe(true);
  pointerdown(byId('inside'));
  expect(isOpen('explore-btn')).toBe(true);
  byId('near-me').click();
  expect(isOpen('explore-btn')).toBe(false);
});

test('focus returns to a closed menu’s button instead of a hidden launcher', () => {
  focusInMenu(byId('near-me'));
  expect(document.activeElement).toBe(byId('explore-btn'));
  byId('explore-btn').click();
  focusInMenu(byId('near-me'));
  expect(document.activeElement).toBe(byId('near-me'));
  focusInMenu(byId('elsewhere'));
  expect(document.activeElement).toBe(byId('elsewhere'));
});

test('a removed menu stops listening to the page', () => {
  byId('map-menu-btn').click();
  const controls = document.querySelector('map-controls')!;
  const toggle = byId('map-menu-btn');
  controls.remove();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  toggle.click();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
});

test('map icons survive reattaching Explore without duplicate symbols or spoken icon text', () => {
  const menu = document.querySelector('explore-menu')!;
  menu.remove();
  document.body.append(menu);
  expect(byId('explore-btn').querySelectorAll('svg.map-icon')).toHaveLength(1);
  expect(byId('explore-btn').textContent).toBe('Explore');
  for (const button of [
    byId('explore-btn'),
    byId('map-menu-btn'),
    byId('layers-btn')
  ]) {
    const icon = button.querySelector('.map-icon');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.getAttribute('focusable')).toBe('false');
    expect(icon?.textContent).toBe('');
  }
});
