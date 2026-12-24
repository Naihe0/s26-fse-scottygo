/** @jest-environment jsdom */
import {
  clearRecentShortcuts,
  getRiderShortcuts,
  isStopSaved,
  moveGuestShortcutsToAccount,
  recordRecentRoute,
  recordRecentStop,
  removeShortcut,
  removeShortcutWithUndo,
  renameShortcut,
  saveFilterView,
  savePlace,
  subscribeRiderShortcuts,
  toggleSavedStop,
  ShortcutFilters
} from '../../client/scripts/utils/rider-shortcuts';

const stop = {
  stopId: '123',
  stopName: 'Forbes & Morewood',
  lat: 40.44,
  lon: -79.94,
  routes: ['61C']
};
const filters: ShortcutFilters = {
  selectedRouteId: '61C',
  selectedSystems: { prt: true, cmu: false },
  selectedDirections: { inbound: true, outbound: false }
};
let account = 0;
const key = () =>
  `scottygo:rider-shortcuts:v2:${encodeURIComponent(`user:${JSON.parse(atob(localStorage.getItem('token')!.split('.')[1])).userId}`)}`;
function signIn(username: string, userId = username): void {
  localStorage.setItem('username', username);
  localStorage.setItem(
    'token',
    `header.${btoa(JSON.stringify({ userId }))}.signature`
  );
}

