/**
 * Route Bell Component
 * The subscribe/unsubscribe action on the route card. Saved routes belong to
 * an account, so a guest's tap explains that and offers sign-in instead.
 */
import { requireAccount } from '../utils/account-gate';

export interface IRouteBellElement extends HTMLElement {
  readonly routeId: string | null;
  showBell(routeId: string, isSubscribed: boolean): void;
  hideBell(): void;
}

export class RouteBell extends HTMLElement implements IRouteBellElement {
  private currentRouteId: string | null = null;
  private subscribed = false;

  connectedCallback(): void {
    this.classList.add('is-disabled');
    this.innerHTML = `
      <button type="button" class="map-popup__action-btn bell-btn" id="bell-btn" title="Subscribe to route" aria-label="Subscribe to route" aria-pressed="false" disabled>
        <span class="material-icons-outlined" aria-hidden="true">notifications_none</span>
        <span class="bell-btn__label" aria-hidden="true">Subscribe</span>
      </button>
    `;

    this.querySelector('#bell-btn')?.addEventListener('click', () => {
      if (!this.currentRouteId || !requireAccount('subscribe')) return;
      this.subscribed = !this.subscribed;
      this.updateIcon();
      this.dispatchEvent(
        new CustomEvent(this.subscribed ? 'bellSubscribe' : 'bellUnsubscribe', {
          detail: { routeId: this.currentRouteId },
          bubbles: true
        })
      );
    });
  }

  get routeId(): string | null {
    return this.currentRouteId;
  }

  showBell(routeId: string, isSubscribed: boolean): void {
    this.currentRouteId = routeId;
    this.subscribed = isSubscribed;
    this.classList.remove('is-disabled');
    this.updateIcon();
  }

  hideBell(): void {
    this.currentRouteId = null;
    this.subscribed = false;
    this.classList.add('is-disabled');
    this.updateIcon();
  }

  private updateIcon(): void {
    const btn = this.querySelector('#bell-btn');
    const icon = btn?.querySelector('.material-icons-outlined');
    if (!btn || !icon) return;
    (btn as HTMLButtonElement).disabled = !this.currentRouteId;
    btn.setAttribute('aria-pressed', String(this.subscribed));
    btn.setAttribute(
      'aria-label',
      this.subscribed ? 'Unsubscribe from route' : 'Subscribe to route'
    );
    icon.textContent = this.subscribed ? 'notifications' : 'notifications_none';
    btn.querySelector('.bell-btn__label')!.textContent = this.subscribed
      ? 'Subscribed'
      : 'Subscribe';
    btn.classList.toggle('bell-subscribed', this.subscribed);
    btn.setAttribute(
      'title',
      this.subscribed ? 'Unsubscribe from route' : 'Subscribe to route'
    );
  }
}

customElements.define('route-bell', RouteBell);
