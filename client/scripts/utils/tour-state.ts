// The map tour runs once per browser and once per account (recorded on the
// server). Finishing it in either place covers the other; map.ts syncs them.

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
    // Blocked storage only means a guest may see the tour again.
  }
}

/**
 * Whether to start the tour. Accounts follow their own record, except that a
 * tour already finished on this device is not shown again after sign-in.
 */
export function shouldStartTour(
  account: { onboardingComplete: boolean } | null,
  signedIn: boolean
): boolean {
  if (tourSeenOnDevice()) return false;
  return signedIn ? account !== null && !account.onboardingComplete : true;
}
