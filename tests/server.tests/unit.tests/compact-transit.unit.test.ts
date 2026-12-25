import {
  packTransitData,
  unpackTransitData
} from '../../../common/compact-transit';
import type {
  IBulkTransitData,
  IStop
} from '../../../common/transit.interface';

const stop = (stopId: string, extra: Partial<IStop> = {}): IStop => ({
  stopId,
  stopName: 'Stop ' + stopId,
  lat: 40.44,
  lon: -79.94,
  dtradd: [],
  dtrrem: [],
  ...extra
});
const shared = stop('2', { destinations: ['Downtown'] });
const data: IBulkTransitData = {
  routes: [
    {
      id: '61C',
      name: 'McKeesport-Homestead',
      system: 'PRT',
      directions: ['INBOUND', 'OUTBOUND'],
      color: '#C41230',
      activeStatus: true,
      operatingDays: [1]
    }
  ],
  patterns: {
    '61C': [
      {
        direction: 'INBOUND',
        shapeId: 'in',
        path: [
          { lat: 40.44, lng: -79.94 },
          { lat: 40.45, lng: -79.93 }
        ]
      },
      { direction: 'OUTBOUND', path: [] }
    ]
  },
  stops: {
    '61C:INBOUND': [stop('1'), shared],
    '61C:OUTBOUND': [shared, stop('3')]
  }
};

test('the map gets back exactly what the server packed', () => {
  // Through JSON, as over the network.
  const received = JSON.parse(JSON.stringify(packTransitData(data)));
  expect(unpackTransitData(received)).toEqual(data);
});

test('sends each stop once, however many routes serve it', () => {
  const packed = packTransitData(data);
  expect(packed.stops.map(({ stopId }) => stopId)).toEqual(['1', '2', '3']);
  expect(packed.routeStops).toEqual({
    '61C:INBOUND': ['1', '2'],
    '61C:OUTBOUND': ['2', '3']
  });
  expect(JSON.stringify(packed)).not.toMatch(/dtradd|"path"/);
});
