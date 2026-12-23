import {
  FEEDBACK_CHANGED,
  syncFeedbackVisibility
} from './feedback-visibility';

const TOAST_DURATION_MS = 5000;
let dismissCurrent: ((replacing?: boolean) => void) | null = null;

/** Show one dismissible status message; pause its timeout while being read. */
export function showToast(message: string): void {
  dismissCurrent?.(true);
  const toast = document.createElement('div');
  toast.className = 'toast-notification';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.textContent = message;
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', 'Dismiss message');
  button.textContent = '×';
  toast.append(status, button);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered = false;
  const dismiss = (replacing = false) => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', resume);
    // A keyboard dismissal returns to the control that triggered the message.
    const wasFocused = toast.contains(document.activeElement);
    toast.remove();
    if (dismissCurrent === dismiss) dismissCurrent = null;
    if (!replacing) syncFeedbackVisibility();
    if (wasFocused && previousFocus?.isConnected) previousFocus.focus();
  };
  const previousFocus = document.activeElement as HTMLElement | null;
  const resume = () => {
    clearTimeout(timer);
    if (toast.hidden) hovered = false;
    if (
      !toast.hidden &&
      !document.hidden &&
      !hovered &&
      !toast.contains(document.activeElement)
    ) {
      timer = setTimeout(dismiss, TOAST_DURATION_MS);
    }
  };
  button.addEventListener('click', () => dismiss());
  toast.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return;
    hovered = true;
    clearTimeout(timer);
  });
  toast.addEventListener('pointerleave', () => {
    hovered = false;
    resume();
  });
  toast.addEventListener('focusin', () => clearTimeout(timer));
  toast.addEventListener('focusout', resume);
  toast.addEventListener(FEEDBACK_CHANGED, resume);
  document.addEventListener('visibilitychange', resume);
  document.body.appendChild(toast);
  dismissCurrent = dismiss;
  syncFeedbackVisibility();
  resume();
}
