/**
 * Small disclosure menus for the map's occasional tools. Only one is open at a
 * time, and a closed menu leaves nothing but its button on the map.
 *
 * A closed menu is hidden with CSS visibility (see map-dock.css) so a modal
 * dialog that lives inside it can still be shown.
 */
const OPENED_EVENT = 'mapMenuOpened';

export class MapMenu {
  private connected = false;

  constructor(
    private readonly toggleButton: HTMLButtonElement,
    private readonly panel: HTMLElement,
    private readonly onClose: () => void = () => undefined
  ) {
    panel.dataset.mapMenu = '';
    panel.dataset.open = 'false';
    toggleButton.setAttribute('aria-expanded', 'false');
    toggleButton.setAttribute('aria-controls', panel.id);
  }

  get isOpen(): boolean {
    return this.panel.dataset.open === 'true';
  }

  connect(): void {
    if (this.connected) return;
    this.connected = true;
    this.toggleButton.addEventListener('click', this.onToggle);
    document.addEventListener('pointerdown', this.onOutside);
    document.addEventListener('focusin', this.onOutside);
    document.addEventListener('keydown', this.onKeydown);
    document.addEventListener(OPENED_EVENT, this.onOtherMenu);
  }

  disconnect(): void {
    this.connected = false;
    this.close();
    this.toggleButton.removeEventListener('click', this.onToggle);
    document.removeEventListener('pointerdown', this.onOutside);
    document.removeEventListener('focusin', this.onOutside);
    document.removeEventListener('keydown', this.onKeydown);
    document.removeEventListener(OPENED_EVENT, this.onOtherMenu);
  }

  open(): void {
    if (this.isOpen) return;
    this.panel.dataset.open = 'true';
    this.panel.scrollTop = 0;
    this.toggleButton.setAttribute('aria-expanded', 'true');
    document.dispatchEvent(new CustomEvent(OPENED_EVENT, { detail: this }));
  }

  /** Pass true when the rider's next focus should be the menu's own button. */
  close(restoreFocus = false): void {
    if (!this.isOpen) return;
    this.panel.dataset.open = 'false';
    this.toggleButton.setAttribute('aria-expanded', 'false');
    this.onClose();
    if (restoreFocus) this.toggleButton.focus({ preventScroll: true });
  }

  private readonly onToggle = (): void => {
    if (this.isOpen) this.close();
    else this.open();
  };

  private readonly onOutside = (event: Event): void => {
    if (!this.isOpen || !(event.target instanceof Node)) return;
    // A dialog opened from the menu, such as a copied link, keeps it in place.
    if (event.target instanceof Element && event.target.closest('dialog[open]'))
      return;
    if (
      this.panel.contains(event.target) ||
      this.toggleButton.contains(event.target)
    )
      return;
    this.close();
  };

  private readonly onKeydown = (event: KeyboardEvent): void => {
    // A disclosure or dialog inside the menu handles its own Escape first.
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      !this.isOpen ||
      document.querySelector('dialog[open]')
    )
      return;
    event.preventDefault();
    this.close(true);
  };

  private readonly onOtherMenu = (event: Event): void => {
    if ((event as CustomEvent).detail !== this) this.close();
  };
}

/**
 * Focus a control, or the button of the closed menu that contains it. Panels
 * call this when they close so focus never lands on a hidden launcher.
 */
export function focusInMenu(target: HTMLElement | null | undefined): void {
  const closedMenu = target?.closest<HTMLElement>(
    '[data-map-menu][data-open="false"]'
  );
  const visible = closedMenu
    ? document.querySelector<HTMLElement>(`[aria-controls="${closedMenu.id}"]`)
    : target;
  visible?.focus({ preventScroll: true });
}
