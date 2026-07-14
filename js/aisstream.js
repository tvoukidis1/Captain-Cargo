// Thin wrapper around aisstream.io's WebSocket AIS feed — free, no account billing, and no
// backend proxy needed since the browser connects to the socket directly. This is fundamentally
// different from a REST lookup: you open a connection, subscribe (API key + a bounding box +
// optionally an MMSI filter), and then wait for the vessel to actually transmit, rather than
// getting an instant response. A moving vessel sends position reports every few seconds, but
// static data (name/IMO/call sign/type) only about every 6 minutes for a Class A transponder —
// so a lookup can take a while, and will time out if the vessel isn't currently broadcasting.
//
// Coverage is volunteer-receiver-based (community AIS stations), so it's less complete than a
// paid commercial feed — a vessel far from any receiver, or in a region with sparse coverage,
// may simply never show up. DWT is NEVER available this way, from any AIS source: deadweight
// tonnage isn't part of the AIS static data message (only draught, dimensions, name, IMO, call
// sign, and type are) — DWT always has to be entered by hand.
const AisStreamModule = (() => {
  const WS_URL = "wss://stream.aisstream.io/v0/stream";
  const WORLD_BBOX = [[[-90, -180], [90, 180]]];
  const API_KEY_STORAGE = "captainCargo.aisStreamApiKey";
  const POSITION_CACHE_KEY = "captainCargo.aisPositionCache"; // { [mmsi]: {lat,lon,label,timestamp} }
  const VESSEL_INFO_CACHE_KEY = "captainCargo.aisVesselInfoCache"; // { [mmsi]: {name,imo,callSign,draught,timestamp} }
  // A live lookup is genuinely slow (static data broadcasts ~every 6min, and coverage is
  // volunteer-receiver-based), so a short timeout mostly just fails. Five minutes gives a much
  // better shot at success — but nothing in the UI blocks on it: see trackPosition/
  // trackVesselInfo below, which run this in the background and cache the result rather than
  // making a caller wait.
  const DEFAULT_TRACK_TIMEOUT_MS = 5 * 60 * 1000;

  function getApiKey() {
    return localStorage.getItem(API_KEY_STORAGE) || "";
  }

  function setApiKey(key) {
    localStorage.setItem(API_KEY_STORAGE, key || "");
  }

  function loadJSON(key) {
    try {
      return JSON.parse(localStorage.getItem(key)) || {};
    } catch {
      return {};
    }
  }

  let positionCache = loadJSON(POSITION_CACHE_KEY);
  let vesselInfoCache = loadJSON(VESSEL_INFO_CACHE_KEY);

  function getLastKnownPosition(mmsi) {
    const rec = positionCache[String(mmsi)];
    return rec ? { ...rec } : null;
  }

  function getCachedVesselInfo(mmsi) {
    const rec = vesselInfoCache[String(mmsi)];
    return rec ? { ...rec } : null;
  }

  // Opens a socket, sends the subscription, and resolves/rejects based on `onMessage` — called
  // with each parsed message, returning `undefined` to keep waiting or any other value to
  // resolve with it. Rejects on an API error message, a network error, or the timeout.
  function subscribe(apiKey, { mmsi, messageTypes, timeoutMs, onMessage }) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      let timer;

      const finish = (fn, arg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ws) ws.close();
        fn(arg);
      };

      timer = setTimeout(() => {
        finish(
          reject,
          new Error(
            `No response from aisstream.io within ${Math.round(timeoutMs / 1000)}s` +
              (mmsi ? ` for MMSI ${mmsi}` : "") +
              " — the vessel may not be transmitting right now, or may be outside AIS receiver coverage. Try again, or enter the details manually."
          )
        );
      }, timeoutMs);

      try {
        ws = new WebSocket(WS_URL);
      } catch (e) {
        finish(reject, new Error("Could not open a connection to aisstream.io."));
        return;
      }

      ws.addEventListener("open", () => {
        const sub = { APIKey: apiKey, BoundingBoxes: WORLD_BBOX };
        if (mmsi) sub.FiltersShipMMSI = [String(mmsi)];
        if (messageTypes) sub.FilterMessageTypes = messageTypes;
        ws.send(JSON.stringify(sub));
      });

      ws.addEventListener("message", async (ev) => {
        if (settled) return;
        // aisstream sends messages as binary WebSocket frames, so ev.data is a Blob (or an
        // ArrayBuffer, if a binaryType override changes that) — never a ready-to-parse string.
        let text;
        try {
          const raw = ev.data;
          if (typeof raw === "string") text = raw;
          else if (raw && typeof raw.text === "function") text = await raw.text();
          else if (raw instanceof ArrayBuffer) text = new TextDecoder().decode(raw);
          else return;
        } catch {
          return;
        }
        if (settled) return; // may have settled while awaiting Blob.text()
        let data;
        try {
          data = JSON.parse(text);
        } catch {
          return;
        }
        if (data.error) {
          finish(reject, new Error(data.error));
          return;
        }
        const result = onMessage(data);
        if (result !== undefined) finish(resolve, result);
      });

      ws.addEventListener("error", () => {
        finish(reject, new Error("Could not reach aisstream.io (network error)."));
      });
    });
  }

  // Any well-formed, non-error message confirms the key works and the socket connects —
  // aisstream has no separate "credits" concept to check, so this is the whole test.
  function testApiKey(apiKey, timeoutMs = 8000) {
    if (!apiKey) return Promise.reject(new Error("Enter an aisstream.io API key first."));
    return subscribe(apiKey, { timeoutMs, onMessage: () => true });
  }

  function lookupVessel(mmsi, apiKey, timeoutMs = DEFAULT_TRACK_TIMEOUT_MS) {
    if (!apiKey) return Promise.reject(new Error("Enter an aisstream.io API key first."));
    if (!mmsi) return Promise.reject(new Error("Enter the vessel's MMSI first — aisstream.io can only look vessels up by MMSI."));
    return subscribe(apiKey, {
      mmsi,
      messageTypes: ["ShipStaticData"],
      timeoutMs,
      onMessage: (data) => {
        if (data.MessageType !== "ShipStaticData") return undefined;
        const s = data.Message.ShipStaticData || {};
        return {
          name: (s.Name || "").trim(),
          imo: s.ImoNumber || null,
          mmsi: String(data.MetaData.MMSI),
          callSign: (s.CallSign || "").trim(),
          draught: s.MaximumStaticDraught || null,
        };
      },
    });
  }

  function getPosition(mmsi, apiKey, timeoutMs = DEFAULT_TRACK_TIMEOUT_MS) {
    if (!apiKey) return Promise.reject(new Error("Enter an aisstream.io API key first."));
    if (!mmsi) return Promise.reject(new Error("Vessel has no MMSI saved."));
    return subscribe(apiKey, {
      mmsi,
      messageTypes: ["PositionReport"],
      timeoutMs,
      onMessage: (data) => {
        if (data.MessageType !== "PositionReport") return undefined;
        const p = data.Message.PositionReport || {};
        const label = (data.MetaData && data.MetaData.ShipName && data.MetaData.ShipName.trim()) || `MMSI ${mmsi}`;
        return { lat: p.Latitude, lon: p.Longitude, label };
      },
    });
  }

  // ---- Background tracking ---------------------------------------------------------
  //
  // A live lookup can take minutes, so nothing that needs one (the vessel form, a "Start –
  // Vessel" route stop) should block waiting for it. Instead: kick off a tracker, which keeps
  // the socket open in the background regardless of whether the screen that started it is
  // still showing, caches the result to localStorage the moment it arrives (so it survives a
  // reload and is immediately available as a "last known" fallback), and notifies any
  // `onUpdate` listener still around when it settles. Calling track* again for an MMSI that's
  // already searching returns the same in-flight tracker instead of opening a second socket.

  const positionTrackers = new Map(); // mmsi -> tracker
  const vesselInfoTrackers = new Map();

  function track(trackerMap, cache, storageKey, mmsi, fetchFn) {
    mmsi = String(mmsi);
    const existing = trackerMap.get(mmsi);
    if (existing && existing.status === "searching") return existing;

    const tracker = { status: "searching", result: null, error: null, listeners: new Set() };
    trackerMap.set(mmsi, tracker);

    fetchFn()
      .then((result) => {
        cache[mmsi] = { ...result, timestamp: Date.now() };
        localStorage.setItem(storageKey, JSON.stringify(cache));
        tracker.status = "found";
        tracker.result = result;
      })
      .catch((err) => {
        tracker.status = "error";
        tracker.error = err;
      })
      .finally(() => {
        tracker.listeners.forEach((fn) => {
          try {
            fn(tracker);
          } catch {
            // a listener throwing shouldn't break the others
          }
        });
      });

    return tracker;
  }

  function onTrackerUpdate(trackerMap, mmsi, fn) {
    const tracker = trackerMap.get(String(mmsi));
    if (!tracker) return () => {};
    tracker.listeners.add(fn);
    return () => tracker.listeners.delete(fn);
  }

  function trackPosition(mmsi, apiKey, timeoutMs = DEFAULT_TRACK_TIMEOUT_MS) {
    return track(positionTrackers, positionCache, POSITION_CACHE_KEY, mmsi, () =>
      getPosition(mmsi, apiKey, timeoutMs)
    );
  }

  function trackVesselInfo(mmsi, apiKey, timeoutMs = DEFAULT_TRACK_TIMEOUT_MS) {
    return track(vesselInfoTrackers, vesselInfoCache, VESSEL_INFO_CACHE_KEY, mmsi, () =>
      lookupVessel(mmsi, apiKey, timeoutMs)
    );
  }

  function getPositionTracker(mmsi) {
    return positionTrackers.get(String(mmsi)) || null;
  }

  function getVesselInfoTracker(mmsi) {
    return vesselInfoTrackers.get(String(mmsi)) || null;
  }

  function onPositionUpdate(mmsi, fn) {
    return onTrackerUpdate(positionTrackers, mmsi, fn);
  }

  function onVesselInfoUpdate(mmsi, fn) {
    return onTrackerUpdate(vesselInfoTrackers, mmsi, fn);
  }

  return {
    getApiKey, setApiKey, testApiKey, lookupVessel, getPosition,
    getLastKnownPosition, getCachedVesselInfo,
    trackPosition, trackVesselInfo, getPositionTracker, getVesselInfoTracker,
    onPositionUpdate, onVesselInfoUpdate,
  };
})();
