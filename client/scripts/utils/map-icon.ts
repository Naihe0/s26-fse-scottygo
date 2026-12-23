// One-stroke-weight, 24-unit transit icons, bundled only with the map.
// The paths are static. Button text or an accessible name supplies each label.
const paths = {
  search: 'M16.3 16.3 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Z',
  close: 'M5 5 19 19M19 5 5 19',
  add: 'M12 4v16M4 12h16',
  remove: 'M4 12h16',
  arrow_back: 'M20 12H4m7-7-7 7 7 7',
  chevron_right: 'm9 5 7 7-7 7',
  expand_more: 'm5 9 7 7 7-7',
  sync_alt: 'M3 8h18l-4-4m4 12H3l4 4',
  tune: 'M3 6h3m4 0h11M3 18h3m4 0h11M3 12h11m4 0h3M10 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm0 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8-6a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  layers: 'm12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  filter_alt_off: 'M3 3l18 18M8 4h13l-6 7M4 7l6 7v6l4-2v-4',
  zoom_in:
    'M16.5 16.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM7 10.5h7M10.5 7v7',
  format_list_bulleted: 'M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 16v-5m0-3v-.1',
  place:
    'M19.5 10c0 5.5-7.5 12-7.5 12S4.5 15.5 4.5 10a7.5 7.5 0 1 1 15 0Zm-4.75 0a2.75 2.75 0 1 1-5.5 0 2.75 2.75 0 0 1 5.5 0Z',
  edit_location_alt:
    'M19 11c-.3 5-7 11-7 11S5 16 5 10a7 7 0 0 1 8-7m-3 8 7.5-7.5 3 3L13 14h-3v-3Z',
  my_location:
    'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 1v3m0 16v3M1 12h3m16 0h3M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  gps_fixed: 'm21 3-7 18-3-8-8-3 18-7Z',
  near_me: 'm21 3-6.5 18-3-8.5L3 9.5 21 3Z',
  trip_origin: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 12h.01',
  explore: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM17 7l-3 7-7 3 3-7 7-3Z',
  route:
    'M8 18H16.5a3 3 0 0 0 0-6h-9a3 3 0 0 1 0-6H16M8 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM21 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  alt_route: 'M7 21V5m-4 4 4-4 4 4M7 18l12-12m-6 0h6v6',
  directions_bus:
    'M5 17V6q0-3 3-3h8q3 0 3 3v11q0 2-2 2H7q-2 0-2-2Zm0-10h14M5 13h14M8 16h.5m7 0h.5M7 19v2m10-2v2',
  commute:
    'M3 20h18M4 15V6q0-2 2-2h5q2 0 2 2v9H4Zm0-7h9M6 15v2m5-2v2M16 15h5v-3l-2-4h-3m3 7v2',
  directions_walk:
    'M15.7 3.7a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0ZM6 13l1-4 5-2 3 4 4 1m-7-5-2 7 5 3 1 5M10 14l-2 4-4 3',
  warning_amber:
    'M10.4 4a1.85 1.85 0 0 1 3.2 0l8 14a1.85 1.85 0 0 1-1.6 2.8H4A1.85 1.85 0 0 1 2.4 18l8-14ZM12 9v4.5m0 3.5v.1',
  cloud_off: 'm3 3 18 18M9 5a7 7 0 0 1 9 6 4 4 0 0 1 3 5M5 9a5 5 0 0 0 1 10h10',
  report:
    'M21 6v9a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3ZM12 7v7m-3.5-3.5h7',
  bookmark_border: 'M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4-6 4V5Z',
  bookmarks:
    'M4 9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v12l-6-4-6 4V9Zm4-6h10a2 2 0 0 1 2 2v12',
  notifications_none:
    'M18 10a6 6 0 0 0-12 0c0 3-1 5-3 7h18c-2-2-3-4-3-7ZM12 4V2m-2 18q2 3 4 0',
  share:
    'M8 11l8-5m-8 7 8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm14-7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm0 14a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  ios_share: 'M12 15V2M8 6l4-4 4 4M7 10H4v11h16V10h-3',
  link: 'M9 15l6-6m-5-2 2.5-2.5a5 5 0 0 1 7 7L17 14M7 10l-2.5 2.5a5 5 0 0 0 7 7L14 17'
} as const;

export type MapIconName = keyof typeof paths;

/** Classes are provided by the component, never by route or rider data. */
export function mapIcon(name: MapIconName, classes = ''): string {
  const className = ('map-icon ' + classes).trim();
  return `<svg class="${className}" aria-hidden="true" focusable="false" width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
