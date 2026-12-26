// The hosted page may ask for a specific trip or one delayed self-test.
// It cannot choose the server, notification wording or destination URL.
export type RideRequest = {
  type: 'ride-push';
  operation: 'test' | 'watch' | 'status' | 'clear';
  id: string;
  stopId?: string;
  occurrenceId?: string;
  walkMinutes?: number | null;
  bufferMinutes?: number;
};

export function parseRideRequest(raw: string): RideRequest | null {
  if (raw.length > 1024) return null;
  let item: unknown;
  try { item = JSON.parse(raw); } catch { return null; }
  if (!item || typeof item !== 'object') return null;
  const { type, operation, id, stopId, occurrenceId, walkMinutes, bufferMinutes } = item as RideRequest;
  if (type !== 'ride-push' || typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) ||
      'device' in item || 'token' in item) return null;
  if (operation === 'test' || operation === 'status' || operation === 'clear')
    return { type, operation, id };
  if (operation !== 'watch' || typeof stopId !== 'string' || !/^[0-9]{1,12}$/.test(stopId) ||
      typeof occurrenceId !== 'string' || !occurrenceId.startsWith('["prt",') || occurrenceId.length > 200 ||
      !(walkMinutes === null || (typeof walkMinutes === 'number' && Number.isInteger(walkMinutes) &&
        walkMinutes >= 0 && walkMinutes <= 90)) ||
      !(bufferMinutes === 2 || bufferMinutes === 5)) return null;
  return { type, operation, id, stopId, occurrenceId, walkMinutes, bufferMinutes };
}

export function rideDestination(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { kind, stopId } = data as Record<string, unknown>;
  if (kind === 'ride-test') return '?alerts=lock';
  if (kind !== 'ride-change' || typeof stopId !== 'string' || !/^[0-9]{1,12}$/.test(stopId)) return null;
  return '#/map?stop=' + stopId;
}

export const supportedPage = (url: string, origin: string): boolean => {
  try {
    const page = new URL(url);
    return page.origin === origin && page.pathname === '/' && !page.username && !page.password;
  } catch {
    return false;
  }
};
