/** @jest-environment jsdom */
import { StopWalkSource } from '../../client/scripts/utils/stop-walk';
import { StopArrivalBoard } from '../../client/scripts/components/stop-arrival-board';
import {
  walkMargins,
  type StopWalk
} from '../../client/scripts/utils/walk-margin';
import type { IPrediction } from '../../common/transit.interface';

const now = Date.UTC(2026, 11, 23, 15);
const gps: StopWalk = { minutes: 3, source: 'gps' };
const trip = (seconds: number, routeId = '61C'): IPrediction => ({
  stopId: '7117',
  routeId,
  occurrenceId: 'visit-' + seconds,
  vid: '4100',
  predictedArrivalTime: now + seconds * 1000,
  isDelayed: false,
  minutes: Math.ceil(seconds / 60)
});
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(now);
});
afterEach(() => {
  document.body.replaceChildren();
  jest.useRealTimers();
});

test('walk margin uses the actual seconds left, not the rounded-up countdown', () => {
  const rows = [
    trip(90),
    trip(180),
    trip(299),
    trip(300),
    trip(480),
    trip(900)
  ];
  expect(walkMargins(rows, gps, now, now)).toEqual([
    { tone: 'short', label: 'Walk takes longer' },
    { tone: 'tight', label: 'Tight walk' },
    { tone: 'tight', label: 'Tight walk' },
    { tone: 'spare', label: '~2 min spare' },
    { tone: 'spare', label: '~5 min spare' },
    { tone: 'spare', label: '~12 min spare' }
  ]);
  expect(walkMargins([trip(300)], gps, now, now + 1000)[0]?.tone).toBe('tight');
});

test.each([
  [120, 'Walk takes longer', 'short'],
  [121, 'May miss it', 'short'],
  [179, 'May miss it', 'short'],
  [180, 'Tight walk', 'tight'],
  [299, 'Tight walk', 'tight'],
  [300, '~2 min spare', 'spare']
] as const)(
  'walk margin at %i seconds distinguishes a rounded tie',
  (seconds, label, tone) => {
    expect(walkMargins([trip(seconds)], gps, now, now)[0]).toEqual({
      label,
      tone
    });
  }
);

test('walk margin is independent of route order and never assumes a matching destination', () => {
  const unordered = [trip(750), trip(180), trip(510, '71D')];
  expect(walkMargins(unordered, gps, now, now).map((h) => h?.tone)).toEqual([
    'spare',
    'tight',
    'spare'
  ]);
  expect(walkMargins(unordered, gps, now, now)).toEqual(
    unordered.map((row) => walkMargins([row], gps, now, now)[0])
  );
});

test('walk margin changes precisely at boarding time and two spare minutes', () => {
  const rows = [trip(359), trip(360), trip(479), trip(480)];
  expect(
    walkMargins(rows, { ...gps, minutes: 6 }, now, now).map((h) => h?.tone)
  ).toEqual(['short', 'tight', 'tight', 'spare']);
});

test('walk origin rejects future, microsecond, invalid and stale timestamps', () => {
  const source = new StopWalkSource(
    () => ({ source: 'gps', position: { lat: 40.443, lng: -79.941 } }),
    jest.fn()
  );
  for (const invalid of [now * 1000, now + 5001, now - 120001, NaN, Infinity]) {
    source.recordFix(invalid);
    expect(source.estimate(40.445, -79.941)).toBeNull();
  }
  source.recordFix(now);
  expect(source.estimate(40.445, -79.941)?.source).toBe('gps');
});

