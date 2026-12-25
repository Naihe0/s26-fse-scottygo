/** @jest-environment jsdom */
import {
  centerVisible,
  focusNearby,
  revealPoint,
  showPath
} from '../../client/scripts/utils/map-focus';
import { PlaceInView } from '../../client/scripts/utils/place-in-view';
import type { IMapProvider } from '../../common/map.interface';

const position = { lat: 40.4433, lng: -79.9436 };
const map = { getZoom: jest.fn(), setZoom: jest.fn(), setCenter: jest.fn() };

function size(
  element: Element,
  x: number,
  y: number,
  width: number,
  height: number
) {
  jest.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    bottom: y + height,
    right: x + width,
    toJSON: () => ({})
  });
}

function viewport(width: number, height: number) {
  size(document.querySelector('.map-container')!, 0, 56, width, height);
  size(document.querySelector('#map')!, 0, 56, width, height);
}

beforeEach(() => {
  document.body.innerHTML =
    '<main class="map-container"><div id="map"></div></main>';
  map.getZoom.mockReturnValue(14);
  map.setZoom.mockClear();
  map.setCenter.mockClear();
});

afterEach(() => jest.restoreAllMocks());

test.each([
  [390, 688],
  [1024, 744],
  [844, 300]
])(
  'focuses about 200m around a point at %sx%s without a fixed zoom',
  (width, height) => {
    viewport(width, height);
    focusNearby(map, position);
    const zoom = map.setZoom.mock.calls[0][0];
    const groundMetersPerPixel =
      (40_075_016.686 * Math.cos((position.lat * Math.PI) / 180)) /
      (256 * 2 ** zoom);
    const displayedRadius =
      (Math.min(width - 48, height - 48) * groundMetersPerPixel) / 2;
    // Integer map zoom levels differ by a factor of two; choose the closest scale.
    expect(displayedRadius).toBeGreaterThanOrEqual(140);
    expect(displayedRadius).toBeLessThanOrEqual(285);
    expect(map.setCenter).toHaveBeenCalledWith(position);
  }
);

test('preserves an already closer view while centering the selected point', () => {
  viewport(390, 688);
  map.getZoom.mockReturnValue(19);
  focusNearby(map, position);
  expect(map.setZoom).not.toHaveBeenCalled();
  expect(map.setCenter).toHaveBeenCalledWith(position);
});

