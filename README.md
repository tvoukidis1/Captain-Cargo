# Captain Cargo

An all-in-one tool for shipping companies: track vessels, price chartering offers, and visualize routes.

## Current state

Static frontend (plain HTML/CSS/JS, no build step). No backend yet — everything persists to
`localStorage` in the browser.

The app is vessel-first: pick or create a vessel profile, then build voyage estimations for it
through a guided step flow, saved to that vessel's Ship Dashboard.

- **Vessels** — manage vessel profiles, added or edited through a two-step flow (mirroring the
  voyage wizard's step indicator):
  1. **Identify the Ship** — Name, IMO, MMSI, and required DWT. An "Look Up on aisstream.io"
     button searches for the ship's static data (name/IMO/call sign) by MMSI (API key set on
     Settings) — see "Background AIS tracking" below for how this actually behaves; a "Find DWT"
     link opens VesselFinder (free, no login, opens the ship's page directly from its IMO
     number) since no free source publishes a bulk-downloadable DWT database. DWT sets the
     vessel's **size class** (the standard trade ladder in `js/vessel-classes.js`: Handysize,
     Handymax, Supramax, Ultramax, Panamax, Kamsarmax, Post-Panamax, Capesize/Suezmax, VLCC/VLOC,
     ULCC/Valemax), shown live as you type.
  2. **Speed & Consumption** — ballast/laden speed, VLSFO/MGO consumption at sea and in SECA,
     and port VLSFO/MGO burn rates (idle vs. working cranes). For a **new** vessel these start
     completely blank rather than silently defaulted — a "Prefill Typical Values for `<class>`"
     button fills all twelve fields with the current standard figures for that size class (see
     Settings below), which you then review and adjust; Save is blocked until every field has a
     real number. Editing an existing vessel shows its actual saved figures here, not blanks.
     Back/Continue between steps preserve whatever's been entered, even if incomplete.
  Opening a vessel's card selects it and jumps to its Ship Dashboard; Edit is a button, Delete
  is a small trash icon in the card's top-right corner (deliberately away from the primary
  actions, with a confirm — deleting a vessel cascades to delete its saved voyage estimations).
  "Export Fleet" downloads every vessel profile and saved voyage as one JSON file; "Import
  Fleet" merges one back in (anything sharing an id with what you already have is overwritten,
  everything else is added) — the only way to move a fleet between browsers, devices, or
  installs, since otherwise everything lives only in that one browser's `localStorage`.
- **Ship Dashboard** — the selected vessel's home: its saved voyage estimations (name, created
  date, route, TCE $/day, net profit, total days), each with Open (jump straight to the cached
  Review), Duplicate, or Delete. "+ New Voyage Estimation" starts the step flow below.
- **Map** — a standalone quick-and-dirty route calculator, independent of any vessel or voyage
  estimation: the same multi-stop voyage table, port search, sea routing, canal checkboxes, and
  SECA/HRA overlays as the wizard's Route step, for when you just want a distance/SECA/HRA
  number without setting one up. `js/map.js` is a factory (`createInstance`) so this tab and the
  wizard's embedded Route step are genuinely independent map/route state — plotting a route here
  doesn't touch an in-progress voyage estimation and vice versa — while sharing the expensive
  cached resources (searoute-ts, the maritime network graph, the port index) that are loaded
  once regardless of how many instances exist. If a vessel happens to be selected, its size-class
  routing restrictions still apply here too.
