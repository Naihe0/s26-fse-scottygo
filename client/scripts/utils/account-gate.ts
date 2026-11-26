// Account-bound actions on public pages. Guests can read everything the
// feeds publish; saving routes and reporting on a bus belong to an account.

import { getToken } from '../services/session';
import { mapSignInPath } from './map-auth-return';
import { showModal } from './modal';

export type AccountFeature = 'subscribe' | 'report';

const PROMPTS: Record<AccountFeature, { title: string; message: string }> = {
  subscribe: {
    title: 'Sign in to save this route',
    message:
      'Saved routes stay with your account on any device, and ScottyGo shows live rider reports for them while it is open. You will come back to this map view.'
  },
  report: {
    title: 'Sign in to report on this bus',
    message:
      'Reports carry an account so other riders can rely on them. The map, arrivals and alerts keep working without one.'
  }
};

export function isSignedIn(): boolean {
  try {
    return Boolean(getToken());
  } catch {
    return false;
  }
}

/**
 * True when a session is stored. Otherwise explain what the account adds and
 * offer sign-in that returns to the current map view.
 */
export function requireAccount(feature: AccountFeature): boolean {
  if (isSignedIn()) return true;
  const { title, message } = PROMPTS[feature];
  showModal(title, message, {
    label: 'Sign in',
    primary: true,
    action: () => window.location.assign(mapSignInPath())
  });
  return false;
}
