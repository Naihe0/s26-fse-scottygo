// PRT publishes notices in its dispatchers' shorthand: "61C OS / IB 5:06-6:19"
// is a trip toward Downtown that does not run. This reads them for riders.
// Whatever it cannot read stays word for word as the agency published it.

import type { IRoute, IServiceAlert } from '../../../common/transit.interface';
import { getDirectionLabel } from './route-display';

type RouteEnds = Pick<IRoute, 'destinations'>;

export interface NoticeTrips {
  /** INBOUND, OUTBOUND, or empty when the agency named none. */
  direction: string;
  /** "9:34 – 9:59 PM", or the agency's own words where they are unclear. */
  times: string[];
}

export interface ServiceNotice {
  title: string;
  /** What the title leaves out, on one line. */
  brief: string;
  /** Scheduled trips that do not run; empty for any other notice. */
  trips: NoticeTrips[];
  /** Every trip it names was due earlier: nothing left to plan around. */
  over: boolean;
}

interface Clock {
  /** Minutes from midnight; within twelve hours while `half` is unknown. */
  minutes: number;
  half?: 'AM' | 'PM';
}

/** "12/24 61C OS", "75 O/S": the trips listed below are out of service. */
const OUT_OF_SERVICE = /^(?:\d{1,2}\/\d{1,2}\s+)?([\w-]+)\s+O\/?S$/i;
const ROUTE_NUMBER = /^[a-z]?\d{1,3}[a-z]?$/i;
const NOTICE_DATE = /^\s*(\d{1,2})\/(\d{1,2})\b/;
const DIRECTION = /^(IB|OB)\b\s*:?\s*/i;
/** 9:34p, 716p, 8p, 7pm or 7:21, as PRT writes them. */
const TIME = '(\\d{1,2}?):?(\\d{2})?\\s*(?:([ap])m?)?';
const TIMES = new RegExp(`^${TIME}\\s*[-–—]\\s*${TIME}$`, 'i');
/** "12/23 - 12/31, 9a - 2p" or "12/2 @ 7am - Unknown Date" */
const DATES =
  /^(\d{1,2}\/\d{1,2})(?:\s*[@:]\s*[\d:]+\s*[ap]m?)?[\s,:–-]+(?:(\d{1,2}\/\d{1,2})(?:[\s,:@]+(.+))?|(unknown(?: date)?|tba|until further notice))$/i;

const HALF_DAY = 12 * 60;
const DAY = 2 * HALF_DAY;
/** The buses of one evening run into the small hours of the next day. */
const SERVICE_DAY_START = 4 * 60;
/** A trip can still be under way for a while after its last planned stop. */
const LATE_MINUTES = 15;
/** A calendar counted in months of 31 days, enough to tell before from after. */
const YEAR_DAYS = 12 * 31;

const pittsburghClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23'
});
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

const textLines = (text = ''): string[] =>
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
    ? { minutes: minutes + HALF_DAY, half: 'PM' }
    : { minutes, half: 'AM' };
}

/** A trip takes less than twelve hours, so one known half settles the other. */
function settleHalves(from: Clock, to: Clock): void {
  if (!!from.half === !!to.half) return;
  const open = from.half ? to : from;
  const duration = (to.minutes - from.minutes + DAY) % DAY;
  if (duration >= HALF_DAY) open.minutes += HALF_DAY;
  open.half = open.minutes >= HALF_DAY ? 'PM' : 'AM';
}

function clockText({ minutes }: Clock, half = ''): string {
  const hour = Math.floor((minutes % HALF_DAY) / 60) || 12;
  const minute = String(minutes % 60).padStart(2, '0');
  return `${hour}:${minute}${half && ` ${half}`}`;
}

/** Readable times, and the minute the last one stands for if that is clear. */
function readTimes(text: string): { label: string; end: number } {
  const match = TIMES.exec(text);
  const from = match && readClock(match[1], match[2], match[3]);
  const to = match && readClock(match[4], match[5], match[6]);
  if (!from || !to) return { label: text, end: NaN };
  settleHalves(from, to);
  const label = [
    clockText(from, from.half === to.half ? '' : from.half),
    clockText(to, to.half)
  ].join(' – ');
  return { label, end: to.half ? to.minutes : NaN };
}

function readTrips(lines: string[]): { trips: NoticeTrips[]; ends: number[] } {
  const trips: NoticeTrips[] = [];
  const ends: number[] = [];
  let direction = '';
  for (const line of lines) {
    const way = DIRECTION.exec(line);
    if (way) direction = way[1].toUpperCase() === 'IB' ? 'INBOUND' : 'OUTBOUND';
    const text = way ? line.slice(way[0].length) : line;
    if (!text) continue;
    const { label, end } = readTimes(text);
    const group = trips.find((item) => item.direction === direction);
    if (group) group.times.push(label);
    else trips.push({ direction, times: [label] });
    ends.push(end);
  }
  return { trips, ends };
}

