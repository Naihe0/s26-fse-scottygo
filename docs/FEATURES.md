# ScottyGo features and current screens

ScottyGo combines Pittsburgh Regional Transit (PRT) buses and CMU shuttles in one map. The current personal deployment is [scottygo-ningrui.onrender.com](https://scottygo-ningrui.onrender.com/). This guide describes the implemented app; [ARCHITECTURE.md](ARCHITECTURE.md) covers development and operations, and [API.md](API.md) describes its interfaces.

## On the phone

| See the next bus | Compare nearby stops | Read a departure |
| --- | --- | --- |
| ![Beside Explore, a chip names the next bus the rider can still walk to: 61B to Braddock in 6 minutes, about 3 minutes away.](wireframes/current/map-mobile.jpg) | ![Each nearby stop lists its next three buses with where they go. One that leaves before the walk ends is marked.](wireframes/current/near-me-phone.png) | ![Stop 7117 shows where each bus goes, when it leaves and whether the walk fits.](wireframes/current/stop-walk-phone.png) |
| UC08-A4 | UC08 | UC10 and UC10-A6 |

| Start from an empty search | Catch up after reconnecting | Retry a report |
| --- | --- | --- |
| ![An empty search offers the starting point, then recent stops and routes.](wireframes/current/search-suggestions-phone.png) | ![One summary links to unread reports without covering the search box.](wireframes/current/missed-updates-phone.png) | ![A missing confirmation leaves the report available to edit or retry.](wireframes/current/report-retry-phone.png) |
| UC07-A4 | UC17-A4 | UC18 |

| See when a route leaves | Follow the line | Read alerts for your routes |
| --- | --- | --- |
| ![The card of route 61C lists its next departures toward Downtown and McKeesport from the nearest stops, each with the walk.](wireframes/current/route-card-phone.jpg) | ![The stops of 61C toward McKeesport in travel order. The nearest one is marked, and a bus stands just before the stop it reaches next.](wireframes/current/route-explorer-mobile.jpg) | ![Short alert rows with the rider's own routes first: two 61C trips that do not run today, by direction and time.](wireframes/current/alerts-mobile.jpg) |
| UC05-A5 | UC09 | UC16-A7 |

The first screenshot and the last three were taken with the real map and PRT data, except that the arrivals on the route card are controlled. The stop list was taken with a live bus, and the alerts are those of the evening of December 24, 2026. The others come from the phone rehearsal, which uses controlled transit data and leaves out map tiles to make the same situations repeatable.

## Use cases and acceptance flows

These flows start from baseline **e06755c** and are updated with each accepted iteration below. Each main flow has an ID ending in **-M**; alternate and error flows use **-A1**, **-A2**, and so on. Keep these IDs when extending a flow. Bold text matches a visible control or its accessible name. A route, bus or platform number is sample data: substitute an available record and record its ID in the evidence.

Unless stated otherwise, the actor is a rider who may be signed out. UC15 and UC17–UC19 need a signed-in, active account that has accepted the terms; see [Who needs an account](#who-needs-an-account). Start map journeys from **Map** with the tour closed. For every step, check the stated result before continuing. For every cancellation, verify that no pending response reopens the dismissed interface. Use disposable accounts and isolated data for registration, account changes, subscriptions and reports.

### Evidence and execution rules

| Method | What it establishes |
| --- | --- |
| Hosted | Actual deployed pages and available provider data. Record deployment revision, time, route/stop/bus IDs, actions and observed outcomes. An empty live feed establishes the empty path only. |
| Browser fixture | Actual built pages and controllers, exercised in phone-sized WebKit and desktop Chrome with controlled GPS, Maps, feeds, sessions and network replies. Record which dependencies were simulated. |
| Deterministic | A named test and its passing assertions establish the specific alternate conditions they exercise. A passing suite alone does not establish every substep in a branch. |
| Database | Isolated loopback MongoDB workflows establish persistence, authorization and concurrent writes for disposable accounts. They do not submit test reports to production riders. |
| Native logic | iOS host navigation and recovery policy tests establish their decisions for supplied inputs. |
| Physical iPhone | Safari/Chrome permission prompts, real GPS/walking, software keyboard, VoiceOver, rotation with browser bars, native launch, OS links/share sheet and background recovery require a device. These remain **pending until a device result is recorded**. A phone-sized WebKit pass does not mark them complete. |

Before each iteration, rehearse all main flows on the preceding accepted release and run the mapped alternate checks. Record per-flow pass, fail, unavailable test condition or device pending; retain the exact assertions and observations. After implementing a round, repeat affected flows and the cumulative phone/desktop walkthrough before release. The sections below prescribe checks; they are not a claim that this new iteration has already passed them. Test implementations live in tests/client.tests, tests/server.tests, ios/mobile/tests and tools/rider-rehearsal.

### Who needs an account

Transit data is public, so reading it needs no account. An account holds what other riders rely on, or what should follow the rider to another device.

| Access | Features | Why |
| --- | --- | --- |
| No account needed | Map, live buses, arrivals, search, Explore, walking directions, service alerts, reading rider reports, shared links and the map tour | Agency data and published rider updates; nothing in them belongs to a person. |
| Account required | Saved routes and their live report pop-ups (UC15, UC17), bus-condition reports (UC18), Account and administrator tools (UC19) | Saved routes are stored on the server for every device the rider signs in on. A report needs an accountable author. Account settings are the account. |
| Kept in this browser | My places (UC13), the Alerts Reading list and read marks (UC16) | One copy per account and one for guests. At sign-in the guest copy moves into the account, and anything over a limit stays in the guest copy. Another account on the same browser never sees it. |

Signed out, **Subscribe**, **Report** and **Saved routes** explain what the account adds and offer **Sign in**, which returns to the same map view or section. Only an account requires accepting the Terms of Service; a rider who declines them keeps using ScottyGO without one (UC02-A3). A guest's chosen trip origin lasts for the page only, because it may be a home address. Popup mute and pause choices belong to an account in this browser (UC15-A2). The map tour is offered once per browser and once per account; an answer in either place covers the other.

### Flow index

| ID | Actor and goal | Entry |
| --- | --- | --- |
| UC01 | New rider creates an account | Sign in → Create an account |
| UC02 | Rider signs in or out | Sign in / section bar or navigation menu |
| UC03 | Rider learns map symbols and controls | Map key / first-visit offer |
| UC04 | Rider chooses a trip origin | Location control / empty search field |
| UC05 | Rider changes map scope and appearance | Map filter buttons / Map appearance |
| UC06 | Rider chooses an overlapping map object | Map tap |
| UC07 | Rider searches for a route or platform | Search routes or stops |
| UC08 | Rider compares boarding locations | Next-bus chip / Near me → Nearby stops |
| UC09 | Rider explores a route and transfers | Explore → Stops and buses |
| UC10 | Waiting rider compares departures | Selected stop card |
| UC11 | Rider locates and follows a bus | Bus marker / route Buses tab |
| UC12 | Rider walks to a selected stop | Directions |
| UC13 | Rider keeps and reopens personal shortcuts | My places |
| UC14 | Rider shares or resumes a public map view | Share map view / Share stop |
| UC15 | Rider follows route updates | Saved routes / route card |
| UC16 | Rider reads relevant notices | Alerts → Transit updates |
| UC17 | Rider receives a foreground live report | An open signed-in page |
| UC18 | Rider reports bus conditions | Bus card → Report |
| UC19 | Rider maintains their account; administrator manages access | Account / Manage Accounts |
| UC20 | Rider opens the iOS wrapper; operator checks service health | Native app; separate dashboard flow |

### UC01 — Create an account

**Actor and preconditions.** A signed-out rider has a unique username, eligible CMU email and password. Use a disposable identity in a fixture or isolated database when completing registration.

**UC01-M**

1. Open Sign in and tap **Create an account**. The registration form shows Username, Email, Password and Confirm Password.
2. Enter valid values and wait for validation hints. Enter the same password twice and check **Agree to Terms of Service**. **Register** becomes enabled only when every required field and agreement is valid.
3. Tap **Register**. **Review your account** shows the submitted username and campus email, without displaying the password.
4. Tap **Confirm** once. Successful creation, agreement and login show **Registered successfully. Redirecting...**, then open the map or the public map target carried through sign-in.

**Alternate flows.**

- **UC01-A1 — Correct fields.** Enter a short/reserved username, non-CMU email, invalid password or mismatched confirmation. Observe the field error and disabled Register; correct it and wait for validation. **Use @andrew.cmu.edu** completes a bare email name. **Continue with …** focuses the first incomplete field. **Show/Hide** changes password visibility; leaving the page or hiding it masks revealed fields.
- **UC01-A2 — Read or revise without creating.** Tap **Terms of Service**, then **Back to registration**. The draft remains and reading alone does not check agreement. From the review dialog choose **Edit details** to return to the populated form. **Back to Login** leaves registration without submitting it.
- **UC01-A3 — Recover a failed submission.** Submit an existing username or simulate a failed validation/registration request. Read the inline error and retry after correction. If creation succeeds but agreement/login fails, follow the displayed error and use Login with the created account; the pending-agreement flow is UC02-A3. Do not assume a partial failure rolled back account creation.

**Finish/cancel.** Success creates an agreed account and authenticated session. Previewing terms or cancelling review creates nothing. **Test method.** Browser fixture for the complete form and review; auth-validation and register unit checks for validation; register integration for creation/duplicates/agreement persistence. Hosted preview may stop before Confirm. Physical keyboard/autofill is pending device evidence.

### UC02 — Sign in, resume and sign out

**Actor and preconditions.** A registered rider knows their credentials. The normal account is Active and agreed.

**UC02-M**

1. Open Sign in, enter **Username** and **Password**, then tap **Login**. Observe successful login and map loading.
2. Use the **ScottyGo sections** bar (a bottom tab bar on a phone, header links on a wide screen) or **Open navigation menu** to open **Saved routes**, **Alerts** or **Account**, then **Map**; verify the destination title, the marked current section, and the return to the rider's map state. Tapping the current section returns to its top without reloading.
3. Open the menu and choose **Log out**. The local session is cleared and Sign in appears. **Continue without an account** returns to the map, and the section bar shows **Sign in** in place of Account (UC02-A5).

**Alternate flows.**

- **UC02-A1 — Resume a public target.** Open a valid public route/stop link while signed out; the map opens it without an account. Tap **Sign in**, complete Login, then verify the same target opens. Only the sanitized public map state is carried through the handoff.
- **UC02-A2 — Invalid or blocked login.** Submit empty fields, wrong credentials, an Inactive account or enough controlled failed attempts to trigger throttling. The error remains on Sign in, no session is granted, and the form becomes usable again. Inactive-account guidance directs the rider to an administrator.
- **UC02-A3 — Pending agreement.** Log in with an account that has not agreed. The terms dialog offers **Accept** and **Decline**. Accept saves agreement and obtains a fresh session; Decline → **OK** leaves the account unavailable and opens the map without an account. These actions belong to pending agreement, not the read-only registration terms preview.
- **UC02-A4 — Session changes.** Expire/revoke the token or change accounts. Protected requests must reject the old session. Re-login restores permitted access; account-scoped shortcuts and read states must belong to the newly signed-in account. Popup preferences are scoped to the signed-in account in this browser, as described in UC15-A2. An open Saved routes page clears its previous account list and Undo before asking the rider to reload. On the map, an ended session shows **Your session ended. Sign in again to use saved routes and reports.** and the page continues as a guest.
- **UC02-A5 — Use ScottyGo as a guest.** Signed out, open the map, a stop and Alerts; each works without an account. Tap a route's **Subscribe** or a bus's **Report**: a dialog explains what the account adds, with **Sign in** and **Not now**, and Not now leaves the map unchanged. Open **Saved routes**: it explains saved routes and offers **Sign in** and **Create an account**. Opening `/account` signed out goes to Sign in. After Login each returns to where it started. On Sign in, **Continue without an account** returns to the map view that was open. Places and Reading list copies saved as a guest appear in the account after sign-in.

**Finish/cancel.** Logout ends local access; abandoning Login leaves the rider signed out. **Test method.** Browser fixture login/navigation/logout and link handoff; auth-map-handoff, loginlogout and auth-rate-limit tests; app-header, route-card, vehicle-tracker, subscriptions and map-auth-return tests for guests; isolated database for login/revocation, account-switch checks for local data.

### UC03 — Learn the map

**Actor and preconditions.** A rider has a ready map. The tour is offered once per browser and once per account; an answer in either place covers the other.

**Weak-network check.** Block external font requests. Search, filters, Explore and location must each keep their own icon. At 320, 390 and 393 CSS pixels, open a stop and a bus. Before scrolling, check the names and touch targets for Directions, Save, Share, Report, Alerts and Follow. Saving and restoring a stop keeps the bookmark filled. Close and Minimize have separate touch areas.

**UC03-M**

1. Open **Filters and map options**, then **Map key**. **Reading the map** identifies Reported bus, Estimated movement, Delayed location, Bus stop, Your location, Planning location and Routes & detours.
2. Tap **Take the map tour**. The guide highlights an available control and names its action.
3. Use **Next** until the final step, then **Finish**. The guide closes and focus returns to its opener.

**Alternate flows.**

- **UC03-A1 — Skip and replay.** On a first visit, **New here? Take a quick tour.** waits above the bottom controls while the map stays usable. Choose **Start tour**, or decline with × (**No tour, thanks**). Opening a route, stop or bus also answers the offer. After a shared stop link, the offer waits until the stop's card is put away. During the tour, choose **End tour** or Escape. The tour closes; reopen it from Map key. Any of these answers is recorded in this browser, and for the account when signed in.
- **UC03-A2 — Explore nonlinearly.** Select a **Jump to topic** entry, use **Back**, and resize/rotate. The correct control is highlighted, the card stays within the viewport and focused controls remain usable. Escape folds Map key; a second Escape or an outside tap closes the menu.

**Finish/cancel.** Ending the guide leaves the map available and changes no map selection. **Test method.** Browser fixture/Hosted replay; map-guide-flow, map-key and feedback tests. VoiceOver, touch rotation and real browser-bar movement require device evidence.

### UC04 — Choose where the trip starts

**Actor and preconditions.** A rider has the map open. GPS permission and a planned starting point are separate states.

**UC04-M**

1. Tap the map's location control and allow geolocation when prompted. A blue location marker appears when a fix arrives.
2. Pan away, then tap the location control again. The map recenters and zooms to the current position.
3. Focus the empty **Search routes or stops** field. Its first row names the current **Starting point**; tap it (**Change**) to open the picker. **Current Location** reports **Using GPS** when GPS is available; choose it to use GPS as the planning origin.

**Alternate flows.**

- **UC04-A1 — GPS fails or recovers.** Open a shared stop with location denied. Check the **GPS blocked** button in the header and use the stop, search and arrival controls without dismissing anything. Open the button for settings help, then close it with × or Escape. Return from another tab with permission still denied and check that the details stay closed. Allow location in both browser and device settings, then choose **Try again** in location help. A valid fix removes the warning and restores GPS-dependent actions while the selected stop remains open. Use the recenter control to move to your location. Also check the distinct timeout, unavailable and unsupported states. Unsupported browsers offer a starting point without a retry button.
- **UC04-A2 — Plan elsewhere.** In Starting point choose **Set a different location**, search **Search for a location**, and choose a Places result. Alternatively choose **Use CMU campus** or **Use map center**. The planned marker, current-start label, Nearby and Directions use the chosen point. Map center uses the position at selection time.
- **UC04-A3 — Start at a saved platform or return to GPS.** With a saved stop, choose it under **Start at a saved stop**, then **Use stop**. Reopen Starting point to confirm it. Choose **Current Location** to return to GPS, retrying permission if needed. A chosen place never grants GPS report eligibility.

**Finish/cancel.** **Close starting points**, Escape or an outside tap dismisses the picker without choosing a new origin. **Test method.** Browser fixture allowed/denied/recovered positions and all origin choices; map-location-recovery, location-search-recovery and geolocation-controller tests. Actual iOS permission recovery and accuracy remain device checks.

### UC05 — Set map scope and appearance

**Actor and preconditions.** A rider has a loaded route catalog. Scope filters affect ScottyGo service objects; appearance controls affect the base map beneath them.

**UC05-M**

1. Open **Filters and map options** and choose **Route**. In **Choose a route**, type a route number/name, select its row, then **Show route**. The chosen route's line, stops and buses are shown according to enabled systems/directions.
2. From the same menu choose **System**, change the PRT/CMU switches and tap **Apply**. Choose **Direction**, change **Show Inbound/Show Outbound**, then Apply. Confirm the visible service matches the committed settings, that each row shows its committed value (for example **Route 61C**, **PRT and CMU shuttles**, **Inbound only**), and that the closed menu's button carries a dot while anything narrows the map.
3. Choose **Clear all filters**, which appears only while a filter or scheduled time narrows the map. The normal unfiltered map scope returns, the rows read **All routes**, **PRT only** and **Both directions**, the dot goes, and a short confirmation appears; a later route choice remains available.

**Alternate flows.**

- **UC05-A1 — Stage or cancel a route.** Search by published name, change **List order**, select a route and choose **Cancel** or close. The committed route stays unchanged. **All routes** → **Show all routes** applies the broad scope. An exact/unique search plus Enter, or a **Recent** route button, applies that choice directly. An ordinary delayed map refresh must preserve an open filter draft.
- **UC05-A2 — Read service context.** Select a route line, its overlap choice or the route in search to open route information. Read operating days, the first and last trip of each direction by where it goes, notices in plain words and detours when supplied. Test one-direction service and absent schedule data. Existing public links may restore date/time filters; the current toolbar has no date/time picker. Clear filters removes that restored restriction.
- **UC05-A3 — Change appearance immediately.** Open **Map appearance** from the same menu. Select **Streets** or **Satellite with street names**, then a named **Map overlay**. Both remain combined. On Streets, toggle **Stronger street labels**. Changes apply immediately; close and reload to verify persistence. **Focus on map** hides search/route tools; **Show map controls** restores them. **Reset appearance** restores Streets, no overlay and ordinary labels. Blocked storage shows the session-only message. Opening a secondary picker from a card/recovery action must reveal its controls.
- **UC05-A4 — Recover startup or missing geometry.** Delay or fail catalog/geometry loading. Observe a loading/unavailable notice without losing map controls. Retry or wait for the announced automatic recovery; the latest committed selection wins over older responses.
- **UC05-A5 — See when a route next leaves near you.** Search a route and choose it. Its card lists **Next departures near you**, one line per direction: where it goes, the next two departures from the nearest stop, that stop and the walk. The first departure the walk leaves time for stands out, and one that leaves sooner is dimmed. A delayed or merely scheduled one says so. A trip that PRT has cancelled does not count as a departure; the line adds when it was due, as in **5:21 PM not running today**. With a chosen start or the campus default, the heading names that place; the campus default claims no walk. The direction filter applies. Tap a line to open its stop. **No upcoming arrivals** means that the feed answered; **Times unavailable** means that it did not.

**Finish/cancel.** Filter Cancel discards a draft. Closing appearance retains its already-applied choices; appearance is browser-wide cosmetic state. **Test method.** Browser fixture scope, draft, appearance, departures and focus recovery; Hosted route/schedule checks; map-filter-controls, route-control-interactions, route-card, route-departures, transit-startup-recovery, map-appearance/panel and provider tests.

### UC06 — Select the right object at a crowded intersection

**Actor and preconditions.** A rider is looking at an area with at least two selectable objects under one tap; use a controlled overlap when live traffic does not supply it.

**UC06-M**

1. Tap the overlapping location. **Choose on map** lists the eligible buses, stops and routes once each.
2. Identify the platform by its name and public stop number, or identify the bus/route by its supplied label, then select that row.
3. Verify the matching card/route opens and the chosen object is centered or highlighted as appropriate. Selecting a lone object opens it directly.

**Alternate flows.**

- **UC06-A1 — Narrow the choice.** Use **Buses**, **Stops** or **Routes** and **Find a map item** to narrow the list. **Zoom in here** closes choices and enlarges the tapped intersection.
- **UC06-A2 — Change zoom and scope.** Zoom out/in and change the selected route. Ordinary stop density adapts; shared platform records are deduplicated; the selected platform halo remains identifiable and hidden objects are not offered.
- **UC06-A3 — Dismiss.** Choose **Close map choices** or Escape. No new target is selected and focus returns to the available opener.

**Finish/cancel.** The selected target becomes the next journey's entry, or the unchanged map remains after dismissal. **Test method.** Browser fixture collisions and filtering; Hosted actual intersections when present; map-hit-test, map-selection/provider and route-renderer tests. Multi-touch and finger hit accuracy require a device.

### UC07 — Search for a route or stop

**Actor and preconditions.** A rider has the map page open, and the search service answers.

**UC07-M**

1. Type part of a name or number into **Search routes or stops**. Results show matching routes and platforms with highlighted text and distinguishing IDs. Platforms start with the nearest to the starting point and say where their buses go.
2. If results are mixed, choose **Routes** or **Stops**. Refine the text; the chosen scope remains active.
3. Select a result. The results close and its route or stop card opens. The chosen platform stays visible above its card, also when the arrivals load and the card grows.

**Alternate flows.**

- **UC07-A1 — Resolve similar results.** Search an exact public ID and confirm it precedes partial matches. For identical names, compare where the buses go, the stop number and, with a location, the walk before selecting.
  - Read the full platform name on the stop card. Names wrap to two lines. If the name is clipped, tap it or use **Show full stop name** to read it across the width of the card. With large text, swipe to the last arrival and back to the top. **Collapse**, **Minimize** and **Close** stay together above the expanded name. Minimize and reopen the card to confirm the name stays expanded, then choose **Collapse**.
  - Compare route IDs on light and dark backgrounds in search, arrivals, route cards, minimized route chips and walking directions.
- **UC07-A2 — Use the keyboard or clear.** Use arrow keys and Enter to open the active result. Escape dismisses results. **Clear search** removes the query and resets the result view; focusing an empty query opens suggestions (UC07-A4).
- **UC07-A3 — Handle delayed/empty searches.** Type rapidly with replies arriving out of order; only the newest query's results should be offered. A no-match message permits editing. On a failed lookup choose **Try again**; success replaces the error without reopening a dismissed search.
- **UC07-A4 — Start without typing.** Focus the empty search field. The first row names the starting point and opens its picker (UC04). Below it are up to three saved stops, nearest first, then recent routes and stops, five in all. With nothing saved or recent, the five nearest stops appear instead. Choose one by tap, or with the arrow keys and Enter; its card opens. A saved or recent stop is looked up again in the current transit data. If nearby stops cannot load, the starting point stays and typing works as usual.
- **UC07-A5 — Search while the map loads.** On a slow connection, type as soon as the search field appears. The text and its results stay while the map, its data and GPS arrive. A route or stop chosen early opens once the map is drawn; a later choice, or Back, replaces it. The filters, **Explore** and the starting point answer early too. The route list says **Loading routes…** until the routes arrive.

**Finish/cancel.** Selecting opens one target; dismissal keeps the existing selection. **Test method.** Browser fixture mixed results, exact IDs and selection; Hosted search; transit-search tests for suggestions, cancellation, response order and failure; map-focus tests for the visible platform. Server tests compare the index with a full scan, order matches by distance and check HTTP search and autocomplete across static-data refreshes. Map delivery tests verify gzip, revalidation and changed route colors.

### UC08 — Compare nearby boarding platforms

**Actor and preconditions.** A rider has GPS, a chosen origin or the campus fallback. Nearby walking times are approximate distance-based estimates.

**UC08-M**

1. Open **Explore → Near me**, or tap the next-bus chip, to open **Nearby stops**. Confirm the stated search origin and platform list.
2. Compare each platform's approximate walk and compass direction, public number and next three departures. Each departure shows its route, where it goes and the minutes left. One that leaves before the walk ends reads **May miss it** or **Walk takes longer**, and the first one within reach is always among the three. A trip that PRT has cancelled reads **Not running today** next to the time it had. **Also** lists the platform's other routes. A platform without arrivals says which way its buses go.
3. Select the desired stop card. Nearby closes, and the platform's arrival card opens with the platform visible above it.

**Alternate flows.**

- **UC08-A1 — Change the search.** Expand **Search settings**, choose **5 min**, **10 min** or **15 min**, and select all routes or the active route. **Search this area** uses the map center; **Use my starting point** restores the original origin. **Filter nearby stops** matches street, public number or serving route. Verify the summary reflects active settings.
- **UC08-A2 — Compare more and save.** The five nearest platforms come first. **Show 5 more stops** adds the next five with their arrivals; **Show all … stops** lists the rest, and arrivals are checked for the nearest fifteen. Set **Order stops → Soonest after walking** and **Connections → Two or more routes**. Verified reachable previews lead unchecked/unavailable entries. **Save/Saved** on each card works without opening it. At a shuttle stop, expand **… shuttle routes** to read their names.
- **UC08-A3 — Refresh or recover.** Choose **Refresh arrivals** and inspect its checked time. A valid empty result, unavailable predictions and a partially failed set remain distinct. A failed stop search offers **Try again**; failed previews do not erase usable platforms or appear as live zero-wait arrivals.
- **UC08-A4 — See the next bus on the idle map.** With nothing open, a chip beside **Explore** names the soonest bus within a ten-minute walk that the rider can still reach: its route, where it goes, the minutes left and the walk. It follows the PRT/CMU filter and the starting point, counts down, and checks again every minute, or sooner when the rider moves. A departure without a tracked bus reads **scheduled**, and a cancelled trip is passed over. Without GPS or a chosen start it reads **near campus** and claims no walk. Tap it to open Nearby stops; closing that returns to the chip. It gives way to an open card, a waiting chip or walking directions. It disappears when no bus is due within an hour or the last arrivals are over two minutes old.

**Finish/cancel.** **Close nearby stops** or Escape returns to the map without selecting a platform; close cancels unnecessary ongoing discovery work. **Test method.** Browser fixture at least eight stops, missed/reachable departures, extra batches, save and the chip; Hosted available nearby data; nearby-stops-panel, nearby-stop-actions and next-bus-chip tests.

### UC09 — Explore a route and its connections

**Actor and preconditions.** A rider has selected a route with known stops; the vehicle list may legitimately be empty.

**UC09-M**

1. Open **Explore → Stops and buses**, or **Stops and buses** on the route card. Verify the route title. Each direction has a tab named by where its buses go, such as **Stops to McKeesport**; a loop has one **Stops** tab.
2. Read the stops along the line, in the order the bus reaches them. The one nearest to the starting point is marked **Nearest to you**, or to the chosen place, and is in view when the list opens. A bus stands just before the stop it reaches next, with the minutes until then. Select a stop. The explorer closes and that stop opens on the map.
3. Reopen it, choose **Buses**, and select a listed bus. Its marker centers and bus card opens. Reopen and choose **Show full route** to fit the currently visible route geometry.

**Alternate flows.**

- **UC09-A1 — Find an interchange.** Use **Search route stops** with a stop number/street or connecting route. The search stays available while scrolling; **Clear stop search** restores all stops in the selected direction. The nearest mark uses the same matched stops and names the actual starting point. Compare **Transfer to …** labels; a number at the end counts further routes, which the stop's **More actions** name. Search results show no buses, because matches are not neighbors on the line.
- **UC09-A2 — Locate a specific vehicle.** In Buses use **Find bus or reported stop**, **Order buses → Closest to start/Newest GPS first**, **Recent GPS only** and **Bus direction**. **Reset bus list** restores the whole eligible list. Recent GPS filters the list without deleting delayed markers from the map.
- **UC09-A3 — Empty or unavailable data.** Open a route/direction with no vehicles or stops, then simulate stop-load failure. The appropriate empty/error state appears; **Retry loading stops** retries. A healthy empty list offers **Refresh stops**. Close while loading or select another route; an old reply must not replace the current route.

**UC09-A4 — Keep a platform while exploring connections.** Start with a matched platform in the Stops list.

1. Open its **More actions** menu (⋯). Toggle **Save stop/Saved** and confirm the state in place; the query, expanded menu and list position remain available. **Share stop** uses the public platform link and the normal native/clipboard/manual-copy flow.
2. Choose a named connecting route. The explorer remains open on that route, searching for the same platform ID, with the originating platform shown as context. Check the selected direction; if the platform is absent, clear the search or choose the other direction's tab.
3. Tap **Back to …** to restore the previous route, direction, query and list position. The platform's menu reopens. Choosing another route outside this connection flow or closing the explorer clears this temporary return history.

**Finish/cancel.** Selecting a platform opens its map card. **Close route explorer** or Escape closes the sheet; an explicitly explored connecting route remains selected on the map. **Test method.** Browser fixture both tabs, connection/back, save/share and empty-refresh recovery; Hosted PRT/CMU when available; route-explorer, route-stop-actions, vehicle-stop and renderer tests for travel order, buses on the line, filtering, origin labels, focus, cancellation and missing data. Server tests merge the stop lists of a direction's trips.

### UC10 — Wait for a departure

**Actor and preconditions.** A rider selects a specific stop with a known ID. Use a populated prediction fixture to exercise comparisons.

**UC10-M**

1. Open the stop from the map, search or Nearby. Confirm its name/ID before reading arrivals.
2. Compare the route, destination and ETA on each departure; the bus and the walking margin sit below. Tap individual rows to select the visits to include in walking directions; selected state belongs to each visit.
3. Tap **Refresh arrival times**. Confirm the checked time and updated rows; existing selections survive when their visit identity remains present.

**Alternate flows.**

- **UC10-A1 — Narrow the board.** Expand **Arrivals**, choose **Route**, **Show departures → Next per line/Selected**, and **Time window → Next 15 min/Next 30 min/Next hour**. Toggle **Clock time (ET)**. Load more rows where offered, use **Clear selection**, and use **Show all departures** to reset a filtered empty view.
- **UC10-A2 — Distinguish repeated and changed visits.** Supply two visits by one bus, select one, then refresh. Only that visit is selected. An identifiable ETA shifting at least two minutes shows its earlier/later revision. An estimate more than a minute in the past reads **Estimate passed** rather than remaining Due.
- **UC10-A3 — Lose and regain the feed.** Start with warming data, a healthy empty response, or a failed/unavailable provider. Warming/failure must not say a healthy **No upcoming arrivals**; the healthy message also says where the stop's buses go when the schedule names it. If cached rows exist, keep them with absolute Pittsburgh times and unavailable feedback. **Retry arrivals** or a successful poll restores fresh countdowns and preserves valid selections.
- **UC10-A4 — Keep the stop handy.** Minimize and restore the card; its board state survives. **Save stop/Saved** toggles the personal shortcut; **Share stop** opens UC14. Close ends this stop's board.

**UC10-A5 — Watch one departure.** Start with one or more available arrival estimates.

1. Select exactly one arrival, then tap **Watch departure**. Confirm its route, bus when supplied, large countdown and Pittsburgh arrival clock. The focused view replaces the departure list within the same card.
2. Choose **On-screen reminder → 2 min before/5 min before**. The fresh, active, visible card announces once when that visit reaches the chosen window; arming inside that window can announce immediately. Choose **Off** to cancel the reminder.
3. Tap **Next departure** to explicitly watch the next later visit on the same route. The reminder choice remains, and Directions selections stay unchanged. The action is unavailable when no suitable later visit exists or data needs refreshing.
4. Refresh with the watched visit missing, then interrupt the feed. Preserve the last identity and clock with the relevant explanation; do not choose another bus automatically. Missing, paused, hidden or stale data cannot trigger a reminder. Minimize and return, then wait for refreshed arrivals before resuming.
5. Tap **Share departure**. Share the public departure summary, such as **61C to McKeesport**, and stop link, with an unavailable-data qualifier when needed. Cancel native sharing to end without copying; denied clipboard access offers manual copy.
6. Tap **All arrivals** or press Escape to end the watch and return to the comparison list. Closing the stop card ends its reminders.

**UC10-A6 — Compare the walk with arrival times.** Open a stop from GPS or a chosen start. Check the walking estimate beneath the stop name. The automatic campus fallback is never treated as your location.

1. Compare the upcoming trips. **Walk takes longer** means the estimate exceeds the remaining time by at least a minute. **May miss it** flags a smaller shortfall, when the rounded arrival and walk can look equal. **Tight walk** means zero to just under two minutes would remain. Otherwise the row shows approximate whole minutes to spare.
2. Open **Arrivals → Walk estimates** for the assumptions. The estimate uses straight-line distance and a 15-minute kilometre. Allow for crossings and slopes. Verify your route and destination before selecting a trip. The app leaves all choices to you.
3. Switch the start or restore the page. A selected start is labeled. GPS-based hints wait for a recent position. Scheduled, unassigned, cancelled, delayed, passed or significantly revised trips have no margin badge. A missing or stale provider timestamp, a failed refresh or a hidden page suppresses comparisons. Recovery preserves selected visits.

**UC10-A7 — Leave out a trip that does not run.** Supply an arrival that one of PRT's notices takes out of service (`notRunning` in the API).

1. Find it in the list. It reads **Not running today**, with the crossed-out Pittsburgh time it had instead of a countdown. It has no walking margin and cannot be selected. **Next per line** skips it.
2. Select a departure, or watch it, and let a notice cancel it. The selection ends. The watch reads **Not running today**, pauses its timed reminder and checks for an alternative. A shared summary identifies the cancellation. Walking directions keep the chosen departure on screen with the same words and no margin.
3. Replay a 20-minute-old bus position while the cancellation is active. The stop still says **Not running today**, even when the feed keeps returning that position.
4. Withdraw the notice or supply a recent vehicle report for the same trip. The next refresh lists it as an ordinary departure again.

**UC10-A8 — Catch the next bus after a cancellation.** Open a stop, select one PRT arrival and tap **Watch departure**. A 2- or 5-minute reminder is optional.

1. Minimize the card and keep the map visible. Send a service update cancelling the watched trip. The stop chip shows the line, cancellation and next available time or **See options**. A repeated update about the same visit should produce one announcement. Tap the chip to reopen the card.
2. Check the crossed-out time and the proposed bus. The app looks for the earliest reachable trip at this stop with the same route, destination and known direction. It can leave before the cancelled bus was due. A live suggestion leaves at least two minutes after the estimated walk. Without a current location or planned start, check the conditional advice for someone already at the stop. A timetable-only option has no live countdown or switch button.
3. Tap **Watch** with the new time. Verify the new countdown and the previous reminder setting. If the proposed bus is cancelled or the walk becomes too long before the tap, recheck the updated options. The watch stays on the original trip until the rider chooses a valid option.
4. Try a missing arrival, an outage and a return to the map. No disappearance alone should announce a cancellation. A matched notice can confirm a withdrawn trip even after it leaves the live list. Wait for fresh data before showing a new option. When service returns, verify **Listed again** and the updated clock.
5. Repeat with **Directions**, selecting one bus and hiding the walking details. The cancellation stays visible. **Take … instead** keeps the walking path and uses its ETA plus at least the selected boarding margin. With several selected trips the app checks each visit and leaves the choice with the rider.

**Finish.** **All arrivals** ends the foreground watch. Closing the stop, changing stops or leaving the map can also end it. On iPhone the app checks again on return. Lock-screen delivery has a separate opt-in in UC10-A9.

These iPhone layouts show simulated cancellations and walking origins.

| Stop minimized | Review the alternative | Already walking |
| --- | --- | --- |
| ![The minimized 61C chip flags a cancellation and shows the next time.](wireframes/current/wait-docked.png) | ![A verified replacement, walking margin and Watch button on a narrow phone.](wireframes/current/wait-narrow.png) | ![The walking card keeps the replacement action visible with details hidden.](wireframes/current/wait-walking.png) |

**Finish/cancel.** A selected departure can continue to Directions (UC12); closing the card ends the comparison and watch. **Test method.** Browser fixture healthy, empty, repeated-vehicle, revised and unavailable boards, plus watch/next/reminder/share actions; Hosted observed arrivals; prediction-requests, prediction-shortcuts, stop-boarding, arrival-identity, departure-watch, share-departure and cancelled-trips tests plus provider metadata checks. Native share-sheet presentation and iPhone background behavior remain physical-device checks.

**UC10-A9 — Receive changes while the phone is locked.** A rider can be signed out. This is a device setting for one PRT visit. On iPhone, use the Home Screen app on iOS 16.4 or later, or an independently signed app with native push enabled.

1. Open [alert setup](https://scottygo-ningrui.onrender.com/?alerts=lock) in Safari. Choose **Share → Add to Home Screen**. Keep **Open as Web App** enabled if offered. Launch the icon. In Expo Go, the setup sheet offers **Open in browser**. If the default browser is different, open the link in Safari.
2. Tap the sliders beside search, then **Lock screen alerts → Send test in 15s**. Allow notifications and lock the iPhone or switch apps. Expect a sample marked **Test notification**. Tap it to reopen settings. The test leaves the actual trip unchanged. A push service acceptance confirms handoff. Verify display on the phone separately.
3. At a stop, select one live PRT departure within the next two hours. Tap **Watch departure → Lock screen**. For a single selected walking departure, use **Options → Lock screen alerts**. Confirm walking minutes, enter **0** at the stop or clear the field to receive conditional advice. Choose a **2** or **5** minute buffer and tap **Enable for this trip**. Expect **Alerts on**, the stop and the end time. No background location is requested.
4. Lock the phone or leave the map. An explicit cancellation should produce one notification with the Pittsburgh time and stop. When another confirmed bus serves the same stop, line, direction and destination with enough time for the walk and buffer, check the proposed time. Otherwise review live arrivals. A missing row or feed outage alone stays silent. A return to service needs two distinct fresh observations before a correction.
5. Tap a change to open the affected stop. Compare current arrivals. Selecting a different foreground trip leaves the device alert on the previous trip. Tap **Lock screen → Replace current alert** to transfer it. The app never makes this decision on the rider’s behalf.
6. Open **Lock screen alerts** from map options to revisit the stop or **Turn off alerts on this device**. This cancels the device watch and any queued self-test. An alert already sent to the provider can still arrive. A watch ends five minutes after the latest known ETA or two hours from enrollment, whichever comes first.

**Recovery and acceptance.** With permission denied, check the instructions and allow notifications for ScottyGo in iPhone Settings. Check Lock Screen visibility, Focus and the network if an accepted test is missing. A stale, already cancelled or ambiguous trip must ask for refreshed arrivals. Exercise a real device with the app closed, briefly offline and opened by a notification tap. The automated phone and desktop runs simulate permission and subscription APIs. MongoDB integration tests cover competing workers, retry, expiry, revocation and opt-out.

| Safari installation | Choose a trip and margin | Manage a device alert |
| --- | --- | --- |
| ![Safari instructions for adding ScottyGo to the Home Screen.](wireframes/current/ride-install.png) | ![The lock screen sheet for a simulated 61C trip and walk.](wireframes/current/ride-setup.png) | ![The enabled device alert with end time, self-test and opt-out.](wireframes/current/ride-active.png) |

### UC11 — Find and follow a bus

**Actor and preconditions.** A rider has an eligible bus marker or a route-explorer bus row. Delayed data may remain visible.

**UC11-M**

1. Tap the bus. The map zooms to it, centers it in the part its card leaves free, and opens one bus card identified by vehicle and route.
2. Read where it goes, its GPS age/movement state and its **Next stop** with the minutes until then. PRT buses do not report a stop, so this one comes from the arrival estimates. Observe the same directional marker moving between accepted fixes; an estimate is identified as estimated.
3. Tap **Follow**. As its displayed position moves, the map keeps it in the middle of that free part. Tap the **Following** control to stop following.

**Alternate flows.**

- **UC11-A1 — Inspect context.** Expand **Details**. Read supplied route name, speed, measured GPS timestamp and straight-line distance to the reported position; switch **Bus speed unit**. Tap **Next stop** to open that stop, **View this route and its stops**, or **Alerts** to open that context. Missing provider fields stay unreported.
- **UC11-A2 — Pause and resume.** While following, drag the map. The control becomes **Resume**; tap it to resume. Minimizing/closing, selecting a different target, starting Directions or hiding the bus ends follow mode. Reopening a minimized bus brings it back into view.
- **UC11-A3 — Interpret uncertainty.** Replay stopped, delayed, stale, missing, duplicate and correcting fixes, detours, outage/recovery and background resume. Keep one marker per bus, reconcile corrections by the supported smooth movement, and expose estimated/delayed state. When prediction confidence/horizon is exhausted the marker waits for a newer fix rather than moving indefinitely. Reduced-motion preference reduces animation. Delayed reporting disables Report until fresh GPS returns.

**Finish/cancel.** Closing leaves the map and ends follow mode. **Test method.** Browser fixture follow/details, hosted live buses and supplied fields, and vehicle-motion-replay, vehicle-motion-tracker and vehicle-tracker tests with measured input/output traces. Vehicle response tests cover concurrent reads, feed expiry, failed polls, recovery, repeated GPS timestamps, disappearing buses and CMU route aliases. Physical ride accuracy, battery use and background timing remain device observations.

### UC12 — Walk to a platform

**Actor and preconditions.** A rider has an origin and selected stop. Walking routing must be available; selected departures are optional.

**UC12-M**

1. On the stop card optionally select departure rows, then tap **Directions**. A cancellable loading state appears and resolves to the walking path. The map shows the whole walk above the card and marks the stop. After moving the map, tap the location button to see the walk again.
2. Read the destination name/stop number, distance, walking duration and Pittsburgh arrival time. Open **Steps** to read provider-supplied steps and distances.
3. Compare each selected fresh departure, named by route and destination, with estimated walking arrival. It stands above the steps. Read its Pittsburgh check time; Refresh arrivals checks the chosen visits again. The panel reports a margin, tight connection or that the bus may leave first, accounting for any chosen boarding buffer.
4. Tap **Exit**. The walking path/panel closes and the previous map filters return.

**Alternate flows.**

- **UC12-A1 — Plan or simplify.** Choose a planned origin using UC04 before Directions. **Hide details** collapses the panel, and Show details restores it. If the provider supplies no steps, retain the usable summary/path without inventing instructions.
- **UC12-A2 — Cancel or retry.** Exit during loading; a late routing result must not reopen the path. Fail an initial request, read its feedback, and request Directions again when service returns. Rapid repeat taps must not create duplicate walks.
- **UC12-A3 — Continue walking.** Supply real-position updates along and away from the path. Deviation triggers bounded rerouting; a failed reroute preserves the existing path. A position within the arrival threshold produces arrival feedback and completes the walk. Repeated/background updates must not restore an exited journey.
- **UC12-A4 — Refresh chosen departures honestly.** Enter Directions from an unavailable arrival board. Its selected rows show **ET · last known**, without a live countdown or boarding margin. Tap **Refresh arrivals** and recover the same chosen visits when fresh data returns. A missing visit stays identifiable as no longer reported; another visit must not silently replace it. A previously healthy estimate that has passed becomes **Estimate passed**. Hidden/offline/stale arrival data pauses; returning refreshes before resuming. A failed or old walking-route estimate remains labelled **Last-known walking estimate** and cannot supply a fresh boarding margin.

**UC12-A5 — Read one walking step.**

1. Expand **Steps**; the full instruction list remains the initial view. Tap **One step at a time**.
2. Read the step number, instruction and supplied distance. Use **Next** and **Previous** manually; the first/last boundaries disable the corresponding control. The reader does not infer that GPS completed a step.
3. Refresh arrivals or change the boarding buffer. Keep the current step and open disclosures. If rerouting changes the supplied steps, restart at step 1 with route-updated feedback. **Show all steps** returns to the complete list.

**UC12-A6 — Allow time to board.** With a selected departure, open **Options → Boarding buffer**. Choose **No extra time**, **2 minutes** or **5 minutes**. Compare the updated spare-time/tight-connection label; the estimate must include that buffer. The selected value and open options survive arrival refreshes. Without a selected departure, no buffer control is shown. Scheduled departures retain their schedule label and estimate-based margin. Stale or missing arrivals and stale walking estimates hide boarding margins.

**UC12-A7 — Continue in a map app.** Open **Options → Apple Maps** or **Google Maps**. Verify the public HTTPS walking URL names the selected platform. A planned starting point is included explicitly and labelled in ScottyGo; a GPS-based trip lets the chosen map app obtain its own location. Invalid coordinates omit the link. Returning leaves the ScottyGo walk available. URL construction is covered in browser/controlled checks; physical iOS app launch, prompts and older-OS fallback belong to the pending UC20-A1 device handoff check.

**UC12-A8 — Switch from walking to waiting.** Tap **View arrivals**, including with walking details hidden. The walking panel/path closes and the same platform's current arrival board opens. The action means the rider chose to view arrivals; it does not claim GPS confirmed arrival. Exit during a pending request and switching accounts must prevent a late response reopening the old walk.

**Finish/cancel.** Arrival or Exit ends walking mode and restores the map. **Test method.** Browser fixture manual steps/buffer/refresh/missing recovery/arrival handoff plus walk details/exit; Hosted actual Maps walking response and route links; directions-controller, walking-directions.service, directions-restoration, walking-departures and walking-summary tests. Physical walking, GPS deviation and route suitability require device/field verification.

![The whole walk to stop 7117 stays visible above its card, which leads with the chosen departure and the time to spare. Real map and live PRT data.](wireframes/current/walking-phone.jpg)

### UC13 — Save and reuse personal shortcuts

**Actor and preconditions.** A rider, signed in or not, has opened a stop or chosen an origin. Shortcuts are stored in this browser, separately by immutable account ID, with one more list for guests.

**UC13-M**

1. Open a stop card and tap **Save stop**. The control changes to Saved. If My places has no saved stops, **Find nearby stops** opens discovery directly; save a platform there to begin the collection.
2. Open **Explore → My places → Saved stops**. Find the same platform and select it. Its current transit record/arrival card opens on the map.
3. Reload and reopen My places. The saved platform remains when browser storage is available.

**Alternate flows.**

- **UC13-A1 — Organize saved stops.** Each saved or recent stop says where its buses go. Use **Search saved stops** and **Saved stop order → Nearest first**. Open a row's **More** actions, choose **Use as starting point**, set/edit its nickname, **Share**, or remove it. The starting-point action uses the platform coordinates for planning without granting GPS eligibility. Clearing a nickname restores the official name. **Clear stop search** recovers a no-match list.
- **UC13-A2 — Save an origin or map scope.** Under **Places**, enter **Place name** and inspect the proposed location. **Change location** opens a picker for a searched place, campus, map center, an available GPS fix or a saved platform. Choosing or cancelling returns to the same name draft; choosing changes only the proposed save location. Select **Save place** explicitly to persist it. Reopen the saved row to plan there; **More → Find nearby stops** starts discovery from that place. Rename/remove are also under More. Under **Views**, enter **View name** and **Save current view**; change map filters and reopen the saved view to restore route/system/direction. Views exclude GPS and date/time selections.
- **UC13-A3 — Reopen history.** Open routes/stops, then **Recent**. Filter **Recent item type**, reopen an item or **Save stop** on a recent platform. Remove an item or **Clear recent/Clear all recent history**; the clear action clears all recent history even when a type filter is active.
- **UC13-A4 — Respect storage boundaries and recover removal.** Remove a saved stop, place, view or recent item, then tap **Undo** in its confirmation. Restore that item without losing unrelated later edits; the restore is one-use and cannot overwrite a newly saved same-ID item, exceed capacity or cross accounts. Exercise twenty saved stops, eight places, eight views and eight distinct recents. At a save limit show feedback instead of silently dropping a saved item. Corrupt storage is sanitized; blocked writes retain current-page changes. Switch accounts during place selection and confirm that the previous account's draft cannot reopen. A failed/missing stop lookup offers feedback/retry instead of opening an unrelated stop. Save places as a guest, then sign in: they join the account's lists, account entries keep their place, and anything over a limit stays in the guest list.

**Finish/cancel.** Selecting a shortcut closes My places and applies it. Closing without selecting leaves the map unchanged; already-saved edits remain. **Test method.** Browser fixture save/reopen/manage, Hosted disposable local state; rider-shortcuts and rider-shortcuts-store tests for limits, drafts, lookup races and accounts.

### UC14 — Share and resume a map view

**Actor and preconditions.** A rider has a chosen public map scope or stop. The recipient may be signed out.

**UC14-M**

1. Set the desired route/system/direction filters and tap **Share map view** where Web Share is available, otherwise **Copy view link**. For one platform use its **Share stop** action.
2. Complete sharing/copying and open the resulting URL in a separate session. It contains the public view or stop ID, without the sender's GPS, saved places, token or account details.
3. The destination map applies the shared state without sign-in and selects the intended platform when present.

**Alternate flows.**

- **UC14-A1 — Cancel or copy manually.** Cancel the native share sheet; no share is reported as successful. If native sharing is unavailable/fails, use the supported copy path; if clipboard writing fails, the manual-copy UI exposes the public URL for selection and copying.
- **UC14-A2 — Recover a target.** Open an unknown stop or unavailable record and follow the visible error/retry state; normal map access remains. A valid sign-in handoff retains the target instead of opening an old locally saved origin over it.
- **UC14-A3 — Resume navigation.** Select several public map states, use Back/Forward, visit Alerts or Saved routes and return via Map. Confirm the expected committed view, without pending old requests replacing it.

**Finish/cancel.** Cancel leaves the current view. Sharing creates a public URL, not a synchronized personal trip. **Test method.** Browser fixture clipboard, hash/history and sign-in; Hosted public link; copy-view-link, stop-link-navigation and map-auth-return tests. System share completion/cancellation needs physical iPhone evidence.

### UC15 — Follow, mute or remove a route

**Actor and preconditions.** A rider has a signed-in account; persistent subscription changes use disposable data in acceptance. Signed out, Saved routes and **Subscribe** offer sign-in instead (UC02-A5).

**UC15-M**

1. Open **Saved routes** from navigation, then **+ Add route**. In **Add a route**, search its number/name and select an unsaved route's add action.
2. Confirm the route appears and the saved count increases. Read its short saved/updated date; tap that date to reveal the exact Pittsburgh timestamp, and tap again to collapse it. Close the sheet and open **Live map** or **Route updates** from its card.
3. Return to the route on the map. The route card's **Subscribe/Subscribed** action reflects the saved state and can toggle the subscription.

**Alternate flows.**

- **UC15-A1 — Browse a large list.** Under **Filter and sort routes**, set **Alerts** and **Order**. In Add a route, change **Transit system** and **Hide saved routes**. Search results and counts must reflect these controls. At 320px width, route names, dates and actions remain inside the card; expanding a date must not hide Remove or Popup options. Old dates use a calendar date, exact dates identify Pittsburgh's daylight/standard time, and unavailable dates have no misleading numeric age.
- **UC15-A2 — Pause or stop updates.** Use **Mute notifications for …** for an indefinite mute, or expand **Popup options** and choose **Pause for 1 hour**. The card shows the resume time on the device’s clock. Wait for expiry or choose **Resume popups now**. Check that the saved route stays visible and a second open page reflects the change. A report that arrives while the route reconnects appears once as a missed update. Reports from the paused period stay out of that summary. Preferences belong to this account in this browser. Remove a route, then use **Undo removal** to restore the saved route and its original popup setting. An elapsed pause resumes immediately. A later removal replaces the Undo target, and leaving the page clears it.
- **UC15-A3 — Recover mutation/load failures.** Try a duplicate, an eleventh route, a stale/concurrent add or failed remove. Show the appropriate limit/error and keep the accurate list/count. Use **Try again** for load errors. Failed saves must not leave a permanently optimistic bell/count. Fail an Undo request and retry; retain the recovery action until confirmed. If another page already restored the route, confirm it from the server before treating the duplicate as success. A full list must explain why Undo cannot proceed. Changing accounts or leaving during a pending response must not restore the old account’s route or preferences.

**Finish/cancel.** Closing Add a route discards the sheet search, while completed adds remain. **Test method.** Browser fixture add/mute/pause/resume/two-tab delivery/remove/Undo/filter/date disclosure; subscriptions, rider-time, muted-routes, live-popup-preferences and map-subscription-session tests; isolated subscription-concurrency persistence checks. Hosted browse may stop before account writes.

### UC16 — Read and act on transit updates

**Actor and preconditions.** A rider, signed in or not, opens Alerts; agency notices and recent rider reports are independent sources. The Saved routes scope needs an account and is hidden for guests, whose page refreshes on its timer and when shown rather than over the live connection.

**UC16-M**

1. Choose **Alerts** in navigation. **Transit updates** displays source tabs, counts and current loading/refresh status. Each update is one row: its routes, what changed and when. Severe alerts lead, then the rider's own routes, then the others.
2. Search **Search transit updates** for a relevant route, stop, bus or keyword. Tap a row and read its message, route/platform context and publication window.
3. Follow a public route/platform link to its map, or return to the inbox and choose **Refresh**. Verify the updated status while retaining usable reading context.

**Alternate flows.**

- **UC16-A1 — Limit the inbox.** Choose **All updates/Service alerts/Live updates**, **Reading list** or **Unread**. Expand **More options** for **Saved routes**, **Affected route**, **Agency severity**, **Agency notice window**, **Update topic**, **Order** or **Layout**. These filters combine. Agency windows use Pittsburgh time; unknown dates remain unknown. **Clear filters** restores the broad inbox. Collapse More options to return the reading area to the notices.
- **UC16-A2 — Open/share context.** Follow a safe linked agency URL or affected platform number supplied by the agency; missing IDs do not invent a platform. **Share** sends/copies a public summary with the Pittsburgh time, with manual copy when needed. Cancel leaves the inbox.
- **UC16-A3 — Maintain read state.** Opening an update marks it read; **Mark unread** in the open update takes that back. Under **Unread** an opened update stays until it is closed. **Mark shown as read** changes only displayed entries; **Undo mark as read** reverses the last batch. Reload retains read state for this account, or the guest list in this browser, and materially changed notice content becomes unread again.
- **UC16-A4 — Preserve usable data.** Fail one source or refresh while a detail/link is focused. Usable last data remains with unavailable feedback; it is not presented as a fresh successful empty list. Retry with Refresh. A genuine no-match/empty response explains the active scope.
- **UC16-A7 — Find what concerns the rider.** Open route 61C on the map, then **Alerts**. **Your routes** holds the notices for saved routes and for routes opened lately on this device; **Other updates** follow. “12/24 61C OS / IB: 5:06p - 6:19p” reads **1 trip not running today** and **To Downtown 5:06 – 6:19 PM**. The open update adds that other trips are not affected and keeps the agency's own text under **Published by PRT**. Once every named trip has passed, the notice moves to **Earlier** at the end. AM and PM appear only when the notice settles them, and a notice that cannot be read this way keeps its own words. **More options → Order → Newest first** lists everything by date instead.

**UC16-A5 — Keep a notice in Reading list. Actor/preconditions.** A rider has a visible agency notice or rider update and wants to revisit its contents.

1. Open the update and tap **Save**. It becomes **Saved**, with a pressed state, and the Reading list count increases.
2. Tap **Reading list**. Read the saved content; search, source, route and unread filters still apply. If no copies exist, the empty state points back to **Save**.
3. Refresh after the same notice changes. Its saved copy receives the latest successfully fetched content. Refresh after its source succeeds without the notice: keep the copy with **No longer in the current feed** and advice to check current service. If that source fails, say **Current availability has not been verified**. Absence from a feed does not establish that service is restored or the alert has expired.
4. Tap **Saved** (accessible name **Remove from reading list**) to remove that copy. Removing the last visible copy returns focus to Reading list and shows its empty state. Toggle Reading list off to return to the current inbox.
5. Reload or open another tab with the same account; persisted copies remain and another tab's removal synchronizes. Switch accounts: neither copies nor their status transfer. A guest's copies move into the account at sign-in. A full 30-item list rejects another save until one is removed. If browser storage is unavailable, the save feedback identifies a copy kept for this page; it survives in-page rerenders without promising persistence after reload.

**UC16-A6 — Return to the same reading position. Actor/preconditions.** A rider is viewing an inbox history entry with a valid account identity.

1. Set a search/type/filter, open a long notice's disclosure, and scroll to its text. Follow its route/platform link or leave the page, then use browser Back to return to that same history entry within 30 minutes. Reloading that entry also uses the saved reading context.
2. Wait for initial data to settle. Restore the query, source/personal filters, sort/group choices, More options disclosure, matching expanded notices and reading position. The saved card anchor adjusts for changed layout; a missing card falls back to the available scroll range.
3. During a slow return, start a new search or change/tap a control. The new interaction cancels pending reading-position restoration so the later response cannot jump back to the old position.
4. Return with a different account, a different inbox URL or a context older than 30 minutes. Ignore the previous reading context. Clear search or **Clear filters** resets its corresponding view rather than reviving the old draft.

**Finish/cancel.** Leaving the page retains local read state and saved copies; the current history entry may retain the bounded reading context above. Cancelling share sends nothing. **Test method.** Browser fixture combined filters/read/link/save/remove/return flows; Hosted real notices; service-notice, notification-rendering, saved-updates, notification-inbox, agency-window and alert-metadata tests. Physical share/VoiceOver requires device evidence.

### UC17 — Receive a live foreground report

**Actor and preconditions.** A signed-in rider has a saved, unmuted route and an open page connected to the update service. Use controlled socket events for repeatable reports.

**UC17-M**

1. Deliver a new report notification for the followed route. A **Live route updates** card appears with route, bus, changed topics, message and age.
2. Choose **View route** or **Read updates**. The corresponding map or filtered history opens.
3. Deliver another event and choose **Dismiss notification**. The card disappears; **Open alert center** provides access to update history.

**Alternate flows.**

- **UC17-A1 — Read without timer loss.** Focus or hover the popup, or hide the document. Its auto-dismiss timer pauses; removing those conditions resumes the remaining time. A link remains actionable while focused.
- **UC17-A2 — Suppress redundant noise.** Mute the route, replay a duplicate event and deliver more events than fit the stack. Muted/duplicate events do not add redundant cards; overflow preserves access to alert history.
- **UC17-A3 — Reconnect or change state.** Disconnect/reconnect the socket and resume the page from history. Active subscriptions rejoin without duplicate stacks. Unsubscribe, mute or end a session; subsequent events must respect the current state. Change popup settings in another page and let a timed pause expire; the appropriate rooms must leave/rejoin. Add a route while initial subscription loading is delayed, then confirm existing saved routes still receive updates. Switching accounts blocks callbacks from the previous socket; resuming from history refreshes current subscriptions.

- **UC17-A4 — Catch up after a network gap.** With an active subscription, lock the phone or lose the connection. Have another rider report two changes. Return to the same page and reconnect. One summary shows the count, routes and age of the newest missed update. Choose **View unread** to open unread live reports for that route, or saved routes if several are affected. This list can include earlier unread reports. Dismissed popups are still unread until marked read.
  - While a confirmation is on screen, try searching the map. The search field stays accessible. Close the confirmation or let it expire to see the waiting update or summary with its reading time preserved. If you are already reading a card with the pointer or keyboard, the latest confirmation waits until you leave the card or the alert center link.
- **UC17-A5 — Keep recovery quiet.** Repeat with a read report, a replayed ID, a muted route, a removed subscription and a report older than 30 minutes. None should count. Muting one route while a summary is open leaves the other routes visible. Switching accounts clears the summary. On Alerts, return to the refreshed inbox directly.

**Finish/cancel.** Dismissal removes the card, not history. Foreground socket popups do not establish background push support. **Test method.** Browser socket fixture and live-notification-stack/lifecycle tests; real account/event delivery only with deliberate test identities. iOS suspend/resume delivery needs device evidence.

### UC18 — Submit a bus-condition report

**Actor and preconditions.** A signed-in rider has real GPS and a sufficiently fresh bus report. The server validates proximity against a matching vehicle; administrators have a server-side proximity exemption. Use isolated accounts/vehicles for acceptance submissions. Signed out, **Report** offers sign-in before any location check (UC02-A5).

**UC18-M**

1. Open the bus card and tap **Report**. **Bus report** names the bus and route.
2. Answer the **Crowding**, **Priority seats** and **Cleanliness** prompts as known, using **Next**; optionally enter a note under **Comment**.
3. Choose **Review report**. Verify the included answers and use an answer's **Edit** control if needed.
4. Tap **Submit report** once. A successful server response closes the form and shows submission feedback. Eligible changed conditions become rider updates.

**Alternate flows.**

- **UC18-A1 — Revise or abandon a draft.** Use **Report section**, Previous step, **Skip**, or tap a selected option again to clear it. Close a nonempty report; **Keep editing** returns to the draft and **Discard** closes it unsent. Draft retention is within the open form, not a promise of persistence after reload.
- **UC18-A2 — Validate or retry.** Try to review an empty report, exceed the 200-character note limit, or fail submission. Show feedback; no duplicate request is sent while submitting. After a timeout, lost connection or server error the review stays open with a **Retry report** button. Retry without editing. Confirm one stored report and at most one notice. If the first notice write fails, retrying the same draft can repair it even after the bus leaves. An older report must not replace a newer answer to the same question. Editing an answer and submitting again creates a separate report.
- **UC18-A3 — Reject ineligible location.** Without GPS, Report explains **GPS Required**. A chosen planning origin does not qualify. Delayed bus GPS disables Report; a server-side distant/missing-vehicle validation failure keeps the draft with its error.
- **UC18-A4 — Respect report semantics.** Submit unchanged conditions and a controlled flagged comment. When different riders submit the same change concurrently, keep their separate reports and publish the change once. The report can be stored while unchanged fields generate no new update; moderated comment text is excluded from the public notification. **Not Sure** on priority seating contributes no assertion about seat availability.

**Finish/cancel.** Only Submit report sends; Discard sends nothing. **Test method.** Browser fixture full review/cancel/error flow; frontend-accessibility and live-notification unit tests; isolated livenotification integration for submission, moderation and recipients. Actual proximity/GPS needs a physical ride check.

### UC19 — Maintain an account and manage access

**Actor and preconditions.** A signed-in rider can edit their own account. The administrative alternate explicitly requires Administrator, plus disposable target accounts and a second active administrator where needed.

**UC19-M — Rider profile**

1. Open **Account**. Verify the displayed username, email and account status belong to the signed-in account.
2. Choose **Edit**, change the rider's own username or eligible email and wait for validation. Leave password empty to keep it unchanged.
3. Choose **Save Changes**. Observe **Changes saved!**, then reload to verify the saved value and identity continuity.

**Alternate flows.**

- **UC19-A1 — Cancel or correct.** Change a field and choose **Cancel**; the read view returns without saving the draft. Invalid/duplicate values or failed requests show field feedback. Multiple fields save separately; **Some changes saved, but errors remain.** means successful fields are already persisted and the remaining errors need correction.
- **UC19-A2 — Change a password.** Enter a new password and matching **Confirm Password**, then Save Changes. Successful server update revokes prior sessions and requires login with the new password. A blank password does not request a reset.
- **UC19-A3 — Inactivate self.** A non-admin rider changes **Account active** to off. Read the confirmation; **Cancel** keeps the account active, **Confirm** makes it Inactive and signs it out. An administrator must reactivate it. Exercise this only on a disposable account with a recovery administrator.
- **UC19-A4 — Administrator manages another account.** (1) Open **Manage Accounts**, type into **Find an account by username**, select the intended result and verify its identity. (2) Choose Edit. Another user's username/email are not editable; change **Privilege Level**, **Account Status** or reset its password. (3) Save Changes and reload/re-login as the target to verify the specific change. Test denied member access, attempted edits to another user's identity, and last-active-administrator demotion/inactivation rejection. With two disposable administrators on one server process, request a demotion and a deactivation concurrently. One administrator must stay active. Repeating the same status change must trigger its effects only once. Administrator self-profile editing follows the rider field flow; self-inactivation uses confirmation. Connected account views receive applicable updates; status email delivery is conditional on configured email service.

**Finish/cancel.** Cancel abandons unsaved edits. Completed field writes persist, and password/status changes may end sessions. **Test method.** Browser fixture rider save/cancel and admin controls; manageacct unit/integration and session tests with isolated MongoDB. No production-user mutation is needed for acceptance.

### UC20 — Open the iOS host; separately operate the service

**UC20-M — Rider launches the native wrapper. Actor/preconditions.** A rider has the Expo/native iOS host installed and network access.

1. Open ScottyGo. The host displays the ScottyGo wordmark with **Opening ScottyGo** on the header color, then loads the configured production web app edge to edge: the page's header runs under the status bar and its section bar ends above the home indicator.
2. Navigate among Map, Saved routes, Alerts and Account (Sign in for a guest) with the section bar. Same-origin navigation remains inside the host.
3. Return using in-app navigation or the supported iOS Back gesture. The requested page is retained through ordinary host navigation.

**UC20-A1 — Rider navigation/recovery alternatives.** Tap an external HTTP(S) link; the host opens it through the OS. Unsupported schemes and unsolicited external navigation are blocked by policy. On a failed main page, **Couldn’t open ScottyGo → Try again** retries the requested page. A failed map subresource alone must not replace a usable page. Simulate a terminated WebKit content process and foreground return; recover once, then offer explicit retry for repeated termination rather than looping. **Finish/cancel:** close/background the app to leave it; external-link cancellation leaves the app available. **Test method:** native navigation/content-recovery policy tests establish decisions. Actual launch, OS handoff, gestures and foreground recovery remain physical-iPhone checks.

**UC20-A2 — Operator inspects runtime memory. Actor/preconditions.** An operator opens the existing Memory Dashboard with reachable health/sample endpoints. This is an independent operational flow, not a rider-app screen.

1. Open the dashboard and confirm memory metrics, chart and status load from the current service.
2. Change **Sample limit** and **Auto-refresh seconds**, then **Reload now**. Confirm the resulting sample range and that refreshes do not overwrite a newer requested range.
3. Select **RSS max** or **Criticals**. Inspect **Key Data Drilldown**; inspect a chart point where supported.
4. Choose **Download CSV**. Verify its header, row count and sample timestamps against the displayed data. Simulate a failed refresh and confirm its error does not look like a successful new sample. **Finish/cancel:** close the dashboard; it makes no configuration change to transit feeds. **Test method:** Hosted/browser dashboard walkthrough and controlled request-failure/concurrency checks.

**UC20-A3 — Operator checks release and feed readiness.** Fetch /transit/health, confirm the deployed revision, and read each provider's status/freshness plus overall readiness. A successful HTTP status alone does not establish fresh transit data. During warming/outage, observe the map/arrival feedback and recovery after a valid sample; verify PRT and CMU independently. **Test method:** Hosted release check and transit-feed-lifecycle/provider metadata tests. Record actual revision and sample times with each release.

**UC20-A4 — Operator checks API delays without accessing rider data.** An operator with access to the service logs looks for a slow API group during a known busy period.

1. Filter the service logs by `ApiWindow` and confirm the process, release and five-minute window. Expect no entry for idle windows. Check completed responses, server errors and interrupted requests separately.
2. Inspect the latency buckets for that group. Use the count over one second to decide whether to investigate. The displayed p95 is a bound. See [the measurement rules](ARCHITECTURE.md#diagnostics-and-constraints).
3. Finish by recording aggregate counts only. Leave the service unchanged if there is too little traffic to judge. Verify grouping, idle windows, a failed response and a client disconnect on a loopback server. Confirm that paths, query strings and identities never appear in summaries and that health and memory responses stay unchanged.


## New explicit-flow iteration series

This is a new series beyond e06755c, first planned for ten rounds. Every round first runs the complete recorded gate with an isolated database: `node tools/rider-rehearsal/round.mjs flow-NN-before --with-db --desktop`. The accepted candidate repeats it under flow-NN-accept. Results list actual browser actions, the exact deterministic assertions for alternate paths, the independent operator flow and physical-device checks still pending. The next round starts after the preceding release is confirmed live.

| Round | Observed starting friction | New rider behavior | Acceptance and release |
| --- | --- | --- | --- |
| 1 · Start a trip from My places | A live phone walkthrough found an empty Saved stops list with no next action. Places could only name the existing CMU origin, and a saved place had no nearby-boarding action. Removing the temporary Campus QA place offered no recovery. | ① Find nearby platforms directly from empty Saved stops. ② Choose a different saved-place location and return to the same name draft, with explicit Save. ③ Open nearby boarding options from a saved place's More menu. ④ Use a saved platform as the trip's starting point from More. ⑤ Undo a shortcut removal without overwriting other edits or crossing accounts. | Accepted candidate: recorded below. Complete before/after gates passed; after: 66 suites, 863 assertions, 7 native policy tests, both browser engines and operator dashboard. UC04-A2, UC08-M and UC13-M/A1/A2/A4 cover the joined journey. Cancellation, Enter without implicit save, a removed result button during a detail request, delayed callbacks after account changes and one-use restoration are regression cases. Four phone dimensions have no dialog overflow. |
| 2 · Personal popup preferences | The baseline phone walkthrough showed Alice’s mute inherited by Bob, a second open page missing a resumed route’s popup, no written popup state, and no way to recover an accidental removal. | ① Keep popup choices separate for each account. ② Show concise on/muted/resume-time status on each route. ③ Pause for one hour with automatic or immediate resume under Popup options. ④ Synchronize open pages and their live-update connections. ⑤ Undo the latest route removal with its original pause deadline. | Complete before/after gates passed: 68 suites, 888 assertions, 7 native policy tests, both browser engines and operator dashboard. Covered flows include UC02-A4, UC15-M/A2/A3 and UC17-A3. Actual WebKit and Chrome tests cover two accounts, two tabs and popup delivery; controlled tests cover expiry, storage failure, stale sessions, Undo failures/capacity/duplicates and delayed initial loading. |
| 3 · Wait for one departure | A selected arrival only joined walking directions. Waiting riders still had to reread the full board; there was no dedicated watch, timed reminder, explicit next-trip handoff or departure summary to share. | ① Open a focused countdown for one chosen departure. ② Explicitly switch to the next later visit on that route. ③ Choose a 2- or 5-minute on-screen reminder. ④ Retain the watched identity with clear paused/missing feedback and fresh-first recovery. ⑤ Share its Pittsburgh arrival time and public stop link. | Complete before/after gates passed: 70 suites, 918 assertions, 7 native policy tests, both browser engines and operator dashboard, with evidence for 88 flow IDs. UC10-A5 covers stable and repeated visits, once-per-arm reminders across ETA jitter, stale/hidden/inactive guards, missing/recovery, explicit next and share fallback. Actual provider checks passed on stop 7117 in WebKit and Chrome, including fresh-first restoration and manual copying at 320px portrait and 667px landscape. |
| 4 · Explore platforms and connections | Live route 61C had 79 inbound stops. On a phone the search and first stop were below the initial view. Searching 9898 found Lysle but kept an unrelated nearest platform at CMU; an unmatched search had no clear action. Platform 4407 listed seven transfer routes as plain text. | ① Keep stop search visible and disclose secondary options. ② Match the nearest suggestion to the query with a clear-search recovery and explicit planning origin. ③ Save or share platforms from contextual More actions. ④ Explore named connecting routes and return to the original platform/list state. ⑤ Refresh a healthy empty or populated stop list in place. | Complete before/after gates passed; after: 71 suites, 939 assertions, 7 native policy tests, both engines and operator dashboard, with evidence for 89 flow IDs. UC09-A1/A3/A4 cover search recovery, platform actions, connecting-route return, slow loading and healthy-empty refresh. Actual PRT checks passed in WebKit and Chrome at 393px and 320px; the first stop moved from y861 to y567 in the comparable 659px-high phone view. The Buses tab retains Show full route. |
| 5 · Keep and revisit useful updates | On the live 393×659 phone view, the first of 23 agency notices began at y642. Saved route 71C read “Subscribed 1138h ago”; its 320px card squeezed the route name between four columns. Notices had no saved-copy action, and returning from their links lost the reading context. | ① Compact the primary inbox controls and disclose secondary filters. ② Read short saved-route dates and expand an exact Pittsburgh timestamp. ③ Keep saved-route cards and their actions usable at 320px. ④ Save up to 30 account-scoped notice copies with truthful current-feed status. ⑤ Restore the same inbox history entry's filters, open notices and reading position, while giving new interactions priority. | Full baseline `47e907c` and cumulative candidate `c6e908d` passed. After-gate: 73 suites / 976 assertions, 7 native policy tests, 91 documented flows, both browser engines and operator dashboard. Actual phone first-notice position improved from y642 to y373 at 393×659; 320/393 layouts and date disclosure passed. UC15-A1 and UC16-A5/A6 cover dates, reading-list persistence/failures and return cancellation. Actual-feed acceptance also passed menu → Alerts → route map → Back → remove saved copy in WebKit and Chrome. Accepted for release. |
| 6 · Walk to the right departure | The actual 7117 journey showed Bus 3552 on 61A due in 12 minutes and a 216 m, 3-minute walk with four steps. The rider had to leave directions to recheck arrivals, reread the whole step list, and reopen the stop after reaching it; no boarding buffer or map-app continuation was available. | ① Refresh the same selected departures with explicit check, pause and missing states. ② Switch directly to the platform arrivals board. ③ Read and advance one walking step manually. ④ Set a 0/2/5-minute boarding buffer. ⑤ Continue the walking route in Apple or Google Maps with the correct origin. | Complete before/after gates passed. After: 75 suites / 1,024 assertions, 7 native policy tests, both engines and operator, 95 mapped flow IDs. UC12-A4 through A8 cover fresh/paused/missing visits, manual reading, buffers, links and boarding handoff. Actual PRT and Google walking checks passed in WebKit and Chrome at 320px portrait, 393px portrait and 667px landscape. |
| 7 · Move between sections and read the map | On a 393×659 phone, Saved routes, Alerts and Account were reachable only through the menu, with no sign of the current section. The route, system and direction buttons looked the same whether or not they narrowed the map, and Clear was always shown. The open map key ran under the search bar. At 320×568 the stop card reached the search bar and the toolbar met the shortcuts; 667×375 landscape stacked the toolbar into the right-hand controls. The iOS host showed a white status strip above the maroon header. | ① Reach Map, Saved routes, Alerts and Account in one tap from a phone tab bar or the wide header; the current section is marked, tapping it again returns to the top without reloading, and Map reopens the last map view. ② Read each filter's committed value on its button, with a ring while it narrows the map; Clear appears only while something is narrowed, confirms the reset and keeps keyboard focus in the toolbar. ③ Open a map key that fits between the search bar and its toggle; the route bell stays hidden until it can act. ④ Use a compact toolbar on short phones and a horizontal toolbar with bottom-sheet panels in landscape, all clear of the section bar. ⑤ Open the iOS app edge to edge, with light status text over the header and a branded loading screen (app 1.1.0). | Candidate `37418ea` with dependency fix `b6e83eb` is live on Render. Locally: 98 suites / 1,422 unit tests, 10 iOS host tests, lint and typechecks; all 20 interactive steps in desktop Chrome and in an iPhone 15 profile on Chromium; alternate paths without a database (70 suites / 988 assertions); operator dashboard on Chromium. In CI the iOS simulator build and launch passed. CI-CD's tests passed, but its production audit failed on new Mongoose advisories; after the update to 8.24.8 (`b6e83eb`), CI-CD passed in full, including the MongoDB suites. The full `--with-db` gate and WebKit were not available locally. Physical-iPhone checks remain pending. |
| 8 · Clear the map and keep one card at a time | On a 393×739 phone the idle map carried 12 controls: search, the four-button filter toolbar, layers, zoom in/out, location, map key and three separate Near me, My places and Explore route buttons. Choosing a route, a bus and then a stop raised that to 29, with the bell, the tracking pill, minimized tabs and the card stacked along the bottom; 68% of the map was covered. | ① Use one **Filters and map options** menu beside search for filters, Clear, appearance, sharing, the key and, on phones, zoom; a dot marks a narrowed map. ② Open Near me, My places and Stops and buses from one **Explore** button. ③ See one card at a time; other selections wait as named chips above it, and nothing sits under the card. ④ Read a route card with its bus count, **Stops and buses**, **Subscribe** and folded service hours; Close keeps the route as a chip. ⑤ Keep a stop's Directions, Save and Share in one row that stays visible while arrivals scroll, and, held sideways, use a side card with search and chips beside it. | Candidate `c36b9ec` is live on Render, and CI-CD passed on it, including the MongoDB suites. Idle phone controls fell from 12 to 4 (map covered 23% → 10%); route, bus and stop from 29 to 19 (68% → 64%); everything minimized from 20 to 8 (27% → 16%). Desktop idle went from 12 to 6. Locally: 101 suites / 1,442 unit tests, 10 iOS host tests, lint and typechecks; all 20 interactive steps in desktop Chrome and in an iPhone 15 profile on Chromium. Layouts reviewed at 320×568, 393×659, 393×739, 667×375, 852×393 and 1280×820. WebKit, the `--with-db` gate and a physical iPhone were not checked. |
| 9 · Use ScottyGo without an account | Signed out, the map, Saved routes, Alerts and Account all sent the rider to Sign in, although the map, arrivals, search and alerts show public transit data: `/config`, `/search` and both alert feeds answered 401 without a session. A shared stop link opened Sign in before the stop, and an ended session anywhere on the map went back to Sign in. Nobody could check a bus without a CMU account. | ① Open the map, arrivals, search, Explore, directions and Alerts without an account; Sign in offers **Continue without an account**. ② Tap Subscribe or Report as a guest to read what the account adds, with **Sign in** returning to the same map view. ③ Open Saved routes as a guest to see what saving adds, with Sign in and Create an account that come back there. ④ Keep My places, the Reading list and read marks in this browser as a guest; they join the account at sign-in, and each account keeps its own copy. ⑤ See the map tour once per browser or account, and continue as a guest, with a notice, when a session ends on the map. | Candidate `1ed0e7a` with test fix `19e247e` is live on Render. Locally: 102 suites / 1,481 unit tests, 10 iOS host tests, lint, typechecks and path checks; all 21 interactive steps, including the new guest step, in desktop Chrome and in an iPhone 15 profile on Chromium; alternate paths without a database (72 suites / 1,049 assertions), with UC02-A5 bound to nine guest assertions. Guest pages showed no overflow, clipping or page errors at 320×568, 393×659, 852×393 and 1280×820. CI-CD failed on the candidate: two logout tests still expected `/config` to refuse a request without a token. After they moved to the account lookup (`19e247e`), CI-CD passed in full, including the MongoDB suites and the new public-endpoint checks. WebKit, the `--with-db` gate and a physical iPhone were not checked. |
| 10 · Know which bus, and which way | Arrivals named a route and minutes, not where the bus went, so the two stops across a street from each other looked alike. PRT names came in capitals with the agency's abbreviations, and a shuttle stop was numbered with its UUID. Near me gave one arrival per stop. An empty search led only to the starting-point picker, matches came in feed order, and a route picked there did not open its card. The idle map did not say when a bus was coming. At 320×568 and 393×659 the card of stop 7117 covered the stop itself, and a first visit began with a tour in front of the map. | ① Read where each bus goes, in readable names, in arrivals, walking directions, reminders, shared departures and saved stops. ② Compare the next three departures of each stop in Near me, with the walk beside them. ③ Start from suggestions in an empty search: the starting point, then saved and recent places, or the nearest stops when there are none. Matching stops come nearest first, and a chosen route opens its card. ④ See the next bus within reach in a chip on the idle map; a tap opens Near me. ⑤ Keep a chosen stop in view above its card, and take or dismiss the tour from an invitation while the map stays usable. | Candidate `3dd5140` is live on Render, and CI-CD passed in full. The complete recorded gate passed on it, with MongoDB and WebKit: 92 suites / 1,275 assertions, 10 native host tests, the operator dashboard, evidence for 102 flow IDs, and all 27 interactive steps in phone WebKit and desktop Chrome. Also locally: 115 suites / 1,652 unit tests, 16 integration and REST suites (221 tests), the 20 opt-in live-feed tests on the real PRT feeds, lint, typechecks, path checks and the production audit. On the real map, stop 7117 stayed uncovered at 320×568, 393×659, 393×745, 852×393 and 1280×820. Idle phone controls go from 4 to 5 while a bus is due. A physical iPhone was not checked. |
| 11 · Get to the answer sooner | A first visit downloaded 2.6 MB of routes and stops; on a slow connection and phone the first departure appeared after 23 seconds. The walking card covered the walk it described. **Stops and buses** listed stops A to Z with no complete row in view at 393×659, and the bus card never named a PRT bus's next stop. A route's card did not say when the route next leaves. One alert filled a phone screen in the agency's shorthand, and sixty of them came in no useful order. | ① Open the map with a ninth of that data; on the same slow phone the first departure appears after about 5 seconds. ② See the whole walk above its card, with the chosen departure first. The location button brings the walk back. ③ Follow a route along its line: stops in travel order, directions named by destination, the nearest stop marked, and each bus just before the stop it reaches next. ④ Read on a route's card when it next leaves the nearest stop each way, and tap to open that stop. ⑤ Read alerts as short rows in plain words, with your own routes first and notices that are over last. | Candidate `8203079` is live on Render, and CI-CD passed in full. The complete recorded gate passed before and after, with MongoDB and WebKit. After: 95 suites / 1,359 assertions, 10 native host tests, the operator dashboard, evidence for 104 flow IDs, and all 29 interactive steps in phone WebKit and desktop Chrome. Also locally: 121 suites / 1,754 unit tests, 16 integration and REST suites (224 tests), the 20 opt-in live-feed tests on the real PRT feeds, lint, typechecks, path checks and the production audit. With 500 simulated riders, response times and memory were the same as before. All five changes were walked through on the real map at 320×568, 393×659, 852×393 and 1280×820. A physical iPhone was not checked. |

R1 also repaired a confirmed live search failure: the deployed Google project rejected the legacy autocomplete interface. The picker now uses [Places API (New)](https://developers.google.com/maps/documentation/javascript/legacy/places-migration-autocomplete), with loading/error feedback, keyboard selection and stale-response cancellation. Candidate checks using the actual production key selected Carnegie Library of Pittsburgh — Main (Oakland), verified the proposed label before saving, and verified the stored coordinates in phone WebKit and desktop Chrome.

R7 product candidate: `37418ea3d8df08fd5e9b1d22a7c985eb04ab88bb`. Local evidence: `private/rider-rehearsals/flow-07-candidate-2026-11-13/`. This round did not run the recorded `round.mjs --with-db` gate: no loopback MongoDB or WebKit was installed on the release machine. The interactive phone run therefore used an iPhone 15 viewport in Chromium, and the database-backed suites rely on the CI run. The first phone run failed UC16 after a return from a notice's route map. The page had restored the rider's position correctly, but the expanded notice's map link now sat under the section bar, and the rehearsal measured the card before the scroll needed to reach it. The rehearsal now measures where the rider taps, and the UC20 gate runs the new host-color checks. Reviews at 320×568 and 667×375 led to the compact and landscape toolbars. Toasts, live notices, the stop card and bottom controls sit above the section bar, while dialogs, the map chooser and the tour still cover it. Edge-to-edge drawing, status-bar contrast and the home-indicator gap still need checking on a physical iPhone. Release: CI-CD on `37418ea` failed only its production `npm audit`, on four high-severity Mongoose advisories for 8.0.0–8.24.6 published after R6. `b6e83eb` moves to 8.24.8, the patched 8.x release, chosen over a release from the previous day. The unit suites passed locally and the full CI-CD run passed before the docs commit. Render served `b6e83eb` with GTFS ready.

![The phone map shows route 61C filtered, Clear, and the section bar with Map current. Controlled rehearsal data; map tiles are not loaded.](wireframes/current/section-bar-filters-phone.png)

R8 product candidate: `c36b9eca1c02e531d12722d300afad27b029afeb`. Release: CI-CD passed on the candidate, and Render served it with GTFS ready. R8 measurements count the visible buttons and inputs on the map and the share of map points covered, in the same controlled states before and after. The stop card stays the largest element on a phone: its arrivals are the content. The route card's Close now minimizes it to a chip, because clearing a route belongs to the search box and **Clear all filters**. The live-tracking pill appears only for delayed, partial or unavailable tracking; the route card carries the normal bus count. Phone zoom buttons return in **Focus on map**, which hides the menu.

![A phone map with route 61C and bus 4100 as chips above an open stop card for Forbes at Campus, with Directions, Save and Share in one row. Controlled rehearsal data; map tiles are not loaded.](wireframes/current/map-dock-phone.png)

R9 product candidate: `1ed0e7a5e17978bd650a60b44a5c342fe61c268e`. Release: Render served the candidate with GTFS ready, but CI-CD failed on it. The login/logout integration and REST suites still used `GET /config` to show that a request without a token is refused, and the configuration is now public. `19e247e` moves both checks to the account lookup, `GET /users/:username`, which still needs a session. CI-CD then passed in full, including the MongoDB suites, and Render served `19e247e` with GTFS ready. On the live service, `/config`, `/search`, `/routes/search` and both alert feeds answered 200 without a token, and `/config` and `/search` also with a stale one. Saved routes, reports, `/users/:username` and `/account/users` answered 401 `MissingToken`. A fresh browser with no account, in an iPhone 15 profile on Chromium and at 1280×820, opened the map with the tour, read 17 live PRT notices with the saved-only filter hidden, met the Saved routes gate and reached Sign in with **Continue without an account**. It stored no token and hit no page errors. Two access decisions stand. Live updates over Socket.IO stay signed-in only, so a guest's Alerts page checks again every minute and when it returns to view. Public search gets no new rate limit, matching `/transit/*`. The rehearsal's map double now reports a first render, so a guest's tour can start. The Terms of Service then still said that anyone who did not agree could not use the service, which conflicted with guest use; a follow-up makes them a condition of having an account, not of using ScottyGO. Open for the team: the Google Maps key's HTTP-referrer restriction in Google Cloud should be confirmed, because `/config` now gives the key to every visitor.

R10 product candidate: `3dd5140b7fedc4c8f1039e1df4da1b66bf1c5b8a`. Evidence: `private/rider-rehearsals/flow-10-accept-2026-12-24T07-14-39-677Z/results.json`. Release: Render served `1bb1d3a`, the candidate and its record, with GTFS ready, and CI-CD passed on it, including the MongoDB suites. On the live service a fresh browser without an account, in WebKit at 320×568 and 393×659 and in Chromium at 852×393 and 1280×820, got the tour invitation, nearby suggestions, nearest-first matches with their direction, stop 7117 clear of its card on the real map, the 61C card from search, and Near me with directions, without page errors. The release was made at night, when no PRT bus reports. Arrivals with a destination and a visible next-bus chip were therefore first seen with the live feed before the release; both have since been seen on the published site. This is the first complete gate since R6: the phone steps ran on WebKit 27.2, and the account, subscription and report suites on a disposable loopback MongoDB 8.0.28. There is no recorded before-run. A first complete run passed on `c173aa5`; review then found that the next-bus chip sent the rider's exact position again after every 100 m, so `3dd5140` rounds it and the gate was repeated. Destinations come from the PRT schedule. On the feed of the day (101 routes, 15,853 trips, 6,354 stops) an independent count gave the same ones. The bulk response was 2.6 MB compressed; this record first gave a tenth of that. The next-bus chip is a fifth control on the idle phone map on purpose: it shows only while a bus is due within reach, and gives way to any card, chip or dialog. The chip and the search box send the position rounded to about 100 m and measure walks in the browser; Near me and the map's own nearby stops send it as it is, as before. Held sideways, a stop's Directions still scroll with its card, as in R8. The eight physical-iPhone checks remain pending. **Stops and buses** still listed a route's stops by name; R11 changed that.

![A first visit on a phone. The map is free to use; an invitation above the bottom controls offers a quick tour, and a chip beside Explore names route 61C to McKeesport in 3 minutes with a 1-minute walk. Controlled rehearsal data; map tiles are not loaded.](wireframes/current/first-visit-phone.png)

R11 product candidate: `82030790f817974766ee33c7fab8cda8730adbbd`. Evidence: `private/rider-rehearsals/flow-11-before-2026-12-25T06-24-44-250Z/results.json` on the published `73911c7`, and `private/rider-rehearsals/flow-11-accept-2026-12-25T06-36-02-531Z/results.json`. Release: Render served `d56180e`, the candidate and its record, with GTFS ready, and CI-CD passed on it, including the MongoDB suites. On the live service a fresh browser without an account, in WebKit at 320×568 and 393×659 and in Chromium at 852×393 and 1280×820, got the compact map data, the 61C card with both directions, its stop, the whole walk above its card, the stop list with the nearest stop in view, a live bus with its next stop, and the short alert rows, without page errors. On the slow phone described next, the first departure came after 5.5 seconds there. The release was made at night, when no departure was due at the campus stops, so minutes on the route card were not yet seen on the published site. The slow phone was Chromium with real PRT data, slow 4G and the processor slowed four times: the first departure came after 5.3 to 5.4 seconds instead of 23.3, the page was blocked for 0.3 seconds instead of 2.3, and it held at most 58 MB of script memory instead of 497. On a fast connection the first departure came after about 0.4 seconds instead of 1.2. Two causes mattered most: paths had a point every few meters, and all routes were drawn before most were hidden again. At 393×659, the 61C stop list went from 10,894 to 5,086 px, with five complete rows in view instead of none, and 60 real alerts from about 24,400 to 5,900 px. PRT's vehicle feed names no stop, so next stops come from the arrival estimates; 27 of 32 buses had one. We found no published definition of “OS”. On December 24, 95 of 110 times in such notices matched a scheduled trip, and none of ten named trips had a bus, so they are read as trips that do not run. The agency's own text stays in the open update. Next stops of CMU shuttles were not seen on the live feed, because none was running. The eight physical-iPhone checks remain pending. Left for a later round: a departure that such a notice names is still listed at its stop without a mark.

R11 follow-up, search while the map loads (UC07-A5). The live check of R11 found an older gap: until its data had loaded, the map dropped what a rider typed or tapped in search, for about 3 seconds on the slow phone and half a second on a fast connection. Candidate: `abb53d646eb84b60102d85e6ffe8b1176b7f3c13`. Evidence: `private/rider-rehearsals/flow-11c-accept-2026-12-25T07-52-58-746Z/results.json`; the same new step fails on the pages published before. On the slow phone with real PRT data, “61C” typed 1.7 seconds after opening now stays, where the published pages emptied the field at 3.4, 4.7 and 5.2 seconds. A route chosen at 2.7 seconds opened at 4.8, right after the map was drawn, and a stop at 5.2. At ten moments of the start, a chosen route and a chosen stop each opened over a drawn map. Before, a stop chosen during the redraw for the first GPS fix left the map without routes. Release: Render served `7a8d3a9`, the candidate and its record, with GTFS ready, and CI-CD passed on it, including the MongoDB suites. The published page now sets the search field once, before a rider can use it. It listens to search from then on: after 0.2 seconds on a fast connection instead of 0.5, and after 1.6 on the slow phone instead of 4.7. Early typing, a route and a stop passed there on both connections in Chromium. They also passed in WebKit at 393×659 and 320×568 with the data held back for 2.5 seconds. The walk of R11 passed again in all four sizes, without page errors. The physical-iPhone checks remain pending. Left for a later round: on phones, the card of a chosen route covers the route itself. At 393×659 and 320×568 none of the 61C and 71B lines could be seen beside their cards.

![The card of route 61C on a phone, with the next departures toward Downtown and McKeesport from the nearest stops and the walk to each. Real map; controlled arrivals.](wireframes/current/route-card-phone.jpg)

R6 accepted product candidate: `eb4740a4d7fdcc93632f0eeda8c4c00190d40f24`. Full published baseline evidence: `private/rider-rehearsals/flow-06-before-2026-11-06T06-27-40-724Z/results.json`; accepted cumulative evidence: `private/rider-rehearsals/flow-06-accept-2026-11-06T06-44-59-327Z/results.json`. Actual checks selected PRT departures at stop 7117, retained manual step 2 across refreshed arrivals, applied a five-minute boarding buffer, inspected both map-app URLs, and returned directly to the same stop board. Review also fixed planned-origin GPS interference and stale walking estimates after background return, including when no bus is selected. Scheduled departure summaries now identify schedule times. The eight physical-iPhone checks remain pending; external OS Maps launching is included in that boundary.

R5 cumulative acceptance: `c6e908da525fc107bfd07c72db7cc4493cf22fb6` (product `f68c7ed`). Evidence: `private/rider-rehearsals/flow-05-before-2026-11-06T05-50-25-790Z/results.json` and `private/rider-rehearsals/flow-05-accept-2026-11-06T06-14-42-310Z/results.json`. The first after-run exposed a rehearsal precondition: an already expanded notice must stay expanded, not be toggled closed. The complete rerun passed. Independent actual-feed checks entered Alerts through the app menu, saved a real notice, opened its route on Google Maps, returned with browser Back, and removed the saved copy in WebKit and Chrome. Updated current screenshots show actual agency data and a saved route; physical-iPhone branches retain their recorded pending status.

R1 accepted product candidate: `03d5075ca7b810342d1978141127ce9432fa6a72`. Evidence: `private/rider-rehearsals/flow-01-before-2026-11-06T03-43-26-931Z/results.json` and `private/rider-rehearsals/flow-01-accept-2026-11-06T04-09-06-757Z/results.json`. The first after-gate found and drove the result-button click fix; the complete rerun above passed. Browser and controlled assertion coverage remain separate from the eight physical-iPhone checks listed as pending in the evidence.

![My places lets a rider name a place and change its location in the same flow.](wireframes/current/my-places-location-phone.png)

R2 accepted product candidate: `9bea3ebde9d4e5df54cd98f75b5b148946afa1f9`. Evidence: `private/rider-rehearsals/flow-02-before-2026-11-06T04-17-47-713Z/results.json` and `private/rider-rehearsals/flow-02-accept-2026-11-06T04-40-33-150Z/results.json`. The final gate ran against that exact committed candidate and waits for actual socket room membership before sending its two-tab report. BFCache regressions verify that returning clears stale Undo, reloads authoritative subscriptions, and ignores older completion callbacks while a new mutation is pending; late server commits also refresh socket memberships. Separate candidate checks used the real saved route 71C on phone WebKit and desktop Chrome, with 393px and 320px layouts; preference changes stayed within disposable browser storage. All 87 flow IDs have explicit evidence statuses and no unmapped application flow remains. The physical-device boundaries remain recorded separately.

![Saved routes shows the resume time and keeps temporary pause controls in an expandable section.](wireframes/current/saved-routes-popup-phone.png)

R3 accepted product candidate: `61f69cc1542cc54b22973028e19555253cb56521`. Evidence: `private/rider-rehearsals/flow-03-before-2026-11-06T04-49-30-282Z/results.json` on baseline `7d7698b`, and `private/rider-rehearsals/flow-03-accept-2026-11-06T05-02-59-476Z/results.json`. The new watch tests caught repeated screen-reader reminder announcements after ETA jitter; the final version retains an acknowledgement instead of announcing the threshold again. Controlled lifecycle checks hold the restore/foreground response pending and verify that cached estimates cannot trigger a reminder. After the complete gate, shorter reminder labels and an opaque watch-card background passed a rebuild, 28 focused checks and repeated actual-provider browser acceptance. Actual browser checks used public PRT arrivals and the shared web/iOS interface; physical iPhone share-sheet and background checks remain pending.

![Watch departure focuses on one real PRT visit, with its arrival clock, reminder and explicit next-departure action.](wireframes/current/departure-watch-phone.png)

R4 accepted product candidate: `82a853c3c53137624dbb28c4d41896d7cd74ce1f`. Evidence: `private/rider-rehearsals/flow-04-before-2026-11-06T05-16-48-369Z/results.json` on baseline `28f7275`, and final `private/rider-rehearsals/flow-04-accept-2026-11-06T05-36-34-310Z/results.json`. Actual-provider testing exposed a delayed route-catalog response that left connecting routes unavailable; the list now updates while preserving the open platform menu and focus. Browser testing also caught scroll restoration before reopening the platform menu. The first complete after-gate failed its original exact-scroll assertion after intentionally clearing stale feedback shortened the list; the final gate verifies the original offset bounded by the current scroll range, the same open platform menu and its focus. All four gate components passed on the final candidate. The eight physical-iPhone checks remain recorded as pending.

![Route explorer keeps search and the nearest matching platform visible, with secondary options and platform actions disclosed.](wireframes/current/route-explorer-platforms-phone.png)

## iPhone rider release log — November 5, 2026

The use cases above are the starting checklist for these rounds. Browser checks use phone-sized WebKit and desktop Chrome. Controlled data covers missed buses, service failures and account writes without submitting test reports to riders.

Final acceptance on November 5 passed 101 Jest suites and 1,422 tests, including the isolated MongoDB workflows; 20 opt-in live-provider tests were skipped. Two additional focus-recovery regression tests passed after that full run. The cumulative browser walkthrough passed 18 interaction groups on iPhone-sized WebKit and desktop Chrome, backed by 674 alternate-path checks and 7 iOS host checks. Additional hosted checks used real routes, platforms, vehicles, alerts and walking instructions. These are browser and host tests, not a physical-iPhone certification. Per-round local evidence is under the ignored `private/rider-rehearsals/`; deployment identity is available from `/transit/health`.

| Round | Friction observed | Changes riders can use |
| --- | --- | --- |
| 1 · Choosing a route | The route picker found **61C** but returned no matches for **McKeesport**, even though the agency names the route MCKEESPORT-HOMESTEAD. A floating Nearby button could cover Cancel. | Read and search the published route name beside its ID; order the list by number or name; see the exact route ID before partial matches; open an exact or unique search result with the keyboard’s Go key; reopen a recent route directly in the picker. Filter actions also sit above the map shortcuts. |
| 2 · Walk to the boarding stop | The phone showed a three-minute walk beside departures two and eleven minutes away. The card gave no distance, turns or boarding margin, and its exit control measured 26 × 22 pixels. | See the walking distance. Expand the supplied turn instructions and distances. Compare each selected departure with the estimated walking arrival. Identify the platform by its stop number and Pittsburgh arrival time. Collapse the details to see the route, or exit with a 44-pixel button. |
| 3 · Pick the right object at a crowded stop | Tapping platform 7117 on the Google map offered seven choices. The six route rows showed IDs alone. The stop row omitted its public number. | Filter the tapped objects by bus, stop or route. Search the choices by name or number. Identify each platform by its public stop number. Read the published name alongside each route ID. Tap **Zoom in here** to enlarge the exact intersection. In phone WebKit, searching the seven real choices for McKeesport found 61C and filtering to stops revealed #7117. |
| 4 · Finding a particular bus | The 61C vehicle list showed eight buses with timestamps, and no way to find one by number or compare its position with the rider's start. | Search by bus or reported platform; read the reported stop name or public ID when available; compare straight-line distances from the start; sort by nearest position or newest GPS; show only recent GPS in the list without hiding delayed map markers. Reset restores the full list. An ordinary map refresh also preserves an open filter draft. |
| 5 · Wait for a departure | Tapping the first of two visits by bus 4001 selected both. A three-minute-old prediction still read **Due**. Checking the next bus across three routes meant paging through nine departures. | Select an individual visit even on a loop. Compare the next departure on each route. Limit the board to the next 15, 30 or 60 minutes. Show only selected departures, with a one-tap return to the full list. See when a refreshed estimate shifts by two minutes or more. Old estimates say **Estimate passed**. |
| 6 · Check a change before boarding | A relocated-stop notice offered a route link without a way to find the platform. The inbox let the rider choose severity but had no way to isolate future agency notices or reports about priority seating. | Open an affected platform on the map when the agency provides its stop number. Search notices by that number. Read the publication-window status and filter for current, upcoming, ended or undated notices. Read all window dates in Pittsburgh time. Select an agency effect such as a detour or a rider topic such as priority seating. |
| 7 · Plan without sharing GPS | With location blocked, the map suggested choosing a start without offering a button. A saved platform was missing from the starting-point menu. | Open the picker directly from the permission message. Start from CMU campus, the center of the map, or a saved platform (including nicknames). See the active planning origin when you reopen the picker, and dismiss it by touch or Escape. These choices work for walking and discovery; GPS-only reports still need an actual fix. |
| 8 · Compare boarding points | With eight nearby stops, the nearest showed an eighteen-minute wait. A six-minute bus at the sixth stop had no preview. Checking it meant leaving the list, and saved platforms could only be managed elsewhere. | Save or unsave directly on a nearby card. See a platform's compass direction from the search origin. Load five more arrival previews at a time. Order checked stops by the earliest departure after the estimated walk. Restrict discovery to platforms serving two or more routes. |
| 9 · Recognize the bus before boarding | The phone card showed Bus 4100 and Route 61C with Next stop #7117. Even Details omitted a street name, direction, absolute GPS time and distance. A real 61C sample had no agency stop or direction information. | Read the supplied travel direction and route name. Open the reported platform using its number and known name. Compare straight-line GPS distance to the measured bus position in Details. Read the GPS timestamp in Pittsburgh time. Switch reported speed between mph and km/h. Open the route map from Details. Missing agency fields stay unknown, and the extra measurements remain collapsed. |
| 10 · Read the map while riding | The layer button cycled through five modes without naming the next one, and reloading lost the selection. Satellite could not stay on while showing traffic. Search and discovery tools continued to cover the map when following a ride. | Select a named overlay directly. Combine it with streets or satellite imagery with street names. Increase street-text contrast. Keep appearance preferences across reloads in the same browser. Enter Focus on map, with an always-visible return to controls. Reset appearance in one tap. |

![Walking from the campus demonstration point to stop 7117, with the four steps returned by Google.](wireframes/current/walking-steps-phone.png)

![Nearby platforms with saved-stop actions and expanded arrival previews.](wireframes/current/nearby-comparison-phone.png)

![A selected real 61C bus with its measured GPS details expanded.](wireframes/current/bus-context-phone.png)

## Previous ten rider walkthroughs and fifty improvements

Each round started with a rider using the previous interface in a browser. The checks below describe how to try the five changes in the shared iPhone and web interface.

| Round and rider task | What happened during the walkthrough | Five changes to try |
| --- | --- | --- |
| 1. Find the right platform | Two Forbes/Craig results had the same name. Route 45 appeared by name alone. | ① Highlight the matched name or ID. ② See numeric route IDs beside names. ③ Compare straight-line distance from the planning origin when available. ④ Find exact stop or route IDs first. ⑤ Keep the chosen Routes or Stops scope while refining mixed results. |
| 2. Compare nearby stops | Two platforms were difficult to distinguish, only five of eight transfer routes were named, and settings took up the first screen. | ① Filter loaded stops by street, number or serving route. ② Identify platforms by stop ID. ③ Expand the complete serving-route list. ④ Refresh arrival previews and see when they were checked. ⑤ Collapse the search settings while keeping the area, range and scope visible. |
| 3. Plan a transfer on a route | Route stops appeared alphabetically. The list gave little help finding an interchange or a vehicle going the right way. | ① Sort stops by distance from the planning origin. ② Read known connecting routes at a stop. ③ Search stops by connecting route. ④ Filter the vehicle list by direction. ⑤ Read reported vehicle movement or detour status when the operator supplies it. |
| 4. Read relevant alerts | Marking a filtered inbox as read left an empty screen. It took several actions to get back. | ① Choose an exact affected route. ② Restrict agency alerts to warnings and severe notices. ③ See counts on the source tabs. ④ Clear the active filters together. ⑤ Undo the last batch marked read. |
| 5. Maintain saved routes | Muted routes were hard to find. The add sheet mixed operators and included routes already saved. | ① Read PRT route names. ② Filter saved routes by alert setting. ③ Sort by route number or most recent rider report. ④ Browse available routes by operator. ⑤ Hide routes already saved in the add sheet. |
| 6. Return to a familiar stop | Finding a stop meant scanning lists. Reopening My places returned to the first section. | ① Search saved stops by official name, nickname or stop ID. ② Put the nearest saved stops first when an origin is available. ③ Filter Recent to routes or stops. ④ Save a stop directly from Recent. ⑤ Reopen the section last used in the current session. |
| 7. Register on a phone | It was hard to see which field was blocking registration or check the account details before submitting. | ① Complete an Andrew campus email with one tap. ② See the remaining password rules while typing. ③ Jump to the next incomplete field. ④ Review the username and email together. ⑤ Read the terms and return to the form with its values intact. |
| 8. Find map help a second time | The introductory walkthrough went forward one screen at a time. Returning to an earlier topic was difficult. | ① Replay the tour from Map key. ② Jump to a named topic. ③ Go back one step. ④ See progress based on the controls currently visible. ⑤ Keep the guide in view on rotation and return focus to its opener when closing. |
| 9. Send a bus report deliberately | Skipping the comment at the end sent the earlier answers immediately in the test flow. | ① Jump to a report category. ② Identify and clear a selected answer. ③ Skip an answer without sending the report. ④ Review and edit answers before explicitly sending. ⑤ Choose how to handle a draft when closing. |
| 10. Choose a departure at a busy stop | The old card showed eight of fourteen supplied arrivals. The empty card at stop 7117 offered no immediate refresh. | ① Filter arrivals by route. ② Reveal later departures beyond the first eight. ③ Switch between countdowns and Pittsburgh clock time. ④ Refresh on demand and see the last successful check time. ⑤ Clear selected buses together, including selections hidden by a route filter. |

Phone-sized WebKit and desktop Chrome exercised all ten rounds with controlled data. The same fourteen-arrival fixture showed eight rows in the original card, then all fourteen on demand in the new card. A 61C inbox fixture went from three notices to two route matches to one warning, then zero unread and back to one after Undo. The report walkthrough checked the event at the submission boundary: Skip and Review sent nothing, and explicit submission sent one report to the test handler.

![Mobile operator picker with saved routes hidden, using test data](wireframes/current/operator-filter-phone.png)

![Bus report review before submission, using a test bus](wireframes/current/bus-report-review-phone.png)

## iPhone and web rider improvements

The iPhone app loads the same ScottyGo pages as the browser. The first ten improvements below work on both. Personal settings stay in the browser or app where they were created.

| Round | What to try | Expected result |
| --- | --- | --- |
| 1. Check a password | Tap **Show** during sign-in or registration. | Verify the current field without retyping. Leaving the form or backgrounding the page conceals it again. |
| 2. Return to a stop | Open a stop or filtered route, visit Saved routes or Updates, then tap the ScottyGo map link. | The same tab restores that account’s last public map selection. |
| 3. Narrow a search | Search for a term that matches both routes and stops, then tap **Stops**. | Only matching stops remain. Switch back to **All** without typing or fetching again. |
| 4. Decide which bus to walk for | Open **Nearby stops** and compare the walk with the first arrival. | If it may leave before you get there, the row shows a later listed option when available. Walking and arrival times are estimates. |
| 5. Browse a route | Switch between **Stops** and **Buses** in the route explorer. | Jump directly to either list. The stop search stays in place when you come back. |
| 6. Recover arrivals | Keep a stop open while the connection drops, then reconnect or tap **Retry arrivals**. | Last-known arrivals display clock times. A successful empty response shows **No upcoming arrivals**. |
| 7. Share a stop or view | Tap **Share stop** or the map’s share button. | Supported devices open the system share sheet. Other browsers offer a copyable link; canceling the sheet leaves the clipboard alone. |
| 8. Name a daily stop | Under **My places → Saved stops**, open **More** and add a nickname. | The official stop stays visible. Opening and sharing still use its original stop ID. |
| 9. Open a saved route | Choose the map or updates link on a saved-route card. | Open that route directly on the map, including the CMU system where needed, or read its alerts. |
| 10. Catch up on alerts | Filter the inbox, then mark the shown updates as read. | The action applies to the current results. Other routes and future updates keep their own read state. |
| 11. Return after iOS frees memory | Return to the iPhone app after WebKit discards its page. | The app tries to reload the page on return; a repeated failure within a minute offers a manual retry. |

Browser acceptance used the actual built UI with controlled transit responses. In phone-sized WebKit and desktop Chrome, filtering mixed search results used a single request; a six-minute walk surfaced the nine-minute arrival after a two-minute arrival; and switching route tabs retained the stop search. Both browsers restored the public route and stop after visiting Alerts and recovered a stop card from a failed prediction request. At 375 px, the WebKit checks also verified filtered read marks after reload, separate map and alert destinations for a CMU route, and adding, reopening and removing a nickname. The iOS package has separate tests for foreground recovery and repeated termination.

![Phone sign-in with the password visibility control](wireframes/current/iphone-sign-in.png)

On the personal Render deployment, phone-sized WebKit opened stop 7117, returned to that stop from Alerts, and switched between the real 61C stop and vehicle lists. At the time of capture the route showed eight vehicles. Counts change with service.

![Route 61C Stops and Buses tabs in the live phone layout](wireframes/current/iphone-route-tabs.png)

## Realtime bus movement refinement

The map keeps one marker per bus and updates its position between agency reports. This iteration improves how fresh reports reach the browser and how the marker reconciles them:

- Shared PRT and CMU feeds refresh every 15 seconds. The visible map reads cached positions every 5 seconds, with feed health included in the same response. Failed upstream requests back off and honor `Retry-After`.
- When a live trip cannot be matched safely to the static schedule, the bus keeps its measured route and position. Prediction can follow a locally unambiguous path or the shared section of plausible route variants, then waits before their paths diverge.
- An isolated impossible GPS jump is quarantined. A second distinct, consistent measurement can confirm a relocation. Repeated or older measurements retain their original position and source timestamp.
- Small overshoots on a moving route converge by slowing the marker instead of sending it backwards. Significant corrections slide along the route and briefly show **Updating position** in the selected bus card.
- Low-speed traffic and frequent source updates use cadence-aware motion evidence. Repeated confirmed stops suppress GPS wobble; fresh timestamps with unchanged coordinates eventually stop prediction even if a speed value is stuck.
- Route metadata refreshes and reselecting the same route preserve usable motion history. Returning from a hidden tab starts from the last painted point. The heading arrow turns smoothly through the shortest angle and remains steady at rest.
- A prediction that exhausts its evidence shows **Waiting for GPS**. Actual stop reports, route terminals, outages, reduced-motion preferences and bounded prediction horizons remain respected.

The selected approach is a lightweight route-constrained estimator with robust observation filtering and adaptive reconciliation, computed in the browser. Offline-trained models were considered; the project currently has no labelled high-frequency ground-truth trajectory set with which to establish that one would predict more accurately. Agency measurement age remains visible in Details, and all proximity/reporting checks continue to use measured coordinates.

Production checks exposed a provider-data mismatch: at 17:33 UTC on October 24, 2026, the public static feed and 143 live bus records had no matching trip-and-route pairs; 32 live trip IDs referred to other static routes, and 111 were absent. For example, two live 61C buses inherited static 28X and 13 metadata. The API now rejects those cross-route associations, and shared-path prediction handles missing exact trip geometry. The [official PRT developer page](https://rideprt.org/business-resources/web-developer-resources/) linked the same static archive tested in this audit.

### Realtime acceptance

Use cases cover a continuously moving bus with delayed reports, slow traffic with GPS noise, an isolated bad coordinate and recovery, a measured stop and departure, route bends, duplicate/out-of-order data, missing geometry, background return, and refreshed route metadata. The deterministic comparison runs with `node tools/vehicle-motion-replay.mjs --baseline 17a0421`.

| Controlled replay | Previous version | Refined version |
| --- | --- | --- |
| Low-speed noisy traffic: backwards travel over 120 seconds | 81.30 m | 11.30 m |
| Low-speed noisy traffic: frozen display while truth moves | 56.40 s | 9.40 s |
| Low-speed noisy traffic: mean position error | 10.38 m | 4.21 m |
| Isolated impossible fix: largest movement in a 50 ms frame | 1,472.40 m | 3.37 m |
| Missing route geometry: largest movement in a 50 ms frame | 160.00 m | 3.75 m |

These are synthetic regression measurements with known trajectories, not measured accuracy of real buses. Sliding without known geometry adds about 10 m to mean lag in that scenario while removing the abrupt jump. A reported zero speed still takes effect immediately in the model, and an outage eventually holds the marker instead of inventing indefinite travel.

Local acceptance passed the full regression suite (1,357 tests, 20 opt-in tests skipped), including tracker, static/live route compatibility and shared-corridor safeguards. Eleven replay scenarios and 32 replay/safety tests cover the motion behavior. A 390 × 760 browser fixture using the real map provider and production tracker verified continuous movement, one-marker retention through an injected 1.7 km outlier, measured stop/restart, same-route selection, provider outage, and 95–105-second delayed reports. This is desktop browser emulation; physical iPhone validation remains separate.

## Five-iteration rider experience release

All 25 additions below are implemented and accepted through automated behavior tests and local browser checks. Each round contains five independently usable features. Release commits are recorded below; production deployment is verified separately.

| Round | Rider goal and features | Acceptance target | Local acceptance |
| --- | --- | --- | --- |
| 1 — Read and select the map | Unified bus/stop/route overlap chooser; shared-stop deduplication; zoom-aware stop density; route emphasis; selected-stop halo | Every overlapping object can be selected; hidden objects are excluded; the same stop is drawn once; selected context stays visible. | Accepted, 5/5 |
| 2 — Find a place to board | Nearby stop list; search the map area; 5/10/15-minute walking range; current-route filter; next-arrival comparison | Distance-sorted stops respect range and route; area search preserves GPS; independent prediction failures remain recoverable. | Accepted, 5/5 |
| 3 — Explore a route | Route stop browser; current-bus list; nearest boarding stop; explicit bus follow mode; full-route overview | Direction and search work together; lists open the right map object; dragging pauses follow; overview respects visible geometry. | Accepted, 5/5 |
| 4 — Repeat a journey | Saved stops; named planning places; recently viewed routes/stops; named filter presets; share a stop | Browser-local items survive reload, are account-scoped, and reopen current data; shared stop links survive sign-in. | Accepted, 5/5 |
| 5 — Read relevant updates | Saved-route alert scope; read/unread tracking; priority/newest sorting; route grouping; share update summaries | Filters compose without losing updates; changed notices become unread again; shared text contains safe public links only. | Accepted, 5/5 |

### Round 1 — accepted

Shared stops now use one marker with all serving routes; below zoom 14, ordinary stop dots hide while a selected stop retains its halo. Route strokes adapt to zoom and the selected route receives stronger emphasis. Tapping a crowded map point opens **Choose on map**, with separate bus, stop, and route groups. The chooser uses a consistent 24-pixel radius at every zoom and excludes hidden or removed objects.

Acceptance: 547 client tests passed (45 suites), plus lint, TypeScript and production build. A fixed CMU browser fixture at 390 × 760 verified two overlapping buses, one shared stop and two routes; selecting the stop/route invokes the correct action, overview hides ordinary dots, and highlighting retains the stop. Live-map phone acceptance and deployment evidence are recorded with the release commit.

### Round 2 — accepted

**Near me** opens a distance-sorted stop list. Choose an approximate 5, 10 or 15-minute walking range, search the current map center, or return to the current/planned starting point. When a route is selected, switch between that route and all routes. The nearest five stops compare their next arrivals, refreshing every 30 seconds while the panel is visible. Failed predictions remain distinct from a valid empty response; tap any stop to open its full arrival card.

Acceptance: 16 new behavior tests cover range filtering, sorting, cancellation, route scope, independent prediction failures and bounded concurrency. Browser checks at 390 × 760 returned 28 stops for 10 minutes, 3 for 5 minutes, and 2 after filtering to 61C. Area search changed the query center; the original starting point remained available. A stop-row selection centered the map and opened stop 7117. No upcoming arrivals were supplied in this live overnight sample; populated arrivals are covered by deterministic tests.

![Nearby stop comparison on a phone](wireframes/current/nearby-stops-mobile.jpg)

### Round 3 — accepted

**Stops and buses** (in Explore, or on the route card) shows one direction of a route at a time as a line of stops in travel order, with the nearest stop marked and each bus just before the stop it reaches next. It also has a list of buses shown by the map filters, and **Show full route**. Stops are searchable. Their order combines the stop lists of all trips in that direction, starting with the most frequent. Selecting a list item centers its map object. A chosen stop remains marked even outside the current route layer.

The bus card's **Follow** action keeps the displayed bus position centered at most once per second. Dragging pauses it; **Resume** explicitly starts it again. Closing/minimizing the card, selecting a different map target, entering directions, or hiding the bus stops follow mode. It follows the same reported/estimated marker and does not change GPS freshness.

Acceptance: route explorer, vehicle tracker, renderer and provider tests cover cancellation, hidden-direction behavior, stopped follow state, stale selection, and viewport fitting. Phone browser checks used route 61C and bus 3518: switching to Outbound retained the Morewood search and returned stop 7117; list selection opened that bus; Follow → drag → Resume → Stop worked; route overview changed zoom 17 to 11. The selected-stop lifecycle also covers a platform outside the visible layers.

![Stops of route 61C toward McKeesport in travel order on a phone. A live bus stands just before the stop nearest to the rider.](wireframes/current/route-explorer-mobile.jpg)

### Round 4 — accepted

**My places** brings four compact sections to the map: **Saved stops**, **Places**, **Recent**, and **Views**. Stop cards offer **Save stop / Saved** and **Share stop** alongside directions. Open a saved stop to resolve its current transit record and arrivals. Saved places reuse a named planning origin; saved views restore route, transit-system and direction filters. Recent routes and stops provide a quick way back to an earlier selection.

| Shortcut | Limit and behavior |
| --- | --- |
| Saved stops | 20 stops; open, share, or remove them. The card and saved list reflect the same state. |
| Planning places | 8 named locations; save the current planning origin, reuse it, rename it, or remove it. |
| Recent | The latest 8 distinct route/stop selections; reopen an item, remove it, or clear the list. |
| Views | 8 named filter presets; save, apply, rename, or remove them. GPS, account credentials, and schedule dates/times are excluded. |
| Share stop | A public `#/map?stop=...` link containing only the stop ID. It survives sign-in and supports a manual-copy fallback. |

Shortcuts stay in this browser and are separated by immutable account ID. Changing a username preserves them; a different account does not inherit them. Named places contain locations the rider explicitly saves. Corrupt stored entries are discarded, and blocked storage retains changes for the current page session. Background history updates preserve a place-name or rename draft, its caret, and keyboard focus.

Phone browser acceptance verified saving and applying a named CMU campus place, saving a **61C commute** view, reloading, clearing the route filter, and restoring that view. Stop **4407** was saved and shared; the local preview copied exactly `http://127.0.0.1:8180/#/map?stop=4407`, with no rider location or account data. Reload reopened that stop at zoom 16 and retained its map center despite an older saved planning origin. Recent reopening passed for stop 4407 and routes 61A/61C; the selected route and current stop card were restored correctly. Automated checks cover account isolation, bounded storage, draft preservation, cancelled/stale stop lookups, retry, and minimized-card restoration.

![My places with saved commute shortcuts at phone width](wireframes/current/my-places-mobile.jpg)

### Round 5 — accepted

**Saved routes** narrows updates to followed routes; **Unread** shows items still to read. Opening an update marks it read, and **Mark unread** takes that back. Read state survives reload in the same browser and account, and an edited notice becomes unread again. These controls combine with search and All updates / Service alerts / Live updates.

**More options** contains **Your routes first / Newest first** ordering and route grouping. The first puts severe alerts before the rider's own routes, then the others, and notices whose trips have all passed at the end. Newest uses a rider report's creation time or an agency alert's latest supplied active-period start. A notice affecting several routes appears once, under its route combination; in Saved routes mode, followed routes lead the group heading. **Share** opens the device share sheet or copies a brief public summary with the Pittsburgh time, with visible confirmation and a manual-copy fallback.

Local browser acceptance used 14 real agency notices. Searching **Forbes** returned one; marking it read and enabling Unread returned zero. Reloading the full list showed **14 updates · 13 unread**. After following 61C, Saved routes showed one matching notice; grouping placed 61C first in its heading and kept a single card. Share copied its public title, routes, description and agency URL, then displayed **Update summary copied.** At 390 × 760 and 320 × 568, the page had no horizontal overflow. The short-screen map key also moves clear of the left toolbar. Automated tests additionally cover changed-content fingerprints, account separation, corrupt/expired storage, combined filters, sorting, deduplication, refresh focus, safe links, share cancellation and clipboard fallback.

![Transit updates on a phone: one short row per notice, with the rider's own routes first. Real PRT notices of December 24, 2026.](wireframes/current/alerts-mobile.jpg)

### Release commits

| Round | Pushed commit |
| --- | --- |
| 1 — Map clarity and selection | `53998fd` |
| 2 — Nearby boarding | `52355a3` |
| 3 — Route exploration and follow | `19d8f84` |
| 4 — Journey shortcuts | `c9f20c9` |
| 5 — Personal alert inbox | [rider-ux-2026-10-24](https://github.com/Naihe0/s26-fse-scottygo/tree/rider-ux-2026-10-24) |

Final local verification: **1,289 tests passed across 90 suites**, with 20 opt-in tests skipped. ESLint, all three TypeScript configurations, the production build, Windows path validation, and the production dependency audit passed; the audit reported zero vulnerabilities. Browser acceptance covered 320 × 568, 390 × 760 and 1440 × 900 viewports. Each of the first four production rounds passed 15 post-deployment checks covering pages/assets, transit feeds, route catalogs, Atlas persistence, authentication and Maps configuration.

## Map and route discovery

The map starts near your location when permission is available, or near CMU campus otherwise. While nothing is open, a chip names the next bus you can still walk to. Search by route number, route name, stop name, or stop ID; before you type, search offers your saved and recent stops, or the nearest ones. Selecting a result opens that route's or stop's card without requiring you to find it manually on the map.

### Finding and filtering with fewer interruptions

- Search immediately shows a loading state while a short typing pause groups requests. New input cancels an older request; clearing or closing the list prevents late results from reopening it. Failed searches offer a **Try again** action, and empty results suggest another route number or stop name.
- Results distinguish **Routes** and **Stops**. Matching stops start with the nearest and say where their buses go, which tells apart the two sides of a street. Use Up/Down and Enter to select while focus stays in the input, or tap a result to close the phone keyboard. Escape closes the results. Composing text with an input method does not submit partial characters.
- The route picker keeps its search input stable as results change. The selection remains visible in a summary; choose **All routes** to remove the route filter, then apply the draft. A search with no matches includes a clear-search action.
- System and direction panels have descriptive headings, full-row toggles, and explicit **Apply** and **Cancel** actions. Closing or pressing Escape cancels the draft and restores the opening control. An empty selection explains what will disappear; loop shuttles remain visible when both directional filters are off.
- Filter inputs use phone-safe text sizes and controls have generous touch targets. Panels stay within the available viewport, with scrollable content and reachable actions.

These interactions cover the main rider flows: find a route or stop, refine the map, revise a draft without losing the current view, and recover from a failed request in place.

| Control or action | What it does |
| --- | --- |
| Route filter | Choose a route and see when it next leaves the nearest stop each way. Inspect its operating days, first/last trips, directions, alerts, and available detours. |
| PRT / CMU filter | Show either transit system or both. PRT is the default. |
| Direction filter | Show inbound, outbound, or both. CMU loop services may have only one available direction. |
| Shared schedule filters | A shared map URL can carry date/time filters for scheduled service; the current map toolbar exposes route, system, and direction controls. Schedule filters do not simulate future bus positions. |
| Route paths and stops | View colored route geometry, direction cues, stop markers, and available detour overlays. Selected routes receive stronger emphasis. |
| Zoom and recenter | Adjust the view or return to a close view around your location, approximately a 200-meter radius where the viewport allows it. Phones zoom with two fingers or the menu's Zoom row; the location button stays on the map. |
| Filters and map options | One menu beside search for route, system and direction filters, Clear, Map appearance, sharing and the map key. A dot on its button shows that the map is narrowed. |
| Explore | Near me, My places and, with a route chosen, its stops and buses. |
| Next bus | While nothing is open: the soonest bus you can still walk to, with its destination, minutes and walk. Tap it for the nearby stops and their next buses. |
| Selection chips | A route, stop or bus you put away waits as a named chip above the open card or at the bottom of the map. Tap it to reopen that card. |
| Map key | Explain route, stop, bus, estimated-position, delayed-position, and personal-location symbols. |
| Clear all filters | Restore default route/date/time/system/direction filters and close their panels. A chosen planning location is preserved. |
| Copy view link | Share the current route and filters. Coordinates, planned locations, query strings, and account tokens are excluded. A manual-copy dialog appears if clipboard access fails. |
| My places | Open saved stops, named planning places, recent selections, and saved map-filter views. |
| Share stop | Copy a link to one public stop; the receiving browser resolves the current record before opening its card. |
| Browser Back / Forward | Restore the previous route/filter or shared-stop view. Shared views and stop links also survive the sign-in flow. |

### Current desktop map

![Current desktop map with search, the menu beside it, Explore and the next bus](wireframes/current/map-desktop.jpg)

### Current phone layout

![The same map at phone width, above the section bar](wireframes/current/map-mobile.jpg)

The screenshots are captures of the current app in a local preview, replacing the historical design mockups. The location is a fixed CMU demonstration point, not a user's personal location. Bus data and agency notices come from public feeds and are snapshots rather than fixed examples.

## Map appearance

**Map appearance** opens from the filters and map options menu. Choose the base and overlay separately; both choices preserve ScottyGo buses, platforms and route selection. Satellite includes street names. **Stronger street labels** increases road-map text contrast. These display preferences stay in the same browser; private browsing or blocked storage falls back to the current session. **Focus on map** temporarily hides search, filters and discovery tools, retaining transit markers, zoom, GPS and the **Show map controls** button. Escape also restores the controls. Opening the starting-point picker, a route explorer or a report dialog restores the tools automatically without taking keyboard focus away from that flow. **Reset appearance** returns to streets with no extra overlay.

![Map appearance choices on the live map in phone WebKit.](wireframes/current/map-appearance-phone.png)

![Focus on map keeps tracking, the route, zoom and location controls visible.](wireframes/current/map-focus-phone.png)

## Live buses and movement

Each bus has **one circular marker**, containing a bus symbol, with a triangle indicating its heading when known. Tapping it centers and zooms the map to that bus. Its compact card identifies the route/bus and the position state, with **Report** and **Alerts** actions immediately available. Expand **Details** for additional tracking information. The map's tracking banner provides a brief status; tap it to see more information. Keyboard users can open either disclosure and close it with Escape.

Between actual GPS reports, the marker estimates motion along the known route. It uses the trip's shape when available, observed route progress, heading, speed, and stop information. Eligible moving buses continue updating between network refreshes, including when the latest report is already delayed on arrival. New actual reports correct the **same marker** by sliding it toward the updated position. No separate predicted or actual marker is drawn.

Reported, estimated, and delayed states remain distinguishable. A delayed position can remain visible for up to 15 minutes; an authoritative healthy feed can remove a bus that is no longer present. Predicted movement slows near mapped stops, and a reported next stop can trigger a brief dwell before departure. Explicit stopped/zero-speed observations hold position. Prediction also stops when evidence is too weak, a terminal is reached, or its time/distance bounds are exhausted. A provider outage pauses the marker where it is until a distinct report arrives. Animation honors reduced-motion preferences and pauses in hidden tabs.

The moving icon is an estimate, not a new GPS measurement. It does not change the source report time, arrival predictions, or the real coordinates used to check whether a rider is near a bus.

### Selected bus and details

![A bus of route 61C on the map. Its card says where it goes and names its next stop with the minutes until then; details expand. Real map and live PRT data.](wireframes/current/bus-details.jpg)

## Stops, arrivals, and walking

Select a stop to see its upcoming arrivals. Each names its route, where the bus goes and when it leaves, with delay indicators and the walking margin when a starting location is available. The stop stays visible above its card. Predictions refresh while the stop card remains open. Empty results and unavailable data have separate messages; a scheduled route is not a promise that a live bus or arrival estimate currently exists.

When PRT cancels a listed trip, the trip reads **Not running today** next to its original time. It cannot be selected, and no list, chip, reminder or walking estimate treats it as the next bus. A recent vehicle report for that trip can restore it. Repeated old positions leave the cancellation in place. ScottyGo marks a trip only when the notice's date, route, direction and times fit exactly one in the timetable.

Select one arrival and choose **Watch departure** for a larger countdown, its Pittsburgh clock time and an optional 2- or 5-minute reminder. Timed reminders need the card open. Cancellation alerts continue on a minimized stop while the map is visible. Tap its chip to review another bus, the walk and the available margin. **Watch** with the suggested time switches visits. **All arrivals** ends the watch. **Share departure** provides a public stop link and a summary.

**Save stop** keeps the stop in My places; **Saved** removes it when tapped again. **Share stop** copies a public stop link. These controls remain usable after minimizing and restoring the card, including when a previous copy operation was still pending.

Nearby-stop discovery lists the next three buses at each stop. It uses the current or planned starting point and respects the selected filters. A rider can choose **Set a different location** through Places search, then return to **Current Location** later. A planned point helps with route discovery and walking directions, but does not grant GPS access or establish proximity for a bus report.

Directions shows the whole walking path above its card, with distance, duration and estimated arrival at the numbered stop in Pittsburgh time. The location button brings the path back into view. Open **Steps** to see the directions supplied for that path. Selected departures from an available prediction feed show the estimated time left after the walk. When that feed pauses, last-known departures keep their Pittsburgh clock times and give no boarding-margin claim; expired estimates say **Estimate passed**. **Hide details** leaves distance, duration and any route warnings visible. GPS updates support progress and rerouting. Loading can be cancelled; failed requests time out and restore the map rather than leaving it locked. Exiting directions restores the latest selected map filters.

## Location access and recovery

Your location uses a distinct high-contrast marker and accuracy treatment. Recenter explicitly requests a closer view; ordinary GPS updates do not repeatedly take over your chosen zoom or interrupt a selected stop or active directions.

The header shows **GPS blocked**, **GPS timeout**, **No GPS fix** or **No GPS** when location fails in the background. Tap the status to open recovery options, including a manual starting point. A failed recenter request opens help directly. **Try again** keeps the current stop selected. A successful fix removes the status. Blocked permission has extra settings guidance because both browser and device permissions need to allow access.

On phones, controls and sheets use the available viewport and safe-area spacing. Keyboard focus, touch targets, wrapping text, and reduced motion are supported. Desktop browser tests at phone dimensions do not replace acceptance on a physical iPhone.

## Alerts and rider updates

The **Notifications** page offers **All updates**, **Service alerts**, and **Live updates**. Search remains within the selected view. Service alerts come from PRT; live updates are rider reports from the last 30 minutes.

- Each update is one row that says what changed. The rider's own routes come first; notices that are over come last. Tap a row for the rest.
- PRT's shorthand is put in plain words where its meaning is clear, such as **2 trips not running today** with their directions and times. The agency's own text stays in the open update. The same notices mark those trips where arrivals are listed.
- Agency cards identify affected routes and show supplied effect, cause, severity, and notice dates when available. Missing metadata is not invented. Large route lists expand on demand.
- Explicit HTTP(S) links in agency text and rider comments are clickable. Unsafe link schemes and embedded markup are not executed. Agency-source links open separately; route chips open the affected route on the map.
- Rider cards identify the bus, route, reported changes, and age. They remain distinct from agency alerts. Relative time is accompanied by an accessible absolute timestamp.
- Saved routes (signed in) and Unread filters combine with the update type and search. Opening an update marks it read, and it can be marked unread again; read state is local to this browser, per account or for guests, and a guest's read marks move into the account at sign-in. Changed notices become unread again.
- **Save** keeps up to 30 notice copies in a Reading list in this browser, one per account and one for guests. Successful feed checks update matching saved content; missing notices remain readable with a saved-copy label, while failed checks leave current availability unverified. Remove a saved copy explicitly; a full list preserves existing copies.
- Returning to the same inbox history entry within 30 minutes restores its filters, open details and reading position. A new interaction takes priority over a delayed restoration.
- More options controls the order and route grouping. Multi-route notices keep one card and one count. Share provides a short public summary through the device share sheet, clipboard, or manual copy.
- Refresh, foreground polling, and live events update results without clearing the search or expanded details. If one source fails, successful data remains visible with a source-specific message.
- Foreground popups link to the route and update history. They are bounded and deduplicated, pause dismissal while being read or focused, and can be dismissed directly.

### Current alert center

![An open update: two 61C trips that do not run, by direction and time, the agency's own text, and actions to mark it unread, share or save it. Real PRT notices of December 24, 2026.](wireframes/current/alerts.jpg)

Rider reports appear in the open website or iPhone app. Optional lock-screen alerts cover cancellations and reinstatements of a single PRT visit in UC10-A9. Maps require a network connection.

## Saved routes and reports

The **Subscriptions** page saves up to **10 routes per account**. Add a PRT or CMU route, open its map, remove it, or mute its foreground popups. Saved routes persist on the server, so they need an account; signed out, the page explains what saving adds and offers **Sign in** or **Create an account**. Popup choices are scoped to the signed-in account in this browser and do not remove the saved route. Each card shows whether popups are on, muted, or paused until a local clock time. **Popup options** offers a one-hour pause and immediate resume; open pages synchronize and resume automatically at expiry. **Undo removal** restores the most recently removed route and its previous popup setting until another removal or page exit.

Saved-route cards use short readable dates. Tap a date to show its exact Pittsburgh timestamp; narrow layouts keep the route name and direct actions available.

The add-route sheet marks successful additions as **Saved**, preserving the current search, scroll position, and focus. Removal uses the explicit action on a saved-route card. Loading, no saved routes, no search matches, and request failure have distinct messages; failed loads can be retried in place. A failed save keeps the route available to try again.

![Current saved-route card with readable date disclosure and direct route actions](wireframes/current/saved-routes.jpg)

To report bus conditions, select a bus and open its report action. Choose any combination of crowdedness, priority-seat availability, vehicle condition, and an optional comment of up to 200 characters. At least one answer is required. The normal proximity limit is half a mile from the bus's reported location; the browser also requires usable GPS and a recent bus report. Delayed or predicted display coordinates never substitute for measured proximity. Administrators have a server-side proximity exemption, but still use the browser's location/freshness safeguards.

Changed conditions create a live route update. An identical condition report does not create another notification. Comments pass moderation; a flagged comment can be omitted while valid condition answers are accepted. The submission result explains that outcome.

## Accounts and navigation

Registration requires a unique username, a CMU email address, a valid password, and the terms flow. Inline validation explains invalid fields. Sign in, sign out, page navigation, a map tour offered on the first visit, and account editing are available from the app shell. The map, alerts and My places work without an account; see [Who needs an account](#who-needs-an-account).

Short feedback uses one dismissible message at a time, with a timeout that pauses while hovered or focused. Map message dialogs move focus to their confirmation button, or to an offered action such as **Sign in**, keep background controls inactive, and return focus when closed with OK, Not now or Escape.

| Role / state | Available account actions |
| --- | --- |
| Member or Coordinator | View and edit their own username, CMU email, and password; deactivate their own account. Coordinator currently has the same account-management scope as Member. |
| Administrator | Search/select users, edit accounts, change Active/Inactive status, and assign Member, Coordinator, or Administrator privilege. |
| Inactive account | Cannot authenticate or keep using an active session; an administrator must reactivate it. |

The last active administrator cannot be removed through deactivation or demotion. Password changes revoke previous sessions; account changes are reflected in connected views. Optional account-status emails are sent only when the deployment has email configured. Changing a username preserves the immutable account identity and saved routes.

## Operational visibility and limitations

The [memory dashboard](https://scottygo-ningrui.onrender.com/transit/memory/dashboard) shows process memory, historical samples, peak context, and CSV export. It complements the transit health endpoint described in [API.md](API.md).

Live transit and directions depend on their upstream services and the network. Startup can temporarily show no route data while GTFS and caches load. The app distinguishes readiness, delayed measurements, provider failure, and valid empty results where those signals are available. A Free Render service can sleep; the foreground app cannot guarantee continuous background delivery while its server is asleep.
