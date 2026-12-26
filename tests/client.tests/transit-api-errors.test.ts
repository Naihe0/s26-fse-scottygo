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

  test('watched cancellation checks send public PRT visits in bounded batches, never rider coordinates', async () => {
    const visits = Array.from({length:9}, (_,i)=>({
      stopId:'7117',routeId:'61C',occurrenceId:JSON.stringify(['prt','trip'+i,'','',3]),
      predictedArrivalTime:Date.now()+600000, isDelayed:false, minutes:10, lat:40, lon:-79
    }));
    const payload = (metadata:object) => ({status:200,data:{name:'PredictionsRetrieved',payload:[],metadata}});
    http.get.mockResolvedValueOnce(payload({watches:visits.slice(0,8).map(v=>({occurrenceId:v.occurrenceId,state:'missing'}))}))
      .mockResolvedValueOnce(payload({watch:{occurrenceId:visits[8].occurrenceId,state:'cancelled'}}));
    const snapshot = await transitApiService.getArrivalSnapshot('7117','61C',undefined,visits);
    expect(snapshot?.watches).toHaveLength(9);
    const [a,b] = http.get.mock.calls.map(call=>call[1]!.params as Record<string,string>);
    expect(JSON.parse(a.watchBatch)).toHaveLength(8);
    expect(a.watchBatch).not.toMatch(/lat|lon/);
    expect(b).toEqual({routeId:'61C',watchId:visits[8].occurrenceId,watchRoute:'61C',watchAt:visits[8].predictedArrivalTime});
  });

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

  test('the stop snapshot measures material phone clock drift without moving the arrival itself', async () => {
    const serverTime = Date.now() + 180_000;
    const row = {stopId:'7117',routeId:'61C',predictedArrivalTime:serverTime+300_000};
    http.get.mockResolvedValue({status:200,data:{name:'PredictionsRetrieved',payload:[row],
      metadata:{serverTime,state:'ready',lastFetched:new Date(serverTime-15_000).toISOString()}}});
    const snapshot = await transitApiService.getArrivalSnapshot('7117');
    expect(snapshot?.clockOffsetMs).toBeGreaterThan(175_000);
    expect(snapshot?.rows).toEqual([row]);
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
