// What a guest keeps on this device comes along when they sign in: My places,
// the Alerts Reading list and read marks. Each account keeps its own copy in
// this browser, so another account never sees it.

import { moveGuestShortcutsToAccount } from './rider-shortcuts';
import { moveGuestSavedUpdatesToAccount } from './saved-updates';
import { moveGuestReadStateToAccount } from './notification-inbox';

/** Call right after a new session is stored. */
export function moveGuestDataToAccount(): void {
  moveGuestShortcutsToAccount();
  moveGuestSavedUpdatesToAccount();
  moveGuestReadStateToAccount();
}
