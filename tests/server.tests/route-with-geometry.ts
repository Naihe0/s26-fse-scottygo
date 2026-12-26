import type { IResponse } from '../../common/server.responses';
import type { IRoute } from '../../common/transit.interface';

const MAX_CANDIDATES = 10;

/** A detour can lack a GTFS shape. Every other error must fail the live test. */
export async function routeWithGeometry(
  routes: Pick<IRoute, 'id'>[],
  load: (id: string) => Promise<{ status: number; data: IResponse }>
): Promise<{ routeId: string; direction: string }> {
  const candidates = routes.slice(0, MAX_CANDIDATES);
  for (const { id } of candidates) {
    const { status, data } = await load(id);
    if (
      status === 404 &&
      data?.name === 'RouteNotFound' &&
      data.type === 'ClientError'
    )
      continue;

    const patterns = data?.name === 'PathGenerated' ? data.payload : null;
    const first = Array.isArray(patterns) ? patterns[0] : undefined;
    if (
      status !== 200 ||
      !first ||
      typeof first !== 'object' ||
      !('path' in first) ||
      typeof first.direction !== 'string' ||
      !first.direction.trim() ||
      !Array.isArray(first.path) ||
      !first.path.length
    ) {
      throw new Error(
        `Expected geometry for PRT route ${id}, received HTTP ${status} (${data?.name ?? 'invalid response'})`
      );
    }
    return { routeId: id, direction: first.direction };
  }
  throw new Error(
    `No geometry (404 RouteNotFound) for the first ${candidates.length} PRT routes: ` +
      candidates.map(({ id }) => id).join(', ')
  );
}