/** Days since the date in the title or the ID; negative when it is to come. */
function noticeAge(alert: IServiceAlert, month: number, day: number) {
  const date =
    NOTICE_DATE.exec(alert.headerText) ?? NOTICE_DATE.exec(alert.id ?? '');
  if (!date) return undefined;
  const days = month * 31 + day - (Number(date[1]) * 31 + Number(date[2]));
  const half = YEAR_DAYS / 2;
  return ((((days + half) % YEAR_DAYS) + YEAR_DAYS) % YEAR_DAYS) - half;
}

/** Month, day and minute of the day where the buses run. */
function pittsburghTime(now: number): Record<string, number> {
  const parts = pittsburghClock.formatToParts(now);
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    month: value('month'),
    day: value('day'),
    minutes: value('hour') * 60 + value('minute')
  };
}

/** Whether every trip has ended on a clock that runs from 4 AM to 4 AM. */
function isOver(ends: number[], minutes: number, age = 0): boolean {
  const serviceTime = (time: number) =>
    time < SERVICE_DAY_START ? time + DAY : time;
  const serviceDays = minutes < SERVICE_DAY_START ? age - 1 : age;
  if (serviceDays) return serviceDays > 0;
  return (
    ends.length > 0 &&
    ends.every((end) => serviceTime(end) + LATE_MINUTES < serviceTime(minutes))
  );
}

function dayText(age?: number): string {
  if (age === 0) return ' today';
  return age !== undefined && age < 0 ? ' on a later day' : '';
}

/** "To Downtown 5:06 – 6:19 · To McKeesport 6:19 – 7:34" */
function tripsBrief(trips: NoticeTrips[], route?: RouteEnds): string {
  return trips
    .map(({ direction, times }) => {
      const way = direction && `${getDirectionLabel(direction, route)} `;
      return way + times.join(', ');
    })
    .join(' · ');
}

function readOutOfService(
  alert: IServiceAlert,
  route: RouteEnds | undefined,
  now: number
): ServiceNotice {
  const { trips, ends } = readTrips(
    textLines(alert.descriptionText).filter(
      (line) => !OUT_OF_SERVICE.test(line)
    )
  );
  const { month, day, minutes } = pittsburghTime(now);
  const age = noticeAge(alert, month, day);
  const count = ends.length === 1 ? '1 trip' : `${ends.length || 'Some'} trips`;
  return {
    title: `${count} not running${dayText(age)}`,
    brief: tripsBrief(trips, route),
    trips,
    // Without a date, the notice is about the buses of this service day.
    over: isOver(ends, minutes, age ?? (minutes < SERVICE_DAY_START ? 1 : 0))
  };
}

const dateText = (date: string): string => {
  const [month, day] = date.split('/').map(Number);
  return MONTHS[month - 1] ? `${MONTHS[month - 1]} ${day}` : date;
};

/** "Dec 23 – Dec 31, 9:00 AM – 2:00 PM"; "From Oct 29, no end date yet" */
function readDates(line: string): string {
  const match = DATES.exec(line);
  if (!match) return line;
  const [, start, end, hours, open] = match;
  if (open)
    return `From ${dateText(start)}, ${/notice/i.test(open) ? 'until further notice' : 'no end date yet'}`;
  const times = hours && readTimes(hours.trim()).label;
  return `${dateText(start)} – ${dateText(end)}${times ? `, ${times}` : ''}`;
}

const comparable = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** The lines that add something to the title and the route numbers. */
function noticeBrief(alert: IServiceAlert): string {
  const routes = new Set((alert.routeIds ?? []).map(comparable));
  const namesOnlyRoutes = (line: string) =>
    line
      .split(/[\s,&/]+/)
      .every(
        (word) => routes.has(comparable(word)) || /^mult?iple$/i.test(word)
      );
  return textLines(alert.descriptionText)
    .filter(
      (line) =>
        comparable(line) !== comparable(alert.headerText) &&
        !namesOnlyRoutes(line) &&
        !/^https?:\S+$/i.test(line)
    )
    .map(readDates)
    .join(' · ');
}

/** What a notice says to a rider. `route` names where each direction goes. */
export function readNotice(
  alert: IServiceAlert,
  route?: RouteEnds,
  now = Date.now()
): ServiceNotice {
  const title = (alert.headerText ?? '').trim();
  if (OUT_OF_SERVICE.test(title)) return readOutOfService(alert, route, now);
  return {
    title:
      // The other notices spell this out.
      title.replace(/^stop disc:/i, 'Stop discontinued:') || 'Service alert',
    brief: noticeBrief(alert),
    trips: [],
    over: false
  };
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
