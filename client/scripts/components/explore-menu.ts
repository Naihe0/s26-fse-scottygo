import { mapIcon } from '../utils/map-icon';
/**
 * One "Explore" button for the rider's browsing tools. The tools stay in the
 * page markup so each keeps its own dialog; this element only discloses their
 * launch buttons.
 */
import { MapMenu } from '../utils/map-menu';

export class ExploreMenu extends HTMLElement {
  private menu: MapMenu | null = null;

  connectedCallback(): void {
    const toggle = this.querySelector<HTMLButtonElement>('#explore-btn');
    const panel = this.querySelector<HTMLElement>('#explore-menu');
    if (!toggle || !panel) return;
    if (!toggle.querySelector('.map-icon'))
      toggle.insertAdjacentHTML('afterbegin', mapIcon('explore'));
    this.menu ??= new MapMenu(toggle, panel);
    this.menu.connect();
    panel.addEventListener('click', this.onChoose);
  }

  disconnectedCallback(): void {
    this.menu?.disconnect();
    this.querySelector('#explore-menu')?.removeEventListener(
      'click',
      this.onChoose
    );
  }

  close(): void {
    this.menu?.close();
  }

  /** Choosing a tool opens its dialog, so the menu steps out of the way. */
  private readonly onChoose = (event: Event): void => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest('dialog') || !event.target.closest('button'))
      return;
    this.menu?.close();
  };
}

customElements.define('explore-menu', ExploreMenu);
