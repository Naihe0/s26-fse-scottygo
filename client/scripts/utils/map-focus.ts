import type { ILatLng, IMapProvider } from '../../../common/map.interface';

const EARTH_CIRCUMFERENCE_METERS = 40_075_016.686;
const TILE_SIZE = 256;
const EDGE_PADDING = 24;
const CARD_PADDING = 16;
/** Room for a marker and the street around it. */
const MIN_STRIP = 48;
const MAX_MERCATOR_LATITUDE = 85.05112878;

/** The map's size and the part of it nothing covers, in the map's own pixels. */
interface FreeArea {
  width: number;
  height: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function visibleViewport(): FreeArea {
  const mapElement =
    document.getElementById('map') ?? document.querySelector('.map-container');
  const rect = mapElement?.getBoundingClientRect();
  const width = rect?.width || window.innerWidth || 390;
  const height = rect?.height || window.innerHeight || 600;
  let top = EDGE_PADDING;
  let bottom = height - EDGE_PADDING;
  let left = EDGE_PADDING;
  let right = width - EDGE_PADDING;

  // The app header is outside the map. Reserve only overlays inside its bounds.
  if (rect?.height && rect.width) {
    // The custom-element host has no box: its visible search bar is absolute.
    const search =
      document.querySelector('transit-search .search-bar') ??
      document.querySelector('transit-search');
    const searchRect = search?.getBoundingClientRect();
    if (searchRect?.height && searchRect.top < rect.top + height / 2) {
      top = Math.max(top, searchRect.bottom - rect.top + CARD_PADDING);
    }
    for (const overlay of document.querySelectorAll<HTMLElement>(
      '#map-popup, #directions-panel, #planned-location-popup'
    )) {
      const overlayRect = overlay.getBoundingClientRect();
      if (
        overlay.hidden ||
        !overlayRect.height ||
        !overlayRect.width ||
        overlayRect.left >= rect.right ||
        overlayRect.right <= rect.left ||
        overlayRect.bottom <= rect.top + height / 2
      )
        continue;
      const freeLeft = overlayRect.left - rect.left;
      const freeRight = rect.right - overlayRect.right;
      // A card fills the left side of a wide or sideways map.
      if (freeRight > 2 * freeLeft && freeRight > width / 3) {
        left = Math.max(left, overlayRect.right - rect.left + CARD_PADDING);
        continue;
      }
      bottom = Math.min(bottom, overlayRect.top - rect.top - CARD_PADDING);
      // Across a phone, the row above it holds the chips and location button.
      const buttons = document
        .querySelector('.zoom-panel')
        ?.getBoundingClientRect();
      if (buttons?.width)
        right = Math.min(right, buttons.left - rect.left - CARD_PADDING);
      const chips = document
        .getElementById('map-popup-tabs')
        ?.getBoundingClientRect();
      if (!chips?.width) continue;
      const aboveChips = chips.top - rect.top;
      const besideChips = chips.right - rect.left + CARD_PADDING / 2;
      if (aboveChips - top >= MIN_STRIP) bottom = Math.min(bottom, aboveChips);
      else if (right - besideChips >= MIN_STRIP) left = besideChips;
    }
  }

  // Do not invent extra free height on a short landscape screen: that would
  // put the selected point back under the popup. Keep its actual visible gap.
  bottom = Math.max(0, Math.min(height, bottom));
  top = Math.max(0, Math.min(top, bottom));
  left = Math.min(left, right);
  return { width, height, top, bottom, left, right };
}

function isPlace({ lat, lng }: ILatLng): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function latitudeInRadians(lat: number): number {
  const latitude = Math.max(
    -MAX_MERCATOR_LATITUDE,
    Math.min(MAX_MERCATOR_LATITUDE, lat)
  );
  return (latitude * Math.PI) / 180;
}

/** Web Mercator, as a share of the world's width and height. */
function project({ lat, lng }: ILatLng): { x: number; y: number } {
  const radians = latitudeInRadians(lat);
  return {
    x: (lng + 180) / 360,
    y: (1 - Math.log(Math.tan(Math.PI / 4 + radians / 2)) / Math.PI) / 2
  };
}

/** The map center that shows a place in the middle of the free area. */
function centerFor(position: ILatLng, area: FreeArea, zoom: number): ILatLng {
  // Shift the map's center, not the geographic marker, into the free area.
  const down = (area.top + area.bottom - area.height) / 2;
  const across = (area.left + area.right - area.width) / 2;
  const scale = TILE_SIZE * 2 ** zoom;
  const centerY = project(position).y - down / scale;
  return {
    lat:
      down === 0
        ? position.lat
        : (Math.atan(Math.sinh(Math.PI * (1 - 2 * centerY))) * 180) / Math.PI,
    lng: across === 0 ? position.lng : position.lng - (across / scale) * 360
  };
}

/**
 * Focus a roughly 200m radius around a point, keeping it above an open popup.
 * A closer existing zoom is preserved. This is for explicit focus actions, not
 * routine GPS/bus samples: incoming observations must not move the rider's map.
 */
export function focusNearby(
  map: Pick<IMapProvider, 'getZoom' | 'setZoom' | 'setCenter'>,
  position: ILatLng,
  radiusMeters = 200
): void {
  if (!isPlace(position)) return;

  const radius =
    Number.isFinite(radiusMeters) && radiusMeters > 0 ? radiusMeters : 200;
  const area = visibleViewport();
  const usablePixels = Math.max(
    80,
    Math.min(area.right - area.left, area.bottom - area.top)
  );
  const nearbyZoom = Math.max(
    1,
    Math.min(
      20,
      Math.round(
        Math.log2(
          (EARTH_CIRCUMFERENCE_METERS *
            Math.cos(latitudeInRadians(position.lat)) *
            usablePixels) /
            (TILE_SIZE * radius * 2)
        )
      )
    )
  );
  const currentZoom = map.getZoom();
  const zoom = Number.isFinite(currentZoom)
    ? Math.max(currentZoom, nearbyZoom)
    : nearbyZoom;
  if (zoom !== currentZoom) map.setZoom(zoom);
  map.setCenter(centerFor(position, area, zoom));
}

/**
 * Show a whole path, such as the walk to a stop, in the part of the map that
 * nothing covers. For explicit actions only, like focusNearby.
 */
export function showPath(
  map: Pick<IMapProvider, 'setZoom' | 'setCenter'>,
  path: ILatLng[],
  closestZoom = 18
): void {
  const places = path.filter(isPlace);
  if (!places.length) return;
  const area = visibleViewport();
  const range = (values: number[]) => {
    const least = Math.min(...values);
    const most = Math.max(...values);
    return { middle: (least + most) / 2, size: most - least };
  };
  const points = places.map(project);
  const zoomFor = (pixels: number, size: number) =>
    Math.log2(Math.max(1, pixels) / (TILE_SIZE * size));
  const zoom = Math.max(
    1,
    Math.floor(
      Math.min(
        closestZoom,
        zoomFor(area.right - area.left, range(points.map(({ x }) => x)).size),
        zoomFor(area.bottom - area.top, range(points.map(({ y }) => y)).size)
      )
    )
  );
  const middle = {
    lat: range(places.map(({ lat }) => lat)).middle,
    lng: range(places.map(({ lng }) => lng)).middle
  };
  map.setZoom(zoom);
  map.setCenter(centerFor(middle, area, zoom));
}

/** Put a moving bus back in the middle of what the rider can see. */
export function centerVisible(
  map: Pick<IMapProvider, 'getZoom' | 'setCenter'>,
  position: ILatLng
): void {
  if (!isPlace(position)) return;
  const zoom = map.getZoom();
  map.setCenter(
    Number.isFinite(zoom)
      ? centerFor(position, visibleViewport(), zoom)
      : position
  );
}

/** Move the map only when a card, a button or its edge hides this place. */
export function revealPoint(
  map: Pick<IMapProvider, 'getZoom' | 'getCenter' | 'setCenter' | 'panTo'>,
  position: ILatLng
): void {
  const zoom = map.getZoom();
  if (!isPlace(position) || !Number.isFinite(zoom)) return;
  const area = visibleViewport();
  const scale = TILE_SIZE * 2 ** zoom;
  const center = project(map.getCenter());
  const point = project(position);
  const x = area.width / 2 + (point.x - center.x) * scale;
  const y = area.height / 2 + (point.y - center.y) * scale;
  if (x >= area.left && x <= area.right && y >= area.top && y <= area.bottom)
    return;
  const target = centerFor(position, area, zoom);
  if (map.panTo) map.panTo(target);
  else map.setCenter(target);
}
