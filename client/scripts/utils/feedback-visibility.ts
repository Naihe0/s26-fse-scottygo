// A single confirmation and a bounded stack already own their contents and
// timers. Show one at a time without moving focus or queuing more messages.
export const FEEDBACK_CHANGED = 'scottygo:feedback-visibility';

export function syncFeedbackVisibility(): void {
  const toast = document.querySelector<HTMLElement>(
    'body > .toast-notification'
  );
  const live = document.querySelector<HTMLElement>(
    'body > .live-notif-container'
  );
  if (!live && !toast) return;
  // Keep all choices and recovery actions reachable on short screens.
  const choosing = !!document.querySelector(
    'transit-search #search-dropdown:not([hidden]), location-search .location-search-dropdown:not([hidden]), #location-feedback:not([hidden])'
  );
  const reading =
    !!live &&
    (live.contains(document.activeElement) ||
      live.hasAttribute('data-reading'));
  const waiting = choosing || (!!toast && !reading);
  const holdToast = choosing || reading;

  if (live && live.hasAttribute('data-waiting') !== waiting) {
    live.toggleAttribute('data-waiting', waiting);
    live.dispatchEvent(new Event(FEEDBACK_CHANGED));
  }
  if (toast && toast.hidden !== holdToast) {
    toast.hidden = holdToast;
    toast.dispatchEvent(new Event(FEEDBACK_CHANGED));
  }
}
