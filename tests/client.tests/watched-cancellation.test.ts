/** @jest-environment jsdom */
import type { IPrediction, IWatchedVisit } from '../../common/transit.interface';
import { StopArrivalBoard } from '../../client/scripts/components/stop-arrival-board';
import { WalkingAnnouncements } from '../../client/scripts/components/departure-announcements';
import { findAlternative, laterVisits } from '../../client/scripts/utils/departure-alternative';
import type { StopWalk } from '../../client/scripts/utils/walk-margin';

const now = Date.parse('2026-12-25T10:00:00-05:00');
const minute = 60_000;
const stop = { stopId: '7117', stopName: 'Forbes at Campus' };
const bus = (minutes: number, change: Partial<IPrediction> = {}): IPrediction => ({
  stopId: stop.stopId, routeId: '61C', vid: '4100', destination: 'McKeesport',
  direction: 'OUTBOUND', occurrenceId: 'trip-' + minutes, minutes,
  predictedArrivalTime: now + minutes * minute, isDelayed: false, ...change
});
const initial = bus(3);
const cancelled = bus(3, { notRunning: true, vid: undefined });
const selected = { key: 'watched', row: initial };
const map = (rows: IPrediction[]) => new Map(rows.map((row, i) => [String(i), row]));
const walk: StopWalk = { minutes: 3, source: 'gps' };
const options = { now, fetchedAt: now, walk };
const element = <T extends HTMLElement = HTMLButtonElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const alertText = () => element('[data-watch-live]').textContent;
const optionText = () => element('#departure-option-update').textContent;
const next = () => element('[data-watch-next]');
const alternative = () => element('[data-watch-alternative]');
const clock = () => element('[data-watch-clock]').textContent;
const reminder = () => element<HTMLSelectElement>('[data-watch-reminder]');

function mount(readWalk: () => StopWalk | null = () => walk) {
  document.body.innerHTML = '<span data-watch-live role="alert"></span><span id="departure-option-update" role="status"></span><div id="board"></div>' +
    '<button id="directions"><span data-directions-label></span></button>';
  const board = new StopArrivalBoard([initial, bus(8), bus(15)], true, () => '#222', stop, readWalk, now);
  board.mount(element('#board'), element('#directions'));
  element('[data-key]').click();
  element('[data-watch-selected]').click();
  return board;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(now);
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});
afterEach(() => {
  document.body.replaceChildren();
  jest.useRealTimers();
});