test('walk origin uses recent GPS and bounds refreshes while stationary or returning from lock', () => {
  let start: {
    source: StopWalk['source'];
    position: { lat: number; lng: number };
  } | null = { source: 'gps', position: { lat: 40.443, lng: -79.941 } };
  const request = jest.fn();
  const source = new StopWalkSource(() => start, request);
  const read = () => source.estimate(40.445, -79.941);
  source.recordFix(now);
  expect(read()).toEqual({ minutes: 4, source: 'gps' });
  jest.setSystemTime(now + 120_001);
  expect(read()).toBeNull();
  expect(read()).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  source.recordFix(Date.now());
  expect(read()?.minutes).toBe(4);
  jest.setSystemTime(now + 300_001);
  expect(read()).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  source.recordFix(Date.now());
  expect(read()?.minutes).toBe(4);
  jest.setSystemTime(now + 300_101);
  source.suspend();
  source.recordFix(now + 300_000);
  expect(read()).toBeNull();
  start = { source: 'planned', position: { lat: 40.44, lng: -79.941 } };
  expect(read()).toEqual({ minutes: 9, source: 'planned' });
  start = null;
  expect(read()).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

test('walk margin suppresses estimates with no usable origin, stale source or invalid provider time', () => {
  const rows = [trip(500)];
  for (const date of [undefined, NaN, now - 90_001, now + 5_001])
    expect(walkMargins(rows, gps, date, now)).toEqual([null]);
  for (const walk of [null, { ...gps, minutes: 0 }, { ...gps, minutes: NaN }])
    expect(walkMargins(rows, walk, now, now)).toEqual([null]);
});

test('walk margin stays off for scheduled, anonymous, cancelled, passed, delayed and materially revised visits', () => {
  const rows = [
    { ...trip(500), vid: 'Scheduled' },
    { ...trip(500), vid: undefined },
    { ...trip(500), isDelayed: true },
    { ...trip(500), notRunning: true },
    trip(-30),
    trip(0),
    trip(600)
  ];
  expect(walkMargins(rows, gps, now, now, (row) => row === rows[6])).toEqual(
    rows.map(() => null)
  );
});

function mount(rows: IPrediction[], getWalk: () => StopWalk | null) {
  document.body.innerHTML =
    '<div class="map-popup"><span hidden><span data-walk-label></span></span><section id="board"></section><button id="directions"><span data-directions-label></span></button></div>';
  const board = new StopArrivalBoard(
    rows,
    true,
    () => '#167458',
    undefined,
    getWalk,
    now
  );
  board.mount(
    document.getElementById('board')!,
    document.querySelector<HTMLButtonElement>('#directions')!
  );
  return board;
}
const visible = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>('[data-margin]:not([hidden])')
  );
test('walk hints track origin changes and disappear while paused without changing selection or focus', () => {
  let start: StopWalk | null = gps;
  const rows = [trip(180), trip(480), trip(900)];
  const board = mount(rows, () => start);
  expect(board.selectedPredictions).toEqual([]);
  expect(visible().map((row) => row.dataset.margin)).toEqual([
    'tight',
    'spare',
    'spare'
  ]);
  const first = document.querySelector<HTMLButtonElement>('[data-key]')!;
  first.click();
  first.focus();
  start = { minutes: 5, source: 'planned' };
  board.tick();
  expect(document.querySelector('[data-walk-label]')!.textContent).toContain(
    'from chosen start'
  );
  expect(visible()[0].dataset.margin).toBe('short');
  expect(document.activeElement).toBe(first);
  expect(board.selectedPredictions).toEqual([rows[0]]);
  board.setActive(false);
  expect(visible()).toHaveLength(0);
  board.setActive(true);
  expect(visible()).toHaveLength(3);
  board.setUnavailable(true);
  expect(visible()).toHaveLength(0);
  board.setUnavailable(false);
  start = null;
  board.tick();
  expect(visible()).toHaveLength(0);
  expect(
    document.querySelector<HTMLElement>('[data-walk-label]')!.parentElement!
      .hidden
  ).toBe(true);
  expect(board.selectedPredictions).toEqual([rows[0]]);
});

test('walk hints expire on the ticking board, need fresh source metadata, and yield to changed ETAs', () => {
  const rows = [trip(480), trip(900)];
  const board = mount(rows, () => gps);
  const info = document.querySelector<HTMLButtonElement>('[data-walk-info]')!;
  info.click();
  expect(info.getAttribute('aria-expanded')).toBe('true');
  expect(document.getElementById('stop-walk-help')!.hidden).toBe(false);
  jest.setSystemTime(now + 90_001);
  board.tick();
  expect(visible()).toHaveLength(0);
  board.refresh(rows);
  expect(visible()).toHaveLength(0);
  board.refresh(rows, Date.now());
  expect(visible()).toHaveLength(2);
  board.refresh(
    [{ ...rows[0], predictedArrivalTime: now + 620_000 }, rows[1]],
    Date.now()
  );
  expect(document.querySelector('.arrival-board__change')).not.toBeNull();
  expect(visible()).toHaveLength(1);
});
