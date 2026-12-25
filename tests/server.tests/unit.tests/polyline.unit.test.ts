import { decodePolyline, encodePolyline } from '../../../common/polyline';

const TEXT = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
const PATH = [
  { lat: 38.5, lng: -120.2 },
  { lat: 40.7, lng: -120.95 },
  { lat: 43.252, lng: -126.453 }
];

test('reads and writes the canonical route geometry example', () => {
  expect(decodePolyline(TEXT)).toEqual(PATH);
  expect(encodePolyline(PATH)).toBe(TEXT);
  expect(decodePolyline(encodePolyline([]))).toEqual([]);
});

test('rounding does not add up along a path', () => {
  const path = Array.from({ length: 400 }, (_, i) => ({
    lat: 40.44 + i * 0.0000347,
    lng: -79.94 - i * 0.0000612
  }));
  decodePolyline(encodePolyline(path)).forEach((point, i) => {
    expect(Math.abs(point.lat - path[i].lat)).toBeLessThan(0.0000051);
    expect(Math.abs(point.lng - path[i].lng)).toBeLessThan(0.0000051);
  });
});

test.each(['_', '?', '______?', '!?', '\u0100?'])(
  'rejects malformed geometry %j instead of looping beyond the input',
  (value) => {
    expect(() => decodePolyline(value)).toThrow('Invalid encoded polyline');
  }
);
