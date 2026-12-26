# ScottyGo code, development, and operations

This is the current implementation guide. [FEATURES.md](FEATURES.md) describes user behavior and screenshots; [API.md](API.md) lists HTTP and Socket.IO contracts. Historical audits, use cases, release logs, and design drafts are retained in Git history rather than duplicated under `docs/`.

## Structure

ScottyGo is one TypeScript application, with an Express server and a Parcel-built browser frontend. It uses standard HTML/CSS and custom elements rather than a frontend framework. Shared interfaces connect the client, server, and tests.

| Path | Responsibility |
| --- | --- |
| `client/pages/` | Six entry pages: map, authentication, account, subscriptions, notifications, and memory dashboard. |
| `client/scripts/components/` | Custom elements and focused UI: navigation, the map's two menus (filters and map options, Explore), search, location feedback, map key, tracking status, reports, notification popups. |
| `client/scripts/controllers/` | Map filtering, stop predictions, and walking navigation. |
| `client/scripts/state/` | Shared map state, filter controls, URL synchronization, navigation ownership/cancellation. |
| `client/scripts/maps/` and `renderers/` | Google Maps adapter and route drawing. |
| `client/scripts/trackers/` | Polling, one marker per vehicle, popup state, animation scheduling, and cleanup. |
| `client/scripts/services/` | Typed transit requests, geolocation ownership, walking directions, authentication, and pure vehicle-motion estimation. |
| `client/scripts/utils/`, `client/styles/` | Safe text/links, symbols, focus/zoom helpers, shared visual tokens, and page styles. |
| `server/serve.ts`, `server/app.ts` | Composition, HTTP/Socket.IO setup, initialization, feed lifecycle, and static assets. |
| `server/controllers/` | Route registration, validation, authentication/authorization, HTTP envelopes. |
| `server/models/` | Account, transit, and notification use cases; business rules. |
| `server/services/` | Provider adapters, feed polling, session validation, moderation/email, and diagnostics. |
| `server/db/` | `IDatabase` / DAC boundary, MongoDB/Mongoose implementation, test alternatives. |
| `server/search/` | Search strategies and shared text matching. |
| `common/` | Transit, account, map-provider, response, and Socket.IO interfaces; shared geographic helpers, readable names for agency data, and request limits. |
| `assets/` | CMU route metadata and static CSV geometry/stops used by the app. These are runtime data, separate from documentation screenshots. |
| `tests/`, `tools/` | Jest unit/integration/REST suites; build, Windows runtime, path validation, and opt-in transit E2E helpers. |
| `.dist/` | Generated client and server build, ignored by Git. |

```mermaid
flowchart LR
    Browser[Browser pages and map state] -->|REST| Controllers[Express controllers]
    Browser <-->|Socket.IO| Sockets[Authenticated event sessions]
    Controllers --> Models[Models and search strategies]
    Models --> DB[(MongoDB)]
    Models --> Feeds[Cached provider adapters]
    Feeds --> PRT[PRT GTFS, GTFS-RT and TrueTime]
    Feeds --> CMU[CMU TripShot and static CSVs]
    Browser --> Maps[Google Maps, Places and Routes]
    Models --> Optional[Optional moderation and email]
```

Controllers are singletons assembled by `serve.ts`. Search behavior uses strategies; Socket.IO rooms distribute account and route events. Browser map access is wrapped by `IMapProvider` / `IMapMarker`, enabling focused tests without a live Google Maps instance.

### UI interaction ownership

`components/map-appearance-panel.ts` owns the accessible display dialog and the temporary Focus on map mode. `common/map-appearance.ts` validates the three cosmetic fields; `utils/map-appearance.ts` stores them browser-wide with a memory fallback when storage is blocked. They contain no account, location or journey data. The provider applies the base map, overlay and street-label contrast independently without rebuilding transit markers. Focus mode changes control visibility and always keeps its exit button, zoom, GPS and transit data available.

`TransitSearch` owns its debounce, abort controller, request version, and active result. It keeps DOM focus in the combobox for keyboard navigation and invalidates pending work on dismissal or disconnect. An empty focused search offers suggestions: the starting point, then saved and recent items from the browser-local store, or the nearest stops when there are none. The first row dispatches `chooseStartingPoint`, which opens the origin picker. A query sends the starting point rounded to three decimals (about 100 m), which is enough to order the matching stops; the nearest stops are looked up the same way. `RouteSelectorPanel` and `TogglePanel` maintain separate draft and committed selections, so Cancel and Escape have the same predictable behavior. Stable filter inputs preserve composition and selection during list updates. Their styles are isolated in `transit-search.css` and `route-controls.css`, loaded by the map page.

The subscriptions page tracks loading and mutation state separately. Its add sheet updates a route row in place after saving, and leaves explicit removal to the saved-route cards. `utils/toast.ts` owns one short feedback message and its dismiss timer; `utils/modal.ts` owns the map message dialog's focus and background inert state. These helpers keep page controllers focused on their workflow.

The five rider-experience rounds add the following boundaries:

| Module | Responsibility |
| --- | --- |
| `maps/google-map.provider.ts`, `utils/map-hit-test.ts` | Track selectable visible overlays, read a moving marker's current coordinate at tap time, and resolve nearby objects in a 24 CSS-pixel Mercator radius. Shared selection IDs deduplicate route casings and segments. |
| `components/map-selection.ts` | Group ambiguous choices by bus, stop and route; own the responsive chooser, keyboard focus, dismissal and guarded selection callback. |
| `renderers/route-renderer.ts` | Deduplicate physical stop markers across route owners, adapt density and stroke emphasis to zoom, retain the selected-stop halo, and fit visible route geometry. A selected stop outside the rendered route layers receives a temporary owner without a second marker. |
| `components/nearby-stops-panel.ts`, `components/nearby-stop-row.ts` | Own the nearby list's origin/area, walking-range and connection filters, cancellation, and visible-panel refresh. Query five arrival previews by default, expand in batches of five up to fifteen, with at most three concurrent requests. Rank checked platforms by reachable departure without refetching discovery or removing focused controls. A row shows the next three departures; `utils/nearby-departures.ts` compares them with the walk and always keeps the first one within reach. |
| `components/next-bus-chip.ts` | Name the soonest reachable bus while nothing is open. Every minute it asks for arrivals at the nearest four bus and four shuttle stops within 667 m, and it looks for other stops after a move of 100 m, at most every 20 seconds. It asks for nothing while a card, chip or dialog is open or the page is hidden, and never shows arrivals older than two minutes. Its tap opens the nearby panel and passes itself as the control that gets the focus back. |
| `utils/starting-point.ts` | Give every walk, distance and nearby list the same origin and label: a chosen place, then GPS, then campus. |
| `utils/nearest-stops.ts` | Look stops up for the chip and the search suggestions, which ask without the rider choosing to. It sends the position rounded to about 100 m with a range 75 m wider, then measures, filters and sorts by the real position in the browser. The nearby panel and the map's own nearby stops send the position as it is. |
| `components/route-explorer.ts`, `components/route-stop-list.ts`, `components/route-stop-actions.ts` | Show one direction of a route as a line: its stops in travel order, the nearest one marked and in view on opening, and each bus just before the stop it reaches next. Search by name, ID or connecting route; the nearest mark follows the matches, and buses are left out because matches are not neighbors. Marks and buses change in place, so rows, open menus and focus stay where they are. The explorer owns stop requests, shortcut subscription, focused actions and up to eight temporary connection-return snapshots. Contextual platform menus reuse the account-scoped shortcut store and public stop sharing. Connection changes use map navigation; Back restores query/direction/scroll only after the matching request completes. The bus list starts with the map's visible vehicles and can narrow them independently. |
| `components/route-departures.ts` | Say on a route's card when it next leaves the nearest stop of each direction. The stop where a trip ends does not count. It asks every 30 seconds while the page is visible, counts down every ten, and drops arrivals older than two minutes. A move of 50 m, another starting point or a direction filter makes it look for the stops again. |
| `components/stop-arrival-board.ts`, `components/departure-watch.ts` | The board renders predictions, filters and directions selection; optional stop context enables a separate focused watch. `DepartureWatch` holds one visit identity, last row and reminder state. Identity follows the provider occurrence ID, then an unambiguous vehicle or arrival-time fallback; repeated visits stay distinct. The board survives minimizing, while the controller owns polling, active state and the shared one-second tick. |
| `utils/share-departure.ts` | Build a public departure summary with Pittsburgh clock time and data-status qualifier, then share it through native sharing, clipboard or a manual-copy fallback. The link contains only the stop ID; no account or planned-origin state enters the summary. |
| `trackers/vehicle-tracker.ts` | Reuse the same bus-selection path for markers and lists; own explicit follow/pause/resume state, rate-limited centering and follow cleanup. |
| `components/rider-shortcuts.ts`, `utils/rider-shortcuts.ts` | Render My places and validate its bounded browser-local store. Keep naming drafts stable during background changes; separate items by immutable account identity, plus one guest list. |
| `utils/account-gate.ts`, `utils/guest-data.ts`, `utils/tour-state.ts` | Ask a guest to sign in before Subscribe or Report, in a dialog that returns to the same map view. Move a guest's My places, Reading list and read marks into the account when a session is stored. Offer the map tour once per browser or account; `components/onboarding-tutorial.ts` owns the invitation, which leaves the focus and the map to the rider. |
| `components/location-search.ts`, `components/place-suggestions.ts` | Share the origin picker between trip planning and saved-place drafts. Places API (New) suggestions are debounced, session-token scoped and limited to five visible choices; request versions reject late results after query changes or cancellation. Draft picking returns coordinates without changing the active trip. |
| `utils/stop-link.ts`, `utils/stop-link-navigation.ts` | Build/parse public stop links, reuse clipboard fallback, and resolve the exact current stop through public search with a 15-second deadline and cancellation/session guards. |
| `notification.ts`, `utils/notification-card.ts` | Compose update-type, text, saved-route and unread filters; render one short row per update, which opens to the rest of it and its actions. Opening marks it read in place. Preserve opened updates and restore focused card actions across snapshot refreshes. |
| `utils/service-notice.ts` | Put PRT's shorthand into words, as read by `common/notice-shorthand.ts`. “OS” (out of service) notices become the trips that do not run, by destination and time, and count as over once all of them have passed. Dates become readable. Text it cannot read stays as published. The inbox, its search and sharing, and the route card all use it. |
| `utils/notification-inbox.ts` | Own bounded read receipts per account or guest, content fingerprints, the order of the list, time sorting, unique route-combination groups, and public share summaries with clipboard/manual fallback. |

