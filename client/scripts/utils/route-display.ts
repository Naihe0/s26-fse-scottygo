import type { IPrediction, IRoute } from '../../../common/transit.interface';

export interface IRouteDisplayMeta {
  id: string;
  name: string;
  system?: 'PRT' | 'CMU';
}

export interface IRouteDisplay {
  title: string;
  subtitle: string;
}

type RouteLookup = Map<string, IRouteDisplayMeta> | IRouteDisplayMeta[];

export function normalizeRouteId(routeId: string): string {
  return routeId.trim().toLowerCase();
}

function isCmuRouteId(routeId: string): boolean {
  return normalizeRouteId(routeId).startsWith('cmu-');
}

function getRouteMeta(
  routeId: string,
  routeLookup?: RouteLookup
): IRouteDisplayMeta | undefined {
  if (!routeLookup) return undefined;

  if (routeLookup instanceof Map) {
    return routeLookup.get(normalizeRouteId(routeId));
  }

  const target = normalizeRouteId(routeId);
  return routeLookup.find((route) => normalizeRouteId(route.id) === target);
}

export function buildRouteDisplayMap(
  routes: IRouteDisplayMeta[]
): Map<string, IRouteDisplayMeta> {
  const routeDisplayById = new Map<string, IRouteDisplayMeta>();
  for (const route of routes) {
    routeDisplayById.set(normalizeRouteId(route.id), route);
  }
  return routeDisplayById;
}

export function getRouteDisplay(
  routeId: string,
  routeLookup?: RouteLookup
): IRouteDisplay {
  const route = getRouteMeta(routeId, routeLookup);

  if (route?.system === 'CMU' || isCmuRouteId(routeId)) {
    return {
      title: route?.name ?? routeId,
      subtitle: 'CMU Shuttle Route'
    };
  }

  return {
    title: `Route ${routeId}`,
    subtitle: 'Pittsburgh Regional Transit Route'
  };
}

export function getRouteTitle(
  routeId: string,
  routeLookup?: RouteLookup
): string {
  return getRouteDisplay(routeId, routeLookup).title;
}

/** A route label short enough for a chip on the map. */
export function shortRouteLabel(
  routeId: string,
  routeLookup?: RouteLookup
): string {
  if (!isCmuRouteId(routeId)) return routeId;
  const name = getRouteMeta(routeId, routeLookup)?.name;
  return name?.match(/^([a-z0-9]{1,3})\s+route\b/i)?.[1].toUpperCase() ?? 'CMU';
}

/** Short labels for a list of routes, each named once. */
export function shortRouteLabels(
  routeIds: string[],
  routeLookup?: RouteLookup
): string[] {
  return [...new Set(routeIds.map((id) => shortRouteLabel(id, routeLookup)))];
}

/** "To McKeesport", or "Outbound" when nothing says where that goes. */
export function getDirectionLabel(
  direction: string,
  route?: Pick<IRoute, 'destinations'>
): string {
  const destination = route?.destinations?.[direction];
  return destination
    ? `To ${destination}`
    : direction.charAt(0).toUpperCase() + direction.slice(1).toLowerCase();
}

/** What a rider calls a route: its number, or a shuttle's public name. */
export function getRouteName(
  routeId: string,
  routeLookup?: RouteLookup
): string {
  return isCmuRouteId(routeId) ? getRouteTitle(routeId, routeLookup) : routeId;
}

/** Where a listed bus goes, or its route when the schedule does not say. */
export function getDestinationLabel(
  { routeId, destination }: Pick<IPrediction, 'routeId' | 'destination'>,
  routeLookup?: RouteLookup
): string {
  return destination ?? getRouteTitle(routeId, routeLookup);
}

/** "61C to McKeesport"; a shuttle's name already says where it goes. */
export function getDepartureTitle(
  { routeId, destination }: Pick<IPrediction, 'routeId' | 'destination'>,
  routeLookup?: RouteLookup
): string {
  return destination && !isCmuRouteId(routeId)
    ? `${routeId} to ${destination}`
    : getRouteTitle(routeId, routeLookup);
}

export function formatNotificationMessage(
  message: string,
  routeLookup?: RouteLookup
): string {
  // Agency and rider links must retain their exact destination when route names
  // are expanded in surrounding prose.
  return message.replace(
    /\bhttps?:\/\/[^\s<>"']+|\bCMU-\d+\b/gi,
    (rawRouteId: string) => {
      if (/^https?:\/\//i.test(rawRouteId)) return rawRouteId;
      const routeId = rawRouteId.toUpperCase();
      const title = getRouteTitle(routeId, routeLookup);
      return title === routeId ? rawRouteId : title;
    }
  );
}

export async function fetchRouteDisplayMap(
  headers: Record<string, string>
): Promise<Map<string, IRouteDisplayMeta>> {
  try {
    const res = await fetch('/transit/routes', { headers });
    if (!res.ok) return new Map<string, IRouteDisplayMeta>();

    const data = await res.json();
    const routes: IRouteDisplayMeta[] = (data.payload ?? []) as IRoute[];
    return buildRouteDisplayMap(routes);
  } catch {
    return new Map<string, IRouteDisplayMeta>();
  }
}
