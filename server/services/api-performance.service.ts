import type { RequestHandler } from 'express';
import { performance } from 'node:perf_hooks';
import { createLogger } from '../logger';

const log = createLogger('ApiWindow');
const WINDOW_MS = 5 * 60 * 1000;
// Exclusive bins, inclusive upper edges in milliseconds. The last bin overflows.
const EDGES = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000] as const;

// Return only constants. No URL, user, IP, stop, route, query or payload is retained.
function apiGroup(raw: string) {
  // Express routes are case-insensitive and accept a trailing slash.
  const path = (raw.endsWith('/') ? raw.slice(0, -1) : raw).toLowerCase();
  if (/^\/transit\/vehicles\/[^/]+$/.test(path)) return 'vehicles';
  if (path.startsWith('/transit/stops/')) {
    if (/^\/transit\/stops\/[^/]+\/predictions$/.test(path)) return 'arrivals';
    if (path === '/transit/stops/nearbystops') return 'nearby';
    return 'routes';
  }
  if (path === '/transit/bulk') return 'bulk';
  if (path === '/transit/health' || path.startsWith('/transit/memory/'))
    return null;
  if (
    path === '/transit/routes' ||
    path.startsWith('/transit/routes/') ||
    path.startsWith('/transit/detours/')
  )
    return 'routes';
  if (path === '/search' || path === '/routes/search') return 'search';
  if (path === '/notifications/reports') return 'reports';
  if (
    path === '/notifications/notifications' ||
    path === '/notifications/alerts'
  )
    return 'updates';
  if (
    path === '/notifications/subscriptions' ||
    path.startsWith('/notifications/subscriptions/')
  )
    return 'saved';
  if (
    path.startsWith('/auth/') ||
    path.startsWith('/account/') ||
    path.startsWith('/users/')
  )
    return 'account';
  if (
    path === '/config' ||
    path.startsWith('/transit/') ||
    path.startsWith('/notifications/')
  )
    return 'other';
  return null;
}

type Group = NonNullable<ReturnType<typeof apiGroup>>;
interface Counters {
  completed: number;
  failed5xx: number;
  interrupted: number;
  maxMs: number;
  bins: number[];
}

function p95UpperMs(group: Counters): number | null {
  if (!group.completed) return null;
  let rank = Math.ceil(group.completed * 0.95);
  for (const [index, edge] of EDGES.entries()) {
    rank -= group.bins[index];
    if (rank <= 0) return Math.min(edge, group.maxMs);
  }
  return group.maxMs;
}

/** Process-local counters only. A timer emits one compact line per busy window. */
export class ApiPerformance {
  private readonly groups = new Map<Group, Counters>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly write: (line: string) => void = (line) => log.info(line),
    private readonly now: () => number = () => performance.now()
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.flush(), WINDOW_MS);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.groups.clear();
  }

  readonly measure: RequestHandler = (req, res, next) => {
    const group = apiGroup(req.path);
    if (!group) return next();
    const start = this.now();
    const record = () => {
      // A normal response can emit both finish and close.
      res.off('finish', record);
      res.off('close', record);
      this.observe(
        group,
        res.writableFinished,
        res.statusCode,
        this.now() - start
      );
    };
    res.once('finish', record);
    res.once('close', record);
    next();
  };

  private observe(
    group: Group,
    completed: boolean,
    status: number,
    duration: number
  ): void {
    let counters = this.groups.get(group);
    if (!counters) {
      counters = {
        completed: 0,
        failed5xx: 0,
        interrupted: 0,
        maxMs: 0,
        bins: Array<number>(EDGES.length + 1).fill(0)
      };
      this.groups.set(group, counters);
    }
    if (!completed) {
      counters.interrupted++;
      return;
    }
    counters.completed++;
    if (status >= 500 && status < 600) counters.failed5xx++;
    counters.maxMs = Math.max(counters.maxMs, Math.ceil(duration));
    let index = 0;
    while (index < EDGES.length && duration > EDGES[index]) index++;
    counters.bins[index]++;
  }

  private flush(): void {
    if (!this.groups.size) return;
    const groups = Object.fromEntries(
      Array.from(this.groups, ([name, data]) => [
        name,
        { ...data, p95UpperMs: p95UpperMs(data) }
      ])
    );
    this.groups.clear();
    this.write(
      JSON.stringify({
        windowSeconds: WINDOW_MS / 1000,
        edgesMs: EDGES,
        groups
      })
    );
  }
}