describe('browser-local account-scoped rider shortcuts', () => {
  beforeEach(() => {
    localStorage.clear();
    signIn(`shortcuts-${++account}`);
  });
  afterEach(() => jest.restoreAllMocks());

  test('toggles a saved stop and stores only validated public fields', () => {
    expect(
      toggleSavedStop({ ...stop, secret: 'not stored' } as typeof stop).saved
    ).toBe(true);
    expect(isStopSaved('123')).toBe(true);
    expect(getRiderShortcuts().stops).toEqual([stop]);
    expect(localStorage.getItem(key())).not.toContain('secret');
    expect(toggleSavedStop(stop).saved).toBe(false);
    expect(getRiderShortcuts().stops).toEqual([]);
  });

  test('a saved stop keeps up to three destinations and reads well even if it was saved in capitals', () => {
    toggleSavedStop({
      ...stop,
      stopName: 'FORBES AVE + MOREWOOD AVE FS',
      destinations: ['Downtown', 'Oakland', 'Airport', 'Robinson']
    });
    expect(getRiderShortcuts().stops).toEqual([
      {
        ...stop,
        stopName: 'Forbes Ave at Morewood Ave, far side',
        destinations: ['Downtown', 'Oakland', 'Airport']
      }
    ]);
  });

  test('undo restores one removed stop between its neighbors, preserving newer saves and edits', () => {
    for (const id of ['1', '2', '3']) toggleSavedStop({ ...stop, stopId: id });
    renameShortcut('stop', '2', 'Home platform');
    const removed = removeShortcutWithUndo('stop', '2')!;
    toggleSavedStop({ ...stop, stopId: '4' });
    renameShortcut('stop', '3', 'Office');
    expect(removed.undo().ok).toBe(true);
    expect(getRiderShortcuts().stops.map((s) => s.stopId)).toEqual([
      '4',
      '3',
      '2',
      '1'
    ]);
    expect(
      getRiderShortcuts().stops.find((s) => s.stopId === '3')?.nickname
    ).toBe('Office');
    expect(
      getRiderShortcuts().stops.find((s) => s.stopId === '2')?.nickname
    ).toBe('Home platform');
    expect(removed.undo().ok).toBe(false);
  });

  test('undo cannot cross account boundaries or replace an explicitly resaved stop', () => {
    toggleSavedStop(stop);
    const first = removeShortcutWithUndo('stop', stop.stopId)!;
    signIn('different-account');
    expect(first.undo().ok).toBe(false);
    expect(getRiderShortcuts().stops).toEqual([]);
    toggleSavedStop(stop);
    const second = removeShortcutWithUndo('stop', stop.stopId)!;
    toggleSavedStop({ ...stop, stopName: 'New public name' });
    expect(second.undo().ok).toBe(false);
    expect(getRiderShortcuts().stops[0].stopName).toBe('New public name');
  });

  test('undo respects capacity and supports places, views and recent selections', () => {
    savePlace('Home', { lat: 40, lng: -80 });
    const placeId = getRiderShortcuts().places[0].id;
    const place = removeShortcutWithUndo('place', placeId)!;
    for (let i = 0; i < 8; i++) savePlace('Other ' + i, { lat: 40, lng: -80 });
    expect(place.undo().ok).toBe(false);
    expect(getRiderShortcuts().places).toHaveLength(8);
    saveFilterView('Commute', filters);
    const viewId = getRiderShortcuts().views[0].id;
    expect(removeShortcutWithUndo('view', viewId)!.undo().ok).toBe(true);
    expect(getRiderShortcuts().views[0].filters).toEqual(filters);
    recordRecentStop(stop);
    expect(
      removeShortcutWithUndo('recent', 'stop:' + stop.stopId)!.undo().ok
    ).toBe(true);
    expect(getRiderShortcuts().recent[0].kind).toBe('stop');
    expect(removeShortcutWithUndo('stop', 'missing')).toBeNull();
  });

  test('enforces caps without silently deleting a rider saved item', () => {
    for (let i = 0; i < 20; i++)
      expect(toggleSavedStop({ ...stop, stopId: `${i}` }).ok).toBe(true);
    expect(toggleSavedStop({ ...stop, stopId: 'extra' }).ok).toBe(false);
    for (let i = 0; i < 8; i++) {
      expect(savePlace(`Place ${i}`, { lat: 40, lng: -80 }).ok).toBe(true);
      expect(saveFilterView(`View ${i}`, filters).ok).toBe(true);
    }
    expect(savePlace('Extra', { lat: 40, lng: -80 }).ok).toBe(false);
    expect(saveFilterView('Extra', filters).ok).toBe(false);
    expect(getRiderShortcuts().stops).toHaveLength(20);
    expect(getRiderShortcuts().places).toHaveLength(8);
    expect(getRiderShortcuts().views).toHaveLength(8);
  });

  test('switching accounts and signing out isolate shortcuts', () => {
    const first = localStorage.getItem('username')!;
    toggleSavedStop(stop);
    signIn(`${first}-other`);
    expect(getRiderShortcuts().stops).toEqual([]);
    savePlace('Work', { lat: 40, lng: -80 });
    localStorage.removeItem('username');
    localStorage.removeItem('token');
    expect(getRiderShortcuts().places).toEqual([]);
    signIn(first);
    expect(getRiderShortcuts().stops).toEqual([stop]);
    expect(getRiderShortcuts().places).toEqual([]);
  });

  test('username renames retain account data and a replacement account cannot reclaim it', () => {
    signIn('alice', 'account-a');
    savePlace('Home', { lat: 40, lng: -80 });
    localStorage.setItem('username', 'alice-renamed');
    expect(getRiderShortcuts().places[0].name).toBe('Home');
    signIn('alice', 'account-b');
    expect(getRiderShortcuts().places).toEqual([]);
    signIn('alice-renamed', 'account-a');
    expect(getRiderShortcuts().places[0].name).toBe('Home');
  });

  test('never reads or migrates username-scoped prototype data', () => {
    signIn('legacy', 'new-owner');
    localStorage.setItem(
      'scottygo:rider-shortcuts:v1:user%3Alegacy',
      JSON.stringify({
        places: [{ id: 'old', name: 'Private home', lat: 40, lng: -80 }]
      })
    );
    expect(getRiderShortcuts().places).toEqual([]);
    expect(localStorage.getItem(key())).toBeNull();
  });

  test('unrecognized session tokens stay temporary and separate', () => {
    localStorage.setItem('token', 'opaque-a');
    savePlace('Temporary', { lat: 40, lng: -80 });
    expect(getRiderShortcuts().places[0].name).toBe('Temporary');
    expect(
      [...Array(localStorage.length)]
        .map((_, index) => localStorage.key(index))
        .filter((item) => item?.startsWith('scottygo:rider-shortcuts'))
    ).toEqual([]);
    localStorage.setItem('token', 'opaque-b');
    expect(getRiderShortcuts().places).toEqual([]);
  });

  test('keeps changes in memory if storage quota or browser policy blocks writes', () => {
    const write = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('Quota exceeded');
      });
    expect(toggleSavedStop(stop).ok).toBe(true);
    expect(savePlace('Home', { lat: 40, lng: -80 }).ok).toBe(true);
    expect(getRiderShortcuts().stops).toEqual([stop]);
    expect(getRiderShortcuts().places[0].name).toBe('Home');
    write.mockRestore();
    renameShortcut('place', getRiderShortcuts().places[0].id, 'Campus');
    expect(JSON.parse(localStorage.getItem(key())!).places[0].name).toBe(
      'Campus'
    );
  });

  test('survives denied reads after a successful write', () => {
    toggleSavedStop(stop);
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Blocked');
    });
    expect(getRiderShortcuts().stops).toEqual([stop]);
  });

  test('corrupt payloads and invalid persisted items are safely discarded', () => {
    toggleSavedStop(stop);
    localStorage.setItem(key(), '{ broken');
    expect(getRiderShortcuts().stops).toEqual([]);
    localStorage.setItem(
      key(),
      JSON.stringify({
        stops: [
          null,
          stop,
          stop,
          { ...stop, stopId: 'bad id' },
          { ...stop, stopId: 'new', lat: 91 }
        ],
        places: [{ id: 'p', name: 'Home', lat: 40, lng: -80, token: 'secret' }],
        views: [{ id: 'v', name: 'Invalid', filters: {} }]
      })
    );
    const data = getRiderShortcuts();
    expect(data.stops).toEqual([stop]);
    expect(data.places[0]).not.toHaveProperty('token');
    expect(data.views).toEqual([]);
  });

  test('preset capture excludes GPS, authentication and schedule fields', () => {
    saveFilterView('Morning', {
      ...filters,
      currentLocation: { lat: 1, lng: 2 },
      token: 'secret',
      selectedDate: new Date()
    } as ShortcutFilters);
    expect(getRiderShortcuts().views[0].filters).toEqual(filters);
    const persisted = localStorage.getItem(key())!;
    expect(persisted).not.toMatch(/currentLocation|token|selectedDate|secret/);
  });

  test('recent routes and stops are deduplicated, ordered by latest visit, and bounded', () => {
    for (let i = 0; i < 10; i++) recordRecentRoute(`${i}`);
    recordRecentStop(stop);
    recordRecentRoute('9', 'Nine');
    const recent = getRiderShortcuts().recent;
    expect(recent).toHaveLength(8);
    expect(recent[0]).toEqual({
      id: 'route:9',
      kind: 'route',
      routeId: '9',
      label: 'Nine'
    });
    expect(recent[1].id).toBe('stop:123');
    expect(recent.filter((item) => item.id === 'route:9')).toHaveLength(1);
    removeShortcut('recent', 'route:9');
    expect(getRiderShortcuts().recent).toHaveLength(7);
    clearRecentShortcuts();
    expect(getRiderShortcuts().recent).toEqual([]);
  });

  test('renames and removes places and saved views', () => {
    savePlace('Home', { lat: 40, lng: -80 }, 'Forbes Avenue');
    saveFilterView('Morning', filters);
    const place = getRiderShortcuts().places[0];
    const view = getRiderShortcuts().views[0];
    expect(renameShortcut('place', place.id, 'Campus').ok).toBe(true);
    expect(renameShortcut('view', view.id, 'Evening').ok).toBe(true);
    expect(renameShortcut('view', view.id, '  ').ok).toBe(false);
    expect(getRiderShortcuts().places[0].name).toBe('Campus');
    expect(getRiderShortcuts().views[0].name).toBe('Evening');
    removeShortcut('place', place.id);
    removeShortcut('view', view.id);
    expect(getRiderShortcuts().places).toEqual([]);
    expect(getRiderShortcuts().views).toEqual([]);
  });

  test('invalid new items are rejected without mutating existing shortcuts', () => {
    expect(toggleSavedStop({ ...stop, stopId: '../bad' }).ok).toBe(false);
    expect(savePlace('Home', { lat: Number.NaN, lng: 0 }).ok).toBe(false);
    expect(savePlace(' ', { lat: 40, lng: -80 }).ok).toBe(false);
    recordRecentRoute('<script>');
    expect(getRiderShortcuts()).toEqual({
      stops: [],
      places: [],
      views: [],
      recent: []
    });
  });

  test('returned snapshots cannot mutate the stored shortcuts', () => {
    toggleSavedStop(stop);
    const first = getRiderShortcuts();
    first.stops[0].routes.push('P1');
    first.stops[0].stopName = 'Changed';
    expect(getRiderShortcuts().stops).toEqual([stop]);
  });

  test('subscribers receive current-account updates and can unsubscribe', () => {
    const listener = jest.fn();
    const unsubscribe = subscribeRiderShortcuts(listener);
    toggleSavedStop(stop);
    expect(listener).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key: 'unrelated' }));
    expect(listener).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key: key() }));
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    removeShortcut('stop', stop.stopId);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('guest My places on this device', () => {
  const GUEST = 'scottygo:rider-shortcuts:v2:guest';
  const signOut = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
  };
  const memberId = () => `member-${++account}`;
  beforeEach(() => localStorage.clear());
  afterEach(() => jest.restoreAllMocks());

  test('a guest keeps saved stops in this browser without an account', () => {
    expect(toggleSavedStop(stop)).toMatchObject({ ok: true, saved: true });
    expect(JSON.parse(localStorage.getItem(GUEST)!).stops).toEqual([stop]);
    expect(getRiderShortcuts().stops).toEqual([stop]);
  });

  test('sign-in moves guest places into the account; account entries win on duplicates', () => {
    const id = memberId();
    signIn('member', id);
    savePlace('Office', { lat: 40.1, lng: -80.1 });
    toggleSavedStop({ ...stop, stopId: '900' });
    recordRecentRoute('28X');
    signOut();
    toggleSavedStop(stop);
    toggleSavedStop({ ...stop, stopId: '900', stopName: 'Guest copy' });
    savePlace('Home', { lat: 40.2, lng: -80.2 });
    recordRecentRoute('61C');
    signIn('member', id);
    moveGuestShortcutsToAccount();
    const moved = getRiderShortcuts();
    expect(moved.stops.map((item) => [item.stopId, item.stopName])).toEqual([
      ['900', 'Forbes & Morewood'],
      ['123', 'Forbes & Morewood']
    ]);
    expect(moved.places.map((place) => place.name)).toEqual(['Office', 'Home']);
    expect(moved.recent.map((item) => item.id)).toEqual([
      'route:61C',
      'route:28X'
    ]);
    expect(localStorage.getItem(GUEST)).toBeNull();
    signOut();
    expect(getRiderShortcuts().places).toEqual([]);
  });

  test('places that do not fit under the limit stay in the guest list', () => {
    const id = memberId();
    signIn('member', id);
    for (let i = 0; i < 7; i++) savePlace(`Account ${i}`, { lat: 40, lng: -80 });
    signOut();
    savePlace('Guest A', { lat: 40, lng: -80 });
    savePlace('Guest B', { lat: 40, lng: -80 });
    signIn('member', id);
    moveGuestShortcutsToAccount();
    const places = getRiderShortcuts().places;
    expect(places).toHaveLength(8);
    expect(places[7].name).toBe('Guest B');
    expect(
      JSON.parse(localStorage.getItem(GUEST)!).places.map(
        (place: { name: string }) => place.name
      )
    ).toEqual(['Guest A']);
  });

  test('a session without a readable account ID leaves the guest list alone', () => {
    toggleSavedStop(stop);
    localStorage.setItem('token', 'opaque');
    moveGuestShortcutsToAccount();
    expect(JSON.parse(localStorage.getItem(GUEST)!).stops).toEqual([stop]);
  });

  test('a blocked account write keeps the guest list for the next sign-in', () => {
    toggleSavedStop(stop);
    signIn('member', memberId());
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded');
    });
    moveGuestShortcutsToAccount();
    jest.restoreAllMocks();
    expect(localStorage.getItem(key())).toBeNull();
    expect(JSON.parse(localStorage.getItem(GUEST)!).stops).toEqual([stop]);
  });
});