- **Voyage wizard** (opened from Ship Dashboard or Charter Offer, no separate tab) — a guided,
  one-thing-at-a-time flow instead of a single long form:
  1. **Route** — the same multi-stop voyage table as before: typed rows (Start–Port, Start–
     Vessel, Load, Discharge, Bunkering Stop, Waypoint) with search-as-you-type over ~1,600
     UN/LOCODE ports, real sea routing via [searoute-ts](https://github.com/mayurrawte/searoute-ts)
     (self-hosted 20km Eurostat maritime network), Suez/Panama tick boxes, Corinth/Messina
     always avoided, SECA/HRA overlays. The selected vessel's size class **automatically
     restricts routing**: above Suezmax (~200k DWT) the Suez box is locked off and the route
     goes around the Cape of Good Hope; above Neopanamax (~120k DWT) Panama is locked off
     (around South America); above Kielmax (~35k DWT) the Kiel Canal is avoided (around the
     Skaw) even though it has no checkbox; above Seawaymax (~30k DWT) a Great Lakes stop is
     rejected outright with an explanatory error, since the St. Lawrence Seaway locks
     physically won't fit the ship. A note under the canal boxes states the class and any
     limits, and the blocked restrictions are re-derived from the vessel at plot time (the
     locked checkboxes are cosmetic, not the source of truth). A "Start – Vessel" row never
     blocks Plot Voyage waiting on a live position — it uses whatever's cached (instant) and
     fails fast with an actionable message if there isn't one yet; a "Get Live Position" button
     on the row starts a background search (see "Background AIS tracking" below) and the row
     updates itself once one arrives. Plot Voyage, then Continue.
  2. **Loading** — one screen per Load stop found in the route (quantity, rate, waiting days,
     laytime term, equipment, port cost).
  3. **Discharge** — the same, one screen per Discharge stop.
  4. **Commercial & Costs** — cargo quantity, freight rate, address/brokerage/extra commission,
     VLSFO/MGO bunker prices, weather margin, canal and misc costs. Bunkering-stop cost/delay
     from the route are folded in automatically.
  5. **Review** — full trip/financial breakdown (mirrors the `TCE_calc.xlsx` reference sheet,
     cross-checked against a second `Voyage Calculator` reference workbook): ballast + laden
     days with SECA split, port time, bunker consumption/cost, gross freight, commissions, net
     result, TCE $/day, plus the hero/KPI/cost-breakdown view. A **Goal Seek** control solves
     the freight rate for a target TCE exactly (TCE is linear in the rate). A read-only route
     map (the same leg data drawn on the Route step) sits above the trip details so you can see
     the voyage without stepping back. Save writes the voyage estimation to the vessel's Ship
     Dashboard.
  Back/Continue between steps preserve entered values; laytime term multipliers come live from
  Settings.
- **Charter Offer** — paste a raw freeform charter offer (e.g. `QNTY : 8,000 MT - 10,000 MT`,
  `POL : KANDLA`, `LOAD RATE : 500 MT PER HOOK SATPMSHEX EIU`, `ADC : 2.50% + 1.25% MMC`) and
  click Parse. Recognized labels (QNTY/QTY, CARGO, POL, POD, LOAD/DISCHARGE RATE, LAYCAN, ADC/
  COMMISSION, FRT, VESSEL — plus common synonyms) are pulled into an editable review panel:
  quantity range, cargo, POL/POD with inline port autocomplete, load/discharge rate with a
  warning if the parsed unit isn't already mts/day (e.g. "per hook" can't be converted without
  knowing gang/hook count), laytime term (detected from compound strings like `SATPMSHEX`), and
  address/extra commission split on `+`. Unrecognized lines are listed so nothing parsed
  silently gets dropped. A vessel-picker dropdown at the top lets you choose (or switch) which
  vessel the offer applies to right from this tab. Apply opens the voyage wizard at the Route
  step with POL/POD and the parsed rate/term/commission fields pre-filled.
