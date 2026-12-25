import {
  getVehicleDirection,
  getVehicleStop
} from '../../client/scripts/utils/vehicle-stop';
import type { IRoute, IVehicle } from '../../common/transit.interface';

const now = Date.UTC(2026, 11, 24, 17);
const bus: IVehicle = {
  vid: '6001',
  routeId: '61C',
  lat: 40.44,
  lon: -79.94,
  source: 'live',
  lastUpdate: new Date(now).toISOString(),
  isDetoured: false
};

test('the stop a bus reports itself comes before any estimate', () => {
  const nextStop = { stopId: '2', arrivalTime: now + 60_000 };
  expect(
    getVehicleStop(
      { ...bus, currentStopId: '1', currentStatus: 'STOPPED_AT', nextStop },
      now
    )
  ).toEqual({ stopId: '1', relation: 'At stop' });
  expect(getVehicleStop({ ...bus, currentStopId: '1' }, now)).toEqual({
    stopId: '1',
    relation: 'Reported stop'
  });
});

test('otherwise the estimated next stop counts until the bus must have left it', () => {
  const at = (arrivalTime: number) =>
    getVehicleStop(
      { ...bus, nextStop: { stopId: '2', stopName: 'Forbes', arrivalTime } },
      now
    );
  expect(at(now + 90_000)).toEqual({
    stopId: '2',
    stopName: 'Forbes',
    relation: 'Next stop',
    arrivalTime: now + 90_000
  });
  expect(at(now - 59_000)?.stopId).toBe('2');
  expect(at(now - 60_000)).toBeNull();
  expect(at(NaN)).toBeNull();
  expect(getVehicleStop(bus, now)).toBeNull();
});

test('a bus is named by its own destination, then by its direction', () => {
  const route = { destinations: { INBOUND: 'Downtown' } } as unknown as IRoute;
  const way = (values: Partial<IVehicle>, of?: IRoute) =>
    getVehicleDirection({ ...bus, ...values }, of);
  expect(way({ destination: 'Bon Air', direction: 'INBOUND' }, route)).toBe(
    'To Bon Air'
  );
  expect(way({ direction: 'INBOUND' }, route)).toBe('To Downtown');
  expect(way({ direction: 'OUTBOUND' }, route)).toBe('Outbound');
  expect(way({ direction: 'INBOUND' })).toBe('Inbound');
  expect(way({}, route)).toBe('');
});
