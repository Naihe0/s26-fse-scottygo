// Paths as short text, in Google's encoded polyline format. Coordinates keep
// five decimals, which moves a point by about half a meter at most.

import type { ILatLng } from './map.interface';

const PRECISION = 1e5;

function encodeValue(value: number): string {
  let rest = value < 0 ? ~(value << 1) : value << 1;
  let text = '';
  while (rest >= 0x20) {
    text += String.fromCharCode((0x20 | (rest & 0x1f)) + 63);
    rest >>= 5;
  }
  return text + String.fromCharCode(rest + 63);
}

export function encodePolyline(path: ILatLng[]): string {
  let text = '';
  let lat = 0;
  let lng = 0;
  for (const point of path) {
    const nextLat = Math.round(point.lat * PRECISION);
    const nextLng = Math.round(point.lng * PRECISION);
    text += encodeValue(nextLat - lat) + encodeValue(nextLng - lng);
    lat = nextLat;
    lng = nextLng;
  }
  return text;
}

function decodeNextValue(
  text: string,
  index: number
): { value: number; index: number } {
  let shift = 0;
  let result = 0;
  while (index < text.length && shift < 30) {
    const b = text.charCodeAt(index) - 63;
    if (b < 0 || b > 63) throw new Error('Invalid encoded polyline');
    index += 1;
    result |= (b & 0x1f) << shift;
    shift += 5;
    if (b < 0x20) {
      const value = result & 1 ? ~(result >> 1) : result >> 1;
      return { value, index };
    }
  }
  throw new Error('Invalid encoded polyline');
}

export function decodePolyline(text: string): ILatLng[] {
  let index = 0;
  let lat = 0;
  let lng = 0;
  const path: ILatLng[] = [];
  while (index < text.length) {
    const nextLat = decodeNextValue(text, index);
    const nextLng = decodeNextValue(text, nextLat.index);
    lat += nextLat.value;
    lng += nextLng.value;
    index = nextLng.index;
    path.push({ lat: lat / PRECISION, lng: lng / PRECISION });
  }
  return path;
}