`components/app-header.ts` renders the **ScottyGo sections** bar next to the menu: Map, Saved routes, Alerts and Account, with Sign in in place of Account for a guest. A guest's Sign in returns to the section or map view it was tapped from. It shows inline header links on wide screens and becomes a fixed bottom tab bar at 768 px wide and below. `shared.css` exposes two layout variables. `--app-tabbar-height` is zero when there is no bar. `--app-safe-bottom` is the home-indicator inset, or zero when the bar already covers it. Floating map controls, toasts, live notices and bottom sheets offset by these variables rather than reading `env(safe-area-inset-bottom)` directly. Modal dialogs and body-level overlays stack above the bar. `components/map-controls.ts` renders the menu beside search: route, system and direction rows, Clear, phone zoom, Map appearance, sharing and the map key. It derives each row's value, the menu button's accessible name and dot, and Clear visibility through `summarizeFilters`. It reads committed `MapStateManager` state, never an open panel's draft, and unsubscribes on disconnect. `components/explore-menu.ts` discloses the Near me, My places and Stops and buses launchers, which keep their own dialogs. Both menus use `utils/map-menu.ts`: one open at a time, closed by an outside tap or Escape, and hidden with `visibility` so a dialog inside stays usable. Panels return focus through `focusInMenu`, which picks the menu's button when the launcher is in a closed menu.

[Map icons](../client/scripts/utils/map-icon.ts) use a typed set of local SVG paths and inherit the control color. Button names supply the accessible labels. Toggle fill follows `aria-pressed`. The map uses system fonts. In `tools/rider-rehearsal/map-targets.mjs`, layout and hit tests run before automated clicks can scroll clipped controls into view.

[StopWalkSource](../client/scripts/utils/stop-walk.ts) uses the rider’s deliberate start or a GPS sample at most two minutes old. Hiding the page invalidates the sample. When an active stop needs a new fix, the existing watch is renewed at most once per two minutes for this purpose. No coordinates are added to storage or sent for these comparisons. [Walk margins](../client/scripts/utils/walk-margin.ts) use the existing one-second board tick and the provider's `metadata.lastFetched` with a 90-second freshness limit. A new HTTP response alone cannot renew old advice. Comparisons are per visit, because each has its own time and some do not name a destination.

`utils/map-popup.ts` keeps one open card and a chip in `.map-dock` for each other route, stop or bus selection. It publishes the open card's height as `--map-card-space`, so the dock and location button sit above the card instead of under it. `FilterController.syncRouteChip` keeps the selected route as an open card or a chip; the route card's Close only minimizes it, and the subscribe action (`route-bell`) lives on that card. `client/styles/map-dock.css` owns these positions, the phone and landscape layouts, and the side safe-area insets.

`map-popup.ts` dispatches `mapCardChanged` when a card opens, closes or changes height. `utils/map-focus.ts` measures the part of the map that the search bar, card, chips and buttons leave free. `focusNearby` and `centerVisible` aim for its middle; `revealPoint` moves the map only when a place is hidden. `utils/place-in-view.ts` uses it to keep a chosen stop visible while its card grows, until the rider pans or zooms.

`PredictionController` owns Save/Share actions on the stop card and records a recent stop only after mounting its card. Its explicit-selection callback and `VehicleTracker`'s callback let the map entry point cancel an older shared-stop lookup before a marker, list item, or minimized tab becomes the new target. Prediction refreshes and vehicle polling do not emit those selection callbacks. Cached popup HTML is rebound on restore, and pending clipboard state is reset for the restored button.

The foreground departure watch is independent of the selected visits passed to Directions. A healthy refresh updates the watched occurrence by its stable key. A missing occurrence retains its last public identity and absolute clock. Next departure requires an explicit tap and chooses a strictly later visit on the same route and stop. Reminder eligibility requires a connected, active, visible card, an available feed checked within 90 seconds, the watched occurrence still present and a nonnegative time within the chosen threshold. Reminders have a once-per-arming latch and use the controller's existing ticker. Closing the watch cancels the reminder. Minimizing or hiding pauses it until a fresh foreground response. The foreground watch stays in memory. A separate opt-in creates a time-limited [device departure alert](#device-departure-alerts).

The shared session module centralizes token/account access, authorization headers, and sign-out. Server feed adapters reuse `polling-feed.ts`; `errors.ts`, `logger.ts`, and `transit-validation.ts` provide consistent boundaries for HTTP validation and diagnostics. The memory dashboard now uses a Parcel browser entry instead of server-embedded scripts and styles.

### Notification inbox state and rendering

`NotificationReadStore` persists at most **500 receipts for 45 days** under `scottygo:notification-inbox:v1:<encoded account scope>`. The scope uses the JWT's immutable `userId`; changing a username or renewing a session preserves the same account's read state. With no session, receipts use the persistent `guest` scope, which moves into the account at sign-in (the newest read time wins, still capped at 500). An undecodable session keeps receipts in memory only, and changing an opaque session clears that temporary state. Invalid records are discarded; blocked storage leaves the current session usable. A receipt contains only the notice key, content fingerprint and read time. It stores no notice body or location.

The fingerprint includes service-alert text, normalized route membership and active periods, URL, effect, cause and severity; rider-update fingerprints include route, bus, message, changed fields and creation time. Changed content under the same notice ID becomes unread. Expiry is checked when reading, and writes prune expired receipts and enforce the cap. Cross-tab storage events reload the active account's receipts.

`SavedUpdateStore` in `utils/saved-updates.ts` independently keeps up to **30 notice snapshots** under `scottygo:saved-updates:v1:<encoded user scope>`. A valid immutable account ID selects persistent storage. No session selects the persistent `guest` list, which joins the account at sign-in; copies over the 30-item limit stay in the guest list. Invalid/opaque tokens use separate in-page stores. Records contain only normalized public notice fields plus saved/content-update timestamps. Imported records are bounded and validated, unsafe URL fields are omitted, and a full list rejects additions without evicting a saved copy. Local mutations merge the latest stored list; failed writes preserve the in-page result across store reloads. The UI owns storage listeners and asynchronous session guards. `reconcile(entries, successfulKinds)` updates matching saved content and marks absence only for successful sources; failed sources yield unknown status. This current-feed flag is never persisted and never means that an absent notice has expired. Only Reading list mode uses the saved snapshots as the source for existing filters.

