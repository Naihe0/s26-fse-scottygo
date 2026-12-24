export interface IOnboardingTutorialElement extends HTMLElement {
  /** Offer the tour beside a map that stays usable. */
  offer(): void;
  start(opener?: HTMLElement): void;
}

interface GuideTopic {
  target: string;
  title: string;
  description: string;
}

const topics: GuideTopic[] = [
  {
    target: 'transit-search .search-bar',
    title: 'Find a route or stop',
    description:
      'Tap here for the nearest stops and your recent places, or type a name, route number or stop ID.'
  },
  {
    target: '#map-menu-btn',
    title: 'Choose what the map shows',
    description:
      'Filter by route, transit system or direction, and clear those filters. The map style, sharing and map key are here too.'
  },
  {
    target: '#explore-btn',
    title: 'Find a place to board',
    description:
      'Explore opens Near me, your saved places and, with a route chosen, its stops and buses.'
  },
  {
    target: '.next-bus',
    title: 'Catch the next bus',
    description:
      'The next bus you can still walk to, with its time. Tap it for all the stops and buses near you.'
  },
  {
    target: '.map-popup-tab',
    title: 'Return to a selection',
    description:
      'A route, stop or bus you put away waits here. Tap its name to open its card again.'
  },
  {
    target: '#bell-btn:enabled',
    title: 'Follow route updates',
    description: 'Use the bell to save this route and find its service updates.'
  },
  {
    target: '#recenter-btn',
    title: 'Return to where you are',
    description: 'Move the map back to your location.'
  },
  {
    // The section bar is first in the header; the menu remains the fallback.
    target: '.app-primary-nav [href="/notifications"], #menu-icon',
    title: 'Read transit alerts',
    description:
      'Alerts lists service changes and rider reports. Saved routes and Account are always one tap away.'
  }
];

type VisibleTopic = GuideTopic & { element: HTMLElement };

const riderIsBusy = () =>
  !!document.querySelector('#map-popup, .map-popup-tab, #directions-panel');

