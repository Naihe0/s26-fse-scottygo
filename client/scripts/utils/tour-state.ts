// The map tour is offered once per browser and once per account (recorded on the
// server). Answering in either place covers the other; map.ts syncs them.

const TOUR_KEY = 'scottygo:map-tour:v1';

export function tourSeenOnDevice(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === 'done';
  } catch {
    return false;
  }
}

export function rememberTourSeen(): void {
  try {
    localStorage.setItem(TOUR_KEY, 'done');
  } catch {
    // Blocked storage only means a guest may be offered the tour again.
  }
}

/**
 * Whether to offer the tour. Accounts follow their own record, except that an
 * offer already answered on this device is not repeated after sign-in.
 */
export function shouldOfferTour(
  account: { onboardingComplete: boolean } | null,
  signedIn: boolean
): boolean {
  if (tourSeenOnDevice()) return false;
  return signedIn ? account !== null && !account.onboardingComplete : true;
}
