const route = {
  id: '61C',
  name: 'McKeesport',
  system: 'PRT',
  directions: ['INBOUND', 'OUTBOUND'],
  destinations: { INBOUND: 'McKeesport', OUTBOUND: 'Downtown' },
  color: '#00ffff',
  activeStatus: true,
  operatingDays: [0, 1, 2, 3, 4, 5, 6]
};
const shuttle = {
  ...route,
  destinations: undefined,
  id: 'CMU-1',
  color: '#86142b',
  name: 'Campus Shuttle',
  system: 'CMU'
};
const stop = {
  stopId: '7117',
  stopName: 'Forbes at Campus',
  lat: 40.443,
  lon: -79.944,
  routes: ['61C', 'CMU-1'],
  destinations: ['McKeesport', 'Waterfront'],
  dtradd: [],
  dtrrem: []
};
const farther = {
  ...stop,
  stopId: '7118',
  stopName: 'Fifth Avenue',
  destinations: ['Downtown'],
  lat: 40.446
};
const path = [stop, farther].map((s) => ({ lat: s.lat, lng: s.lon }));
// The path above as an encoded polyline: common/polyline.ts.
const line = 'w_zuF~`}fNwQ?';
const pattern = { direction: 'INBOUND', shapeId: '61C-in', path };
const packedPattern = { direction: 'INBOUND', shapeId: '61C-in', line };
const user = {
  credentials: { username: 'rider' },
  _id: 'demo-rider',
  email: 'rider@andrew.cmu.edu',
  privilegeLevel: 'Member',
  status: 'Active',
  agreed: true,
  onboardingComplete: true
};
const token =
  'fixture.' +
  Buffer.from(JSON.stringify({ userId: user._id })).toString('base64url') +
  '.fixture';
