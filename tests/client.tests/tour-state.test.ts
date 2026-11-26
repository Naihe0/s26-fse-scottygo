/** @jest-environment jsdom */
import {
  rememberTourSeen,
  shouldStartTour,
  tourSeenOnDevice
} from '../../client/scripts/utils/tour-state';

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

test('a guest sees the map tour once on this device', () => {
  expect(tourSeenOnDevice()).toBe(false);
  expect(shouldStartTour(null, false)).toBe(true);
  rememberTourSeen();
  expect(tourSeenOnDevice()).toBe(true);
  expect(shouldStartTour(null, false)).toBe(false);
});

test('an account follows its own record until this device has seen the tour', () => {
  expect(shouldStartTour({ onboardingComplete: false }, true)).toBe(true);
  expect(shouldStartTour({ onboardingComplete: true }, true)).toBe(false);
  // The account record has not loaded: wait rather than guess.
  expect(shouldStartTour(null, true)).toBe(false);
  rememberTourSeen();
  expect(shouldStartTour({ onboardingComplete: false }, true)).toBe(false);
});

test('blocked storage still shows the tour instead of failing', () => {
  const blocked = () => {
    throw new DOMException('Blocked');
  };
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
  expect(() => rememberTourSeen()).not.toThrow();
  expect(tourSeenOnDevice()).toBe(false);
  expect(shouldStartTour(null, false)).toBe(true);
});
