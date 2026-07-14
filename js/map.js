// Route-plotting engine, usable as more than one independent instance so the voyage wizard's
// embedded Route step and the standalone "Map" tab's quick calculator can each have their own
// map/stops/route state without stepping on each other. Expensive shared resources (the
// searoute-ts library, the maritime network graph, the port search index) are loaded once at
// module scope and reused by every instance; `createInstance(mountId)` builds everything that
// genuinely needs to be per-instance (the Leaflet map, the stop list, the last-plotted route).
const MapModule = (() => {
  const SEAROUTE_CDN = "https://cdn.jsdelivr.net/npm/searoute-ts@2.2.0/+esm";
  const PORTS_CDN = "https://cdn.jsdelivr.net/npm/searoute-ts@2.2.0/ports/+esm";
  // Self-hosted 20km-resolution Eurostat maritime network (converted from
  // marnet_plus_20km.gpkg) — much finer coastal routing than the library's
  // bundled 100km grid. Resolved relative to the page so it works when the
  // app is served from a subpath (e.g. GitHub Pages).
  const NETWORK_URL = new URL("data/marnet-20km.json", window.location.href).href;

  // Large vessels can't transit the Corinth Canal, so it is always restricted.
  const BASE_RESTRICTIONS = ["corinth"];

  // The Strait of Messina is avoided by larger vessels but isn't a named passage in
  // searoute-ts, so legs crossing this bbox are re-routed around Sicily via the Strait
  // of Sicily (west waypoint) and south of Sicily (east waypoint), ordered by heading.
  const MESSINA_BBOX = { latMin: 37.85, latMax: 38.45, lonMin: 15.1, lonMax: 16.0 };
  const SICILY_WP_WEST = [11.3, 37.3];
  const SICILY_WP_EAST = [15.3, 36.4];

  const STOP_TYPES = [
    { value: "start-port", label: "Start – Port (ballast)" },
    { value: "start-vessel", label: "Start – Vessel (live AIS position)" },
    { value: "load", label: "Load" },
    { value: "discharge", label: "Discharge" },
    { value: "bunker", label: "Bunkering Stop" },
    { value: "waypoint", label: "Waypoint (route via)" },
  ];

  const STOP_COLORS = {
    "start-port": "#9db4c9",
    "start-vessel": "#9db4c9",
    load: "#2fb6a3",
    discharge: "#e0a53c",
    bunker: "#9085e9",
    waypoint: "#6a7f94",
  };

  // ---- Shared caches (loaded once, reused by every instance) --------------------------

  let seaRouteFn = null;
  let networkPromise = null;
  let portIndex = [];
  let portByLabel = new Map();
  let sharedInitDone = false;

  async function getSeaRoute() {
    if (!seaRouteFn) {
      const mod = await import(SEAROUTE_CDN);
      seaRouteFn = mod.seaRoute;
      if (!networkPromise) {
        // Kick off the fine-network load; on failure fall back to the bundled 100km grid.
        networkPromise = mod.loadNetwork(NETWORK_URL).catch(() => null);
      }
    }
    return seaRouteFn;
  }

  async function getNetwork() {
    if (!networkPromise) await getSeaRoute();
    return networkPromise;
  }

  function buildPortIndex(extra) {
    const seen = new Set();
    const seenNames = new Set();
    const entries = [];
    const add = (name, country, lat, lon, code) => {
      const dedupeKey = `${name.toLowerCase()}|${country.toLowerCase()}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      seenNames.add(name.toLowerCase());
      const label = `${name} (${country})`;
      entries.push({ name, country, lat, lon, code: code || null, label });
    };
    if (extra) {
      for (const [code, p] of Object.entries(extra)) {
        add(p.name, p.country, p.coordinates[1], p.coordinates[0], code);
      }
    }
    // The local fallback list only fills names the UN/LOCODE database doesn't already cover.
    PORTS.forEach((p) => {
      if (!seenNames.has(p.name.toLowerCase())) add(p.name, p.country, p.lat, p.lon);
    });
    entries.sort((a, b) => a.label.localeCompare(b.label));
    portIndex = entries;
    portByLabel = new Map(entries.map((e) => [e.label.toLowerCase(), e]));
  }

  async function loadPortDatabase() {
    try {
      const mod = await import(PORTS_CDN);
      buildPortIndex(mod.PORTS);
    } catch {
      // CDN unavailable — keep the small built-in list.
    }
  }

  // Runs once total, regardless of how many instances call init().
  function ensureSharedInit() {
    if (sharedInitDone) return;
    sharedInitDone = true;
    buildPortIndex(null);
    loadPortDatabase();
  }

  // ---- Shared stateless helpers ---------------------------------------------------------

  function newStop(type) {
    return { id: Utils.uid(), type, text: "", port: null, vesselId: "", cost: 0, delay: 0 };
  }

  function escapeAttr(str) {
    return (str || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  // Ranked port search: exact name-prefix matches first, then substring/code matches.
  function searchPorts(query, limit = 12) {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    const starts = [];
    const contains = [];
    for (const p of portIndex) {
      const name = p.name.toLowerCase();
      const label = p.label.toLowerCase();
      if (name.startsWith(q)) starts.push(p);
      else if (label.includes(q) || (p.code && p.code.toLowerCase().includes(q))) contains.push(p);
      if (starts.length >= limit) break;
    }
    return starts.concat(contains).slice(0, limit);
  }

  function getPortByLabel(label) {
    return portByLabel.get((label || "").trim().toLowerCase()) || null;
  }

  function polylineNm(latLngs) {
    let nm = 0;
    for (let i = 1; i < latLngs.length; i++) {
      nm += Utils.haversineNm(latLngs[i - 1][0], latLngs[i - 1][1], latLngs[i][0], latLngs[i][1]);
    }
    return nm;
  }

  // The routing network's open-ocean edges are long and sparse, so raw paths show
  // hard kinks at graph nodes. Round those corners (only where BOTH adjacent
  // segments are long — near coasts and canals the segments are short, so those
  // stay untouched), then densify along great circles so long edges render as
  // curves instead of straight Mercator chords.
  function smoothLatLngs(latLngs) {
    const OPEN_SEA_NM = 60;
    let pts = latLngs;

    for (let iter = 0; iter < 2; iter++) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length - 1; i++) {
        const [pLat, pLon] = pts[i - 1];
        const [cLat, cLon] = pts[i];
        const [nLat, nLon] = pts[i + 1];
        const dPrev = Utils.haversineNm(pLat, pLon, cLat, cLon);
        const dNext = Utils.haversineNm(cLat, cLon, nLat, nLon);
        if (dPrev > OPEN_SEA_NM && dNext > OPEN_SEA_NM) {
          out.push(Utils.gcPointAt(pLat, pLon, cLat, cLon, 0.75));
          out.push(Utils.gcPointAt(cLat, cLon, nLat, nLon, 0.25));
        } else {
          out.push(pts[i]);
        }
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }

    const dense = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [aLat, aLon] = pts[i - 1];
      const [bLat, bLon] = pts[i];
      const d = Utils.haversineNm(aLat, aLon, bLat, bLon);
      const steps = Math.max(1, Math.ceil(d / 30));
      for (let s = 1; s <= steps; s++) {
        dense.push(Utils.gcPointAt(aLat, aLon, bLat, bLon, s / steps));
      }
    }
    return dense;
  }

  function crossesMessina(coords) {
    return coords.some(
      ([lon, lat]) =>
        lat >= MESSINA_BBOX.latMin && lat <= MESSINA_BBOX.latMax &&
        lon >= MESSINA_BBOX.lonMin && lon <= MESSINA_BBOX.lonMax
    );
  }

  function routeLeg(seaRoute, from, to, restrictions, network) {
    const opts = {
      units: "nauticalmiles",
      antimeridian: "unwrap",
      returnPassages: true,
      restrictions,
    };
    if (network) opts.network = network;
    let route = seaRoute([from.lon, from.lat], [to.lon, to.lat], opts);
    if (crossesMessina(route.geometry.coordinates)) {
      const eastbound = from.lon <= to.lon;
      const [w1, w2] = eastbound ? [SICILY_WP_WEST, SICILY_WP_EAST] : [SICILY_WP_EAST, SICILY_WP_WEST];
      const parts = [
        seaRoute([from.lon, from.lat], w1, opts),
        seaRoute(w1, w2, opts),
        seaRoute(w2, [to.lon, to.lat], opts),
      ];
      route = {
        geometry: {
          coordinates: parts.reduce(
            (acc, p, i) => acc.concat(i === 0 ? p.geometry.coordinates : p.geometry.coordinates.slice(1)),
            []
          ),
        },
        properties: {
          length: parts.reduce((acc, p) => acc + p.properties.length, 0),
          passages: [...new Set(parts.flatMap((p) => p.properties.passages || []))],
        },
      };
    }
    return route;
  }

  function resolvePortText(stop) {
    const exact = portByLabel.get(stop.text.trim().toLowerCase());
    if (exact) return exact;
    const q = stop.text.trim().toLowerCase();
    const matches = portIndex.filter((p) => p.name.toLowerCase() === q);
    if (matches.length === 1) return matches[0];
    return null;
  }

  // A live AIS position can take minutes to arrive (see js/aisstream.js), so Plot Voyage never
  // waits on one directly — it uses whatever's already cached (instant) and fails fast with an
  // actionable message otherwise. The "Get Live Position" button on the row (see
  // wireAisPositionButtons) is what actually kicks off a background search; this just consumes
  // its result once cached.
  async function resolveStop(stop, index) {
    if (stop.type === "start-vessel") {
      const vessel = VesselsModule.getVesselProfiles().find((v) => v.id === stop.vesselId);
      if (!vessel) throw new Error(`Row ${index + 1}: select a tracked vessel from the suggestions.`);
      if (!vessel.mmsi) throw new Error(`Row ${index + 1}: vessel "${vessel.name}" has no MMSI saved. Edit it in the Vessels tab.`);
      const cached = AisStreamModule.getLastKnownPosition(vessel.mmsi);
      if (!cached) {
        throw new Error(
          `Row ${index + 1}: no position yet for "${vessel.name}" — click "Get Live Position" on ` +
          `this row (it searches in the background, up to 5 minutes) and try Plot Voyage again ` +
          `once found, or use a port as the start instead.`
        );
      }
      return { lat: cached.lat, lon: cached.lon, label: cached.label || vessel.name, type: stop.type, cost: 0, delay: 0 };
    }
    const port = stop.port || resolvePortText(stop);
    if (!port) throw new Error(`Row ${index + 1}: pick a port from the search suggestions.`);
    const isBunker = stop.type === "bunker";
    return {
      lat: port.lat,
      lon: port.lon,
      label: port.label,
      type: stop.type,
      cost: isBunker ? stop.cost || 0 : 0,
      delay: isBunker ? stop.delay || 0 : 0,
    };
  }

  // ---- Per-instance factory ---------------------------------------------------------

  function createInstance(mountId, title) {
    const qid = (suffix) => `${mountId}-${suffix}`;
    const el = (suffix) => document.getElementById(qid(suffix));

    let map = null;
    let routeLayers = [];
    let secaLayer = null;
    let hraLayer = null;
    let hasRoute = false;
    let stops = [];
    let lastLegs = [];
    let lastResolved = [];

    function render() {
      const panel = document.getElementById(mountId);
      if (!panel) return;

      panel.innerHTML = `
        <h2 class="panel-title">${title}</h2>

        <div class="card">
          <h3 class="card-title">Voyage Plan</h3>
          <table class="voyage-table">
            <thead>
              <tr><th style="width:2rem">#</th><th style="width:14rem">Type</th><th>Port / Vessel (type to search)</th><th style="width:8rem">Cost ($)</th><th style="width:8rem">Delay (days)</th><th style="width:7rem"></th></tr>
            </thead>
            <tbody id="${qid("tbody")}"></tbody>
          </table>
          <div class="actions-row">
            <button class="btn secondary" id="${qid("add-stop-btn")}">+ Add Stop</button>
            <span class="control-group">
              <span class="control-group-label">Canals:</span>
              <label class="checkbox-row"><input type="checkbox" id="${qid("use-suez")}" checked /> Suez</label>
              <label class="checkbox-row"><input type="checkbox" id="${qid("use-panama")}" checked /> Panama</label>
            </span>
            <button class="btn" id="${qid("plot-btn")}">Plot Voyage</button>
            <button class="btn secondary" id="${qid("clear-btn")}">Clear</button>
            <span class="control-group">
              <span class="control-group-label">Overlays:</span>
              <label class="checkbox-row"><input type="checkbox" id="${qid("show-seca")}" checked /> SECA</label>
              <label class="checkbox-row"><input type="checkbox" id="${qid("show-hra")}" checked /> HRA</label>
            </span>
          </div>
          <div class="actions-row">
            <small class="hint">Legs before the first load are ballast. Untick a canal to route around it. Corinth Canal and the Strait of Messina are always avoided (not suitable for larger vessels). Use a Waypoint row to steer the route.</small>
          </div>
          <div class="hint" id="${qid("vessel-restrictions")}" style="display:none"></div>
          <div class="error-banner" id="${qid("error")}" style="display:none"></div>
        </div>

        <div class="card">
          <div id="${qid("canvas")}" class="route-map-canvas"></div>
          <div class="map-legend">
            <span><span class="legend-dot" style="background:#9db4c9"></span>Start</span>
            <span><span class="legend-dot" style="background:#2fb6a3"></span>Load</span>
            <span><span class="legend-dot" style="background:#e0a53c"></span>Discharge</span>
            <span><span class="legend-dot" style="background:#9085e9"></span>Bunkering Stop</span>
            <span><span class="legend-line" style="background:#9db4c9"></span>Ballast Leg</span>
            <span><span class="legend-line" style="background:#2fb6a3"></span>Laden Leg</span>
            <span><span class="legend-dot" style="background:rgba(217,83,79,0.5)"></span>SECA Zone (approx.)</span>
            <span><span class="legend-dot" style="background:rgba(250,178,25,0.5)"></span>HRA / War Risk (approx.)</span>
          </div>
          <div id="${qid("results")}" style="display:none"></div>
        </div>
      `;

      el("add-stop-btn").addEventListener("click", () => {
        const hasLoad = stops.some((s) => s.type === "load");
        stops.push(newStop(hasLoad ? "discharge" : "load"));
        renderStops();
      });
      el("plot-btn").addEventListener("click", plotVoyage);
      el("clear-btn").addEventListener("click", clearRoute);

      el("show-seca").addEventListener("change", (e) => {
        if (!secaLayer) return;
        if (e.target.checked) secaLayer.addTo(map);
        else map.removeLayer(secaLayer);
      });

      el("show-hra").addEventListener("change", (e) => {
        if (!hraLayer) return;
        if (e.target.checked) hraLayer.addTo(map);
        else map.removeLayer(hraLayer);
      });

      const tbody = el("tbody");
      tbody.addEventListener("change", onTableChange);
      tbody.addEventListener("input", onTableInput);
      tbody.addEventListener("click", onTableClick);
      document.addEventListener("click", (e) => {
        if (!e.target.closest(".ac-wrap")) hideAllSuggestions();
      });

      stops = [newStop("load"), newStop("discharge")];
      renderStops();

      map = L.map(qid("canvas"), { worldCopyJump: true }).setView([20, 20], 2);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 18,
      }).addTo(map);

      secaLayer = SecaZones.addToMap(map);
      hraLayer = HraZones.addToMap(map);
    }

    function renderStops() {
      const tbody = el("tbody");
      tbody.innerHTML = stops
        .map((s, i) => {
          const typeOpts = STOP_TYPES
            .map((t) => `<option value="${t.value}" ${t.value === s.type ? "selected" : ""}>${t.label}</option>`)
            .join("");
          const placeholder = s.type === "start-vessel" ? "Search tracked vessels..." : "Search ports...";
          const isBunker = s.type === "bunker";
          return `
            <tr data-stop-id="${s.id}">
              <td>${i + 1}</td>
              <td><select data-role="type">${typeOpts}</select></td>
              <td>
                <div class="ac-wrap">
                  <input type="text" data-role="search" placeholder="${placeholder}" value="${escapeAttr(s.text)}" autocomplete="off" />
                  <div class="ac-list" style="display:none"></div>
                </div>
              </td>
              <td>
                <input type="number" min="0" step="any" data-role="cost" value="${isBunker ? s.cost : ""}" placeholder="—" ${isBunker ? "" : "disabled"} />
              </td>
              <td>
                <input type="number" min="0" step="any" data-role="delay" value="${isBunker ? s.delay : ""}" placeholder="—" ${isBunker ? "" : "disabled"} />
              </td>
              <td class="row-actions">
                <button class="icon-btn" data-role="up" title="Move up" ${i === 0 ? "disabled" : ""}>&#9650;</button>
                <button class="icon-btn" data-role="down" title="Move down" ${i === stops.length - 1 ? "disabled" : ""}>&#9660;</button>
                <button class="icon-btn" data-role="remove" title="Remove">&#10005;</button>
              </td>
            </tr>
            ${aisStatusRowHtml(s)}`;
        })
        .join("");
    }

    // A "Start – Vessel" row's position never blocks Plot Voyage (see resolveStop) — this row
    // shows whatever's cached and a button to (re-)start a background search, so plotting stays
    // instant while a real live lookup happens on its own time in the background.
    function aisStatusRowHtml(stop) {
      if (stop.type !== "start-vessel" || !stop.vesselId) return "";
      const vessel = VesselsModule.getVesselProfiles().find((v) => v.id === stop.vesselId);
      if (!vessel || !vessel.mmsi) return "";
      const mmsi = vessel.mmsi;
      const tracker = AisStreamModule.getPositionTracker(mmsi);
      const cached = AisStreamModule.getLastKnownPosition(mmsi);

      let text;
      if (tracker && tracker.status === "searching") {
        text = "Searching for a live position in the background (can take up to 5 minutes)...";
      } else if (cached) {
        text = `Last known position: ${cached.lat.toFixed(3)}, ${cached.lon.toFixed(3)} (${agoText(cached.timestamp)}).`;
      } else if (tracker && tracker.status === "error") {
        text = `Last search failed: ${tracker.error.message}`;
      } else {
        text = "No position yet — click Get Live Position.";
      }

      const busy = tracker && tracker.status === "searching";
      return `
        <tr class="ais-status-row">
          <td></td>
          <td colspan="5">
            <span class="hint">${text}</span>
            <button type="button" class="btn secondary" data-role="get-position" data-mmsi="${escapeAttr(mmsi)}" ${busy ? "disabled" : ""}>
              ${busy ? "Searching..." : "Get Live Position"}
            </button>
          </td>
        </tr>`;
    }

    function agoText(timestamp) {
      const mins = Math.round((Date.now() - timestamp) / 60000);
      if (mins < 1) return "just now";
      if (mins < 60) return `${mins} min ago`;
      const hrs = Math.round(mins / 60);
      if (hrs < 24) return `${hrs} h ago`;
      return `${Math.round(hrs / 24)} d ago`;
    }

    function startPositionTracking(mmsi) {
      const apiKey = AisStreamModule.getApiKey();
      if (!apiKey) {
        showError("No aisstream.io API key saved. Add one on the Settings tab.");
        return;
      }
      const tracker = AisStreamModule.trackPosition(mmsi, apiKey);
      if (tracker.status === "searching") {
        AisStreamModule.onPositionUpdate(mmsi, () => renderStops());
      }
      renderStops();
    }

    function stopFromEvent(e) {
      const tr = e.target.closest("tr[data-stop-id]");
      if (!tr) return null;
      return stops.find((s) => s.id === tr.dataset.stopId) || null;
    }

    function onTableChange(e) {
      if (e.target.dataset.role !== "type") return;
      const stop = stopFromEvent(e);
      if (!stop) return;
      const newType = e.target.value;
      if (newType.startsWith("start-")) {
        const otherStart = stops.find((s) => s !== stop && s.type.startsWith("start-"));
        if (otherStart) {
          showError("Only one start location is allowed.");
          renderStops();
          return;
        }
        stop.type = newType;
        stop.text = "";
        stop.port = null;
        stop.vesselId = "";
        // Start row always goes first.
        stops = [stop, ...stops.filter((s) => s !== stop)];
      } else {
        stop.type = newType;
      }
      renderStops();
    }

    function onTableInput(e) {
      const role = e.target.dataset.role;
      const stop = stopFromEvent(e);
      if (!stop) return;

      if (role === "search") {
        stop.text = e.target.value;
        stop.port = null;
        stop.vesselId = "";
        showSuggestions(e.target, stop);
        return;
      }

      if (role === "cost" || role === "delay") {
        const v = parseFloat(e.target.value);
        stop[role] = Number.isFinite(v) ? v : 0;
      }
    }

    function onTableClick(e) {
      const getPosBtn = e.target.closest('[data-role="get-position"]');
      if (getPosBtn) {
        startPositionTracking(getPosBtn.dataset.mmsi);
        return;
      }

      const suggestion = e.target.closest(".ac-item");
      if (suggestion) {
        const tr = e.target.closest("tr[data-stop-id]");
        const stop = stops.find((s) => s.id === tr.dataset.stopId);
        const input = tr.querySelector('input[data-role="search"]');
        if (stop.type === "start-vessel") {
          stop.vesselId = suggestion.dataset.vesselId;
          const vessel = VesselsModule.getVesselProfiles().find((v) => v.id === stop.vesselId);
          stop.text = vessel ? vessel.name : "";
          hideAllSuggestions();
          renderStops(); // picks up the AIS status row for the newly-selected vessel
          return;
        }
        stop.port = portByLabel.get(suggestion.dataset.label.toLowerCase()) || null;
        stop.text = stop.port ? stop.port.label : "";
        input.value = stop.text;
        hideAllSuggestions();
        return;
      }

      const btn = e.target.closest("button[data-role]");
      if (!btn) return;
      const stop = stopFromEvent(e);
      if (!stop) return;
      const idx = stops.indexOf(stop);
      if (btn.dataset.role === "remove") {
        stops.splice(idx, 1);
      } else if (btn.dataset.role === "up" && idx > 0) {
        [stops[idx - 1], stops[idx]] = [stops[idx], stops[idx - 1]];
      } else if (btn.dataset.role === "down" && idx < stops.length - 1) {
        [stops[idx], stops[idx + 1]] = [stops[idx + 1], stops[idx]];
      }
      renderStops();
    }

    function showSuggestions(input, stop) {
      const list = input.parentElement.querySelector(".ac-list");
      const q = input.value.trim().toLowerCase();
      let items = [];

      if (stop.type === "start-vessel") {
        const vessels = VesselsModule.getVesselProfiles().filter(
          (v) => !q || v.name.toLowerCase().includes(q) || (v.mmsi || "").includes(q)
        );
        items = vessels.slice(0, 12).map(
          (v) => `<div class="ac-item" data-vessel-id="${v.id}">${v.name}${v.mmsi ? ` <span class="ac-code">MMSI ${v.mmsi}</span>` : ""}</div>`
        );
        if (!vessels.length) {
          items = [`<div class="ac-empty">No tracked vessels — add one in the Vessels tab</div>`];
        }
      } else {
        if (q.length < 2) {
          list.style.display = "none";
          return;
        }
        const matches = searchPorts(q, 12);
        items = matches.map(
          (p) => `<div class="ac-item" data-label="${escapeAttr(p.label)}">${p.label}${p.code ? ` <span class="ac-code">${p.code}</span>` : ""}</div>`
        );
        if (!matches.length) items = [`<div class="ac-empty">No matching ports</div>`];
      }

      list.innerHTML = items.join("");
      list.style.display = "block";
    }

    function hideAllSuggestions() {
      const panel = document.getElementById(mountId);
      if (!panel) return;
      panel.querySelectorAll(".ac-list").forEach((l) => (l.style.display = "none"));
    }

    function showError(message) {
      const errEl = el("error");
      errEl.textContent = message;
      errEl.style.display = "block";
    }

    function clearError() {
      const errEl = el("error");
      errEl.textContent = "";
      errEl.style.display = "none";
    }

    async function plotVoyage() {
      clearError();
      if (stops.length < 2) {
        showError("Add at least two stops.");
        return;
      }

      const restrictions = [...BASE_RESTRICTIONS];
      if (!el("use-suez").checked) restrictions.push("suez");
      if (!el("use-panama").checked) restrictions.push("panama");

      // Size-based passage limits come from the vessel itself, not the (lockable) checkboxes —
      // this also covers passages with no checkbox, like the Kiel Canal.
      const vessel = VesselsModule.getSelectedVessel();
      if (vessel && vessel.dwt) {
        VesselClasses.blockedPassages(vessel.dwt).forEach((b) => {
          if (!restrictions.includes(b.restriction)) restrictions.push(b.restriction);
        });
      }

      const btn = el("plot-btn");
      btn.disabled = true;
      btn.textContent = "Calculating...";

      try {
        const seaRoute = await getSeaRoute();
        const network = await getNetwork();
        const resolved = [];
        for (let i = 0; i < stops.length; i++) {
          resolved.push(await resolveStop(stops[i], i));
        }

        if (vessel && vessel.dwt > VesselClasses.SEAWAYMAX_DWT) {
          const lakeStop = resolved.find((s) => VesselClasses.isGreatLakesPort(s.lat, s.lon));
          if (lakeStop) {
            const cls = VesselClasses.classify(vessel.dwt);
            throw new Error(
              `${vessel.name} (${cls.name}, ${Utils.formatNumber(vessel.dwt)} DWT) exceeds Seawaymax ` +
              `(~${Utils.formatNumber(VesselClasses.SEAWAYMAX_DWT)} DWT) and cannot transit the St. Lawrence ` +
              `Seaway locks to reach ${lakeStop.label}. Use a smaller vessel or a St. Lawrence port below the locks (e.g. Montreal).`
            );
          }
        }

        const totalDischarges = resolved.filter((s) => s.type === "discharge").length;
        let loadsVisited = 0;
        let dischargesVisited = 0;
        const legs = [];

        for (let i = 0; i < resolved.length - 1; i++) {
          const from = resolved[i];
          const to = resolved[i + 1];
          if (from.type === "load") loadsVisited++;
          if (from.type === "discharge") dischargesVisited++;
          const laden = loadsVisited > 0 && dischargesVisited < totalDischarges;

          const route = routeLeg(seaRoute, from, to, restrictions, network);
          const rawLatLngs = route.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
          const latLngs = smoothLatLngs(rawLatLngs);
          legs.push({
            from, to, laden,
            // Distance (and zone mileage) measured on the smoothed geometry so the
            // numbers agree with the line actually drawn on the map.
            nm: polylineNm(latLngs),
            secaNm: SecaZones.secaDistanceNm(latLngs),
            hraNm: HraZones.hraDistanceNm(latLngs),
            passages: route.properties.passages || [],
            latLngs,
          });
        }

        lastLegs = legs;
        lastResolved = resolved;
        drawVoyage(resolved, legs);
        showResults(legs, resolved);
        document.dispatchEvent(new Event("voyage:routechange"));
      } catch (err) {
        showError(err.message || String(err));
      } finally {
        btn.disabled = false;
        btn.textContent = "Plot Voyage";
      }
    }

    function drawVoyage(resolved, legs) {
      clearRouteLayers();

      resolved.forEach((stop, i) => {
        const popup =
          stop.type === "bunker"
            ? `${i + 1}. Bunkering — ${stop.label}<br>Cost: ${Utils.formatCurrency(stop.cost)} &middot; Delay: ${Utils.formatNumber(stop.delay, 1)} d`
            : `${i + 1}. ${stop.label}`;
        routeLayers.push(
          L.circleMarker([stop.lat, stop.lon], {
            radius: stop.type === "waypoint" ? 5 : 7,
            color: STOP_COLORS[stop.type],
            fillColor: STOP_COLORS[stop.type],
            fillOpacity: 0.9,
          }).addTo(map).bindPopup(popup)
        );
      });

      let bounds = null;
      legs.forEach((leg) => {
        const line = L.polyline(leg.latLngs, {
          color: leg.laden ? "#2fb6a3" : "#9db4c9",
          weight: 2.5,
          dashArray: leg.laden ? "6 4" : "2 6",
        }).addTo(map);
        routeLayers.push(line);
        bounds = bounds ? bounds.extend(line.getBounds()) : line.getBounds();
      });

      if (bounds) {
        map.invalidateSize();
        map.fitBounds(bounds, { padding: [40, 40], animate: false });
        hasRoute = true;
      }
    }

    function showResults(legs, resolved) {
      const fmt = Utils.formatNumber;
      const box = el("results");

      const rows = legs
        .map(
          (leg) => `
          <tr>
            <td>${leg.from.label}</td>
            <td>${leg.to.label}</td>
            <td><span class="leg-badge ${leg.laden ? "laden" : "ballast"}">${leg.laden ? "Laden" : "Ballast"}</span></td>
            <td class="num">${fmt(leg.nm)}</td>
            <td class="num">${fmt(leg.secaNm)}</td>
            <td class="num">${fmt(leg.hraNm)}</td>
            <td>${leg.passages.length ? leg.passages.join(", ") : "open sea"}</td>
          </tr>`
        )
        .join("");

      const sum = (filter, key) => legs.filter(filter).reduce((acc, l) => acc + l[key], 0);
      const ballastNm = sum((l) => !l.laden, "nm");
      const ballastSeca = sum((l) => !l.laden, "secaNm");
      const ladenNm = sum((l) => l.laden, "nm");
      const ladenSeca = sum((l) => l.laden, "secaNm");
      const ballastHra = sum((l) => !l.laden, "hraNm");
      const ladenHra = sum((l) => l.laden, "hraNm");

      const bunkerStops = resolved.filter((s) => s.type === "bunker");
      const bunkerStopCost = bunkerStops.reduce((acc, s) => acc + s.cost, 0);
      const bunkerStopDelay = bunkerStops.reduce((acc, s) => acc + s.delay, 0);
      const bunkerSummary = bunkerStops.length
        ? `
          <div class="result-grid" style="margin-top:0.9rem">
            <div class="result-tile">
              <div class="label">Bunkering Stops (${bunkerStops.length})</div>
              <div class="value">${Utils.formatCurrency(bunkerStopCost)}</div>
            </div>
            <div class="result-tile">
              <div class="label">Bunkering Delay</div>
              <div class="value">${fmt(bunkerStopDelay, 1)} d</div>
            </div>
          </div>`
        : "";

      box.style.display = "block";
      box.innerHTML = `
        <table class="legs-table">
          <thead>
            <tr><th>From</th><th>To</th><th>Leg</th><th class="num">Distance (nm)</th><th class="num">SECA (nm)</th><th class="num">HRA (nm)</th><th>Via</th></tr>
          </thead>
          <tbody>${rows}</tbody>
          <tfoot>
            <tr><td colspan="3">Ballast total</td><td class="num">${fmt(ballastNm)}</td><td class="num">${fmt(ballastSeca)}</td><td class="num">${fmt(ballastHra)}</td><td></td></tr>
            <tr><td colspan="3">Laden total</td><td class="num">${fmt(ladenNm)}</td><td class="num">${fmt(ladenSeca)}</td><td class="num">${fmt(ladenHra)}</td><td></td></tr>
          </tfoot>
        </table>
        ${bunkerSummary}
      `;
    }

    function clearRouteLayers() {
      routeLayers.forEach((layer) => map.removeLayer(layer));
      routeLayers = [];
    }

    function clearRoute() {
      clearRouteLayers();
      hasRoute = false;
      lastLegs = [];
      lastResolved = [];
      el("results").style.display = "none";
      stops = [newStop("load"), newStop("discharge")];
      renderStops();
      map.setView([20, 20], 2);
      document.dispatchEvent(new Event("voyage:routechange"));
    }

    // Remembers which canal boxes *we* unticked (vs. the user), so switching back to a smaller
    // vessel restores them instead of leaving the canal silently disabled.
    const autoBlockedBoxes = { suez: false, panama: false };

    // Sync the canal checkboxes and the note line with the selected vessel's size class.
    // Checkboxes for passages the vessel physically can't transit are unticked and locked;
    // plotVoyage() re-derives the same restrictions from the vessel itself, so the lock is
    // cosmetic — the DOM state is never trusted for a blocked passage.
    function applyVesselRestrictions() {
      const note = el("vessel-restrictions");
      if (!note) return;
      const vessel = VesselsModule.getSelectedVessel();

      const boxes = { suez: el("use-suez"), panama: el("use-panama") };
      const blocked = vessel && vessel.dwt ? VesselClasses.blockedPassages(vessel.dwt) : [];
      const blockedNames = new Set(blocked.map((b) => b.restriction));

      for (const [name, box] of Object.entries(boxes)) {
        if (blockedNames.has(name)) {
          if (!box.disabled) autoBlockedBoxes[name] = box.checked;
          box.checked = false;
          box.disabled = true;
        } else if (box.disabled) {
          box.disabled = false;
          box.checked = autoBlockedBoxes[name];
        }
      }

      if (!vessel) {
        note.style.display = "none";
        return;
      }
      if (!vessel.dwt) {
        note.style.display = "block";
        note.textContent = `${vessel.name}: set the vessel's DWT to enable size-based routing restrictions.`;
        return;
      }

      const cls = VesselClasses.classify(vessel.dwt);
      note.style.display = "block";
      if (!blocked.length) {
        note.textContent = `${vessel.name} — ${cls.name}, ${Utils.formatNumber(vessel.dwt)} DWT: fits all supported canals and passages.`;
      } else {
        const parts = blocked.map(
          (b) => `${b.label} (max ~${Utils.formatNumber(b.maxDwt)} DWT) — will be routed ${b.detour}`
        );
        note.textContent = `${vessel.name} — ${cls.name}, ${Utils.formatNumber(vessel.dwt)} DWT. Too large for: ${parts.join("; ")}.`;
      }
    }

    // Replaces the whole voyage plan with an arbitrary stop list — used by the Charter Offer
    // tab and by "Edit Details" when re-opening a saved voyage. Any plotted route is cleared
    // since the new stops haven't been routed yet.
    function loadStops(stopsArray) {
      stops = (stopsArray || []).map((s) => ({
        id: s.id || Utils.uid(),
        type: s.type,
        text: s.text || (s.port ? s.port.label : ""),
        port: s.port || null,
        vesselId: s.vesselId || "",
        cost: s.cost || 0,
        delay: s.delay || 0,
      }));
      hasRoute = false;
      lastLegs = [];
      lastResolved = [];
      if (map) {
        clearRouteLayers();
        el("results").style.display = "none";
      }
      renderStops();
    }

    // Called from the Charter Offer tab. loadPort/dischargePort are resolved port
    // objects ({label, lat, lon, ...}) or null if the offer text didn't resolve to
    // a known port — in that case the row is left for the user to search manually.
    function setVoyagePlanFromOffer({ loadPort, dischargePort }) {
      const loadStop = newStop("load");
      if (loadPort) {
        loadStop.port = loadPort;
        loadStop.text = loadPort.label;
      }
      const dischStop = newStop("discharge");
      if (dischargePort) {
        dischStop.port = dischargePort;
        dischStop.text = dischargePort.label;
      }
      loadStops([loadStop, dischStop]);
    }

    function hasPlottedRoute() {
      return hasRoute;
    }

    // Everything the Wizard needs after a route is plotted: ballast/laden totals (with SECA
    // split), ordered load/discharge port labels, and summed bunkering-stop cost/delay.
    function getVoyageSummary() {
      if (!hasRoute || !lastLegs.length) return null;
      const sum = (filter, key) => lastLegs.filter(filter).reduce((acc, l) => acc + l[key], 0);
      const bunkerStops = lastResolved.filter((s) => s.type === "bunker");
      return {
        ballastNm: sum((l) => !l.laden, "nm"),
        ballastSeca: sum((l) => !l.laden, "secaNm"),
        ladenNm: sum((l) => l.laden, "nm"),
        ladenSeca: sum((l) => l.laden, "secaNm"),
        loadLabels: lastResolved.filter((s) => s.type === "load").map((s) => s.label),
        dischargeLabels: lastResolved.filter((s) => s.type === "discharge").map((s) => s.label),
        bunkerStopCost: bunkerStops.reduce((acc, s) => acc + s.cost, 0),
        bunkerStopDelay: bunkerStops.reduce((acc, s) => acc + s.delay, 0),
        legs: lastLegs,
        resolved: lastResolved,
        stops: stops.map((s) => ({ ...s })),
      };
    }

    function init() {
      ensureSharedInit();
      render();
    }

    function onShow() {
      applyVesselRestrictions();
      if (map) {
        setTimeout(() => {
          map.invalidateSize();
          if (!hasRoute) {
            map.setView([20, 20], 2);
          }
        }, 0);
      }
    }

    return {
      init, onShow, setVoyagePlanFromOffer,
      loadStops, hasPlottedRoute, getVoyageSummary, clearRoute,
      getMap: () => map, // for debugging/inspection from the console
    };
  }

  const wizardInstance = createInstance("map", "Route Map");
  const quickInstance = createInstance("map-quick", "Map");

  return {
    ...wizardInstance,
    searchPorts, getPortByLabel, // shared, stateless — same for every instance
    quick: quickInstance,
  };
})();
