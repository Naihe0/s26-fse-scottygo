/** @jest-environment jsdom */
import { StopArrivalBoard } from '../../client/scripts/components/stop-arrival-board';
import type { IPrediction } from '../../common/transit.interface';

const base = Date.UTC(2026, 10, 5, 14);
function arrival(routeId: string, minutes: number, vid: string): IPrediction {
  return {
    routeId,
    minutes,
    vid,
    stopId: '10',
    predictedArrivalTime: base + minutes * 60_000,
    isDelayed: false
  };
}
function mount(rows: IPrediction[]) {
  document.body.innerHTML =
    '<section></section><button><span data-directions-label></span></button>';
  const board = new StopArrivalBoard(rows, true, () => '#404040');
  board.mount(
    document.querySelector('section')!,
    document.querySelector('button')!
  );
  return board;
}
function choose(selector: string, value: string) {
  const input = document.querySelector<HTMLSelectElement>(selector)!;
  input.value = value;
  input.dispatchEvent(new Event('change'));
}
const visible = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('[data-key]'));

beforeEach(() => jest.useFakeTimers().setSystemTime(base));
afterEach(() => {
  jest.useRealTimers();
  document.body.replaceChildren();
});

test('the soonest viable trip on each route changes as old estimates pass and more enter the time window', () => {
  const board = mount([
    arrival('A', -3, '0'),
    arrival('A', 18, '2'),
    arrival('B', 16, '3'),
    arrival('A', 2, '1')
  ]);
  expect(visible()[0].textContent).toContain('Estimate passed');
  choose('[data-view]', 'first');
  choose('[data-within]', '15');
  expect(visible()).toHaveLength(1);
  expect(visible()[0].textContent).toContain('Bus 1');
  jest.setSystemTime(base + 4 * 60_000);
  board.tick();
  expect(
    visible().map((r) => r.querySelector('.map-popup__meta')?.textContent)
  ).toEqual(['Bus 3', 'Bus 2']);
});

test('review one selected visit and see a changed ETA only for the same identifiable departure', () => {
  const rows = [
    arrival('A', 2, 'loop'),
    arrival('A', 12, 'loop'),
    arrival('B', 8, 'bus')
  ];
  const board = mount(rows);
  visible()[0].click();
  expect(
    visible().filter((r) => r.getAttribute('aria-pressed') === 'true')
  ).toHaveLength(1);
  choose('[data-view]', 'selected');
  expect(visible()).toHaveLength(1);
  visible()[0].click();
  expect(document.querySelector('.map-popup__empty')?.textContent).toMatch(
    /No selected/
  );
  document.querySelector<HTMLButtonElement>('[data-reset-view]')!.click();
  board.refresh([rows[0], rows[1], arrival('B', 12, 'bus')]);
  expect(
    document.querySelector('.arrival-board__change')?.textContent
  ).toContain('4 min later');
  expect(document.querySelectorAll('.arrival-board__change')).toHaveLength(1);
});

test('a trip that does not run keeps its time, but is no choice and never the next bus', () => {
  const cancelled = {
    ...arrival('A', 2, ''),
    vid: undefined,
    notRunning: true
  };
  const rows = [cancelled, arrival('B', 16, '3'), arrival('A', 18, '2')];
  const board = mount(rows);
  const [first] = visible();
  expect(first.textContent).toBe('ARoute A9:02 AM ETNot running today');
  expect(first.disabled).toBe(true);
  first.click();
  expect(board.selectedPredictions).toEqual([]);
  choose('[data-view]', 'first');
  expect(
    visible().map((r) => r.querySelector('.map-popup__meta')?.textContent)
  ).toEqual(['Bus 3', 'Bus 2']);
  // Nothing is left to choose while the only trip listed does not run.
  const hint = document.querySelector<HTMLElement>('.arrival-board__hint')!;
  expect(hint.hidden).toBe(false);
  choose('[data-view]', 'all');
  board.refresh([cancelled]);
  expect(hint.hidden).toBe(true);
  board.setUnavailable(true);
  expect(visible()[0].textContent).toContain('9:02 AM ETNot running today');
});

test('a chosen trip that is cancelled is dropped from the directions', () => {
  const [bus, other] = [arrival('A', 6, '1'), arrival('B', 8, '2')];
  const rows = [bus, other].map((row, i) => ({
    ...row,
    occurrenceId: `v${i}`
  }));
  const board = mount(rows);
  visible().forEach((row) => row.click());
  visible()[0].focus();
  const label = document.querySelector('[data-directions-label]')!;
  expect(label.textContent).toBe('Directions (2 buses)');
  board.refresh([
    { ...rows[0], notRunning: true, predictedArrivalTime: base + 600_000 },
    rows[1]
  ]);
  expect(label.textContent).toBe('Directions (1 bus)');
  expect(board.selectedPredictions).toEqual([rows[1]]);
  // The row can no longer hold the focus, nor is its time "updated".
  expect(document.activeElement).toBe(label.parentElement);
  expect(document.querySelector('.arrival-board__change')).toBeNull();
  board.refresh(rows);
  expect(visible()[0].disabled).toBe(false);
});

test('showing later arrivals moves on to the first one that runs', () => {
  const rows = Array.from({ length: 11 }, (_, i) => ({
    ...arrival('A', i + 1, String(i)),
    ...(i === 8 || i === 9 ? { notRunning: true } : {})
  }));
  mount(rows);
  document.querySelector<HTMLButtonElement>('.arrival-board__more')!.click();
  expect(visible()).toHaveLength(11);
  expect(document.activeElement).toBe(visible()[10]);
});
