import { readNotice } from '../../client/scripts/utils/service-notice';
import { noticeRoutes } from '../../common/notice-shorthand';
import type { IServiceAlert } from '../../common/transit.interface';

const route = { destinations: { INBOUND: 'Downtown', OUTBOUND: 'McKeesport' } };
/** A Pittsburgh clock time on December 24, 2026. */
const at = (clock: string, day = 24) =>
  Date.parse(`2026-12-${day}T${clock}:00-05:00`);
const alert = (
  headerText: string,
  descriptionText: string,
  values: Partial<IServiceAlert> = {}
): IServiceAlert => ({
  id: 'notice',
  headerText,
  descriptionText,
  routeIds: ['61C'],
  activePeriods: [],
  ...values
});
const times = (text: string) =>
  readNotice(alert('61C OS', text), route, at('12:00')).trips.flatMap(
    (group) => group.times
  );

describe('trips the agency takes out of service', () => {
  test('are counted, dated and named by where they go', () => {
    const notice = readNotice(
      alert(
        '12/24 61C OS',
        '61C OS \n\nIB:\n9:34p - 9:59p\n\nOB:\n9:59p - 10:33p'
      ),
      route,
      at('18:00')
    );
    expect(notice).toEqual({
      title: '2 trips not running today',
      brief: 'To Downtown 9:34 – 9:59 PM · To McKeesport 9:59 – 10:33 PM',
      trips: [
        { direction: 'INBOUND', times: ['9:34 – 9:59 PM'] },
        { direction: 'OUTBOUND', times: ['9:59 – 10:33 PM'] }
      ],
      over: false
    });
  });

  test.each([
    ['7:19p - 8p', '7:19 – 8:00 PM'],
    ['6:30p - 7pm', '6:30 – 7:00 PM'],
    ['716p-739p', '7:16 – 7:39 PM'],
    ['1026a-1032a', '10:26 – 10:32 AM'],
    ['950p-1118p', '9:50 – 11:18 PM'],
    ['12:06a - 12:54a', '12:06 – 12:54 AM'],
    ['11:40a - 12:15p', '11:40 AM – 12:15 PM'],
    ['11:40p - 12:15a', '11:40 PM – 12:15 AM']
  ])('%s reads as %s', (published, readable) => {
    expect(times('IB ' + published)).toEqual([readable]);
  });

  test.each([
    ['8:39 - 9:04p', '8:39 – 9:04 PM'],
    ['8:26-9:35P', '8:26 – 9:35 PM'],
    ['11:30 - 12:15p', '11:30 AM – 12:15 PM'],
    ['11:30p - 12:15', '11:30 PM – 12:15 AM']
  ])('one half of the day settles the other in %s', (published, readable) => {
    expect(times('OB\n' + published)).toEqual([readable]);
  });

  test('never guesses morning or evening, nor repairs a mistyped time', () => {
    expect(times('IB\n\n5:06-6:19\n\nOB\n\n939[-1003p\n13:00-14:75')).toEqual([
      '5:06 – 6:19',
      '939[-1003p',
      '13:00-14:75'
    ]);
  });

  test('several trips share their direction, as published', () => {
    const { trips, title } = readNotice(
      alert('75 O/S', '75 O/S\n\nIB 7:36p - 7:58p\n9:07p - 9:28p\nOB 8p - 9p')
    );
    expect(title).toBe('3 trips not running');
    expect(trips).toEqual([
      { direction: 'INBOUND', times: ['7:36 – 7:58 PM', '9:07 – 9:28 PM'] },
      { direction: 'OUTBOUND', times: ['8:00 – 9:00 PM'] }
    ]);
  });

  test('without a destination or a direction, says what is known', () => {
    const read = (text: string) =>
      readNotice(alert('12/24  P71 OS', text), undefined, at('12:00'));
    expect(read('OB:\n5:10p - 5:57p').brief).toBe('Outbound 5:10 – 5:57 PM');
    expect(read('5:10p - 5:57p').brief).toBe('5:10 – 5:57 PM');
    expect(read('')).toMatchObject({ brief: '', trips: [], over: false });
    expect(read('').title).toMatch(/^Some trips not running/);
  });

  test('are over once the last one must have arrived', () => {
    const text = 'IB:\n4:43p - 5:12p\nOB:\n5:12p - 5:50p';
    const over = (clock: string, header = '61C OS', body = text, day = 24) =>
      readNotice(alert(header, body), route, at(clock, day)).over;
    expect(over('18:05')).toBe(false);
    expect(over('18:06')).toBe(true);
    // Nobody said which half of the day, so it may still be to come.
    expect(over('23:00', '61C OS', 'IB 5:06-6:19')).toBe(false);
  });

  test('last night’s buses belong to the evening before', () => {
    const over = (clock: string, body: string, day: number) =>
      readNotice(alert('12/24 61C OS', body), route, at(clock, day)).over;
    expect(over('09:00', 'IB 12:06a - 12:54a', 24)).toBe(false);
    expect(over('00:30', 'IB 12:06a - 12:54a', 25)).toBe(false);
    expect(over('01:30', 'IB 12:06a - 12:54a', 25)).toBe(true);
    expect(over('00:30', 'IB 9:34p - 9:59p', 25)).toBe(true);
    expect(over('01:30', 'IB 5:06-6:19', 25)).toBe(false);
    expect(over('04:00', 'IB 5:06-6:19', 25)).toBe(true);
  });

  test.each([
    ['11/30', '2026-12-01', '-05:00'],
    ['4/30', '2026-05-01', '-04:00'],
    ['2/28', '2026-03-01', '-05:00'],
    ['2/29', '2028-03-01', '-05:00'],
    ['12/31', '2027-01-01', '-05:00'],
    ['3/8', '2026-03-09', '-04:00'],
    ['11/1', '2026-11-02', '-05:00']
  ])('keeps the %s night service active into %s', (date, next, offset) => {
    const lateTrip = alert(`${date} 61C OS`, 'IB 12:06a - 12:54a');
    const over = (clock: string) =>
      readNotice(lateTrip, route, Date.parse(`${next}T${clock}:00${offset}`))
        .over;
    expect(over('00:30')).toBe(false);
    expect(over('01:09')).toBe(false);
    expect(over('01:10')).toBe(true);
  });

  test('never interprets an invalid date as the following month', () => {
    const now = Date.parse('2026-03-01T12:00:00-05:00');
    const invalid = readNotice(
      alert('2/30 61C OS', 'IB 5:06-6:19'),
      route,
      now
    );
    expect(invalid.title).toBe('1 trip not running');
    expect(invalid.over).toBe(false);
  });

  test('yesterday’s notice is over, a later day’s is not about today', () => {
    const read = (header: string, clock: string, day: number) =>
      readNotice(alert(header, 'IB 9:34p - 9:59p'), route, at(clock, day));
    expect(read('12/24 61C OS', '08:00', 25)).toMatchObject({
      title: '1 trip not running',
      over: true
    });
    expect(read('12/25 61C OS', '23:30', 24)).toMatchObject({
      title: '1 trip not running on a later day',
      over: false
    });
    expect(read('1/1 61C OS', '12:00', 31).title).toContain('later day');
  });

  test('the date may only be in the notice’s ID', () => {
    const notice = readNotice(
      alert('61C OS', 'IB 9:34p - 9:59p', { id: '12/24 61C-47' }),
      route,
      at('12:00')
    );
    expect(notice.title).toBe('1 trip not running today');
  });
});

