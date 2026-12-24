/** @jest-environment jsdom */
import type { OnboardingTutorial } from '../../client/scripts/components/onboarding-tutorial';
import '../../client/scripts/components/onboarding-tutorial';
import '../../client/scripts/components/map-key';

// jsdom has no modal dialogs.
const proto = HTMLDialogElement.prototype;
const native = (['showModal', 'close'] as const).map(
  (name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const
);
beforeAll(() => {
  for (const [name] of native)
    Object.defineProperty(proto, name, {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = name === 'showModal';
      }
    });
});
afterAll(() => {
  for (const [name, original] of native)
    if (original) Object.defineProperty(proto, name, original);
    else Reflect.deleteProperty(proto, name);
});

test('replayed tours count available controls, let riders revisit topics, and close once', () => {
  document.body.innerHTML =
    '<button id="map-menu-btn">Filters</button><map-key></map-key><button id="menu-icon">Menu</button><button id="explore-btn" hidden></button><onboarding-tutorial></onboarding-tutorial>';
  const getRects = jest
    .spyOn(HTMLElement.prototype, 'getClientRects')
    .mockImplementation(function (this: HTMLElement) {
      return { length: this.hidden ? 0 : 1 } as DOMRectList;
    });
  try {
    const tour = document.querySelector<OnboardingTutorial>(
      'onboarding-tutorial'
    )!;
    const completed = jest.fn();
    tour.addEventListener('tutorial-complete', completed);
    document.querySelector<HTMLButtonElement>('.map-key__toggle')!.click();
    document.querySelector<HTMLButtonElement>('.map-key__guide')!.click();
    tour.start();
    expect(tour.querySelectorAll('dialog')).toHaveLength(1);
    const select = tour.querySelector('select')!;
    expect(select.options.length).toBe(2);
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(tour.querySelector('[data-next]')?.textContent).toBe('Finish');
    tour.querySelector<HTMLButtonElement>('[data-back]')!.click();
    expect(tour.querySelector('.tutorial-popup__step')?.textContent).toContain(
      '1 of 2'
    );
    tour
      .querySelector('dialog')!
      .dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(completed).toHaveBeenCalledTimes(1);
    // The key's menu is closed by then, so focus returns to its button.
    expect(document.activeElement).toBe(
      document.querySelector('#map-menu-btn')
    );
    expect(tour.children).toHaveLength(0);
  } finally {
    getRects.mockRestore();
    document.body.innerHTML = '';
  }
});

describe('the invitation on a first visit', () => {
  const invitation = () => document.querySelector<HTMLElement>('.tour-offer');
  const cardChanged = () =>
    document.dispatchEvent(new CustomEvent('mapCardChanged'));
  const card = () => {
    const popup = document.createElement('div');
    popup.id = 'map-popup';
    return popup;
  };
  let tour: OnboardingTutorial;
  let answered: jest.Mock;

  beforeEach(() => {
    document.body.innerHTML =
      '<div class="map-container"><button id="map-menu-btn">Filters</button></div><onboarding-tutorial></onboarding-tutorial>';
    tour = document.querySelector<OnboardingTutorial>('onboarding-tutorial')!;
    answered = jest.fn();
    tour.addEventListener('tutorial-complete', answered);
  });
  afterEach(() => document.body.replaceChildren());

  test('waits beside the map without a dialog or the focus', () => {
    tour.offer();
    tour.offer();
    expect(document.querySelectorAll('.tour-offer')).toHaveLength(1);
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(document.body);
    expect(answered).not.toHaveBeenCalled();
    invitation()!.querySelector<HTMLElement>('[data-dismiss]')!.click();
    expect(invitation()).toBeNull();
    expect(answered).toHaveBeenCalledTimes(1);
    // The same tour stays in this menu.
    expect(document.activeElement).toBe(
      document.querySelector('#map-menu-btn')
    );
    cardChanged();
    expect(answered).toHaveBeenCalledTimes(1);
  });

  test('leaves once the rider opens something without it', () => {
    tour.offer();
    document.querySelector('.map-container')!.append(card());
    cardChanged();
    expect(invitation()).toBeNull();
    expect(answered).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(document.body);
  });

  test('waits until a stop opened from a shared link is put away', () => {
    const shared = card();
    document.querySelector('.map-container')!.append(shared);
    tour.offer();
    cardChanged();
    expect(invitation()).not.toBeNull();
    expect(answered).not.toHaveBeenCalled();
    shared.remove();
    cardChanged();
    expect(invitation()).not.toBeNull();
    document.querySelector('.map-container')!.append(card());
    cardChanged();
    expect(invitation()).toBeNull();
    expect(answered).toHaveBeenCalledTimes(1);
  });

  test('starting the tour takes its place', () => {
    const rects = jest
      .spyOn(HTMLElement.prototype, 'getClientRects')
      .mockReturnValue({ length: 1 } as DOMRectList);
    try {
      tour.offer();
      invitation()!.querySelector<HTMLElement>('[data-tour-start]')!.click();
      expect(invitation()).toBeNull();
      expect(tour.querySelector('dialog')!.open).toBe(true);
      expect(answered).not.toHaveBeenCalled();
    } finally {
      rects.mockRestore();
    }
  });
});
