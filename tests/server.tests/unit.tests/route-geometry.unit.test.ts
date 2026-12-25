import {
  mergeStopOrders,
  simplifyPath
} from '../../../server/services/route-geometry';

/** Meters east and north of a point in Oakland. */
const at = (east: number, north: number) => ({
  lat: 40.44 + north / 111_320,
  lng: -79.94 + east / (111_320 * Math.cos((40.44 * Math.PI) / 180))
});

describe('simplifyPath', () => {
  test('keeps the corners of a street and drops the points between them', () => {
    const path = [
      at(0, 0),
      at(50, 0.4),
      at(100, 0),
      at(100, 60),
      at(100.5, 90),
      at(100, 120)
    ];
    expect(simplifyPath(path, 1)).toEqual([path[0], path[2], path[5]]);
  });

  test('keeps a detail that is wider than the tolerance', () => {
    const path = [at(0, 0), at(50, 1.6), at(100, 0)];
    expect(simplifyPath(path, 1)).toEqual(path);
    expect(simplifyPath(path, 2)).toEqual([path[0], path[2]]);
  });

  test('keeps the shape of a loop that ends where it began', () => {
    const loop = [at(0, 0), at(80, 0), at(80, 80), at(0, 80), at(0, 0)];
    expect(simplifyPath(loop, 1)).toEqual(loop);
  });

  test('returns short paths as they are', () => {
    expect(simplifyPath([], 1)).toEqual([]);
    expect(simplifyPath([at(0, 0), at(0, 0)], 1)).toHaveLength(2);
  });

  test('keeps every turn of a zigzag', () => {
    const zigzag = Array.from({ length: 500 }, (_, i) => at(i * 5, i % 2));
    expect(simplifyPath(zigzag, 0.5)).toHaveLength(500);
  });
});

describe('mergeStopOrders', () => {
  const order = (...trips: string[]) =>
    mergeStopOrders(trips.map((trip) => [...trip])).join('');

  test('a short trip adds nothing to the full one', () => {
    expect(order('ABCDE', 'BCD')).toBe('ABCDE');
    expect(order('BCD', 'ABCDE')).toBe('ABCDE');
  });

  test('the stops of a branch follow the stop where it leaves', () => {
    expect(order('ABCDE', 'ABXYDE')).toBe('ABXYCDE');
    expect(order('ABC', 'ABXY')).toBe('ABXYC');
  });

  test('a trip that joins along the way starts before that stop', () => {
    expect(order('ABCDE', 'XYDE')).toBe('ABCXYDE');
  });

  test('a loop keeps the first visit of its terminal', () => {
    expect(order('ABCA')).toBe('ABC');
  });

  test('trips without a common stop follow one another', () => {
    expect(order('AB', 'XY')).toBe('ABXY');
    expect(order()).toBe('');
  });
});
