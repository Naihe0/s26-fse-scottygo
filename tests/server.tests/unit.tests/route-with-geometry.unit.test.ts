import type { IResponse } from '../../../common/server.responses';
import { routeWithGeometry } from '../route-with-geometry';

const routes = [{ id: '61C' }, { id: '61D' }];
const valid = {
  status: 200,
  data: {
    name: 'PathGenerated',
    payload: [{ direction: 'OUTBOUND', path: [{ lat: 40.44, lng: -79.94 }] }]
  }
} satisfies { status: number; data: IResponse };
const missing = {
  status: 404,
  data: {
    type: 'ClientError',
    name: 'RouteNotFound',
    message: 'No geometry found'
  }
} satisfies { status: number; data: IResponse };

describe('PRT geometry selection in the live transit test', () => {
  test('uses the next route and its real direction after a missing shape', async () => {
    const load = jest.fn(async (id: string) =>
      id === '61C' ? missing : valid
    );
    await expect(routeWithGeometry(routes, load)).resolves.toEqual({
      routeId: '61D',
      direction: 'OUTBOUND'
    });
    expect(load.mock.calls).toEqual([['61C'], ['61D']]);
  });

  test.each([
    [500, { type: 'ServerError', name: 'UpstreamError' }],
    [429, { type: 'ClientError', name: 'RateLimitExceeded' }],
    [401, { type: 'ClientError', name: 'UnauthorizedRequest' }],
    [404, { type: 'ClientError', name: 'UserNotFound' }],
    [404, { type: 'ServerError', name: 'RouteNotFound' }],
    [200, { name: 'PathGenerated', payload: [] }],
    [
      200,
      { name: 'PathGenerated', payload: [{ direction: 'INBOUND', path: [] }] }
    ],
    [200, { name: 'PathGenerated', payload: null }]
  ] as const)('fails immediately on HTTP %i with %j', async (status, data) => {
    // Include malformed replies that the declared API types would exclude.
    const load = jest.fn(async (id: string) =>
      id === '61C' ? { status, data: data as unknown as IResponse } : valid
    );
    await expect(routeWithGeometry(routes, load)).rejects.toThrow(
      `61C, received HTTP ${status}`
    );
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('bounds probing and identifies every missing route', async () => {
    const candidates = Array.from({ length: 11 }, (_, i) => ({ id: 'P' + i }));
    const load = jest.fn(async () => missing);
    await expect(routeWithGeometry(candidates, load)).rejects.toThrow(
      '404 RouteNotFound) for the first 10 PRT routes: P0, P1, P2, P3, P4, P5, P6, P7, P8, P9'
    );
    expect(load).toHaveBeenCalledTimes(10);
  });
});