The inbox stores a reading context in its **current browser history entry**, scoped by account and exact path/query for at most 30 minutes. It captures bounded filter values, expanded disclosure identities, the visible card anchor and scroll offset. Restoration waits for initial source loading (and followed-route loading when needed), then reapplies matching disclosures and the anchor; a new input, click or filter change cancels pending restoration. No reading context is copied to another account or a new URL. `utils/rider-time.ts` formats compact saved-route ages/calendar dates and exact Pittsburgh timestamps; date disclosure is a button plus a semantic `time` element, with invalid timestamps handled explicitly.

`notification.ts` intersects saved-route membership with the existing type/search context and unread state, deduplicates by notice key, then sorts. **Your routes first** has four parts: severe alerts, the rider's own routes (saved, or opened lately on this device), other updates, and notices whose trips have all passed. Inside a part, the supplied severity comes first, then the latest window start, missing trips and the route number; a missing severity remains unranked. Date order uses report creation or the latest supplied alert-window start, with stable ties. Grouping uses the complete affected-route combination, so multi-route notices retain one card and one total count. Saved-route mode promotes followed routes within a group heading.

Polling and socket-triggered refresh retain successful source snapshots on independent failure. Render signatures avoid replacing unchanged cards; changed renders restore expanded disclosures and focus by card/action identity, or move focus to a nearby card/filter when the previous item disappears. Sorting and grouping controls live in the More options disclosure. Sharing occurs only from a direct card action: native share, clipboard with a visible toast, then a focus-managed manual-copy dialog. Summaries contain a public title, routes, a bounded description, the Pittsburgh time of sharing and a validated HTTP(S) agency URL or public notification-page fallback. Cancelling native share ends the action. BFCache restoration refreshes both feed snapshots and followed routes. Account changes cancel outstanding work, disconnect the old socket and reload the page.

## Initialization and transit data

1. Start the HTTP server, memory monitor, GTFS load, and MongoDB connection. Readiness is separate from the listening socket.
2. After MongoDB connects, enable memory persistence and seed `admin` only if absent. A reset requires explicit `ALLOW_DB_RESET=true` in DEV and is forbidden in PROD.
3. Await static GTFS loading, populate transit caches, and release parsing memory before starting live pollers. Downloads/CSV parsing stream with bounded attempts and deadlines to limit startup memory.
4. Poll PRT vehicle positions and TripShot live status every 15 seconds, and PRT trip updates every 30 seconds. Each source has one shared server poller; requests cannot overlap. Repeated failures back off to five minutes and respect longer provider `Retry-After` instructions. Stale data affects health; a repeated measurement retains its GPS timestamp.
5. Poll PRT service alerts once a minute and broadcast changed snapshots. Initialize the last-known reported bus conditions and refresh transit caches every 24 hours.

PRT static GTFS supplies routes, stops, trip directions, schedules, and exact trip shape IDs. GTFS-RT supplies vehicles, arrivals, and alerts. TrueTime supplements route colors and detours; missing its optional key does not disable public GTFS feeds. CMU uses public TripShot live status and route metadata/geometry with static CSV support; it does **not** require the obsolete `TRIPSHOT_API_KEY` settings from early project drafts. Route IDs prefixed `CMU-` select that adapter. Stop UUIDs select CMU prediction data.

PRT publishes names in capitals with its own abbreviations. `common/transit-names.ts` makes them readable once, while the schedule loads, so every view and the search index share one spelling. Each trip's headsign becomes its destination. A stop lists up to three destinations that its trips go on to, most frequent first, without the trips that end there. A prediction looks up its trip's destination and direction when it is read, because the schedule can load after the first live feed. A direction of a route is named by the destination that most of its trips show, or by two when the second has at least a third as many trips.

[`cancelled-trips.service.ts`](../server/services/cancelled-trips.service.ts) matches PRT “OS” notices to a single trip in the timetable for the service day. It shares `common/notice-shorthand.ts` with the browser. A trip past midnight can belong to the evening before. The browser compares actual Pittsburgh calendar dates, infers the nearest year for a month/day notice and uses a 4 AM service-day boundary. This keeps overnight notices in the right group across short months, leap days and daylight saving changes.

The server caches timetable matches until the alerts or schedule change. At each prediction read, `trip-updates.service.ts` checks the timestamps and feed health of both vehicle assignments and GPS fixes. Only recent evidence of service can override a matched cancellation. The map can continue displaying an older location. In the browser, `upcomingDepartures` keeps a cancelled trip out of next-bus suggestions and the stop card disables selection.

#### Recovering a watched departure