describe('any other notice', () => {
  test('keeps its title and adds only what that leaves out', () => {
    const notice = readNotice(
      alert(
        'Closure: Whitaker Way',
        '59 & 52L\n6/8, approx. 2 months\nClosure: Whitaker Way\nhttps://rebrand.ly/x',
        { routeIds: ['52L', '59'] }
      )
    );
    expect(notice).toEqual({
      title: 'Closure: Whitaker Way',
      brief: '6/8, approx. 2 months',
      trips: [],
      over: false
    });
  });

  test.each([
    ['10/29 - TBA', 'From Oct 29, no end date yet'],
    ['12/2 @ 7am - Unknown Date', 'From Dec 2, no end date yet'],
    ['9/21 - unknown', 'From Sep 21, no end date yet'],
    ['7/11: 6am - Until Further Notice', 'From Jul 11, until further notice'],
    ['8/7: Until Further Notice', 'From Aug 7, until further notice'],
    ['8/13-12/28', 'Aug 13 – Dec 28'],
    ['12/23 - 12/31, 9a - 2p', 'Dec 23 – Dec 31, 9:00 AM – 2:00 PM'],
    ['12/14 - 2/28 weekdays', 'Dec 14 – Feb 28, weekdays'],
    ['13/1 - 14/2', '13/1 – 14/2'],
    ['Starting Jan 1, 2027', 'Starting Jan 1, 2027']
  ])('reads the dates %s as %s', (published, readable) => {
    expect(readNotice(alert('Closure: 5th Ave', published)).brief).toBe(
      readable
    );
  });

  test('spells out a shortened title and never loses an empty one', () => {
    expect(readNotice(alert('Stop Disc: Bedford & Logan', '')).title).toBe(
      'Stop discontinued: Bedford & Logan'
    );
    expect(readNotice(alert('  ', 'Muliple\n\nstop change'))).toMatchObject({
      title: 'Service alert',
      brief: 'stop change'
    });
    expect(readNotice(alert('Late buses OS area', '')).trips).toEqual([]);
  });
});

test('a notice that only names its route in the title still belongs to it', () => {
  expect(noticeRoutes({ headerText: '83 OS', routeIds: [] })).toEqual(['83']);
  expect(noticeRoutes({ headerText: '12/24  p71 O/S', routeIds: [] })).toEqual([
    'P71'
  ]);
  expect(noticeRoutes({ headerText: 'Muliple OS', routeIds: [] })).toEqual([]);
  expect(
    noticeRoutes({ headerText: '83 OS', routeIds: ['61C', '61C', ' '] })
  ).toEqual(['61C']);
});
