/** @jest-environment jsdom */
import { MapStateManager } from '../../client/scripts/state/map-state';
import { getStartingPoint } from '../../client/scripts/utils/starting-point';
import {
  stopDirectionLabel,
  stopDistanceLabel,
  stopNumberLabel
} from '../../client/scripts/utils/stop-label';

const shuttleStop = 'b4004f8c-a56b-4f1f-8f69-2d72c39a9fcf';

test('a stop is named by its posted number, never by an internal code', () => {
  expect(stopNumberLabel('7117')).toBe('Stop 7117');
  expect(stopNumberLabel(shuttleStop)).toBe('CMU Shuttle stop');
});

test('a stop says which way its buses go, in at most two places', () => {
  expect(stopDirectionLabel(['Downtown'])).toBe('To Downtown');
  expect(stopDirectionLabel(['Downtown', 'Oakland', 'Airport'])).toBe(
    'To Downtown, Oakland and more'
  );
  expect(stopDirectionLabel([])).toBe('');
  expect(stopDirectionLabel()).toBe('');
});

test.each([
  [0, false, 'Where you are'],
  [0, true, 'At chosen start'],
  [200, false, '~3 min walk'],
  [200, true, '~3 min walk from chosen start'],
  [3000, false, '~45 min walk'],
  [3100, false, '3.1 km away']
])('%i m away (chosen start: %s) reads "%s"', (meters, planned, label) => {
  expect(stopDistanceLabel(meters, planned)).toBe(label);
});

test('walks start at the chosen place, then GPS, then campus', () => {
  localStorage.clear();
  const state = MapStateManager.getInstance();
  expect(getStartingPoint()).toEqual({
    position: { lat: 40.4433, lng: -79.9436 },
    label: 'CMU Campus · default area',
    source: 'campus'
  });
  state.setCurrentLocation({ lat: 40.45, lng: -79.95 });
  expect(getStartingPoint()).toEqual({
    position: { lat: 40.45, lng: -79.95 },
    label: 'Your location',
    source: 'gps'
  });
  state.setPlannedLocation({ lat: 40.44, lng: -79.94 }, 'Hunt Library');
  expect(getStartingPoint()).toEqual({
    position: { lat: 40.44, lng: -79.94 },
    label: 'Hunt Library',
    source: 'planned'
  });
  state.resetPlannedLocationToCurrent();
  state.setGpsUnavailable();
  expect(getStartingPoint().source).toBe('campus');
});