describe('watched cancellation recovery', () => {
  test('chooses the first reachable same-platform, same-branch visit using exact milliseconds', () => {
    const tight = bus(5, { predictedArrivalTime: now + 5 * minute - 1 });
    const later = bus(9, { destination: ' MCKEESPORT  ' });
    const rows = map([bus(12), tight, bus(5.2,{notRunning:true}), bus(5.5,{stopId:'other'}),
      bus(6,{routeId:'61A'}),bus(6.2,{direction:'INBOUND'}), bus(6.4,{direction:undefined}),
      bus(6.5,{destination:'Short turn'}),bus(7,{destination:undefined}),
      bus(7.5,{occurrenceId:initial.occurrenceId}), later]);
    expect(findAlternative(selected, rows, options)).toMatchObject({
      choice: {row:later}, mode:'walk', note:'Walk 3 min · ~6 min spare'
    });
    expect(findAlternative(selected,map([bus(5)]),options)?.choice?.row.minutes).toBe(5);
    expect(findAlternative(selected,map([bus(5)]),{...options, now:now+1})).toBeUndefined();
    expect(laterVisits(selected,map([bus(1),bus(4,{destination:'Downtown'})]),now)).toHaveLength(0);
  });

  test('unknown walk is clearly conditional, stale feed and ambiguous visits cannot supply advice', () => {
    const rows = map([bus(8)]);
    expect(findAlternative(selected,rows,{...options,walk:null})).toMatchObject({mode:'at-stop'});
    for (const fetchedAt of [now-90_001,now+5001,undefined,NaN])
      expect(findAlternative(selected,rows,{...options,fetchedAt})).toBeUndefined();
    expect(findAlternative(selected,map([bus(8),bus(8)]),options)).toBeUndefined();
    expect(findAlternative({key:'x',row:bus(3,{destination:undefined})},rows,options)).toBeUndefined();
    expect(findAlternative(selected,map([bus(8,{occurrenceId:undefined})]),options)).toBeUndefined();
  });

  test('after cancellation only, the next reachable trip may leave before the original time', () => {
    const later = {key:'cancelled',row:bus(12,{notRunning:true})};
    const rows = map([bus(3),bus(9),bus(17)]);
    expect(laterVisits(later,rows,now)[0].row.minutes).toBe(17);
    expect(findAlternative(later,rows,options)?.choice?.row.minutes).toBe(9);
  });

  test('shows earlier uncertain times separately and never promotes them to confirmed choices', () => {
    for (const first of [bus(7,{vid:'Scheduled'}),bus(7,{vid:undefined}),bus(7,{isDelayed:true}),bus(8)]) {
      const opts = {...options,revised:(key:string)=>key==='0' && first.minutes===8};
      const result = findAlternative(selected,map([first,bus(15)]),opts);
      expect(result?.earlier).toContain(first.minutes===8?'10:08':'10:07');
      expect(result?.choice?.row.minutes).toBe(15);
      expect(findAlternative(selected,map([first]),opts)?.choice).toBeUndefined();
    }
    const table = findAlternative(selected,new Map(),{...options,scheduled:[
      now+4*minute, now+14*minute, now+60*minute]});
    expect(table).toMatchObject({time:now+14*minute,mode:'schedule'});
    expect(table?.choice).toBeUndefined();
  });

  test('announces once, rechecks a changed walk on tap, and preserves a reminder on the explicit switch', () => {
    let minutes = 3;
    const board = mount(() => ({minutes, source:'gps'}));
    reminder().value = '5';
    reminder().dispatchEvent(new Event('change'));
    board.refresh([cancelled, bus(8), bus(15)],now);
    expect(alertText()).toContain('will not run');
    expect(alertText()).toContain('10:08');
    expect(next().textContent).toContain('10:08');
    expect(reminder().disabled).toBe(true);
    const observer = new MutationObserver(() => {});
    observer.observe(element('[data-watch-live]'), { childList:true, subtree:true });
    board.tick();
    board.refresh([cancelled, bus(8), bus(15)],now);
    expect(observer.takeRecords()).toHaveLength(0);
    minutes = 7;
    next().click();
    expect(clock()).toContain('10:03');
    expect(next().textContent).toContain('10:15');
    expect(optionText()).toBe('');
    jest.setSystemTime(now+30_000);
    board.refresh([cancelled,bus(8),bus(15)],now+30_000);
    expect(optionText()).toContain('New option');
    next().click();
    expect(clock()).toContain('10:15');
    expect(reminder().value).toBe('5');
    expect(reminder().disabled).toBe(false);
    expect(board.selectedPredictions).toEqual([bus(15)]);
    expect(alertText()).toBe('');
    observer.disconnect();
  });

  test('missing and stale snapshots cannot announce. An exact withdrawal survives disappearance and reinstatement', () => {
    const board = mount();
    const check: IWatchedVisit = {occurrenceId:'trip-3',state:'cancelled',scheduled:[now+20*minute]};
    board.refresh([bus(8)],now);
    expect(alertText()).toBe('');
    board.refresh([cancelled,bus(8)],now-90_001);
    expect(alertText()).toBe('');
    board.refresh([bus(8)],now,{...check,occurrenceId:'trip-8'});
    expect(alertText()).toBe('');
    board.refresh([],now,check);
    expect(alertText()).toContain('will not run');
    expect(alternative().textContent).toContain('10:20');
    expect(next().disabled).toBe(true);
    board.refresh([bus(8)],now,check);
    expect(optionText()).toBe('');
    jest.setSystemTime(now + 30_000);
    board.refresh([bus(8)],now+30_000,check);
    expect(optionText()).toContain('New option');
    board.refresh([],now,check);
    jest.setSystemTime(now + 60_000);
    board.refresh([],now+60_000,check);
    expect(optionText()).toContain('no longer confirmed');
    board.refresh([],now,{...check,state:'missing'});
    expect(element('[data-watch-status]').textContent).toContain('No longer');
    expect(alertText()).not.toContain('listed again');
    board.refresh([initial],now,{...check,state:'listed'});
    expect(alertText()).toContain('listed again');
    expect(reminder().disabled).toBe(false);
    expect(element('[data-watch-status]').getAttribute('aria-live')).toBe('polite');
    board.refresh([cancelled],now);
    expect(alertText()).toContain('will not run');
  });

  test('no false certainty when GPS or the network disappears', () => {
    const board = mount(() => null);
    board.refresh([cancelled,bus(8)],now);
    expect(alternative().textContent).toContain('Walk time unknown');
    expect(alternative().textContent).not.toContain('spare');
    board.setUnavailable(true);
    expect(alternative().hidden).toBe(true);
    expect(next().disabled).toBe(true);
    board.refresh([cancelled,bus(8)],now);
    jest.setSystemTime(now+90_001);
    next().click();
    expect(clock()).toContain('10:03');
    expect(next().disabled).toBe(true);
  });

  test('a restart cannot reinstate a cancelled trip until notices recover, even when a fresh ETA is listed', () => {
    const board = mount();
    board.refresh([cancelled,bus(8)],now);
    const pending: IWatchedVisit = {occurrenceId:'trip-3',state:'listed',pendingConfirmation:true};
    board.refresh([initial,bus(8)],now,pending);
    expect(alertText()).toContain('will not run');
    expect(reminder().disabled).toBe(true);
    expect(next().disabled).toBe(true);
    board.refresh([initial,bus(8)],now,{occurrenceId:'trip-3',state:'listed'});
    expect(alertText()).toContain('listed again');
    expect(reminder().disabled).toBe(false);
    board.refresh([initial,bus(8)],now,pending);
    expect(reminder().disabled).toBe(false);
  });

  test('provider-relative freshness survives a slow phone clock without changing the public arrival time', () => {
    jest.setSystemTime(now-4*minute);
    const board = mount();
    board.refresh([cancelled,bus(8)],now,undefined,4*minute);
    expect(alertText()).toContain('will not run');
    expect(alternative().textContent).toContain('10:08');
    expect(alternative().textContent).toContain('~5 min spare');
    next().click();
    expect(element('[data-watch-countdown]').textContent).toBe('8 min');
  });

  test('walking announcements distinguish a partial restoration, pause, full recovery and switch', () => {
    document.body.innerHTML='<span id="walk-service-update" role="alert"></span>';
    const announcements = new WalkingAnnouncements();
    const region = element('#walk-service-update');
    const other = bus(8,{routeId:'61D'});
    announcements.update([cancelled,{...other,notRunning:true}],undefined,now);
    expect(region.textContent).toMatch(/61C.*cancelled.*61D.*cancelled/);
    announcements.update([],undefined,null);
    announcements.update([cancelled,other],undefined,now+30_000);
    expect(region.textContent).toMatch(/61D.*listed again/);
    expect(region.textContent).not.toContain('61C');
    announcements.update([initial,other],undefined,now+60_000);
    expect(region.textContent).toMatch(/61C.*listed again/);
    announcements.update([other],undefined,now+60_000,other);
    expect(region.textContent).toContain('Now walking to 61D');
  });
});
