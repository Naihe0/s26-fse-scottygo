// At-least-one-administrator rule for account status and privilege changes.

import DAC from '../db/dac';
import { clientError } from '../errors';
import type { IUserAccount } from '../../common/user.interface';

// Active administrator count is shared across *all* accounts. A per-user
// queue would still let two administrators remove each other concurrently.
// Keep username changes out of the lookup-to-write interval too.
let pending = Promise.resolve();
export function runAccountChange<T>(change: () => Promise<T>): Promise<T> {
  const result = pending.then(change);
  // A rejected change must reach its caller without blocking the next one.
  pending = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

/**
 * Throw LastAdministrator if the change would leave no active administrator.
 * @param action 'inactivate' (status change) or 'demote' (privilege change)
 */
export async function ensureNotLastAdmin(
  account: IUserAccount,
  action: 'inactivate' | 'demote'
): Promise<void> {
  if (account.privilegeLevel !== 'Administrator' || account.status !== 'Active')
    return;

  if ((await DAC.db.countAdministrators()) <= 1) {
    throw clientError(
      'LastAdministrator',
      action === 'inactivate'
        ? 'Cannot inactivate the last Administrator'
        : 'Cannot demote the last active Administrator'
    );
  }
}