test('positions the point between the search bar and an open bottom popup', () => {
  viewport(390, 688);
  const container = document.querySelector('.map-container')!;
  const search = document.createElement('transit-search');
  const searchBar = document.createElement('div');
  searchBar.className = 'search-bar';
  search.append(searchBar);
  const popup = document.createElement('div');
  popup.id = 'map-popup';
  container.append(search, popup);
  size(searchBar, 16, 72, 358, 48);
  size(popup, 0, 444, 390, 300);
  focusNearby(map, position);
  const center = map.setCenter.mock.calls[0][0];
  const zoom = map.setZoom.mock.calls[0][0];
  const worldY = (lat: number) =>
    (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  const pointScreenY =
    688 / 2 + (worldY(position.lat) - worldY(center.lat)) * 256 * 2 ** zoom;
  expect(pointScreenY).toBeCloseTo((80 + 372) / 2, 5);
  expect(center.lng).toBe(position.lng);
});

test('ignores hidden and off-map popups when choosing the center', () => {
  viewport(390, 688);
  const popup = document.createElement('div');
  popup.id = 'map-popup';
  popup.hidden = true;
  document.body.append(popup);
  size(popup, 0, 400, 390, 300);
  focusNearby(map, position);
  expect(map.setCenter).toHaveBeenLastCalledWith(position);
  popup.hidden = false;
  size(popup, 800, 400, 390, 300);
  focusNearby(map, position);
  expect(map.setCenter).toHaveBeenLastCalledWith(position);
});

test('does not place the focused point under a popup on a short landscape screen', () => {
  viewport(844, 254);
  const search = document.createElement('transit-search');
  const popup = document.createElement('div');
  popup.id = 'map-popup';
  document.querySelector('.map-container')!.append(search, popup);
  size(search, 16, 72, 812, 48);
  size(popup, 0, 154, 844, 156);
  focusNearby(map, position);
  const center = map.setCenter.mock.calls[0][0];
  const zoom = map.setZoom.mock.calls[0][0];
  const worldY = (lat: number) =>
    (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  const pointScreenY =
    254 / 2 + (worldY(position.lat) - worldY(center.lat)) * 256 * 2 ** zoom;
  expect(pointScreenY).toBeGreaterThan(64);
  expect(pointScreenY).toBeLessThan(98);
});

test('larger requested radii produce a wider view and unknown zoom is recoverable', () => {
  viewport(390, 688);
  map.getZoom.mockReturnValue(NaN);
  focusNearby(map, position, 400);
  const wideZoom = map.setZoom.mock.calls[0][0];
  focusNearby(map, position, 200);
  expect(map.setZoom.mock.calls[1][0]).toBe(wideZoom + 1);
});

test('invalid position cannot move the map and invalid radius uses the safe default', () => {
  viewport(390, 688);
  focusNearby(map, { lat: NaN, lng: 0 });
  focusNearby(map, { lat: 40, lng: 181 });
  expect(map.setCenter).not.toHaveBeenCalled();
  focusNearby(map, position, -1);
  expect(map.setCenter).toHaveBeenCalledWith(position);
  expect(Number.isFinite(map.setZoom.mock.calls[0][0])).toBe(true);
});

test('a not-yet-sized map still has a finite nearby focus', () => {
  focusNearby(map, position);
  expect(Number.isFinite(map.setZoom.mock.calls[0][0])).toBe(true);
  expect(map.setCenter).toHaveBeenCalledWith(position);
});

describe('keeping a chosen place in the uncovered part of the map', () => {
  let center = position;
  let zoom = 17;
  let onPan: () => void = () => undefined;
  const view = {
    getZoom: () => zoom,
    getCenter: () => center,
    setCenter: jest.fn((next: typeof position) => {
      center = next;
    }),
    panTo: jest.fn((next: typeof position) => {
      center = next;
    }),
    onUserPan: (callback: () => void) => {
      onPan = callback;
    }
  };
  const mercator = (lat: number) =>
    (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  /** Where a place is drawn, in the map's own pixels. */
  function drawn(place: typeof position) {
    const map = document.querySelector('#map')!.getBoundingClientRect();
    const scale = 256 * 2 ** zoom;
    return {
      x: map.width / 2 + ((place.lng - center.lng) / 360) * scale,
      y: map.height / 2 + (mercator(place.lat) - mercator(center.lat)) * scale
    };
  }
  function add(id: string, box: [number, number, number, number]) {
    document.getElementById(id)?.remove();
    const element = document.createElement('div');
    element.id = id;
    document.querySelector('.map-container')!.append(element);
    size(element, ...box);
    return element;
  }
  /** A phone: search at 60 px, the location button above the stop's card. */
  function phone(cardTop: number) {
    viewport(393, 545);
    const search = document.createElement('transit-search');
    search.innerHTML = '<div class="search-bar"></div>';
    const buttons = document.createElement('div');
    buttons.className = 'zoom-panel';
    document.querySelector('.map-container')!.append(search, buttons);
    size(search.firstElementChild!, 12, 68, 311, 48);
    size(buttons, 333, 56 + cardTop - 56, 48, 48);
    return add('map-popup', [12, 56 + cardTop, 369, 533 - cardTop]);
  }

  beforeEach(() => {
    center = position;
    zoom = 17;
    view.panTo.mockClear();
    view.setCenter.mockClear();
  });

  test('moves a stop out from under its card, and only then', () => {
    phone(138);
    revealPoint(view, position);
    const { x, y } = drawn(position);
    // Between the search bar and the card, and clear of the location button.
    expect(y).toBeGreaterThan(76);
    expect(y).toBeLessThan(122);
    expect(x).toBeLessThan(333 - 12);
    expect(view.panTo).toHaveBeenCalledTimes(1);
    revealPoint(view, position);
    expect(view.panTo).toHaveBeenCalledTimes(1);
    expect(zoom).toBe(17);
  });

  test('a chip beside a tall card does not cover the stop either', () => {
    phone(138);
    add('map-popup-tabs', [4, 56 + 74, 172, 64]);
    revealPoint(view, position);
    const { x, y } = drawn(position);
    expect(x).toBeGreaterThan(176 + 8);
    expect(x).toBeLessThan(333 - 12);
    expect(y).toBeLessThan(122);
  });

  test('a short card leaves room above its row of chips', () => {
    phone(320);
    add('map-popup-tabs', [4, 56 + 256, 172, 64]);
    revealPoint(view, position);
    expect(drawn(position).y).toBeLessThan(256);
    expect(drawn(position).x).toBeCloseTo((24 + 317) / 2, 3);
  });

  test('uses the space beside a card on wide and sideways screens', () => {
    viewport(1280, 764);
    add('map-popup', [20, 308, 380, 492]);
    // Already visible to the right of the card: nothing moves.
    revealPoint(view, position);
    expect(view.panTo).not.toHaveBeenCalled();
    center = { ...position, lng: position.lng + 0.005 };
    expect(drawn(position).x).toBeLessThan(400);
    revealPoint(view, position);
    expect(drawn(position).x).toBeCloseTo((416 + 1256) / 2, 3);
    expect(drawn(position).y).toBeCloseTo(764 / 2, 3);
  });

  test.each([
    ['above a card on a phone', 393, 545, [12, 355, 369, 234]],
    ['beside a card on a desktop', 1280, 764, [20, 564, 380, 236]],
    ['beside a card held sideways', 667, 275, [12, 85, 347, 234]]
  ] as const)('a whole walk fits %s', (_name, width, height, card) => {
    viewport(width, height);
    add('directions-panel', [...card]);
    const walk = [
      position,
      { lat: position.lat + 0.0021, lng: position.lng + 0.0006 },
      { lat: position.lat + 0.0019, lng: position.lng - 0.0009 }
    ];
    showPath(
      {
        ...view,
        setZoom: (level: number) => {
          zoom = level;
        }
      },
      walk
    );
    const across = card[2] > width * 0.8;
    for (const { x, y } of walk.map(drawn)) {
      expect(x).toBeGreaterThan(across ? 24 : card[0] + card[2]);
      expect(x).toBeLessThan(width - 23);
      expect(y).toBeGreaterThan(23);
      expect(y).toBeLessThan(across ? card[1] - 56 : height - 23);
    }
    // One step closer would not fit.
    const used = walk.map(drawn);
    const tall =
      Math.max(...used.map(({ y }) => y)) - Math.min(...used.map(({ y }) => y));
    expect(tall * 2).toBeGreaterThan((across ? card[1] - 56 : height) - 80);
  });

  test('a short walk is not shown closer than a street corner, a broken one not at all', () => {
    viewport(393, 545);
    const setZoom = jest.fn();
    showPath({ ...view, setZoom }, [position, position]);
    expect(setZoom).toHaveBeenCalledWith(18);
    expect(center.lat).toBeCloseTo(position.lat, 9);
    showPath({ ...view, setZoom }, [{ lat: NaN, lng: 0 }]);
    expect(setZoom).toHaveBeenCalledTimes(1);
  });

  test('a followed bus stays in the middle of the visible part', () => {
    phone(300);
    centerVisible(view, position);
    expect(drawn(position).y).toBeCloseTo((76 + 284) / 2, 3);
    centerVisible(view, { lat: NaN, lng: 0 });
    expect(view.setCenter).toHaveBeenCalledTimes(1);
  });

  test('jumps when the map cannot slide, and ignores unusable places', () => {
    phone(138);
    const { panTo: _panTo, ...still } = view;
    revealPoint(still, position);
    expect(view.setCenter).toHaveBeenCalledTimes(1);
    revealPoint(view, { lat: 91, lng: 0 });
    zoom = NaN;
    revealPoint(view, { lat: 40, lng: -79 });
    expect(view.panTo).not.toHaveBeenCalled();
  });

  test('follows the stop card while it opens, until the rider moves the map', () => {
    const change = () =>
      document.dispatchEvent(new CustomEvent('mapCardChanged'));
    const kept = new PlaceInView(view as unknown as IMapProvider);
    kept.keep(position);
    change();
    expect(view.panTo).not.toHaveBeenCalled();
    // Another card, such as the route's, has no stop to show.
    const card = phone(380);
    center = { ...position, lat: position.lat + 0.01 };
    change();
    expect(view.panTo).not.toHaveBeenCalled();
    card.innerHTML = '<section class="stop-arrival-board"></section>';
    change();
    expect(view.panTo).toHaveBeenCalledTimes(1);
    // Arrivals load and the card grows over the stop.
    size(card, 12, 56 + 138, 369, 395);
    change();
    expect(view.panTo).toHaveBeenCalledTimes(2);
    expect(drawn(position).y).toBeLessThan(122);

    // The rider drags the map: later arrivals leave it alone.
    center = { ...position, lat: position.lat + 0.01 };
    onPan();
    change();
    expect(view.panTo).toHaveBeenCalledTimes(2);

    // So does zooming, but choosing the stop again shows it again.
    kept.keep(position);
    change();
    expect(view.panTo).toHaveBeenCalledTimes(3);
    zoom = 15;
    center = { ...position, lat: position.lat + 0.02 };
    change();
    expect(view.panTo).toHaveBeenCalledTimes(3);
    kept.keep(position);
    change();
    expect(view.panTo).toHaveBeenCalledTimes(4);
    kept.forget();
  });
});
