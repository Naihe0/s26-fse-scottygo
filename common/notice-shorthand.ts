// PRT publishes notices in its dispatchers' shorthand: "61C OS / IB 5:06-6:19"
// is a trip toward Downtown that does not run. The browser words them for
// riders and the server finds those trips in the schedule; both read them here.

import type { IServiceAlert } from './transit.interface';

export interface Clock {
  /** Minutes from midnight; within twelve hours while `half` is unknown. */
  minutes: number;
  half?: 'AM' | 'PM';
}

export interface ClockRange {
  from: Clock;
  to: Clock;
}

/** A scheduled trip that does not run. */
export interface NoticeTrip {
  /** INBOUND, OUTBOUND, or empty when the agency named none. */
  direction: string;
  /** When it leaves its first stop and reaches its last, as published. */
  text: string;
  /** The same, unless the words are unclear. */
  times?: ClockRange;
}

export const HALF_DAY_MINUTES = 12 * 60;
export const DAY_MINUTES = 2 * HALF_DAY_MINUTES;

/** "12/24 61C OS", "75 O/S": the trips listed below are out of service. */
const OUT_OF_SERVICE = /^(?:\d{1,2}\/\d{1,2}\s+)?([\w-]+)\s+O\/?S$/i;
const ROUTE_NUMBER = /^[a-z]?\d{1,3}[a-z]?$/i;
const NOTICE_DATE = /^\s*(\d{1,2})\/(\d{1,2})\b/;
const DIRECTION = /^(IB|OB)\b\s*:?\s*/i;
/** 9:34p, 716p, 8p, 7pm or 7:21, as PRT writes them. */
const TIME = '(\\d{1,2}?):?(\\d{2})?\\s*(?:([ap])m?)?';
const TIMES = new RegExp(`^${TIME}\\s*[-–—]\\s*${TIME}$`, 'i');

const pittsburghClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23'
});

/** The date and the minute of the day where the buses run. */
export function pittsburghTime(
  time: number
): Record<'year' | 'month' | 'day' | 'minutes', number> {
  const parts = pittsburghClock.formatToParts(time);
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    minutes: value('hour') * 60 + value('minute')
  };
}

export const textLines = (text = ''): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

function readClock(hour: string, minute = '0', half = ''): Clock | undefined {
  const [h, m] = [Number(hour), Number(minute)];
  if (h < 1 || h > 12 || m > 59) return undefined;
  const minutes = (h % 12) * 60 + m;
  if (!half) return { minutes };
  return half.toLowerCase() === 'p'
    ? { minutes: minutes + HALF_DAY_MINUTES, half: 'PM' }
    : { minutes, half: 'AM' };
}

/** A trip takes less than twelve hours, so one known half settles the other. */
function settleHalves(from: Clock, to: Clock): void {
  if (!!from.half === !!to.half) return;
  const open = from.half ? to : from;
  const duration = (to.minutes - from.minutes + DAY_MINUTES) % DAY_MINUTES;
  if (duration >= HALF_DAY_MINUTES) open.minutes += HALF_DAY_MINUTES;
  open.half = open.minutes >= HALF_DAY_MINUTES ? 'PM' : 'AM';
}

/** Two clock times, or nothing when the words do not clearly say them. */
export function readClockRange(text: string): ClockRange | undefined {
  const match = TIMES.exec(text);
  const from = match && readClock(match[1], match[2], match[3]);
  const to = match && readClock(match[4], match[5], match[6]);
  if (!from || !to) return undefined;
  settleHalves(from, to);
  return { from, to };
}

/** The trips a notice takes out of service; undefined for any other notice. */
export function readOutOfService(
  alert: Pick<IServiceAlert, 'headerText' | 'descriptionText'>
): NoticeTrip[] | undefined {
  if (!OUT_OF_SERVICE.test((alert.headerText ?? '').trim())) return undefined;
  const trips: NoticeTrip[] = [];
  let direction = '';
  for (const line of textLines(alert.descriptionText)) {
    if (OUT_OF_SERVICE.test(line)) continue;
    const way = DIRECTION.exec(line);
    if (way) direction = way[1].toUpperCase() === 'IB' ? 'INBOUND' : 'OUTBOUND';
    const text = way ? line.slice(way[0].length) : line;
    if (text) trips.push({ direction, text, times: readClockRange(text) });
  }
  return trips;
}

/** The date in the title or the ID of a notice. Neither names a year. */
export function noticeDate(
  alert: Pick<IServiceAlert, 'headerText' | 'id'>
): { month: number; day: number } | undefined {
  const date =
    NOTICE_DATE.exec(alert.headerText) ?? NOTICE_DATE.exec(alert.id ?? '');
  return date ? { month: Number(date[1]), day: Number(date[2]) } : undefined;
}

/** The routes a notice is about; a few only name theirs in the title. */
export function noticeRoutes({
  headerText,
  routeIds
}: Pick<IServiceAlert, 'headerText' | 'routeIds'>): string[] {
  const listed = [...new Set(routeIds ?? [])].filter(
    (id) => typeof id === 'string' && id.trim()
  );
  if (listed.length) return listed;
  const named = OUT_OF_SERVICE.exec((headerText ?? '').trim())?.[1] ?? '';
  return ROUTE_NUMBER.test(named) ? [named.toUpperCase()] : [];
}