export class OnboardingTutorial
  extends HTMLElement
  implements IOnboardingTutorialElement
{
  private steps: VisibleTopic[] = [];
  private index = 0;
  private popup: HTMLDialogElement | null = null;
  private spotlight: HTMLElement | null = null;
  private returnTo: HTMLElement | null = null;
  private invitation: HTMLElement | null = null;
  /** A shared stop opens first; its card waits in front of the invitation. */
  private invitationSeen = false;

  /** Finding the way without the tour answers the offer as well as Close. */
  offer(): void {
    const map = document.querySelector('.map-container');
    if (!map || this.invitation || this.popup) return;
    this.invitation = document.createElement('section');
    this.invitation.className = 'tour-offer';
    this.invitation.setAttribute('aria-label', 'Map tour');
    this.invitation.innerHTML = `
      <p><strong>New here?</strong> Take a quick tour.</p>
      <button type="button" data-tour-start>Start tour</button>
      <button type="button" data-dismiss aria-label="No tour, thanks">&times;</button>`;
    this.invitation
      .querySelector('[data-tour-start]')!
      .addEventListener('click', () => this.start());
    this.invitation
      .querySelector('[data-dismiss]')!
      .addEventListener('click', () => {
        // The tour stays in this menu.
        this.returnTo = document.querySelector<HTMLElement>('#map-menu-btn');
        this.finish();
      });
    map.append(this.invitation);
    document.addEventListener('mapCardChanged', this.onCard);
    this.onCard();
  }

  private readonly onCard = (): void => {
    if (!riderIsBusy()) this.invitationSeen = true;
    else if (this.invitationSeen) this.finish();
  };

  private withdrawInvitation(): void {
    document.removeEventListener('mapCardChanged', this.onCard);
    this.invitation?.remove();
    this.invitation = null;
  }

  start(opener?: HTMLElement): void {
    if (this.popup) return;
    this.withdrawInvitation();
    this.steps = topics.flatMap((topic) => {
      const element = document.querySelector<HTMLElement>(topic.target);
      if (
        !element ||
        !element.getClientRects().length ||
        getComputedStyle(element).visibility === 'hidden'
      )
        return [];
      return [{ ...topic, element }];
    });
    if (!this.steps.length) return;
    this.index = 0;
    this.returnTo =
      opener ?? document.querySelector<HTMLElement>('#map-menu-btn');
    this.spotlight = document.createElement('div');
    this.spotlight.className = 'tutorial-spotlight';
    this.spotlight.setAttribute('aria-hidden', 'true');
    this.popup = document.createElement('dialog');
    this.popup.className = 'tutorial-popup rider-guide';
    this.popup.setAttribute('aria-labelledby', 'guide-title');
    this.popup.setAttribute('aria-describedby', 'guide-description');
    this.popup.innerHTML = `
      <div class="rider-guide__top"><span class="tutorial-popup__step"></span><button type="button" data-exit>End tour</button></div>
      <h2 id="guide-title" class="tutorial-popup__title" tabindex="-1"></h2>
      <p id="guide-description" class="tutorial-popup__desc"></p>
      <label class="rider-guide__jump">Jump to topic<select></select></label>
      <div class="tutorial-popup__actions"><button type="button" data-back>Back</button><button type="button" data-next>Next</button></div>`;
    this.append(this.spotlight, this.popup);
    const selector = this.popup.querySelector('select')!;
    this.steps.forEach((step, index) =>
      selector.add(new Option(step.title, String(index)))
    );
    selector.addEventListener('change', () =>
      this.show(Number(selector.value))
    );
    this.popup
      .querySelector('[data-back]')!
      .addEventListener('click', () => this.show(this.index - 1));
    this.popup.querySelector('[data-next]')!.addEventListener('click', () => {
      if (this.index === this.steps.length - 1) this.finish();
      else this.show(this.index + 1);
    });
    this.popup
      .querySelector('[data-exit]')!
      .addEventListener('click', () => this.finish());
    this.popup.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.finish();
    });
    this.popup.showModal();
    this.show(0);
    window.addEventListener('resize', this.layout);
    window.visualViewport?.addEventListener('resize', this.layout);
  }

  disconnectedCallback(): void {
    this.cleanup();
  }

  private show(index: number): void {
    const step = this.steps[index];
    if (!step || !this.popup) return;
    this.index = index;
    this.popup.querySelector('.tutorial-popup__step')!.textContent =
      `Map tour · ${index + 1} of ${this.steps.length}`;
    const title = this.popup.querySelector<HTMLElement>('#guide-title')!;
    title.textContent = step.title;
    this.popup.querySelector('#guide-description')!.textContent =
      step.description;
    this.popup.querySelector('select')!.value = String(index);
    this.popup.querySelector<HTMLButtonElement>('[data-back]')!.disabled =
      index === 0;
    this.popup.querySelector('[data-next]')!.textContent =
      index === this.steps.length - 1 ? 'Finish' : 'Next';
    this.layout();
    title.focus({ preventScroll: true });
  }

  private layout = (): void => {
    if (!this.popup || !this.spotlight) return;
    const rect = this.steps[this.index].element.getBoundingClientRect();
    Object.assign(this.spotlight.style, {
      top: `${rect.top - 4}px`,
      left: `${rect.left - 4}px`,
      width: `${rect.width + 8}px`,
      height: `${rect.height + 8}px`
    });
    const card = this.popup.getBoundingClientRect();
    const viewport = window.visualViewport;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const edge = 10;
    const maxX = Math.max(edge, width - card.width - edge);
    const maxY = Math.max(edge, height - card.height - edge);
    const above = rect.top - card.height - edge;
    const below = rect.bottom + edge;
    const top = below <= maxY ? below : above;
    this.popup.style.left = `${Math.min(maxX, Math.max(edge, rect.left + (rect.width - card.width) / 2))}px`;
    this.popup.style.top = `${Math.min(maxY, Math.max(edge, top))}px`;
  };

  private cleanup(): void {
    this.withdrawInvitation();
    window.removeEventListener('resize', this.layout);
    window.visualViewport?.removeEventListener('resize', this.layout);
    this.popup?.close();
    this.popup?.remove();
    this.spotlight?.remove();
    this.popup = null;
    this.spotlight = null;
    this.steps = [];
  }

  private finish(): void {
    const opener = this.returnTo;
    this.cleanup();
    this.returnTo = null;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    this.dispatchEvent(new CustomEvent('tutorial-complete', { bubbles: true }));
  }
}

customElements.define('onboarding-tutorial', OnboardingTutorial);