- **Settings** — app-wide configuration, persisted in `localStorage`.
  - **Laytime Term Multipliers** (SHINC ×1.0 / SHEX ×1.4 / SATPM SHEX ×1.25 / SATNOON SHEX ×1.3
    / THUNOONSHEX ×1.45) used by every voyage calculation; edit and Save, or Reset to Defaults —
    the wizard's Loading/Discharge term dropdowns read the current values live.
  - **AIS Tracking (aisstream.io)** — the API key shared by every vessel's "Look Up on
    aisstream.io" button and the Route step's "Start – Vessel" live-position stops, with a
    "Check API Key" button that confirms it connects.
  - **Standard Consumption by Vessel Class** — a collapsible fold (`<details>`) per size class
    holding the twelve speed/consumption figures the Vessels tab's "Prefill Typical Values"
    button uses. Ships with built-in rough dry-bulk-carrier rule-of-thumb defaults
    (`js/vessel-classes.js`'s `DEFAULT_TYPICAL_CONSUMPTION`); editing and saving a class stores
    only the diff against those defaults (`getTypicalFigures`/`setTypicalFigures`/
    `resetTypicalFigures`), so a future change to the built-ins still shows through for any field
    you haven't touched. Reset (per-class or all) restores the built-in figures.

## Running locally

No build step required. Serve the folder with any static server, e.g.:

```
npx serve .
```

or

```
python -m http.server 8000
```

Then open the printed URL in a browser.

## Installing as an app

Served over `http://` or `https://` (not a raw `file://` double-clicked `index.html` —
service workers don't run there), the browser will offer to install Captain Cargo as a
standalone app (Chrome/Edge: an install icon in the address bar; mobile: "Add to Home Screen").
`manifest.json` + `service-worker.js` + `icons/` make this work:

- **`manifest.json`** declares the app name, theme colors, and the two hand-generated icon
  PNGs (`icons/icon-192.png`, `icons/icon-512.png` — drawn pixel-by-pixel in
  `make_icons.js`-style Node with zero image-library dependencies, not hand-designed art).
- **`service-worker.js`** precaches the app's own files (every `js/*.js`, `css/styles.css`,
  `data/marnet-20km.json`, the manifest, the icons) on install, so the installed app still
  loads with **no network at all**. Everything else — Leaflet, searoute-ts, the port database,
  OpenStreetMap tiles, and of course any live aisstream.io/AIS data — is cached
  opportunistically as you use it (cache-first), so those still need real internet the first
  time, and continued map-tile/routing use while fully offline is only as complete as what's
  already been fetched once. This isn't a fully offline-capable app, just one that survives a
  flaky connection and installs like a native one.
- **Cache versioning**: bump the `VERSION` constant at the top of `service-worker.js` whenever
  you change any precached file and want installed users to pick it up — the service worker
  otherwise keeps serving what it cached at install time indefinitely (this bit me during
  development: editing a JS file without bumping `VERSION` silently kept serving the old one).

## Roadmap / open items

- **AIS integration uses aisstream.io (free) instead of a paid provider.** `js/aisstream.js`
  wraps their WebSocket feed (`wss://stream.aisstream.io/v0/stream`) — the browser connects
  directly, no backend proxy or paid account needed. It's a live stream, not a REST call: you
  subscribe (API key + a worldwide bounding box + an MMSI filter) and wait for the vessel to
  actually transmit — static data (`ShipStaticData`: name, IMO, call sign, draught) broadcasts
  roughly every 6 minutes, position (`PositionReport`) more often but only while underway — and
  coverage is volunteer-receiver-fed, so a lookup can genuinely take a while or never resolve if
  the vessel is out of range. **DWT is never available from AIS** regardless — deadweight isn't
  part of the AIS static data message at all — so it's always entered by hand.
  - **Background AIS tracking.** Neither lookup blocks the UI waiting on one of these: clicking
    "Look Up on aisstream.io" or "Get Live Position" starts a 5-minute background search
    (`trackVesselInfo`/`trackPosition`) that keeps running even if you navigate away, and caches
    whatever it finds to `localStorage` the moment it arrives (`getCachedVesselInfo`/
    `getLastKnownPosition`) so it's instantly available next time — and so Plot Voyage never
    waits on a fresh lookup, only ever consuming whatever's already cached. Calling either
    tracker again for an MMSI that's already searching returns the same in-flight search instead
    of opening a second socket. API errors from the socket are surfaced verbatim in the UI.
- **Port database.** `js/ports.js` has a small hardcoded fallback list on top of the ~1,600-port
  searoute-ts CDN database. Consider a fuller port database (with standard port costs) as usage
  grows.
- **Route realism.** Sea routing uses a self-hosted 20km-resolution Eurostat maritime network
  (`data/marnet-20km.json`, converted from `marnet_plus_20km.gpkg` with pass-label tags
  preserved — the tags are what make canal restrictions work), falling back to the library's
  bundled 100km grid if that file fails to load. More passages are restrictable than the canal
  tick boxes expose (Gibraltar, Bosporus, Bab-el-Mandeb, Malacca, Dover, Kiel, Bering,
  Magellan, NW/NE Passage) — extend the restrictions logic in `plotVoyage()`. The Messina
  avoidance is a bbox check + re-route via fixed waypoints around Sicily, since Messina isn't
  a labelled passage in the network. Drawn legs get one gentle smoothing pass
  (`smoothLatLngs()`) that rounds hard kinks between adjacent long open-sea segments and
  densifies them along great circles — it only ever nudges points partway along real edges the
  router returned, never invents a shortcut.
- **HRA boundaries are anchored, not authoritative.** `js/hra.js`'s Gulf of Aden/Somali Basin
  and Gulf of Guinea outlines use the current published corner points from Joint War Committee
  circulars (the 2023 Indian Ocean reduction line, the Gulf of Guinea redraw), with a
  hand-traced coastline filling in between — real anchors, but still not the full legal
  listed-area text, which shifts over time. HRA mileage is shown per leg but not yet costed
  (war-risk premium input would be the next step).
- **SECA boundaries use official coordinates where published, sketched ribbons elsewhere.**
  `js/seca.js`'s Hawaii/Caribbean zones use the exact vertex lists from MEPC.1/Circ.723 and
  MEPC.1/Circ.755 (downsampled where the originals zigzag around reefs at sub-nautical-mile
  spacing). The North American Pacific and Atlantic+Gulf zones are each a single "ribbon"
  polygon: the outer edge follows the internationally recognized 200nm ECA boundary — including
  the squeeze through the Florida Straits, where the boundary runs along the US–Cuba/US–Bahamas
  maritime midline so Havana and Nassau stay outside — and the inner edge runs a little inland
  of the coast so estuary/river ports (New Orleans, Houston, Puget Sound, Cook Inlet) stay
  inside without tracing every bay. Earlier hand-traced rings kept self-intersecting, which
  silently breaks the ray-casting point-in-polygon test, so every zone ring is now validated at
  load (`ringSelfIntersects`) with a console warning if an edit ever reintroduces a crossing —
  this validator immediately caught a duplicated closing vertex in the official Hawaii list and
  a downsampling error that cut San Juan out of the Caribbean zone. Baltic/North Sea/
  Mediterranean use the exact strait/parallel boundaries from MARPOL Annex VI reg. 14.3,
  connected with a generous hull instead of a fine coastal trace. All of this is verified
  against a ~35-point battery of real port coordinates (plus negative controls like Havana,
  Nassau, Cancun, Bermuda, and open-ocean points) in-browser. Still not legal-grade precision,
  and newer ECAs (Norwegian Sea, Canadian Arctic) aren't included yet.
- **No EU ETS / carbon cost.** The reference `Voyage Calculator` workbook has an EUA (EU
  Emissions Trading Scheme) cost line that this app doesn't model yet.
- **No demurrage/despatch.** Laytime terms only scale port time; a laytime statement
  (demurrage/despatch settlement) is a natural next step.
- **Persistence.** Vessels, voyages, and settings live in `localStorage` only — nothing is
  shared across devices/users automatically. The Vessels tab's Export/Import Fleet buttons are
  the manual workaround (download a JSON snapshot, load it into another browser/device/install);
  a real backend + database would be needed for automatic multi-device sync or a multi-user
  version.

## Project structure

```
index.html
manifest.json           PWA manifest (name, theme colors, icons)
service-worker.js       offline/installable caching (app shell precached, CDN/tiles runtime-cached)
icons/                  icon-192.png, icon-512.png (hand-generated, see Installing as an app)
css/styles.css
data/marnet-20km.json   20km Eurostat maritime network (see scripts note below)
js/
  app.js            tab navigation (NavModule), module init
  utils.js          haversine distance, number/currency formatting, id generation, form helpers
  settings.js        Settings tab (laytime multipliers, AIS key, standard consumption by class)
  ports.js           built-in port reference list
  seca.js            approximate SECA zone polygons, map overlay, route SECA-mileage calc
  hra.js             approximate HRA/war-risk polygons, map overlay, route HRA-mileage calc
  voyage-calc.js      pure TCE calculation engine (computeVoyage, goal seek solver)
  vessel-classes.js   DWT size-class ladder, canal/passage DWT limits, standard consumption table
  aisstream.js        aisstream.io WebSocket AIS feed wrapper (vessel lookup, live position)
  vessels.js          Vessels tab (2-step vessel profile wizard, selected-vessel state)
  map.js              route-plotting engine as a factory (createInstance) — powers both the
                       standalone Map tab and the wizard's embedded Route step as independent
                       instances sharing cached searoute-ts/network/port-index resources
  wizard.js           voyage estimation step flow (Route/Loading/Discharge/Commercial/Review)
  ship-dashboard.js   Ship Dashboard tab (saved voyage estimations per vessel)
  dashboard.js        shared results view (hero profit, KPI row, cost breakdown) — used by
                       the wizard's Review step and Ship Dashboard's saved-voyage view
  offer.js            Charter Offer tab (freeform offer text parser)
```
