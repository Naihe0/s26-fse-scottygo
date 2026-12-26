# ScottyGo API reference

Base URL: [https://scottygo-ningrui.onrender.com](https://scottygo-ningrui.onrender.com). Local examples use `http://localhost:8080`. Paths below are registered by `server/serve.ts` and the current controllers; older `/map/...` prefixes in historical design documents are not the current HTTP routes. See [ARCHITECTURE.md](ARCHITECTURE.md) for configuration and provider behavior.

## Conventions

Send JSON bodies with `Content-Type: application/json`. Protected endpoints require `Authorization: Bearer <token>` from login. The server validates the active account and session version, not only the JWT signature. URL-encode usernames, route IDs, stop IDs, and search text.

Most successful responses use:

```json
{
  "name": "RoutesRetrieved",
  "message": "Found routes",
  "payload": [],
  "metadata": { "totalItems": 0 }
}
```

`message`, `metadata`, and `authorizedUser` are optional. `payload` contains the actual result, sometimes `null`. Standard application errors use:

```json
{
  "type": "ClientError",
  "name": "MissingParameter",
  "message": "A required parameter is missing"
}
```

Error `type` is `ClientError`, `ServerError`, or `UnknownError`. Check HTTP status and `name`; do not parse human-readable messages. Common statuses are 400 validation/business-rule failure, 401 missing/invalid/inactive session, 403 denied permission/proximity, 404 missing route/stop/subscription, 409 duplicate/limit conflict, 429 authentication throttling, 500 unexpected failure, and 503 unavailable alert feed. Some legacy business errors use 400 instead of 404/409; route-specific exceptions are noted below.

Exceptions to the success/error envelope:

- HTML pages and the memory dashboard return HTML; `/favicon.ico` returns 204.
- `POST /auth/validate` returns `{ "name": "ValidationPassed", "message": "Valid" }`, without `payload`.
- `GET /transit/health` returns a raw health object. Request counts and latency histograms stay in private process logs and are excluded from health and memory responses.
- Production non-HTTPS rejection returns 403 `{ "error": "HTTPS Required", "message": "..." }`. Hosted clients must use HTTPS.

HTML shells are public at `/`, `/auth`, `/account`, `/subscriptions`, and `/notifications`. The map and alert center work signed out; Saved routes, reports and Account need a session ([who needs an account](FEATURES.md#who-needs-an-account)). Map filters and stop IDs after `#` are browser state, not API query parameters. There is no REST logout endpoint: the client clears its session and disconnects sockets. Password change/deactivation revoke prior server sessions.

## Authentication

These endpoints do not require a bearer token.

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /auth/validate` | `{field, value}`; field is `username`, `email`, or `password`, value a string | 200 `ValidationPassed`; format validation only, not uniqueness. |
| `POST /auth/users` | `{credentials: {username, password}, email, agreed: boolean}` | 201 `UserRegistered`, sanitized user; `Location` points to `/auth/users/:username`. |
| `POST /auth/tokens/:username` | `{password}` | 200 `UserAuthenticated`, `{user, token}`. |
| `PATCH /auth/users/:username` | `{password}` | 200 `UserAgreed`, sanitized user with terms accepted; this is password-backed terms acceptance. |

Registration checks a 4–64 character username containing letters, digits, `.`, `_`, or `-`, rejects reserved names, and enforces uniqueness. Email must be a CMU address (`@cmu.edu` or a subdomain). Current account-password validation requires at least four characters, one letter, one digit, and one of `$%#@!*&~^-+`; only those letters/digits/symbols are allowed and the bcrypt input is capped at 72 UTF-8 bytes. Production bootstrap secrets have stronger minimum lengths, documented separately in [ARCHITECTURE.md](ARCHITECTURE.md).

An inactive account returns 403 `InactiveAccount` at login. A user who has not accepted terms returns 401 `UnauthorizedRequest`; successful password-backed acceptance precedes login. Login and terms acceptance share a process-local budget of 30 failed requests per IP per 15 minutes. Registration permits 30 requests per IP per hour. A 429 includes `Retry-After` in seconds.

If a concurrent registration or rename claims a username after the availability check, the losing write returns 400 `UserExists` on registration or 400 `UsernameExists` on rename.

Passwords in successful user responses are obfuscated; clients must not interpret that placeholder as a new password.

## Accounts

All account APIs below require a valid active session. Own-account checks use immutable identity; changing a username does not change the account ID.

| Method and path | Permission / request | Success payload |
| --- | --- | --- |
| `GET /account/users` | Administrator | `UsersRetrieved`: username strings. |
| `GET /account/users/search?q=...` | Administrator; optional case-insensitive username substring | `UsersSearchCompleted`: sorted username strings. Empty `q` returns all; a legacy `field` query is not used. |
| `GET /account/users/:username` | Own account or Administrator | `AccountRetrieved`: sanitized account. |
| `PATCH /account/users/:username/status` | Own account or Administrator; `{status: "Active" \| "Inactive"}` | `StatusUpdated`: account. Inactive accounts cannot self-authenticate to reactivate. |
| `PATCH /account/users/:username/privilege` | Administrator; `{privilegeLevel: "Administrator" \| "Coordinator" \| "Member"}` | `PrivilegeUpdated`: account. |
| `PATCH /account/users/:username/username` | Own account or Administrator; `{newUsername}` | `UsernameUpdated`: account. |
| `PATCH /account/users/:username/email` | Own account or Administrator; `{email}` | `EmailUpdated`: account. |
| `PATCH /account/users/:username/password` | Own account or Administrator; `{newPassword}` | `PasswordUpdated`: account; revokes previous sessions. |
| `PATCH /account/onboarding` | Current account; no fields required | `OnboardingCompleted`: `null`. |
| `GET /users/:username` | Own account or Administrator | `UserFound`: sanitized basic user. |

Successful account mutations return 200 and can include `authorizedUser`. `IUserAccount` includes `_id`, `credentials.username`, obfuscated `credentials.password`, `email`, `agreed`, `status`, `privilegeLevel`, `onboardingComplete`, and optional `tokenVersion`. On a single process, concurrent demotions and deactivations preserve the last active administrator (400 `LastAdministrator`). Repeating an already applied status succeeds without sending an additional email or revoking sessions again. Connected views receive account events; deactivation/password change sends `forceLogout` and disconnects relevant sockets.

## Map configuration and search

These endpoints are public. They ignore any `Authorization` header, so a stale token cannot block them.

| Method and path | Request | Success payload |
| --- | --- | --- |
| `GET /config` | None | `ConfigFound`: `{apiKey, lat, lon, defaultZoom}`. The browser Maps key reaches every visitor, as any browser Maps key does; restrict it to the site's origins and the Maps APIs in Google Cloud. |
| `GET /routes/search?q=...` | Nonempty query | `SearchTransitCompleted`: up to five PRT `IRoute` matches. |
| `GET /search?q=...` | Nonempty query; optional `lat` and `lon` | `SearchTransitCompleted`: `{routes, stops}`, up to five each, combining PRT and CMU; optional `metadata.totalItems`. |

Search matches route IDs/names and stop IDs/names case-insensitively. Natural-language search filters stop words. The combined search includes stop route membership and deduplicates shared stop IDs. An exact stop-ID match ranks ahead of substring matches **before** the five-stop limit, including CMU stops and IDs that coincide with a natural-language stop word. This lets shared links resolve the intended stop through the existing endpoint. With valid `lat` and `lon`, the other matching stops come nearest first; without them, or with invalid ones, they keep feed order. The app sends its starting point rounded to three decimals, about 100 meters. PRT's own abbreviations still find the readable names (`FS` finds "far side"), and a CMU stop's UUID matches only as a whole. Use `/search` when both systems are required; `/routes/search` remains the narrower PRT route search.

### Public map and stop links

Filter links use `/#/map?r=61C&s=PRT&dir=IB`; supported optional fields are route `r`, systems `s`, directions `dir`, date `d` (`YYYYMMDD`) and time `t` (`HHMM`). A stop link uses `/#/map?stop=4407`. The `stop` value must occur exactly once, start with an ASCII letter or digit, contain only letters, digits, `_`, `.`, `:`, or `-`, and be at most 120 characters. Encode it when constructing the hash. The sign-in handoff retains recognized public fields and removes coordinates, credentials and redirect parameters.

Copy-stop links contain only `stop`; Copy-view links contain only filters. On load/history restoration, the browser resolves the stop through public `GET /search?q=<stopId>`, validates an exact returned ID and its coordinates, then opens the current arrival card. Resolution has a 15-second browser deadline, cancellation, session ownership and a retry path. No new stop-detail REST endpoint is introduced.

Saved stops (including personal nicknames), named planning places, recent selections, read marks and filter presets are browser-local records, separate from `/notifications/subscriptions`. They have no synchronization or CRUD API. The browser keeps one copy per account ID and one for guests; at sign-in the guest copy of My places, the Reading list and read marks moves into the account, and items over a limit stay with the guest copy. Route exploration and the nearby walking comparison reuse the existing route, stop, vehicle and prediction endpoints. Stop cards show **No upcoming arrivals** only for a ready feed. During startup they show a waiting message. If updates pause, the card keeps last-known arrivals in Pittsburgh clock time and offers Retry. Nearby previews also distinguish unavailable predictions from an empty stop.

## Transit

Transit and diagnostic endpoints are currently public. They read cached provider data rather than fetching a fresh GPS fix per request. Empty arrays may be valid (no active bus/arrival) or appear during initialization; vehicle responses include source health, and `/transit/health` reports overall readiness. CMU IDs begin with `CMU-`; do not assume the route list, fleet, or route count is fixed.

| Method and path | Parameters / body | Success name and payload |
| --- | --- | --- |
| `GET /transit/bulk` | Optional `format=compact` | `BulkDataRetrieved`: `{routes, patterns, stops}`. Patterns keyed by route ID; stops keyed by `routeId:DIRECTION`, in travel order. The map asks for the [compact form](#static-map-delivery). |
| `GET /transit/routes` | Optional `system=PRT` or `CMU`; omitted means both | `RoutesRetrieved`: `IRoute[]`. |
| `POST /transit/routes/available` | `{date: "YYYY-MM-DD", time?: "HH:MM"}` | `RoutesRetrieved`: scheduled PRT routes from GTFS. This endpoint does not add CMU routes. |
| `GET /transit/routes/:id` | Route ID | `PathGenerated`: `IPattern[]`. |
| `GET /transit/routes/:routeId/schedule` | Route ID | `RouteScheduleRetrieved`: `IRouteSchedule`. |
| `GET /transit/vehicles/:routeId` | Route ID | `VehiclesLocated`: measured `IVehicle[]`, with top-level `feed` health; an inactive/unknown route can return an empty list. |
| `GET /transit/stops/:routeId` | Required `dir=INBOUND` or `OUTBOUND`, case-normalized | `StopsRetrieved`: `IStop[]` in travel order. PRT stops resolved from the loaded GTFS index include the IDs of routes serving that exact stop in `routes`. Clients accept omitted connection data. |
| `GET /transit/stops/nearbystops` | See nearby-stop parameters below | `NearbyStopsRetrieved`: `INearbyStopsPayload`. |
| `GET /transit/stops/:stopId/predictions` | Optional exact `routeId` filter and [watched visits](#watched-visits) | `PredictionsRetrieved` returns `IPrediction[]` with `metadata.provider` (PRT or CMU), `metadata.state` (ready, warming or unavailable) and nullable `metadata.lastFetched` (ISO timestamp). During an outage, the array can contain cached estimates. |
| `GET /transit/detours/:routeId` | Route ID | `DetoursRetrieved`: `IDetour[]`. |
| `GET /transit/detours/:routeId/geometry` | Route ID | `DetoursRetrieved`: detours having geometry. |

Missing route geometry/schedule returns 404 `RouteNotFound`; no stops for a requested route/direction returns 404 `StopNotFound`. An unconfigured CMU geometry adapter retains the legacy status **451** with `ServiceUnavailable`. CMU schedules currently return empty `alerts` and `detours` arrays. Not all systems provide both directions or every optional field.

### Static map delivery

`GET /transit/bulk?format=compact` returns the same map data in the form the map downloads: `{routes, patterns, stops, routeStops}`.

- A pattern has `line` instead of `path`: the same points as an [encoded polyline](https://developers.google.com/maps/documentation/utilities/polylinealgorithm) with five decimals.
- `stops` holds every stop once, without `routes`, `dtradd` and `dtrrem`.
- `routeStops` lists the stop IDs of each `routeId:DIRECTION` in travel order.

`unpackTransitData` in `common/compact-transit.ts` restores the full form. On December 25, 2026 the compact response was 0.3 MB with gzip and the full one 0.7 MB. Any other `format` value returns the full form. PRT paths leave out published points that lie within 1 meter of the line.

`GET /transit/bulk` supports gzip and uncompressed JSON. For one form, both carry the same weak `ETag` and `Vary: Accept-Encoding`. A populated response uses `Cache-Control: public, no-cache`, so caches can store it and must revalidate before reuse. A matching `If-None-Match` can return 304 with no body. Browsers normally handle this exchange and return the saved 200 representation to application code. A changed route color, pattern or stop changes the validator. An empty warming response uses `no-store`. Excluding both supported encodings returns 406.

### Vehicle freshness and delivery

For a given route and published sample, the server can reuse the encoded response. Every lookup still checks the provider's health, fetch time and failure count. A new snapshot takes effect even if the vehicle count and GPS timestamps have not changed. HTTP clients must continue to fetch positions with the existing polling cadence.

`GET /transit/vehicles/:routeId` returns `Cache-Control: no-store`. Its existing `name`, `message`, and array `payload` are unchanged; the additional top-level `feed` object describes that route's PRT or CMU source:

```json
{
  "name": "VehiclesLocated",
  "payload": [],
  "feed": {
    "healthy": true,
    "lastFetched": "2026-10-24T12:00:00.000Z",
    "consecutiveFailures": 0
  }
}
```

`lastFetched` is the last successful source fetch, or `null` before initialization. `healthy` requires a successful fetch within 90 seconds and no subsequent failure. A failed feed retains its last successful payload with `healthy: false`; clients can display delayed markers while stopping unsupported motion. This metadata lets vehicle rendering proceed without another health-request round trip. The browser's foreground vehicle loop targets five seconds, pauses when hidden, and reads the shared server cache.

The server fetches PRT vehicle positions and CMU live status every 15 seconds, PRT arrival predictions every 30 seconds and PRT service alerts every minute. Each feed allows one request at a time. Repeated failures back off to five minutes or a longer provider `Retry-After`. Upstream GPS timestamps can remain unchanged across requests.

Snapshots deduplicate buses by vehicle ID and retain the newest accepted measurement when an older or unknown-time copy arrives. Equal-timestamp copies keep accepted coordinates and heading; safety updates such as zero speed or a stopped status may still halt prediction. Buses missing from a successful snapshot are removed from that snapshot. Invalid coordinates are excluded, and future-clock errors beyond five seconds cannot block acceptance of a later valid fix. The original measurement timestamp is retained throughout.

### Nearby stops

Required: finite `lat` in `[-90, 90]` and `lon` in `[-180, 180]`. Optional parameters:

| Parameter | Meaning |
| --- | --- |
| `radiusMeters` | Positive number up to 10,000; default 1,000. |
| `routeId` | Limit to a route. |
| `system` | `PRT` or `CMU`. |
| `direction` | `INBOUND` or `OUTBOUND` (case-normalized). |
| `date`, `time` | Valid calendar `YYYY-MM-DD`, 24-hour `HH:MM`. |
| `includeRoutes` | Defaults true; string `false` suppresses route membership in result entries. |

Results sort by straight-line distance. `walkMinutesEstimate = ceil(distanceMeters / 1000 × 15)` is a heuristic, not a routed walking ETA. If the 1,000-meter search finds nothing, it expands to 2,000 meters and sets `expandedRadiusApplied: true`.

```json
{
  "name": "NearbyStopsRetrieved",
  "payload": {
    "center": { "lat": 40.4433, "lon": -79.9436 },
    "radiusMeters": 1000,
    "expandedRadiusApplied": false,
    "stops": [
      {
        "stop": {
          "stopId": "example",
          "stopName": "Example stop",
          "lat": 40.444,
          "lon": -79.944,
          "dtradd": [],
          "dtrrem": []
        },
        "distanceMeters": 85,
        "walkMinutesEstimate": 2,
        "routesServingStop": ["61C"]
      }
    ]
  }
}
```

This is a schema example, not current transit data. Walking navigation itself calls Google's browser Routes library; ScottyGo has no REST directions endpoint.

### Transit payload fields

The authoritative TypeScript definitions are in `common/transit.interface.ts`.

| Type | Fields and units |
| --- | --- |
| `IRoute` | `id`, `name`, `system`, hex `color`, `directions[]`, `activeStatus`, `operatingDays[]` (0 Sunday through 6 Saturday), optional `destinations` (PRT: where each direction goes, such as `{"INBOUND": "Downtown"}`; two ends in regular use read `A or B`). |
| `IPattern` | `direction`, ordered `path: {lat, lng}[]`, optional exact `shapeId`. |
| `IStop` | `stopId`, `stopName`, `lat`, `lon`, optional `routes[]`, optional `destinations[]` (PRT: up to three places its buses go on to, most frequent first), added/removed detour references `dtradd[]`, `dtrrem[]`. |
| `IVehicle` | `vid`, `routeId`, `lat`, `lon`, `source: "live" \| "static"`, `lastUpdate`, `isDetoured`; optional `heading` (compass degrees), `speed` (m/s), `delay`, `tripId`, `shapeId`, `direction`, `currentStatus`, `currentStopSequence`, `currentStopId`, `destination` (PRT: where its trip goes), `nextStop` with `stopId`, optional `stopName` and `arrivalTime` (Unix milliseconds). |
| `IPrediction` | `stopId`, `routeId`, optional `vid`, `predictedArrivalTime` (Unix milliseconds), `minutes`, `isDelayed`. Optional `destination` says where this bus goes: the trip's headsign for PRT, the route's public name for CMU. It is absent when the trip is not in the loaded schedule. Optional `direction`, `INBOUND` or `OUTBOUND`, is known for the same PRT trips; a stop can serve both. Optional `notRunning`, present only as `true`, marks a PRT trip that the agency has [taken out of service](#trips-out-of-service); `predictedArrivalTime` is then when it was due. Optional opaque `occurrenceId` identifies this visit on a trip when the provider supplies its identity. A vehicle can visit one platform more than once. |
| `IDetour` | `id`, `description`, `startdt`, `enddt`, optional `routeIds[]`, `geometry[]`; each geometry has `detourId`, `direction`, `detourPath[]`, optional `originalPath[]`, using `{lat, lng}`. |
| `IRouteSchedule` | `routeId`, `routeName`, `system`, `operatingDays[]`, `directions[]` with `direction`, `firstTrip`, `lastTrip`, optional `headsign` (where that direction goes, as in `IRoute.destinations`); plus `alerts[]`, `detours[]`. |

PRT publishes route names, stop names and headsigns in capitals. The API returns them in readable form: `FORBES AVE + MURRAY AVE FS` becomes `Forbes Ave at Murray Ave, far side`. IDs are never changed.

`IVehicle.lastUpdate` is the measurement's ISO timestamp, **not HTTP receipt time**; an empty string means unknown/invalid observation time. Optional speed, bearing, or status must not be treated as zero or inferred from protobuf defaults. Status, when present, is `INCOMING_AT`, `STOPPED_AT`, or `IN_TRANSIT_TO`. PRT `shapeId`, `direction` and `destination` come from the scheduled trip only when its static route ID matches the live vehicle's route ID. Unknown or reused trip IDs with a different route leave them absent, preventing incorrect direction filtering and shape matching. A repeated observation can be older than the latest successful feed fetch. The API returns measurements; client movement estimates never overwrite this payload. `nextStop` is the exception: it is the agency's arrival estimate, because PRT's vehicle feed names no stop. It is absent when the arrivals feed has paused or lists no later stop for the trip.

### Trips out of service

PRT names the trips it cannot run in “OS” (out of service) notices, such as `12/24 61C OS` with `IB 5:06p - 6:19p`: the inbound trip that leaves its first stop at 5:06 PM and reaches its last at 6:19 PM. The server finds each one in that day's timetable by route, direction and those two times. The start must agree to the minute, the end within two.

`notRunning` is set only when exactly one trip fits. A notice without a date, a direction or readable times marks nothing. An ambiguous time that matches both a morning and an evening trip also marks nothing. The last notices remain in effect during an alerts outage. Withdrawing the notice clears the mark.

A healthy PRT feed can confirm that the bus is running through a vehicle assignment in Trip Updates or a matching GPS fix in Vehicle Positions. The observation must be at most 90 seconds old, with up to 5 seconds of clock skew into the future. Fetching the same observation again does not renew it. An undated observation cannot confirm service. A cancelled prediction omits `vid` and keeps its original arrival time and any `occurrenceId`.

A cancelled prediction stays out of next-bus suggestions. A trip omitted from the arrivals feed remains absent from the predictions array. A watch can check it separately in the same response.

### Watched visits

On the stop predictions endpoint, send the selected PRT row's opaque `occurrenceId` as `watchId`, its `routeId` as `watchRoute` and its last `predictedArrivalTime` as `watchAt` (Unix milliseconds). URL-encode each value. For walking directions with multiple selections, use `watchBatch` instead, a JSON array of up to eight `[occurrenceId, routeId, predictedArrivalTime]` tuples per request. No rider coordinates, walking route or account ID are needed. Invalid, unsupported or out-of-window checks can be omitted. The server checks visits between two hours before and 30 minutes after their last estimated time.

The optional `metadata.watch` object or `metadata.watches` array uses the original `occurrenceId` to identify each result. `metadata.serverTime` is the response time in Unix milliseconds. Compare it to the midpoint of the request to estimate device clock drift. Keep `lastFetched` as the independent provider freshness timestamp.

| State | Meaning |
| --- | --- |
| `listed` | The live list still includes the visit. When `pendingConfirmation: true`, retain any previous cancellation until the timetable and notices recover or a fresh vehicle report confirms service. Other live ETAs remain usable. |
| `missing` | No current arrival or confirmed cancellation. Keep the last time for reference. |
| `cancelled` | A matched PRT notice or explicit GTFS-RT cancellation confirms the run is out of service. A missing row alone never qualifies. |
| `unavailable` | A required feed or timetable cannot support the check. Pause recommendations. |

For a cancellation, optional `scheduled` contains up to 12 later Pittsburgh timetable instants in ascending Unix milliseconds within the next two hours. These times describe boardings at the same stop in the same direction with the same destination. They have no live countdown or watch action. Clients filter by the current walking estimate and boarding margin locally. An `alertUpdate` socket event prompts a new check. Clients use the predictions response to decide whether to notify the rider.

## Subscriptions, reports, and alerts

`GET /notifications/notifications` and `GET /notifications/alerts` are public. Subscriptions and report submission require a session and return 401 `MissingToken` without one. `/subscriptions` is an HTML page, not the subscriptions API.

| Method and path | Parameters / body | Success |
| --- | --- | --- |
| `GET /notifications/subscriptions` | Current account | 200 `SubscriptionsRetrieved`: `ISubscription[]`. |
| `POST /notifications/subscriptions` | `{routeId}` | 201 `RouteSubscribed`: subscription. |
| `DELETE /notifications/subscriptions/:routeId` | Route ID | 200 `RouteUnsubscribed`: `null`. |
| `POST /notifications/reports` | Bus report body below | 201 `ReportSubmitted`: accepted `IBusReport`; message explains any omitted moderated comment. |
| `GET /notifications/notifications` | Optional `route`, `bus`, `q` | 200 `NotificationsRetrieved`: newest recent rider notifications. |
| `GET /notifications/alerts` | None | 200 `AlertsRetrieved`: `IServiceAlert[]`; 503 `AlertFeedUnavailable` if the agency feed is unhealthy. |

Saved routes accept PRT and CMU IDs. Each user has at most ten distinct routes, enforced atomically. Duplicate or over-limit additions return 409 `DuplicateSubscription` / `SubscriptionLimitReached`; invalid routes return 404, and removing an unsaved route returns 404 `SubscriptionNotFound`. A subscription contains `_id`, `userId`, `routeId`, `createdAt`. Browser mute state is not a server subscription field.

### Client inbox behavior

The notification page combines the existing alert and recent-report snapshots with `GET /notifications/subscriptions` for its Saved routes scope. Signed out, it reads the two public snapshots only and hides that scope. Update type, search, saved-route membership and unread state compose in the browser. Priority/newest sorting and route grouping operate on unique notice keys; a multi-route alert remains one card and one count.

Read/unread receipts are browser-local, scoped by immutable account `userId`, capped at 500 entries and expired after 45 days. They record a content fingerprint so a changed notice becomes unread. **Mark read / Mark unread adds no server write endpoint**, acknowledgement, or cross-device synchronization. It does not modify agency alerts, reports, or subscriptions.

Share constructs a public text summary in the browser and invokes native sharing or clipboard/manual copy. A validated HTTP(S) agency URL is used when supplied; otherwise the link points to `/notifications?route=<routeId>&type=service|live`, or `/notifications` when no route is known. Only a public route/type context is included. No outbound-message or share-record API is called. Agency newest ordering uses supplied active-period start dates; the payload has no guaranteed publication or edit timestamp.

### Report body

```json
{
  "vid": "example-bus",
  "routeId": "61C",
  "lat": 40.4433,
  "lon": -79.9436,
  "crowdedness": "Few Seats Taken",
  "prioritySeating": "Available",
  "condition": "Clean",
  "comment": "Optional rider observation"
}
```

Required: nonempty `vid`/`routeId` strings of at most 128 characters and numeric valid coordinates. At least one condition answer or nonblank comment is required. Fields:

- `crowdedness`: `Empty`, `Few Seats Taken`, `Standing Room`, `Packed`.
- `prioritySeating`: `Available`, `Occupied`.
- `condition`: `Clean`, `Dirty`, `Average`.
- `comment`: optional string, at most 200 characters.
- The optional `submissionId` contains 32 lowercase hexadecimal characters. The form generates 16 random bytes per submitted draft. Reuse the ID for a retry of the same payload and account. Editing the submitted answers or opening a new form generates a new ID on submission.

The server must find the bus on the supplied route. It checks measured bus/user proximity (half a mile), with an administrator distance exemption derived from the authenticated account; clients cannot supply a bypass flag. Report responses add `_id`, `userId`, `createdAt`. Invalid fields/empty report return 400, absent bus 404, and excessive distance 403 `ProximityViolation`.

The proximity check matches vehicle IDs after trimming and ignoring case. Reports and notifications use the spelling from the matched vehicle. A matching retry returns the original 201 receipt without repeating proximity checks or moderation. If a notice write was interrupted, the retry completes outstanding work before returning. The same notice is inserted at most once. The private moderation outcome and pending flag are omitted from the receipt. Reusing the ID with different report data returns 400 `InvalidReportField`. IDs are scoped to the authenticated account. Legacy clients omitting the ID create one report per accepted request.

Concurrent identical answers from different riders on a single server process store individual reports and produce one notification for the change. The comparison is per route, vehicle and question over the last 30 minutes. Unchanged answers refresh that question's age without creating a notice. A delayed report cannot override newer answers. A recovered notice retains the observation time, including for expiry.

Notifications contain `_id`, `routeId`, `vid`, `message`, `changedFields[]`, `reportId`, `createdAt`. Queries return the last 30 minutes; `route` and `bus` narrow the stored records, while `q` filters message text. There is no pagination or public notification-delete endpoint.

### Agency alert payload

`IServiceAlert` contains `id`, `headerText`, `descriptionText`, `routeIds[]`, and `activePeriods: {start, end}[]`. Optional fields are `stopIds[]` (distinct platforms explicitly named by the agency), `url`, `effect`, `cause`, and `severityLevel` (`INFO`, `WARNING`, `SEVERE`). Missing/open period endpoints and unknown metadata must remain unknown. The adapter selects English text where available and validates dates and URLs; clients still render text safely. Communication windows do not necessarily describe the full disruption duration.

## Device departure alerts

These endpoints support UC10-A9 for guests and signed-in riders. Use HTTPS. All responses carry `Cache-Control: no-store`. Except for configuration, send `Authorization: Ride <device>`, where the app generates a random 32-byte capability as 64 lowercase hex characters. Keep the value on the device and out of query strings, screenshots and logs. There is no account lookup or public listing. The endpoints return direct JSON objects for reads and HTTP status codes for writes.

| Method and path | Input | Result |
| --- | --- | --- |
| `GET /ride-alerts/config` | None | `vapidKey` is the base64url application public key, `native` indicates a configured APNs signer and `testDelaySeconds` is 15. |
| `GET /ride-alerts` | Device authorization | An object with optional `watch` and `test` entries. Expired records are omitted immediately. |
| `POST /ride-alerts/watch` | JSON containing `target`, `stopId`, `occurrenceId`, `walkMinutes` and `bufferMinutes` | 202 enrolls or replaces one exact, current PRT visit. The server obtains route, branch, direction and ETA from the live board. |
| `POST /ride-alerts/test` | JSON containing `target` | 202 queues one server-written sample after 15 seconds. It expires 60 seconds later. It can coexist with a watch. |
| `DELETE /ride-alerts` | Device authorization | 204 clears both entries, including queued retries. Repeat calls are safe. |

Use a numeric stop ID string of up to 12 digits and the exact serialized PRT `occurrenceId` from the arrivals API. Set `walkMinutes` to a whole number from 0 to 90, or `null` for an unknown walk. `bufferMinutes` accepts 2 or 5. A web target carries `kind: "web"`, the browser's `endpoint` and its `keys` object with `p256dh` and `auth`. Only allowlisted HTTPS paths at Apple Web Push, FCM and Mozilla are accepted. A signed iOS app sends `kind: "apns"` with the hexadecimal device `token` directly to this API. Never include GPS coordinates, user-provided notification content or callback URLs.

The watch reports the four trip settings plus `routeId`, `eta`, `expiresAt`, `lastChecked`, `state` (listed, missing, unavailable or cancelled) and optional `delivery` (retrying, failed or accepted). Test state is queued, failed or accepted with `dueAt` and `expiresAt`. Times are Unix milliseconds. Accepted means the provider acknowledged the request. The API receives no handset delivery receipt.

Errors include 400 for invalid fields or an unsupported target, 401 for absent or invalid device authorization, 403 for a foreign browser origin, 409 when the live visit cannot be confirmed, 413 above 5 KiB, 415 for unsupported encoding, 423 for a target already linked to another active watch, 429 for throttling or a pending test, 503 for unavailable configuration or storage, and 507 when the bounded queue is full. Refresh arrivals before repeating a 409. A rejected request leaves the existing watch intact.

**Notification routing.** A `ride-change` opens `/#/map?stop=<stopId>`. A `ride-test` opens `/?alerts=lock`. The browser receives a user-visible title and body, a collapse topic and optional `adviceUntil` in milliseconds. The web worker substitutes a live-check prompt after that deadline. Native alerts use `aps.alert`, with an as-of time for alternatives and `kind` and optional `stopId` inside the top-level `body` for Expo. The clients construct destinations locally.

## Health and memory

| Method and path | Parameters | Result |
| --- | --- | --- |
| `GET /transit/health` | None | Raw live process/feed summary; always 200 for liveness. `revision` is the deployed Git commit on Render, otherwise `null`. |
| `GET /transit/memory/samples` | `limit` default 120, clamped 1–2,000 | `MemorySamplesRetrieved`: recent samples, newest first. |
| `GET /transit/memory/summary` | `limit` default 720, clamped 1–5,000 | `MemorySummaryRetrieved`: time range, RSS/heap trends/peaks, warning/critical counts, diagnostic guidance. |
| `GET /transit/memory/dashboard` | None | HTML diagnostics dashboard. |

Health includes `gtfs.ready`, `vehiclePositions`, `tripUpdates`, `tripshotLiveStatus`, `trueTimeColors.available`, `memory`, and `overall`. Each live-feed object reports `healthy`, `lastFetched`, `consecutiveFailures`, and `error`. `overall` requires loaded GTFS plus the three healthy live feeds; it does **not** include agency-alert health or require TrueTime colors. Check `/notifications/alerts` independently when testing alerts.

Do not treat HTTP 200 or Render Live as proof that transit has loaded. Compare successful feed timestamps with current time and distinguish feed fetch freshness from individual GPS measurement age. Memory samples include timestamp, capture reason, RSS/heap/external/array-buffer MB, uptime, peak values, and warning/critical flags.

## Socket.IO

Connect to the same origin with Socket.IO and `auth: {token}`. Only signed-in pages connect; signed-out pages read the public REST snapshots every 60 seconds and when they become visible. A legacy query-token fallback is accepted, but avoid putting tokens in URLs. The server rejects invalid/inactive sessions on connection, revalidates inbound events, and disconnects expired sessions. REST subscription persistence and Socket.IO room membership are distinct operations.

| Client → server event | Arguments / behavior |
| --- | --- |
| `subscribeAccount` | `username` string; join own account room, or another account's room if Administrator. |
| `unsubscribeAccount` | `username` string; leave that account room. |
| `subscribeRoute` | `{routeId}` joins foreground updates for the route without saving it. An optional Socket.IO acknowledgement fires after the room join completes. Clients use it when resuming a paused or muted route. |
| `unsubscribeRoute` | `{routeId}`; leave the route room. Does not delete a saved route. |
| `searchAutocomplete` | Positional `query`, `context`; context `transit` or `notifications`, query at most 500 characters. |

Account/route identifiers in these events are bounded to 128 characters. Reconnect clients must restore desired room memberships. Account rooms use lowercase usernames; route rooms use `route:<routeId>`. Account rename moves existing listeners; losing Administrator privilege removes other-account permissions.

| Server → client event | Payload |
| --- | --- |
| `accountUpdated` | Sanitized `IUserAccount`. |
| `usernameChanged` | Positional `oldUsername`, `newUsername`; sent to administrator username listeners. |
| `forceLogout` | Human-readable reason string; discard session and reconnect only after authentication. |
| `liveNotification` | One `INotification` for a route room. |
| `alertUpdate` | Full `IServiceAlert[]` snapshot, broadcast to connected authenticated clients. |
| `searchSuggestions` | Transit context currently emits up to five strings; notification context emits up to eight `{label, type, routeId?, vid?}` objects. `type` is `route`, `vehicle`, `alert`, or `notification`. Empty/invalid queries can return `[]`. |

After an interruption, the web client reconciles `GET /notifications/subscriptions` before reading `GET /notifications/notifications`. The summary links to `/notifications?type=live&unread=1` with a `route` parameter for one line or `saved=1` for several. These page parameters select an inbox view. Read receipts remain local to the browser.

The shared socket interface still declares an application `ping` event with no registered handler. Use Socket.IO's built-in connection lifecycle for liveness. The UI refreshes REST snapshots after reconnect. [Device departure alerts](#device-departure-alerts) use a separate MongoDB queue and push providers.
