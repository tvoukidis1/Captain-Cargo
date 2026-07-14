// Vessel size classification by deadweight tonnage, and the routing limits that follow from
// it. Class bands follow the standard dry-bulk trade ladder; the canal/passage DWT ceilings
// are pragmatic single-number stand-ins for what are really dimensional limits (beam/draft/
// air draft): Suezmax ~200k DWT laden (Suez Canal Authority 20.1m draft rule), Neopanamax
// ~120k DWT (new locks, 51.25m beam), Kielmax ~35k DWT (9.5m draft / 235m LOA), Seawaymax
// ~30k DWT (St. Lawrence Seaway locks, 8.08m draft). A laden vessel above a ceiling is
// automatically routed around: Suez -> Cape of Good Hope, Panama -> Strait of Magellan,
// Kiel -> around the Skaw (Denmark); above Seawaymax the Great Lakes are simply unreachable.
const VesselClasses = (() => {
  const TYPICAL_STORAGE_KEY = "captainCargo.typicalConsumptionOverrides";

  // Shared field metadata for the 12 speed/consumption inputs — used by both a vessel
  // profile's Speed & Consumption step and Settings' per-class standard-values editor.
  // `def` only backfills vessels saved before DWT/consumption existed (see vessels.js's
  // migrateOldVessels) - it's not used as a silent default for new vessels or new classes.
  const CONSUMPTION_FIELDS = [
    { id: "ballastSpeed", label: "Ballast Speed", unit: "kn", def: 11.5 },
    { id: "ladenSpeed", label: "Laden Speed", unit: "kn", def: 11.5 },
    { id: "ballastVlsfo", label: "Ballast Consumption VLSFO", unit: "mts/day", def: 14 },
    { id: "ballastMgo", label: "Ballast Consumption MGO", unit: "mts/day", def: 0.2 },
    { id: "ladenVlsfo", label: "Laden Consumption VLSFO", unit: "mts/day", def: 15 },
    { id: "ladenMgo", label: "Laden Consumption MGO", unit: "mts/day", def: 0.2 },
    { id: "ballastSecaMgo", label: "Ballast SECA MGO Consumption", unit: "mts/day", def: 14.2 },
    { id: "ladenSecaMgo", label: "Laden SECA MGO Consumption", unit: "mts/day", def: 15.2 },
    { id: "portMgoWorking", label: "Port MGO – Working Cranes", unit: "mts/day", def: 2.5 },
    { id: "portMgoIdle", label: "Port MGO – Idle", unit: "mts/day", def: 1 },
    { id: "portVlsfoWorking", label: "Port VLSFO – Working Cranes", unit: "mts/day", def: 3 },
    { id: "portVlsfoIdle", label: "Port VLSFO – Idle", unit: "mts/day", def: 0 },
  ];

  const CLASSES = [
    { name: "Small Coaster", min: 0, max: 10000 },
    { name: "Handysize", min: 10000, max: 35000 },
    { name: "Handymax", min: 35000, max: 50000 },
    { name: "Supramax", min: 50000, max: 60000 },
    { name: "Ultramax", min: 60000, max: 65000 },
    { name: "Panamax", min: 65000, max: 80000 },
    { name: "Kamsarmax", min: 80000, max: 85000 },
    { name: "Post-Panamax", min: 85000, max: 120000 },
    { name: "Capesize / Suezmax", min: 120000, max: 200000 },
    { name: "VLCC / VLOC", min: 200000, max: 320000 },
    { name: "ULCC / Valemax", min: 320000, max: Infinity },
  ];

  // `restriction` strings match the pass labels tagged on the routing network's canal edges.
  const PASSAGE_LIMITS = [
    { restriction: "suez", label: "Suez Canal", maxDwt: 200000, detour: "around the Cape of Good Hope" },
    { restriction: "panama", label: "Panama Canal", maxDwt: 120000, detour: "around South America (Strait of Magellan)" },
    { restriction: "kiel", label: "Kiel Canal", maxDwt: 35000, detour: "around Denmark (the Skaw)" },
  ];

  // Rough, rule-of-thumb dry-bulk-carrier consumption/speed figures by size class — a starting
  // point to prefill the vessel form, not a substitute for the ship's actual particulars/sea
  // trial data (real consumption varies by engine, hull condition, and weather). SECA MGO
  // figures assume the whole main engine switches fuel in an ECA (similar order of magnitude
  // to the VLSFO figure, not just an auxiliary-engine trickle). Larger classes are typically
  // gearless (no ship's cranes), so their port "working" consumption reflects cargo-ops hotel
  // load rather than crane power.
  const DEFAULT_TYPICAL_CONSUMPTION = {
    "Small Coaster": {
      ballastSpeed: 10, ladenSpeed: 10.5, ballastVlsfo: 6, ladenVlsfo: 7,
      ballastMgo: 0.1, ladenMgo: 0.1, ballastSecaMgo: 6.2, ladenSecaMgo: 7.2,
      portVlsfoWorking: 1, portVlsfoIdle: 0, portMgoWorking: 1, portMgoIdle: 0.5,
    },
    Handysize: {
      ballastSpeed: 12.5, ladenSpeed: 12, ballastVlsfo: 16, ladenVlsfo: 18,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 16.5, ladenSecaMgo: 18.5,
      portVlsfoWorking: 2, portVlsfoIdle: 0, portMgoWorking: 2, portMgoIdle: 1,
    },
    Handymax: {
      ballastSpeed: 13, ladenSpeed: 12.5, ballastVlsfo: 19, ladenVlsfo: 21,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 19.5, ladenSecaMgo: 21.5,
      portVlsfoWorking: 2.5, portVlsfoIdle: 0, portMgoWorking: 2.2, portMgoIdle: 1,
    },
    Supramax: {
      ballastSpeed: 13.5, ladenSpeed: 13, ballastVlsfo: 21, ladenVlsfo: 23,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 21.5, ladenSecaMgo: 23.5,
      portVlsfoWorking: 2.5, portVlsfoIdle: 0, portMgoWorking: 2.3, portMgoIdle: 1,
    },
    Ultramax: {
      ballastSpeed: 13.5, ladenSpeed: 13, ballastVlsfo: 22, ladenVlsfo: 24,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 22.5, ladenSecaMgo: 24.5,
      portVlsfoWorking: 2.5, portVlsfoIdle: 0, portMgoWorking: 2.3, portMgoIdle: 1,
    },
    Panamax: {
      ballastSpeed: 13.5, ladenSpeed: 13, ballastVlsfo: 24, ladenVlsfo: 27,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 24.5, ladenSecaMgo: 27.5,
      portVlsfoWorking: 2.8, portVlsfoIdle: 0, portMgoWorking: 2.5, portMgoIdle: 1,
    },
    Kamsarmax: {
      ballastSpeed: 13.5, ladenSpeed: 13, ballastVlsfo: 25, ladenVlsfo: 28,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 25.5, ladenSecaMgo: 28.5,
      portVlsfoWorking: 2.8, portVlsfoIdle: 0, portMgoWorking: 2.5, portMgoIdle: 1,
    },
    "Post-Panamax": {
      ballastSpeed: 13.5, ladenSpeed: 13, ballastVlsfo: 28, ladenVlsfo: 31,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 28.5, ladenSecaMgo: 31.5,
      portVlsfoWorking: 3, portVlsfoIdle: 0, portMgoWorking: 2.5, portMgoIdle: 1,
    },
    "Capesize / Suezmax": {
      ballastSpeed: 13, ladenSpeed: 12.5, ballastVlsfo: 33, ladenVlsfo: 37,
      ballastMgo: 0.2, ladenMgo: 0.2, ballastSecaMgo: 33.5, ladenSecaMgo: 37.5,
      portVlsfoWorking: 0, portVlsfoIdle: 0, portMgoWorking: 3, portMgoIdle: 1.5,
    },
    "VLCC / VLOC": {
      ballastSpeed: 13.5, ladenSpeed: 13, ballastVlsfo: 45, ladenVlsfo: 50,
      ballastMgo: 0.3, ladenMgo: 0.3, ballastSecaMgo: 46, ladenSecaMgo: 51,
      portVlsfoWorking: 0, portVlsfoIdle: 0, portMgoWorking: 4, portMgoIdle: 2,
    },
    "ULCC / Valemax": {
      ballastSpeed: 13, ladenSpeed: 12.5, ballastVlsfo: 55, ladenVlsfo: 62,
      ballastMgo: 0.3, ladenMgo: 0.3, ballastSecaMgo: 56, ladenSecaMgo: 63,
      portVlsfoWorking: 0, portVlsfoIdle: 0, portMgoWorking: 5, portMgoIdle: 2.5,
    },
  };

  // User-editable overrides for the typical-consumption table (Settings' per-class fold-out
  // editor), persisted as a partial diff against the defaults so a future edit to the built-in
  // figures still shows through for any field the user hasn't touched.
  let typicalOverrides = {};
  try {
    typicalOverrides = JSON.parse(localStorage.getItem(TYPICAL_STORAGE_KEY)) || {};
  } catch {
    typicalOverrides = {};
  }

  function saveTypicalOverrides() {
    localStorage.setItem(TYPICAL_STORAGE_KEY, JSON.stringify(typicalOverrides));
  }

  function getTypicalFigures(className) {
    const defaults = DEFAULT_TYPICAL_CONSUMPTION[className];
    if (!defaults) return null;
    return { ...defaults, ...(typicalOverrides[className] || {}) };
  }

  function setTypicalFigures(className, figures) {
    if (!DEFAULT_TYPICAL_CONSUMPTION[className]) return;
    typicalOverrides[className] = { ...figures };
    saveTypicalOverrides();
  }

  function resetTypicalFigures(className) {
    delete typicalOverrides[className];
    saveTypicalOverrides();
  }

  function resetAllTypicalFigures() {
    typicalOverrides = {};
    saveTypicalOverrides();
  }

  function typicalConsumption(dwt) {
    const c = classify(dwt);
    if (!c) return null;
    const figures = getTypicalFigures(c.name);
    return figures ? { className: c.name, figures } : null;
  }

  const SEAWAYMAX_DWT = 30000;

  // Great Lakes + upper St. Lawrence above the Seaway locks. Montreal (lon -73.55) stays
  // outside — it's below the locks and open to ocean tonnage.
  const GREAT_LAKES_BBOX = { latMin: 41.0, latMax: 49.3, lonMin: -93.5, lonMax: -76.0 };

  function classify(dwt) {
    if (!Number.isFinite(dwt) || dwt <= 0) return null;
    return CLASSES.find((c) => dwt >= c.min && dwt < c.max) || null;
  }

  function classLabel(dwt) {
    const c = classify(dwt);
    if (!c) return "";
    const range = c.max === Infinity
      ? `${Utils.formatNumber(c.min)}+ DWT`
      : `${Utils.formatNumber(c.min)}–${Utils.formatNumber(c.max)} DWT`;
    return `${c.name} (${range})`;
  }

  function blockedPassages(dwt) {
    if (!Number.isFinite(dwt) || dwt <= 0) return [];
    return PASSAGE_LIMITS.filter((p) => dwt > p.maxDwt);
  }

  function isGreatLakesPort(lat, lon) {
    return (
      lat >= GREAT_LAKES_BBOX.latMin && lat <= GREAT_LAKES_BBOX.latMax &&
      lon >= GREAT_LAKES_BBOX.lonMin && lon <= GREAT_LAKES_BBOX.lonMax
    );
  }

  return {
    CLASSES, PASSAGE_LIMITS, SEAWAYMAX_DWT, CONSUMPTION_FIELDS,
    classify, classLabel, blockedPassages, isGreatLakesPort,
    typicalConsumption, getTypicalFigures, setTypicalFigures, resetTypicalFigures, resetAllTypicalFigures,
  };
})();
