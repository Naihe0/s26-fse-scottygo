/** @jest-environment jsdom */

import axios from 'axios';
import { transitApiService } from '../../client/scripts/services/transit-api.service';

jest.mock('axios');
const http = jest.mocked(axios);

describe('Transit queries distinguish no service from a failed request', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  test('vehicle queries preserve feed health from the same response', async () => {
    const feed = {
      healthy: false,
      lastFetched: '2026-10-24T10:00:00Z',
      consecutiveFailures: 2
    };
    http.get.mockResolvedValue({
      status: 200,
      data: { name: 'VehiclesLocated', payload: [], feed }
    });
    expect(await transitApiService.getVehicles('61C')).toEqual({
      vehicles: [],
      feed
    });
  });

  test('vehicle queries remain compatible with older response envelopes', async () => {
    http.get.mockResolvedValue({
      status: 200,
      data: { name: 'VehiclesLocated', payload: [] }
    });
    expect(await transitApiService.getVehicles('61C')).toEqual({
      vehicles: []
    });
  });

  test('the stop snapshot carries provider time independently from the browser response time', async () => {
    const lastFetched = '2026-12-23T15:00:00.000Z';
    http.get.mockResolvedValue({status: 200, data: {
      name:'PredictionsRetrieved',payload:[], metadata:{state:'ready',lastFetched}
    }});
    expect(await transitApiService.getArrivalSnapshot('7117')).toEqual({
      rows:[], state:'ready', fetchedAt:Date.parse(lastFetched)
    });
  });

  test('a paused stop snapshot keeps cached rows for the card and suppresses live nearby comparisons', async () => {
    const rows = [{ stopId: '7117', routeId: '61C', predictedArrivalTime: 1 }];
    http.get.mockResolvedValue({ status: 200, data: {
      name: 'PredictionsRetrieved', payload: rows, metadata: { state: 'unavailable' }
    } });
    expect(await transitApiService.getArrivalSnapshot('7117')).toEqual({ rows, state: 'unavailable' });
    expect(await transitApiService.getPredictionsResult('7117')).toBeNull();
    http.get.mockResolvedValue({status: 200, data: {name:'PredictionsRetrieved', payload:[]}});
    expect(await transitApiService.getPredictionsResult('7117')).toEqual([]);
  });

  test.each(['stops', 'date/time'] as const)(
    '%s preserves successful empty data',
    async (kind) => {
      const request = kind === 'stops' ? http.get : http.post;
      request.mockResolvedValue({
        status: 200,
        data: {
          name: kind === 'stops' ? 'StopsRetrieved' : 'RoutesRetrieved',
          payload: []
        }
      });
      const result =
        kind === 'stops'
          ? await transitApiService.getStops('61A', 'OUTBOUND')
          : await transitApiService.filterRoutesByDateTime(
              '2026-09-21',
              '08:30'
            );
      expect(result).toEqual([]);
    }
  );

  test.each(['stops', 'date/time'] as const)(
    '%s returns a failure state for HTTP and network failures',
    async (kind) => {
      const request = kind === 'stops' ? http.get : http.post;
      request
        .mockResolvedValueOnce({ status: 503, data: { name: 'Unavailable' } })
        .mockRejectedValueOnce(new Error('Network failure'));
      const query = () =>
        kind === 'stops'
          ? transitApiService.getStops('61A', 'OUTBOUND')
          : transitApiService.filterRoutesByDateTime('2026-09-21', '08:30');
      expect(await query()).toBeNull();
      expect(await query()).toBeNull();
    }
  );
});
