/** @jest-environment jsdom */
import { RiderCatchUp } from '../../client/scripts/components/rider-catch-up';
import { NotificationReadStore } from '../../client/scripts/utils/notification-inbox';
import type { INotification } from '../../common/transit.interface';

const routes = new Set(['61C', '71D']);
const notice = (id: string, routeId = '61C', age = 0): INotification => ({
  _id: id,
  routeId,
  vid: '4100',
  reportId: 'r1',
  message: 'Standing room',
  changedFields: ['crowdedness'],
  createdAt: new Date(Date.now() - age).toISOString()
});
const result = (payload: unknown) => ({
  ok: true,
  json: async () => ({ payload })
});
let uut: RiderCatchUp;
let display: jest.Mock;
let request: jest.Mock;
let eligible: Set<string>;
beforeEach(() => {
  jest.useFakeTimers().setSystemTime(Date.UTC(2026, 11, 23, 3));
  localStorage.clear();
  localStorage.setItem(
    'token',
    'header.' + btoa(JSON.stringify({ userId: 'alice' })) + '.test'
  );
  eligible = new Set(routes);
  request = jest.fn();
  global.fetch = request;
  display = jest.fn();
  uut = new RiderCatchUp((route) => eligible.has(route), display);
});
afterEach(() => {
  uut.destroy();
  jest.restoreAllMocks();
  jest.useRealTimers();
  localStorage.clear();
});

test('warm open is quiet; a resume burst yields only unread, unseen, current updates in the gap', async () => {
  uut.resume();
  await jest.advanceTimersByTimeAsync(500);
  expect(request).not.toHaveBeenCalled();
  const old = notice('before', '61C', 1);
  uut.away(routes);
  await jest.advanceTimersByTimeAsync(60_000);
  const read = notice('read');
  const seen = notice('seen');
  const first = notice('first', '61C', 59_000);
  const last = notice('last', '71D');
  new NotificationReadStore().setRead({ kind: 'live', value: read }, true);
  uut.remember(seen);
  request.mockResolvedValue(
    result([
      old,
      read,
      first,
      first,
      last,
      seen,
      null,
      notice('not-saved', 'P1'),
      { ...first, createdAt: 'bad' }
    ])
  );
  for (let i = 0; i < 10; i++) uut.resume();
  await jest.advanceTimersByTimeAsync(300);
  expect(request).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledWith([last, first]);
  expect(uut.remember(first)).toBe(false);
  expect(uut.remember(notice('fresh'))).toBe(true);
});

test('resume covers a slow room join without replaying the pause, another route or a received report', async () => {
  const muted = notice('muted');
  await jest.advanceTimersByTimeAsync(1000);
  uut.joined('61C');
  await jest.advanceTimersByTimeAsync(125);
  const missing = notice('gap');
  const live = notice('socket');
  const other = notice('other', '71D');
  await jest.advanceTimersByTimeAsync(595);
  expect(request).not.toHaveBeenCalled();
  uut.coverRejoin('61C');
  uut.resume();
  uut.remember(live);
  request.mockResolvedValue(result([muted, missing, live, other]));
  await jest.advanceTimersByTimeAsync(200);
  expect(display).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledWith([missing]);
  expect(uut.remember(missing)).toBe(false);
});

test('late room replies cannot revive a muted route or a previous account', async () => {
  uut.joined('61C');
  uut.forget('61C');
  uut.coverRejoin('61C');
  uut.joined('71D');
  eligible.delete('71D');
  uut.coverRejoin('71D');
  uut.destroy();
  uut.coverRejoin('71D');
  uut.resume();
  await jest.advanceTimersByTimeAsync(500);
  expect(request).not.toHaveBeenCalled();
});

test('only the last 30 minutes count, including after a long locked interval', async () => {
  uut.away(routes);
  await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
  const valid = notice('recent', '71D', 29 * 60 * 1000);
  request.mockResolvedValue(
    result([notice('expired', '61C', 31 * 60 * 1000), valid])
  );
  uut.resume();
  await jest.advanceTimersByTimeAsync(200);
  expect(display).toHaveBeenCalledWith([valid]);
});

test('an in-flight history loses to a live event, a mute, and a subscription removed then restored', async () => {
  uut.away(routes);
  const live = notice('live');
  let reply!: (response: unknown) => void;
  request.mockImplementation(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      })
  );
  uut.resume();
  await jest.advanceTimersByTimeAsync(200);
  uut.remember(live);
  uut.forget('71D');
  eligible.delete('61C');
  reply(result([live, notice('muted'), notice('removed', '71D')]));
  await jest.advanceTimersByTimeAsync(10);
  expect(display).not.toHaveBeenCalled();
});

test('cancel any delayed reply on account change even if a fetch ignores abort', async () => {
  uut.away(routes);
  let reply!: (response: unknown) => void;
  request.mockImplementation(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      })
  );
  uut.resume();
  await jest.advanceTimersByTimeAsync(200);
  uut.destroy();
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  reply(result([notice('alice')]));
  await jest.advanceTimersByTimeAsync(10_000);
  expect(display).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});

test('two failed attempts stop, then a real resume retains the original boundary', async () => {
  request
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: false });
  uut.away(routes);
  const kept = notice('keep');
  uut.resume();
  await jest.advanceTimersByTimeAsync(50_000);
  expect(request).toHaveBeenCalledTimes(2);
  expect(jest.getTimerCount()).toBe(0);
  uut.away(routes);
  request.mockResolvedValueOnce(result([kept]));
  uut.resume();
  await jest.advanceTimersByTimeAsync(200);
  expect(display).toHaveBeenCalledWith([kept]);
});

test('flickering visibility cancels pending work and spaces feed reads', async () => {
  let hidden = true;
  jest.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  request.mockResolvedValue(result([]));
  uut.away(routes);
  uut.resume();
  await jest.advanceTimersByTimeAsync(5_000);
  expect(request).not.toHaveBeenCalled();
  hidden = false;
  uut.resume();
  await jest.advanceTimersByTimeAsync(200);
  uut.away(routes);
  uut.resume();
  await jest.advanceTimersByTimeAsync(9_000);
  expect(request).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1_000);
  expect(request).toHaveBeenCalledTimes(2);
});

test('late heartbeat detection covers a 30s loss without backfilling before a rider joined', async () => {
  uut.joined('61C');
  await jest.advanceTimersByTimeAsync(40_000);
  uut.joined('71D');
  uut.away(routes, true);
  const late = notice('late', '61C', 30_000);
  request.mockResolvedValue(
    result([
      late,
      notice('too-early', '61C', 41_000),
      notice('before-join', '71D', 2000)
    ])
  );
  uut.resume();
  await jest.advanceTimersByTimeAsync(200);
  expect(display).toHaveBeenCalledWith([late]);
});

test('a route added during recovery only includes reports after joining it', async () => {
  uut.joined('61C');
  uut.away(new Set(['61C']));
  await jest.advanceTimersByTimeAsync(2_000);
  uut.joined('71D');
  const newRoute = notice('new', '71D');
  request.mockResolvedValue(
    result([newRoute, newRoute, notice('earlier', '71D', 1_000)])
  );
  uut.resume();
  await jest.advanceTimersByTimeAsync(200);
  expect(display).toHaveBeenCalledWith([newRoute]);
});