`boarding-index.ts` retains three integers per boardable call from the existing GTFS stream. The index excludes final stops and restricted pickups. The [GTFS schedule reference](https://gtfs.org/documentation/schedule/reference/) defines the time origin as local noon minus twelve hours, including daylight-saving transitions. `watched-visit.service.ts` resolves a public visit against the route, platform, trip, active service calendar and stop sequence. A renumbered call is accepted only if that trip has a single boarding at the platform on that service day. An ambiguous loop remains unresolved. The service can rebuild the answer after a restart using only the visit and latest feeds.

The [GTFS Realtime reference](https://gtfs.org/documentation/realtime/reference/) distinguishes a cancelled trip from a deletion and a skipped stop. The trip feed keeps this distinction even when there are no stop times. A deletion or skipped stop cannot revoke an independent notice cancelling the run. Fresh observations for the same run can contradict a cancellation. An explicit GTFS-RT cancellation takes precedence over older vehicle reports. Without its own timestamp the first receipt sets the cutoff until the withdrawal leaves the snapshot. Only unreported, boardable timetable calls become schedule hints. They stay outside the predictions array.

The map checks the watch on its normal 30-second stop refresh. A changed alert snapshot on the existing socket triggers an extra check for active watches. The controller coalesces overlapping requests, discards responses invalidated by navigation or suspension, and refreshes on return. An explicitly watched docked stop keeps the same timer. Closing the card or returning to all arrivals ends that watch. Persistent page-level live regions announce cancellations and returns to service immediately. Changes to a proposed option appear visually at once and are spoken politely after a second arrival check. A phone clock more than five seconds out of sync uses a server-relative estimate for the watch.

`departure-alternative.ts` compares raw ETAs to a current GPS or planned walk plus a two-minute boarding margin. Directions use the route ETA and honor a longer selected margin. The resolver requires a matching destination and any known direction. Delayed, newly revised and unassigned visits can appear as cautions. A missing location produces conditional advice. Changes to the watch or walking selection require a tap and a second check against the current snapshot. Walking coordinates remain on the client for these comparisons.

[`route-geometry.ts`](../server/services/route-geometry.ts) combines the trips of a direction while the schedule loads. It drops published path points within 1 meter of the line; on December 25, 2026 that kept 112,991 of 480,992. It also merges the trips' stop lists, most frequent first, into one in travel order. A stop that only another trip serves follows the stop before it on that trip.

Static route and map readers share a cold build. The previous snapshot stays available while a refresh runs. A successful rebuild or route-color correction publishes a new object. Static cache clears detach pending builds, and a detour-only clear leaves the static map intact. The startup and daily refresh paths warm two derived representations: the compact map data and the search index. Both are keyed by snapshot identity in weak maps, so old data can be reclaimed when outstanding requests finish. A failed warm-up is retried on demand.

- [Bulk delivery](../server/controllers/bulk-response.ts) serializes each form of the public response once, computes a content validator and shares one asynchronous gzip operation. The map asks for the [compact form](../common/compact-transit.ts). Clients can revalidate the static map on reload. This cache excludes positions, arrivals, account data and reports.
- [Transit search](../server/search/transit-index.ts) prepares PRT and CMU labels and stop memberships once per snapshot. An exact-ID lookup precedes other matches. Three-character fragments narrow the candidate list, then all query tokens are verified in original feed order. Short queries scan normalized labels up to the existing result limit. HTTP search and Socket.IO autocomplete share the same index. There is no per-query cache.

GTFS service dates use Pittsburgh's timezone and handle schedule times extending after midnight. Date/time route filtering represents scheduled availability, not replay or future vehicle simulation. Keep arrival prediction data separate from marker-motion estimates.

Static and realtime trip IDs can diverge across feed versions. `getTripDirection` and `getTripShapeId` accept an expected route ID; the vehicle endpoint supplies the live route and omits metadata when the static `tripRoute` mapping disagrees. Never infer compatibility from shape names or attach another route's direction to a live bus.

`vehicle-snapshot.ts` reconciles each successful fleet snapshot by vehicle ID. Older or unknown-time updates cannot replace a known accepted fix. Equal-timestamp copies retain coordinates and heading while admitting safety information such as a stopped status or zero speed. Invalid coordinates are excluded and future times beyond five seconds do not poison later acceptance. Missing vehicles leave the server snapshot; failed fetches retain the previous snapshot. CMU also validates reported speed/bearing and deduplicates repeated vehicle statuses and active rides.

Vehicle responses include their source's `feed.healthy`, `feed.lastFetched`, and `feed.consecutiveFailures` alongside the original array payload, with `Cache-Control: no-store`. The five-second foreground browser loop consumes this metadata with the vehicles, removing the extra health-request delay. Hidden pages suspend polling; each source still sees one server poller regardless of connected browser count.

The [vehicle response](../server/controllers/vehicle-response.ts) reuses JSON bytes and the Express validator for readers of the same published route array. Both providers replace their arrays on every successful poll. The controller reads health, last fetch time and failure count on every request, including when a poll fails or a sample ages out. PRT also checks the completed static trip revision before reusing direction and shape information. TripShot projections retain the requested public route ID, including aliases. Empty lookups do not create persistent route entries. Responses use weak keys so the next poll can release obsolete data.

PRT's vehicle feed names no stop, so the response adds one from the trip updates: the earliest estimate of the bus's trip that is not in the past. A shuttle's next stop is the first one it is still awaited at. The stop list and the bus card use these fields.

API handlers run before the static-file fallback, avoiding a filesystem lookup per vehicle poll. HTTPS enforcement and request parsing still precede the handlers. [`client-files.ts`](../server/client-files.ts) lets browsers keep built scripts and styles for a year, because a change renames them. Pages are checked on every visit.

## Browser state and live movement

`MapStateManager` stores filters, measured vehicles, GPS, and an optional planned origin. `URLSyncManager` serializes public route/date/time/system/direction filters and keeps an optional selected stop ID in `#/map?...`. `RouteRenderer` owns selected-stop graphics. Passive URL normalization preserves a shared stop; deliberate filter navigation clears it. Copy-view links contain only filters, while Copy-stop links contain only the public stop ID. `MapNavigationCoordinator` gives each navigation ownership of its requests; cancelled or older responses cannot replace a newer view. Directions temporarily own map graphics, then restore current filters on exit.

`SharedStopNavigation` resolves an ID with `GET /search`, accepts only a matching stop with a valid name and finite coordinates, and supplies safe optional arrays. Generation and session-token checks reject older responses. Cancellation aborts transport; the deadline also bounds a stalled response body. Errors expose an explicit retry callback. Startup and history restoration preserve stop IDs through URL normalization and the sign-in handoff.

The map page asks for its configuration, the transit data, the session and the rider's account at the same time, so a slow connection waits once. Before any of them answers, it applies the address to the filters and connects search, the filters and Explore, because riders use them while the map loads. The first drawing, and the one for the first GPS fix, clear the map and close every card. A route or stop chosen meanwhile opens after them, or after two seconds if a request hangs. Both use `MapNavigationCoordinator.refresh`, which redraws the map alone; `commit`, `clear` and `restore` also replace drafts in the controls. Place search and walking directions load their Google libraries on first use. `FilterController` loads bulk routes/patterns/stops and registers geometry with `VehicleTracker`. Without a chosen route it draws the routes that stop near the starting point, and all routes only when none does. Per-route fallbacks fill caches when bulk data is unavailable. `PredictionController` owns stop-card arrivals; `DirectionsController` owns walking navigation and cancellable Google Routes requests. `GeolocationController` owns exactly one watch, distinguishes permission denial from timeout/unavailability, and ignores late callbacks after retry/teardown. A planned point never counts as measured GPS.

`DirectionsController` refreshes selected departures during an active walk, retaining provider visit identities rather than substituting the next bus. `utils/walking-departures.ts` reconciles fresh rows, computes boarding margins only when the caller permits them, and builds validated public Apple/Google walking URLs. Arrival checks expire after 90 seconds; walking estimates lose their current status after 180 seconds or a failed reroute. Hidden/offline pages pause arrival certainty and foreground recovery fetches again. Scheduled, cancelled, last-known or missing visits never supply an unsupported live connection margin.

`components/walking-summary.ts` renders progressive walking details: the chosen departures with their check time and refresh, a manual step reader, optional boarding buffer and external maps, plus a direct arrival-board handoff outside collapsed details. The card sits where the other cards do. `DirectionsController.showWalk` fits the whole walk into the free part of the map when it starts and when the rider taps the location button; other updates leave the map alone. `map.ts` preserves focused action, disclosure state, scroll and manual step position across summary refreshes; changed step signatures reset the reader to step 1. The UI keeps full steps as its default and never interprets a button press as measured arrival. Physical map-app handoff and walking-route accuracy require device checks.


The movement pipeline is:

```text
Provider GPS + source timestamp
  → immutable measured vehicle state
  → trip-shape/heading/continuity matching
  → observed speed and route-progress estimate
  → time/stop/distance confidence limits
  → one existing marker's display position
  → smooth correction when a newer GPS measurement arrives
```

The pure `vehicle-motion.ts` estimator has no Google Maps or timer dependency. It rejects duplicate/out-of-order observations as new motion evidence, quarantines an impossible jump until a second physically consistent report confirms relocation, resets on trip changes, and favors exact shape identity. Geometry compiles lazily; distance-along-path lookup avoids scanning the full route every frame. Repeated identical stop metadata leaves motion untouched; changed stops reuse compiled shapes and velocity history while replanning smoothly from the displayed point. Replacement shapes re-match the measured fix and reconcile from the displayed point, preserving source time. Correction and prediction update a single marker; raw positions remain available for report proximity and timestamps.

The model estimates unique source-report cadence rather than assuming every HTTP poll is a new GPS observation. A delayed measurement can still support motion. Generic mapped stops slow passage; a feed-announced next stop creates an approach, six-second dwell, and departure phase when movement evidence supports it. Explicit `STOPPED_AT` or zero-speed evidence holds position. Missing/ambiguous geometry, invalid time, detours, terminals, and off-route fixes constrain extrapolation. A provider outage freezes the displayed point until a distinct source report arrives, avoiding a jump back to the old raw fix.

Without an exact shape ID, heading, spatial distance and recent travel identify locally plausible route variants. A unique candidate can support motion. When several variants share a corridor, the estimator compares their forward positions every five meters, requiring agreement within three meters and 35 degrees; `commonEnd` caps prediction at the last shared point. Repeated visits to the same leg of a loop still require distinguishing history. This calculation runs for new observations, with at most 3 km of look-ahead, rather than on animation frames.

| Motion safeguard | Current behavior |
| --- | --- |
| Start from delayed data | At most 120 seconds old when received; older data can be shown but does not start a forecast. |
| First-report forecast | Requires a compatible exact shape or a locally supported route path, fix within 15 meters, heading within 35°, and reported speed above 0.7 through 25 m/s; starts at 85% of reported speed, capped at 20 m/s. Shared-variant forecasts require at least 15 meters of common path. Otherwise wait for source-to-source progress evidence. |
| Adaptive continuation | Starts with a 60-second cadence; the first observed interval replaces that prior, and later intervals use a 0.6 previous / 0.4 new weighted average, bounded to 10–60 seconds. Motion spans the expected next unique update, normally 30–90 seconds after receipt, then decays over 20–45 seconds. |
| Absolute limits | No extrapolation beyond 180 seconds of source age or 3 km of route progress; earlier confidence/stop/terminal limits still apply. |
| Freshness | Fresh through 30 seconds, aging through 90 seconds, stale afterward. Stale classification alone does not disable a still-supported estimate. |
| Corrections | Slide the same marker, usually for 600–4,000 ms and bounded to 3 km; use the shared shape when matched. Small forward-motion overshoots can converge more slowly without reversing along a cruise segment. Larger corrections retain an explicit correcting state. |
| Duplicate polls | Never renew source age, velocity evidence, or the forecast deadline. |
| GPS jitter | Repeated confirmed-stop fixes within 12 meters retain a stable resting point. Source travel pace constrains speed; slow traffic uses recent samples and positive slow-speed evidence to avoid alternating movement and freezes. |

`VehicleTracker` owns polling, retention, source-health handling, accessible marker labels, and a shared animation loop. It does not create a second marker for predictions. Visible moving markers animate; hidden pages, reduced-motion mode, stationary vehicles, and exhausted estimates avoid unnecessary animation. Delayed markers have a 15-minute retention bound measured from the source timestamp, or first observation when the timestamp is unknown. Healthy authoritative removal clears the marker and its card. The UI keeps technical tracking information behind an explicit disclosure.

Never refresh measurement age from receipt time, use a predicted coordinate to authorize a report, or infer missing protobuf speed/status/bearing as zero. Optional feed fields are decoded only when present and valid; unknown observation time is an empty string. The estimator's confidence is an internal heuristic, not a calibrated probability or a promise of location accuracy.

### Prediction approach and evaluation

The selected approach combines route matching, recent measured travel pace, reported speed, stop-aware phases, bounded extrapolation, and smooth reconciliation. It runs in the browser and requires no model service or online server training. A learned predictor would need representative historical trajectories with independently measured current-position ground truth and held-out routes/times; the available delayed GPS samples cannot establish that it predicts better. Local training remains a possible later experiment once that dataset exists.

The [GTFS Realtime best practices](https://gtfs.org/documentation/realtime/realtime-best-practices/) recommend frequently refreshed feeds and vehicle observations no older than 90 seconds. [GTFS VehiclePosition definitions](https://gtfs.org/documentation/realtime/reference/#message-vehicleposition) distinguish the observation timestamp from feed creation time. These support separate transport health and per-bus GPS age; they do not establish per-second GPS availability from PRT or CMU.

Run deterministic trajectory replay against the previous release with:

```text
node tools/vehicle-motion-replay.mjs --baseline 17a0421
```

The fixtures cover delayed reports, noisy slow traffic, isolated bad fixes, stops/restarts, turns and feed gaps. They compare position error, unwanted reverse travel and long frozen periods using known synthetic trajectories. Results measure behavior on those scenarios; they are not field-measured location accuracy. Unit tests additionally cover lifecycle, duplicate/out-of-order updates, outage handling and background restoration.

## Accounts, persistence, and events

Access follows the data. Public transit data, alerts and rider updates need no session: `/transit/*`, `/config`, `/search`, `/routes/search`, `GET /notifications/alerts` and `GET /notifications/notifications`. Saved routes, report submission, `/users/:username`, `/account/*` and Socket.IO require one. Public routes ignore the `Authorization` header, so a stale token cannot block them. On a public page an ended session continues as a guest; account actions check the session when the rider reaches them.

JWTs carry immutable `userId` and `tokenVersion`; server authorization reloads the active account. Password changes and deactivation invalidate old sessions. Passwords use bcrypt and are obfuscated in responses. Login and password-backed terms acceptance share an IP failure limit. Socket sessions authenticate on connect and inbound events, expire on time, and lose account rooms when privileges change.

Status, privilege and username changes share a process-local queue. The active administrator count covers all accounts, so each check and write must finish before another can remove an administrator. Status changes read the previous value inside that queue. Only a real transition triggers session revocation on deactivation and the corresponding status notice. Email delivery runs outside the queue. Registration still runs in parallel and MongoDB enforces username uniqueness. Multiple server processes would need shared coordination for administrator changes.

My places uses the `scottygo:rider-shortcuts:v2:` browser-storage namespace keyed by the JWT's immutable `userId`. Reading that claim chooses a local namespace; it does not authorize a server request. Earlier username-scoped prototype keys are neither read nor migrated, preventing a later account from inheriting a former username's places. With no session, My places uses the persistent `guest` key. At sign-in `moveGuestShortcutsToAccount` merges it into the account: account entries come first and win duplicates, guest recents come first, and only what did not fit stays in the guest key. Opaque or malformed sessions receive separate memory-only stores. Payload validation strips unknown fields, deduplicates entries and enforces limits of 20 stops, 8 places, 8 views and 8 recent selections. Filter presets omit credentials, GPS and schedule dates/times. Storage failures fall back to memory, and a cross-tab account change closes an open shortcut dialog. Removal returns a one-use undo closure bound to the originating account. Restore merges that record into the current collection, preserves unrelated edits and rejects a replaced record or full collection. These shortcuts are separate from MongoDB route subscriptions. The active planned origin also uses an immutable-account namespace (`scottygo:planned-location:v2:`); a guest's lasts for the page only, and legacy global location records are ignored. Map tabs reload when another tab changes accounts, clearing the previous account's private marker and dialogs.

| MongoDB model | Purpose and retention |
| --- | --- |
| `User` | Account identity, hashed password, terms, status, role, onboarding and session version. |
| `TransitCache` | Routes/stops/patterns/detours with unique keys and expiry TTL. |
| `SubscriptionSet` | One atomic bounded list per user; uniqueness and maximum ten routes enforced in the same update. |
| `Subscription` | Legacy individual records retained for migration/recovery. |
| `BusReport` | Submitted conditions and coordinates; indexed by bus/time. No automatic TTL currently. |
| `Notification` | Changed-condition events; 30-minute expiry and explicit recent-time filtering. |
| `MemorySample` | Runtime and startup-phase diagnostics; seven-day TTL. |

Existing individual subscriptions migrate lazily to a user's `SubscriptionSet`. Once present, the set is authoritative. Do not concurrently run an old writer against the same database. Rolling back to code predating this migration requires reconciling sets back into legacy records, including deletions; reverting application code alone does not revert persisted data.

Reports validate enums, numeric coordinates, nonempty answers, and comment length. Normal report submission requires a bus within half a mile; administrators have a server-side distance exemption. The frontend additionally blocks submission without usable GPS or sufficiently recent bus data. Moderation uses configured Gemini or a keyword fallback. Only changed condition fields publish a notification; identical answers still persist as reports without another event. Subscriptions persist in MongoDB. `utils/muted-routes.ts` stores popup preferences under a user-ID-scoped browser key: enabled, indefinitely muted, or paused until a bounded deadline. It reuses the session identity parser, retains a per-account memory fallback when storage is blocked, and never imports the legacy ownerless mute list. Invalid tokens receive temporary per-token state. A subscriber-owned expiry timer and storage/foreground listeners update cards and socket room membership without polling. The live client tracks all saved routes separately from active rooms, cancels stale loads across sessions, and refreshes the authoritative subscription list after mutations and history restoration. Saved-route Undo keeps one session-bound snapshot, restores via the existing server endpoint, then restores the original preference; errors retain recovery and duplicate responses require server confirmation.

[NotificationModel](../server/models/notification.model.ts) validates the draft and records its server arrival time before comment moderation. The account ID and random `submissionId` determine the report key. Overlapping submissions share one write. An exact retry can complete pending work with the original moderation outcome. Editing an answer or opening a new draft starts a new submission. Unkeyed clients create a new record on each attempt.

[ReportDelivery](../server/models/report-delivery.ts) serializes changes per route and canonical vehicle ID within one Node process. A report with condition answers carries a pending marker in its initial insert. The first comparison after a restart or cache eviction loads the latest completed answer to each question from MongoDB. An older observation cannot overwrite a newer one. Only changed answers generate public messages, and flagged comments stay private.

The public notice uses the report ID as its insert-only key. After comparison and any required insert, the worker clears the pending marker. The app checks up to 50 pending records on startup and every 30 seconds. Notices retain their original timestamp and expire after 30 minutes. This works on standalone MongoDB. Socket.IO broadcasts newly inserted notices to active members of the route room. Live delivery can still be interrupted after persistence, so the recent feed remains the source for missed events. Horizontal scaling would also require coordinating writers across processes.

[RiderCatchUp](../client/scripts/components/rider-catch-up.ts) remembers room membership, the interruption time and up to 500 seen keys in page memory. A lost transport allows a 60-second heartbeat overlap bounded by each route’s join time. After a visible reconnect the client reconciles subscriptions, then reads the public 30-minute history once, at most once per 10 seconds, with one retry. Current membership, mute settings and account-scoped read receipts decide which updates qualify. A failed second attempt waits for the next resume. The Alerts page refreshes its own inbox instead. Session changes cancel requests and clear the stack.

Resuming a muted or paused route opens a short gap between the local preference change and the socket joining its room. The client records the new opt-in time and asks Socket.IO to acknowledge the join. After acknowledgement, or after eight seconds without a reply, the existing history check covers this gap. A disconnected socket defers that check until reconnection, even if HTTP still works. The check excludes earlier reports, already delivered messages and routes muted again. An ordinary first load does not request this extra history.

On a restored page or socket reconnect, the client rejoins active rooms in parallel. The history check waits for those replies or their shared eight-second timeout. The opt-in time survives a page suspension that occurs before a join reply.

Alert rendering preserves agency text as text nodes and creates only validated HTTP(S) links. Known cause/effect/severity metadata is retained without guessing urgency. Alert snapshots, local search, disclosures, focus, and partial failures are independently managed. Popup queues are bounded/deduplicated and pause while read, focused, or hidden. Page/BFCache lifecycle handlers clean up requests, timers, and sockets.

## Run locally

Use **Node.js `^24.19.0`**, npm `>=10.8.0`, MongoDB, and `unzip` on PATH. The deployment branch is Windows-safe; the historical main branch may contain filenames Windows cannot check out.

```powershell
git clone --branch codex/render-atlas-setup https://github.com/Naihe0/s26-fse-scottygo.git
cd s26-fse-scottygo
npm ci
Copy-Item .env.template .env
```

Configure `.env` privately. The application concatenates `DB_URL` and the selected database suffix exactly:

```dotenv
ENV=LOCAL
STAGE=DEV
ALLOW_DB_RESET=false
BIND_ADDRESS=127.0.0.1
LOCAL_HOST=http://localhost
PORT=8080
DB_URL=mongodb://127.0.0.1:27017
DEV_DB=/ScottyGoLocal
PROD_DB=/ScottyGoLocal
```

Add a private `JWT_KEY`, `INITIAL_ADMIN_PASSWORD`, and a Google Maps key. Never commit `.env` or credentials. Optional keys are described below. With MongoDB running, `npm run build` then `npm start` serves [localhost:8080](http://localhost:8080); `npm run watch` rebuilds/restarts on source changes.

### Windows background helper

```powershell
npm run local:start
npm run local:status
npm run local:stop
```

`tools/local.ps1` runs the app and MongoDB in hidden processes bound to loopback, reuses its own running instances, verifies identities before stopping, and preserves data. It requires installed npm dependencies, Git for Windows, and a portable MongoDB at `%LOCALAPPDATA%\ScottyGo\mongodb-*\bin\mongod.exe`. It prefers portable Node 24 under `%LOCALAPPDATA%\ScottyGo\node-v24*-win-x64`, falling back to PATH. The helper does not install runtimes.

Local persistent data is under `%LOCALAPPDATA%\ScottyGo\data\s26-fse-scottygo`; logs are under `%LOCALAPPDATA%\ScottyGo\logs\s26-fse-scottygo`. PID state is in ignored `tmp/local-runtime.json`. The helper sets local database/binding variables for its children and adds Git's `unzip` to their PATH. It builds only if the server build is absent; after editing source, **stop → build → start** explicitly. A separate test shell must add `unzip` itself if testing real GTFS downloads.

An initial DEV database can use the legacy `admin` password fallback; set a private initial password before use. Existing accounts are never reset by changing `INITIAL_ADMIN_PASSWORD`. Local MongoDB and the hosted Atlas database are separate.

## Render and Atlas

The personal service is [scottygo-ningrui](https://dashboard.render.com/web/srv-dan0p6jm8hqs739kant0), connected to `Naihe0/s26-fse-scottygo`, branch `codex/render-atlas-setup`. The original project service uses its own deployment/database.

| Render setting                    | Value                                   |
| --------------------------------- | --------------------------------------- |
| Runtime / root                    | Node, repository root                   |
| Build                             | `npm ci --include=dev && npm run build` |
| Start                             | `npm start`                             |
| Health path                       | `/transit/health`                       |
| Current deployment region / class | Virginia / Free                         |

Development dependencies are needed to build Parcel. Runtime uses a 320 MB heap cap and exposed GC for the small instance. Keep `assets/` available and `unzip` installed. On stale-install failures, clear Render's build cache before redeploying.

Create an Atlas database user with `readWrite` on `ScottyGoPROD` only. Allow the outbound IP ranges shown by this Render service in Atlas Network Access; use the dashboard's current ranges. Keep the database password and service secrets in Render environment settings.

| Environment variable | Purpose |
| --- | --- |
| `ENV=RENDER`, `STAGE=PROD` | Hosted mode and production protection. |
| `RENDER_HOST` | `https://scottygo-ningrui.onrender.com` for this deployment. |
| `DB_URL` | `mongodb+srv://<db-user>:<encoded-password>@<atlas-host>` without database path/query. |
| `PROD_DB` | `/ScottyGoPROD?retryWrites=true&w=majority`. |
| `JWT_KEY` | Private random signing key, at least 32 characters in PROD. |
| `INITIAL_ADMIN_PASSWORD` | Private bootstrap password, at least 12 characters in PROD. Seeds only an absent `admin`. |
| `JWT_EXP` | Production token lifetime; this deployment uses `7d`. Code default is `365d`; DEV uses nonexpiring tokens. |
| `GOOGLE_MAPS_KEY` | Browser key restricted to approved service/local origins with Maps JavaScript, Places, and Routes enabled. It is intentionally delivered to the authenticated browser, so origin/API restrictions matter. |
| `TRUETIME_KEY` | Optional PRT colors/detours integration. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional moderation provider/configuration. |
| `BREVO_API_KEY`, `EMAIL_USER`, `EMAIL_FROM_NAME` | Optional account-status email and sender. `EMAIL_APP_PASSWORD` is unused. |

Render provides `PORT`; leave `BIND_ADDRESS` unset there. Encode reserved characters in an Atlas password before constructing its URI. PROD rejects missing/placeholder JWT and bootstrap secrets, and never permits database reset.

## Verification and release

Jest uses a test-only `parse5` override within `jest-environment-jsdom`. Node 24 can load this ESM parser from the existing jsdom adapter. The pin falls outside the version range declared by the adapter. Remove it once the upstream test environment resolves a patched parser on its own. Recheck with a clean `npm ci`, full `npm audit`, type checking and all DOM and database tests.

For the rider flows in [FEATURES.md](FEATURES.md#use-cases-and-acceptance-flows), build the accepted revision, start disposable loopback MongoDB, then run `node tools/rider-rehearsal/round.mjs flow-01-before --with-db --desktop`. Set `PLAYWRIGHT_MODULE` to an installed Playwright package if it is outside the project's dependencies. Full rounds require `--with-db`; individual scripts remain available for quick diagnostics. Database suites run serially and hold `tmp/rider-rehearsal-db.lock` to prevent overlapping rehearsal processes. Run no separate integration/REST command while that gate is active.

The gate exercises UC01–19 primary actions in phone WebKit and desktop Chrome, including registration, report submission and profile writes against isolated fixtures, plus real MongoDB integration tests. `flows.mjs` maps every documented alternate ID to exact named assertions; structured evidence records those assertions and their files, rather than treating a suite's aggregate count as proof of all substeps. UC20 separates native host logic tests from the operator's read-only production dashboard interactions. Physical iPhone launch, OS permission/share sheets, walking GPS and process handoffs remain explicitly `not-exercised`. Review the listed assertion boundaries and device checks when accepting a release.

Per-run `results.json`, individual browser/control results, logs and bundle hashes are saved under ignored `private/rider-rehearsals/`. The gate fails for missing main actions, undocumented evidence gaps or failed assertions. A successful automated result is labeled `automated-gate-passed-device-pending`. Use `--published` to walk deployed static assets with the same isolated service data; separately verify the actual deployed feed and application interactions.

```text
npm run lint
npm run typecheck
npm run build
npm run test:unit
npm run test:integration
npm run test:rest
npm run check:paths
```

`npm run prepush:check` runs lint, type checks, production build, and unit checks without rewriting files. Unit tests need no database. Integration/REST suites use **disposable loopback MongoDB only**: default `mongodb://127.0.0.1:27019/scottygo_test`. An override must name `scottygo_test` or `scottygo_test_*`, with no remote hosts or credentials. Tests clear collections, unset external email/AI credentials, and run DB suites sequentially. Never run concurrent commands against the same test database.

`npm run test:rest:e2e:transitAPI` explicitly opts into real provider downloads and requires `unzip`, disposable MongoDB, and working upstream services. Use focused deterministic tests for estimator time, out-of-order reports, route branches, stops, correction continuity, one-marker ownership, request cancellation, and progressive disclosure. Browser acceptance should cover desktop and phone layouts, actual map focus/selection, keyboard controls, permission recovery, details expansion, and alert links. Keep synthetic bus/location/report scenarios on a local test origin and database.

After pushing application changes, verify Render's deployed commit and Live status, then separately check readiness:

- `/transit/health` is HTTP 200 for liveness. Require `overall: true`, `gtfs.ready: true`, and fresh feed timestamps before calling transit ready. GTFS/caches can need several minutes after a cold start.
- Verify `/auth`, `/`, `/account`, `/subscriptions`, `/notifications`, and their referenced JS/CSS assets; sign in and inspect map configuration without logging tokens/keys.
- Check PRT/CMU route catalogs, geometry, live vehicles, arrival/alert sources, and a current persisted memory sample.
- Review the deployed browser at desktop and phone width. Do not submit production reports or alter user subscriptions merely for a smoke test.
- Stop temporary local app/test database processes after verification and reset browser viewport overrides.

Record the current release's commits and acceptance in [FEATURES.md](FEATURES.md), and verify deployed identity in Render. Keep older release history in Git. If replacing screenshots, capture the implemented UI and avoid credentials, personal location, or fabricated production reports.

## iOS app

Search scopes and route-explorer tabs reuse the current client data. Nearby boarding compares arrival timestamps with the existing estimated walk. The stop card uses the nullable prediction result to distinguish an unavailable request from confirmed empty service. It keeps the last successful rows, pauses countdowns on a failed refresh and coalesces retry, reconnection and foreground refreshes. Closing the card removes its listeners. Public map/stop sharing uses the system share sheet when available and otherwise reuses the clipboard/manual-copy flow.

Saved-stop nicknames and read marks use the existing account-scoped browser stores. The header remembers only a sanitized map hash per account, or for a guest, in tab session storage. The iOS shell tracks its own WebKit content-process lifecycle: a discarded page reloads once on return, while repeated termination within a minute brings up manual retry.

`ios/mobile/` contains the Expo project. The same React Native component runs in Expo Go on a phone and as a standalone app. Its iOS WebView opens ScottyGo over HTTPS and uses the website's existing map, account and transit APIs. Mobile development dependencies are installed separately from the web server. Keep signing files and server credentials outside the mobile package.

The host draws edge to edge. `App.tsx` keeps only the landscape side insets native (`SafeAreaView edges={['left', 'right']}`). Every page sets `viewport-fit=cover`, so the web header pads for `env(safe-area-inset-top)` and the section bar for the bottom inset. `hostChrome.ts` holds the native header and canvas colors and the status-bar style. `tests/host-chrome.test.mjs` checks those values against `shared.css` and the pages. The loading screen uses the header color. The error screen keeps a native safe area and dark status text.

For Windows preview, use the launcher in the [README](../README.md#preview-on-an-iphone-from-windows). The computer can use Ethernet if the phone can reach it over the local network. If the phone cannot connect, check that Expo uses the physical network adapter and that local network access is enabled for Expo Go. The current iPhone client requires the same Expo account in the CLI and Expo Go. [Expo device setup](https://docs.expo.dev/get-started/start-developing/)

For automated builds, the iOS workflow installs dependencies from the lockfile, generates the Xcode project on a macOS runner, and builds and launches a simulator app. Its artifact is for the iOS Simulator. On a Mac, run `npm ci` and `npx expo run:ios` from `ios/mobile` to generate and launch the native project locally.

For a separately installed build on a registered iPhone, open a terminal in `ios/mobile`, run `npx eas-cli@latest device:create` to register the device and `npx eas-cli@latest build --platform ios --profile preview`. The first cloud build prompts for the Expo project and Apple signing team. A TestFlight build uses the `production` profile and App Store Connect. Both distribution paths need an active Apple Developer Program membership. The device preview in Expo Go uses a free Expo account. [Expo iOS distribution](https://docs.expo.dev/build/internal-distribution/)

## Device departure alerts

See [UC10-A9](FEATURES.md#uc10--wait-for-a-departure) for the rider flow and [the device API](API.md#device-departure-alerts) for fields and status codes. The delivery paths share the same decision logic.

| Layer | Responsibility |
| --- | --- |
| `client/scripts/components/ride-alerts.ts` | Opens a phone sheet from map settings, a focused PRT visit or a single walking selection. Walk minutes are editable. Switching foreground trips requires a separate decision to replace an enabled device alert. |
| `client/scripts/utils/ride-channel.ts` | Checks installation, permissions and native availability. The browser requests permission from a button gesture. The browser's device capability stays in local storage. Guest and signed-in traffic use the same per-installation authorization. |
| `client/pages/scottygo.webmanifest`, `client/ride-worker.js` | The Home Screen app has a stable origin and scope. The push-only worker always displays a visible notification and routes taps to a validated stop or settings. It leaves network and map caching to the browser. Express serves the worker and notification icon at stable root paths, so deployments must include these source assets. |
| `ios/mobile/ridePush.ts`, `pushPolicy.ts` | The standalone host accepts bounded requests on the trusted map origin. After opt-in it generates a random device key and stores it in the device-only iOS Keychain using `expo-secure-store`. It obtains an iOS token through `expo-notifications`. Both credentials travel directly to the fixed HTTPS API. The page receives a request ID and public status. After a WebView reset, the app can still read and clear existing alerts without requesting notification permission. Taps work on cold and warm launches. Expo Go offers the browser handoff. |
| `server/controllers/ride-alerts.ts` | Validates a scoped capability, origin, JSON size, target and visit. Limits a network to 180 reads and 30 writes per minute and each test target to one request per minute per process. The app trusts one ingress proxy on Render. The controller cross-checks the edge address against the forwarding chain and groups IPv6 addresses by /64. |
| `server/services/ride-watch.ts` | Resolves the selected visit from fresh PRT predictions. Reuses `watched-visit.service.ts` and `common/departure-alternative.ts` for cancellation evidence and visit matching. Push suggestions also require recent vehicle evidence and exclude a second call by the cancelled run. Two distinct fresh observations are required for a reinstatement alert. |
| `server/services/ride-alerts.ts` | Persists jobs and leases in MongoDB, claims work, retries transient errors and records provider acceptance. A send stays uncertain until the provider responds. After a lost acknowledgement or process restart the worker rechecks the trip, so it can send a correction even when the prior cancellation receipt is missing. No new upstream transit calls are made per device. |
| `server/services/ride-delivery.ts` | Validates provider hosts, paths and subscription keys, encrypts credentials at rest, sends encrypted Web Push with VAPID or signed HTTP/2 alerts directly to APNs. |

### Deployment and lifecycle

Use a continuously running Render web instance with access to MongoDB and the transit feeds. The existing Starter instance is suitable. A sleeping process cannot monitor trips. The queue runs after live services start. On a two-second timer, the process reads up to 48 due IDs by index and processes at most six at once. A watch is normally rechecked after 15 seconds. PRT's update cadence also affects latency. A new instance waits for its first trip snapshot before taking watches. The 45-second lease and a final ownership check prevent an old worker from overwriting a replacement. On SIGTERM the process stops claiming jobs and drains pending acknowledgments. A crash between provider acceptance and the database write can still redeliver. Stable per-visit topics collapse queued duplicates.

`rideAlerts` holds at most 128 device watches and 24 separate test slots. Compound unique indexes enforce the limits across instances and prevent multiple simultaneous watches for one target. The stored device ID is a digest. Only the visit, timing preferences, delivery metadata and encrypted target are needed. The service enforces expiry during reads and dispatch as well as through a TTL index. Watches expire five minutes after the latest ETA, bounded to two hours from enrollment. Explicit opt-out deletes both jobs. Completed tests drop the encrypted target immediately. Temporary delivery failures back off to one minute, respecting a longer provider retry interval. Watches retry within their remaining lifetime. Tests stop after four attempts. Provider revocation or a permanent failure removes the target. A browser receiving late advice checks its walk deadline before displaying it.

The first startup creates a VAPID key pair in `ridePushConfig`. The service encrypts that material and push targets using authenticated encryption with a key derived from `RIDE_STORAGE_KEY` or the deployment's existing `JWT_KEY`. Keep the storage secret stable, private and consistent across instances. If rotating JWTs on a deployment using the fallback, set the dedicated storage secret to the previous derivation input before changing `JWT_KEY`. A lost storage key requires retiring the unreadable push records, provisioning a fresh VAPID pair and re-enrolling clients. Never include private signing material in web or mobile bundles.

For the free path, follow [WebKit's Home Screen Web Push requirements](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). iOS 16.4 or later supports a Home Screen web app with notification permission. A regular browser tab and Expo Go show the install path. Self-tests are clearly labeled, device-specific and delayed by 15 seconds.

To preserve room for other networks, new subscriptions are also limited to 24 watches and eight test slots per client network. A job stores a keyed digest of the network for this quota until it expires. There is no raw IP address in the job. Reinstatement checks compare the GTFS-RT header timestamps when available, so repeatedly downloading the same source data cannot establish a second observation.

### Native signing and verification

With an Apple signing team, enable Push Notifications for `com.naihe0.scottygo`, regenerate the provisioning profile, and use the internal `preview` build above. On the server only, configure `APNS_TEAM_ID`, `APNS_KEY_ID` and `APNS_PRIVATE_KEY` from the Apple .p8 signing key. Multiline PEM and escaped newlines are supported. Distribution builds use production APNs. A development-signed test deployment can select `APNS_ENVIRONMENT=sandbox` with a matching entitlement. Keep sandbox tokens separate from distribution tokens. With the credentials unset, the API reports native delivery as unavailable. See [Expo's push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/) and [Apple's APNs request reference](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns).

Run `npx jest --runInBand ride-` against a disposable loopback test database. Run `npm test` in `ios/mobile` for host routing, permission and application lifecycle tests. The macOS workflow verifies the entitlement, launches the simulator, checks the hosted screen and injects a sample through `simctl push`. These checks leave physical lock-screen visibility, Focus and actual APNs delivery to an enrolled device. For the Web Push end-to-end check, use the self-test on a real installation and close the app before delivery. Check the phone, tap back to settings and remove the alert. Keep synthetic cancellations confined to controlled data and isolated subscriptions.

APNs alerts that include an alternative carry the time the estimate was made. A queued notification may arrive after that bus has passed. The notification tap opens the current board. The server discards a timed-out HTTP/2 connection before the next attempt.

## Single-instance load testing

Run the load test from the repository root with a disposable MongoDB listening on loopback.

```sh
npm run --silent test:load -- --port 27019 --users 500,650,800,1000,1200,1500,500 --warmup 20 --seconds 60 --repeat 2
npm run --silent test:load -- --port 27019 --users 500 --warmup 30 --seconds 60 --repeat 60
npm run --silent test:load -- --port 27019 --users 1000,1500,2000,1000 --warmup 20 --seconds 60 --repeat 2 --bulk gzip
```

The npm script compiles the server. The [driver](../tools/load/run.mjs) starts a [separate process](../tools/load/server.mjs) with a 320 MiB old-space limit. It uses a random `scottygo_test_c1_*` database on 127.0.0.1, removes that database on normal shutdown, and binds the app to an ephemeral loopback port. The child skips dotenv, uses temporary test sessions and replaces provider inputs with deterministic data. The app still runs its HTTP controllers, search, serialization, authentication, database writes, room delivery and memory monitor. No public URL or production credentials are needed.

- `--profile mixed` (default) models three simultaneous vehicle queries per active rider every 5 s, one arrivals query every 30 s, one search per minute and one load of the compact map data every 10 minutes. One fifth of riders read both alert feeds each minute. One quarter have an authenticated socket in the same room and send one report each per 10 minutes in aggregate. The same answer is sent twice before it changes.
- `single` tracks one route with the other mixed traffic unchanged. `warm` omits full map loads. `no-search` omits only search requests. `tracking` only polls the three routes. `idle` opens an authenticated socket for every user and keeps it connected without HTTP traffic.
- For profiles with map loads, `--bulk identity` (default) keeps the original uncompressed workload. `--bulk gzip` checks each response against a compressed sample decoded before measurement. `--bulk revalidate` simulates repeat visits with a current validator, requiring 304 and no response body. `bulkRawBytes` is the uncompressed size and `bulkBytes` is the received body size for one map request. Initial loads and repeat visits should be interpreted separately.
- Read one JSON object per measured window. Times are in milliseconds. `http` and `endpoints` include scheduling delay. `response` starts at dispatch. `driverDelay` measures scheduler lateness. The driver uses a shared HTTP pool and fixed request rates. Timeouts (5 s), invalid responses and attempts beyond the 512 in-flight cap count as failures. Compare accepted reports with database writes, and `uniquePushes` with `expectedPushes`. CPU percentages use one logical core as 100%. `peakMiB` samples RSS every 100 ms and `highWaterMiB` spans the child's lifetime.

Treat the result as local workload capacity. The driver excludes initial login, browser rendering, external network latency, live downloads, AI moderation and synchronized cold starts. Each level warms up before taking measurements. Use repeated windows to check variance and recovery.

## Diagnostics and constraints

Map badges use [one contrast calculation](../client/scripts/utils/route-badge.ts) for search, stop and route cards, minimized chips, operating days and walking directions. It preserves valid opaque route colours and chooses black or white text using [relative luminance](https://www.w3.org/TR/WCAG22/#dfn-relative-luminance). The card's resize observer also checks whether a two-line stop name needs an expansion control.

[Location feedback](../client/scripts/components/location-feedback.ts) puts a passive failure in the map header and opens help on demand. The map keeps the retry action separate from recentering. Selecting another stop cancels a pending request to recenter or expand the error. [The recovery walkthrough](../tools/rider-rehearsal/location-recovery.mjs) opens a shared stop in a separate tab, simulates denial and recovery, and checks the hit targets at two text sizes.

In the Windows WebKit rehearsal only, [the simulated location clock](../tools/rider-rehearsal/webkit-gps.mjs) converts microsecond fixture timestamps to milliseconds while preserving their age. The shipped app rejects invalid, stale and future GPS fixes for walking estimates. Check GPS permission and freshness on a physical iPhone separately.

The [API monitor](../server/services/api-performance.service.ts) records elapsed time from Express middleware entry to response finish, including body parsing. It excludes page loads, static files, health probes, memory diagnostics and Socket.IO. Each process writes one private `ApiWindow` log line per active five-minute window. An idle window writes nothing. Shutdown discards an incomplete window. There is no public metrics endpoint or database write.

Only 11 fixed API groups are possible. Each records completed responses (including 4xx and 5xx), the completed 5xx subset and early disconnects separately. A disconnect does not contribute a latency sample. Durations fall into non-overlapping buckets with inclusive upper bounds in `edgesMs` and one overflow bucket. `p95UpperMs` is an upper bound capped by the rounded maximum, or null without a completed response. Combine bucket counts across processes before computing a percentile. Never average the reported bounds. No path, parameters, account, IP, coordinates, payload or rider identifiers enter these summaries.

For a capacity review, start with a week and at least 1,000 completed requests. Investigate an API group when more than 5% of completed requests exceed one second in each of three consecutive active windows with at least 200 completions per window. Check failures and interruptions separately. These are investigation guidelines, not alerts or a live rider count.

The memory monitor samples every five seconds, tracks RSS/heap/external memory and startup phases, warns at 420 MB RSS, and flags critical at 460 MB. `/transit/memory/dashboard` provides a graph, peak/critical drilldowns, reload, and CSV export. Samples persist for seven days. Examine startup phases and sustained slope rather than treating a single RSS peak as a leak. These diagnostic endpoints are currently public.

| Symptom | Check |
| --- | --- |
| Windows clone fails on invalid filenames | Clone the Windows-safe deployment branch above. Do not weaken Git path protection. |
| Routes absent immediately after deployment | Read GTFS readiness, feed health/timestamps, and startup logs; wait for initialization. |
| Server cannot connect to Atlas | Database user/role, URI encoding, database suffix, and Render outbound allowlist. |
| Map or walking route fails | Authorized Maps origin and enabled APIs; browser error feedback; network timeout. |
| iPhone location unavailable despite site Allow | Device Location Services, browser-level access, actual error type, then Try again. |
| `unzip ENOENT` | Add Git for Windows' `usr\bin` to the process PATH; this is not an empty feed. |
| UI still shows old code locally | Rebuild, restart the correct process, and refresh; use `npm run clean:build` if generated artifacts are stale. |
| Prediction stops | Inspect report age, stop/status/speed evidence, shape ambiguity, limits, and source health. Do not force arbitrary movement to hide an outage. |

The web and iOS clients require network access and show live updates while open. A single Render process holds feed state in memory. The notification window is short, bus reports currently lack an automatic retention policy, and vehicle observation cadence depends on the provider. Any future horizontal scaling must coordinate Socket.IO rooms, caches, rate limits, and subscription/report writers. Browser authentication currently stores bearer tokens in local storage, making safe text rendering and avoidance of script injection especially important.