export function apiFixture() {
  const now = Date.now();
  const iso = (minutes) => new Date(now + minutes * 60_000).toISOString();
  const subscriptions = new Set(['61C']);
  const accounts = new Map([
    [user.credentials.username, structuredClone(user)]
  ]);
  const events = {
    reports: [],
    checks: 0,
    arrivalUnavailable: false,
    emptyStopRoute: null,
    hideAgencyAlerts: false,
    arrivalMissingOccurrence: null,
    /** The visit that a notice takes out of service, by its minutes. */
    cancelledVisit: null,
    timetableOnly: false,
    registrations: [],
    agreements: [],
    accountWrites: []
  };
  const response = (name, payload, status = 200) => ({
    status,
    json: { name, payload }
  });
  function handle(url, request) {
    const p = url.pathname;
    if (p === '/auth/users' && request.method() === 'POST') {
      const body = request.postDataJSON();
      const account = {
        ...structuredClone(user),
        credentials: { username: body.credentials.username },
        email: body.email,
        agreed: false
      };
      accounts.set(account.credentials.username, account);
      events.registrations.push({
        username: account.credentials.username,
        email: account.email
      });
      return response('UserCreated', account, 201);
    }
    if (p.startsWith('/auth/users/') && request.method() === 'PATCH') {
      const username = decodeURIComponent(p.split('/').at(-1));
      const account = accounts.get(username);
      account.agreed = true;
      events.agreements.push(username);
      return response('UserAgreed', account);
    }
    if (p.startsWith('/auth/tokens/')) {
      const username = decodeURIComponent(p.split('/').at(-1));
      return response('UserAuthenticated', {
        token,
        user: accounts.get(username) ?? user
      });
    }
    if (p.startsWith('/users/'))
      return response(
        'UserFound',
        accounts.get(decodeURIComponent(p.split('/').at(-1))) ?? user
      );
    if (p === '/auth/validate' || p.includes('/validate/'))
      return response('ValidationPassed', true);
    if (p === '/account/users') return response('UsersRetrieved', ['rider']);
    if (p.startsWith('/account/users/')) {
      const [, , , username, field] = p.split('/');
      const account = accounts.get(decodeURIComponent(username)) ?? user;
      if (request.method() === 'PATCH' && field === 'email') {
        account.email = request.postDataJSON().email;
        events.accountWrites.push({ username, field, value: account.email });
      }
      return response('AccountRetrieved', account);
    }
    if (p === '/config')
      return response('ConfigFound', {
        lat: 40.443,
        lon: -79.944,
        defaultZoom: 16,
        apiKey: 'local-fixture'
      });
    if (p === '/transit/health') {
      const feed = { healthy: true, consecutiveFailures: 0, error: null };
      return {
        json: {
          overall: true,
          gtfs: { ready: true },
          vehiclePositions: feed,
          tripUpdates: feed,
          tripshotLiveStatus: feed,
          trueTimeColors: { available: true },
          memory: {}
        }
      };
    }
    if (p === '/transit/routes' || p === '/transit/routes/available')
      return response('RoutesRetrieved', [route, shuttle]);
    if (p === '/transit/bulk')
      return response('BulkDataRetrieved', {
        routes: [route, shuttle],
        patterns: { '61C': [packedPattern], 'CMU-1': [packedPattern] },
        stops: [stop, farther].map(
          ({ routes: _routes, dtradd: _added, dtrrem: _removed, ...rest }) =>
            rest
        ),
        routeStops: {
          '61C:INBOUND': [stop.stopId, farther.stopId],
          'CMU-1:INBOUND': [stop.stopId]
        }
      });
    if (p === '/search')
      return response('SearchTransitCompleted', {
        routes: [route],
        stops: [
          events.stopLabel ? { ...stop, stopName: events.stopLabel } : stop,
          farther
        ]
      });
    if (p.startsWith('/transit/vehicles/'))
      return response(
        'VehiclesLocated',
        p.endsWith('61C')
          ? [
              {
                vid: '4100',
                routeId: '61C',
                lat: 40.4431,
                lon: -79.944,
                source: 'live',
                lastUpdate: new Date().toISOString(),
                isDetoured: false,
                heading: 0,
                speed: 2,
                direction: 'INBOUND',
                destination: 'McKeesport',
                // PRT buses never report a stop; estimates tell the next one.
                nextStop: {
                  stopId: stop.stopId,
                  stopName: stop.stopName,
                  arrivalTime: Date.now() + 170_000
                }
              }
            ]
          : []
      );
    if (p.endsWith('/predictions')) {
      events.checks++;
      const result = response(
        'PredictionsRetrieved',
        (events.timetableOnly ? [] : [3, 8, 15]).filter(minutes => minutes !== events.arrivalMissingOccurrence).map((minutes) => ({
          minutes,
          occurrenceId: JSON.stringify(['prt', 'fixture-visit-' + minutes, '', '', 4]),
          stopId: stop.stopId,
          routeId: '61C',
          ...(minutes === events.cancelledVisit
            ? { notRunning: true }
            : { vid: '4100' }),
          destination: 'McKeesport',
          // 2:50 rounds to 3 min, the same as the walk. Leave the other
          // samples five seconds inside their minute across browser clocks.
          predictedArrivalTime: Date.now() + minutes * 60000 - (minutes === 3 ? 10_000 : 5_000),
          isDelayed: false
        }))
      );
      result.json.metadata = {
        lastFetched: new Date(Date.now() - (events.arrivalAge ?? 0)).toISOString(),
        state: events.arrivalUnavailable ? 'unavailable' : 'ready'
      };
      const occurrenceId = url.searchParams.get('watchId');
      if (occurrenceId && url.searchParams.get('watchRoute') === '61C' &&
          Number(url.searchParams.get('watchAt')) > 0) {
        const cancelled = JSON.stringify(['prt', 'fixture-visit-' + events.cancelledVisit, '', '', 4]);
        const listed = result.json.payload.some(row => row.occurrenceId === occurrenceId);
        result.json.metadata.watch = {
          occurrenceId, state: cancelled === occurrenceId ? 'cancelled' : listed ? 'listed' : 'missing',
          ...(events.timetableOnly ? {scheduled: [Date.now() + 35 * 60000]} : {})
        };
      }
      return result;
    }
    if (p.endsWith('/nearbystops'))
      return response('NearbyStopsRetrieved', {
        center: { lat: 40.443, lon: -79.944 },
        radiusMeters: 600,
        expandedRadiusApplied: false,
        stops: [stop, farther].map((s, i) => ({
          stop: s,
          distanceMeters: 180 * i + 30,
          walkMinutesEstimate: 2 * i + 1,
          routesServingStop: s.routes
        }))
      });
    if (p.startsWith('/transit/stops/'))
      return response(
        'StopsRetrieved',
        decodeURIComponent(p.split('/').at(-1)) === events.emptyStopRoute
          ? []
          : [stop, farther]
      );
    if (p.endsWith('/schedule'))
      return response('RouteScheduleRetrieved', {
        routeId: route.id,
        routeName: route.name,
        system: route.system,
        operatingDays: route.operatingDays,
        directions: [
          { direction: 'INBOUND', firstTrip: '05:15', lastTrip: '23:45' }
        ],
        alerts: [],
        detours: []
      });
    if (p.startsWith('/transit/routes/'))
      return response('PathGenerated', [pattern]);
    if (p.startsWith('/transit/detours/'))
      return response('DetoursRetrieved', []);
    if (p.startsWith('/notifications/subscriptions')) {
      if (request.method() === 'POST') {
        const { routeId } = request.postDataJSON();
        subscriptions.add(routeId);
        return response(
          'SubscriptionCreated',
          { routeId, createdAt: new Date().toISOString() },
          201
        );
      }
      if (request.method() === 'DELETE')
        subscriptions.delete(decodeURIComponent(p.split('/').at(-1)));
      return response(
        'SubscriptionsRetrieved',
        [...subscriptions].map((routeId) => ({
          routeId,
          createdAt: new Date().toISOString()
        })),
        request.method() === 'POST' ? 201 : 200
      );
    }
    if (p === '/notifications/alerts')
      return response('AlertsRetrieved', events.hideAgencyAlerts ? [] : [
        {
          id: '61C-test',
          headerText: 'Forbes stop relocated',
          descriptionText: 'Use Fifth Avenue.',
          routeIds: ['61C'],
          stopIds: ['7117'],
          effect: 'STOP_MOVED',
          activePeriods: [{ start: iso(-20), end: iso(30) }],
          severityLevel: 'WARNING'
        },
        {
          id: 'later',
          headerText: 'Weekend detour',
          descriptionText: 'Use the shuttle.',
          routeIds: ['CMU-1'],
          effect: 'DETOUR',
          activePeriods: [{ start: iso(120), end: '' }]
        },
        {
          id: 'missing-trip',
          headerText: '28X OS',
          descriptionText: '28X OS\n\nIB:\n5:06-6:19',
          routeIds: ['28X'],
          activePeriods: []
        }
      ]);
    if (p === '/notifications/notifications')
      return response('NotificationsRetrieved', [
        {
          _id: 'rider-seat',
          routeId: '61C',
          vid: '4100',
          reportId: 'demo',
          message: 'Priority seats available.',
          createdAt: iso(-2),
          changedFields: ['prioritySeating']
        }
      ]);
    if (p === '/notifications/reports' && request.method() === 'POST') {
      events.reports.push(request.postDataJSON());
      return response('ReportCreated', {}, 201);
    }
    return null;
  }
  return { events, handle };
}
