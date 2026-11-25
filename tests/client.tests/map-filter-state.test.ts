/** @jest-environment jsdom */
import { MapStateManager } from '../../client/scripts/state/map-state';
import { summarizeFilters } from '../../client/scripts/components/map-controls';
import { shortRouteLabel } from '../../client/scripts/utils/route-display';
import type { IRoute } from '../../common/transit.interface';

const state = MapStateManager.getInstance();
const routes = [
  { id: '61C', name: 'McKeesport', system: 'PRT' },
  { id: 'CMU-2', name: 'AB Route- N. Oak & Shadyside Comb.', system: 'CMU' },
  { id: 'CMU-9', name: 'Escort service', system: 'CMU' }
] as IRoute[];

const button = (id: string) =>
  document.querySelector<HTMLButtonElement>(`#${id}`)!;
const value = (id: string) =>
  button(id).querySelector('[data-filter-value]')!.textContent;

beforeEach(() => {
  state.resetFilters();
  state.setAvailableRoutes(routes);
  document.body.innerHTML = '<map-controls></map-controls>';
});
afterEach(() => {
  document.body.innerHTML = '';
  jest.restoreAllMocks();
});

test('default filters read as all routes, PRT and both directions, with no Clear', () => {
  expect(value('route-filter-btn')).toBe('All routes');
  expect(value('system-filter-btn')).toBe('PRT only');
  expect(value('direction-filter-btn')).toBe('Both directions');
  expect(button('route-filter-btn').getAttribute('aria-label')).toBe(
    'Route filter: all routes'
  );
  expect(button('system-filter-btn').getAttribute('aria-label')).toBe(
    'Transit system filter: PRT only'
  );
  expect(button('clear-filters-btn').hidden).toBe(true);
  expect(document.querySelectorAll('.is-filtered')).toHaveLength(0);
  expect(button('map-menu-btn').getAttribute('aria-label')).toBe(
    'Filters and map options'
  );
});

test('committed filters show their values and mark each narrowed control', () => {
  state.updateFilters({
    selectedRouteId: '61C',
    selectedSystems: { prt: true, cmu: true },
    selectedDirections: { inbound: true, outbound: false }
  });
  expect(value('route-filter-btn')).toBe('Route 61C');
  expect(button('route-filter-btn').getAttribute('aria-label')).toBe(
    'Route filter: Route 61C'
  );
  expect(value('system-filter-btn')).toBe('PRT and CMU shuttles');
  expect(value('direction-filter-btn')).toBe('Inbound only');
  expect(button('direction-filter-btn').getAttribute('aria-label')).toBe(
    'Direction filter: inbound only'
  );
  for (const id of [
    'route-filter-btn',
    'system-filter-btn',
    'direction-filter-btn'
  ])
    expect(button(id).classList.contains('is-filtered')).toBe(true);
  expect(button('clear-filters-btn').hidden).toBe(false);
  // The closed menu still says what is narrowed.
  expect(button('map-menu-btn').classList.contains('is-filtered')).toBe(true);
  expect(button('map-menu-btn').getAttribute('aria-label')).toBe(
    'Filters and map options: Route 61C, PRT and CMU shuttles, inbound only'
  );
});

test('a scheduled date alone still offers Clear', () => {
  state.updateFilters({ selectedDate: new Date('2026-11-13T12:00:00Z') });
  expect(button('clear-filters-btn').hidden).toBe(false);
  expect(document.querySelectorAll('.map-menu__row.is-filtered')).toHaveLength(
    0
  );
  expect(button('map-menu-btn').classList.contains('is-filtered')).toBe(true);
});

test('Clear closes the menu, hides itself after the reset and returns focus to the menu button', () => {
  state.updateFilters({ selectedRouteId: '61C' });
  button('map-menu-btn').click();
  const clear = button('clear-filters-btn');
  const requested = jest.fn();
  document.addEventListener('clearFilters', requested, { once: true });
  clear.focus();
  clear.click();
  expect(requested).toHaveBeenCalledTimes(1);
  expect(button('map-menu-btn').getAttribute('aria-expanded')).toBe('false');
  // The map resets asynchronously through its navigation coordinator.
  state.resetFilters();
  expect(clear.hidden).toBe(true);
  expect(document.activeElement).toBe(button('map-menu-btn'));
  expect(value('route-filter-btn')).toBe('All routes');
  expect(document.querySelector('.toast-notification')?.textContent).toContain(
    'Filters cleared'
  );
});

test('a removed toolbar stops following map state', () => {
  const controls = document.querySelector('map-controls')!;
  const route = button('route-filter-btn');
  controls.remove();
  state.updateFilters({ selectedRouteId: '61C' });
  expect(route.querySelector('[data-filter-value]')!.textContent).toBe(
    'All routes'
  );
});

test('short labels fit the button for PRT and CMU routes', () => {
  expect(shortRouteLabel('61C', routes)).toBe('61C');
  expect(shortRouteLabel('CMU-2', routes)).toBe('AB');
  expect(shortRouteLabel('CMU-9', routes)).toBe('CMU');
  expect(shortRouteLabel('CMU-404', routes)).toBe('CMU');
  expect(
    summarizeFilters({
      ...state.getState(),
      selectedSystems: { prt: false, cmu: false },
      selectedDirections: { inbound: false, outbound: false }
    })
  ).toMatchObject({
    system: { label: 'no transit system', active: true },
    direction: { label: 'no direction', active: true },
    narrowed: true
  });
});
