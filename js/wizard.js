const WizardModule = (() => {
  const VOYAGES_KEY = "captainCargo.voyages";

  const LOADING_DEFAULTS = { qty: 27000, rate: 8000, waiting: 2, term: "SATNOON SHEX", equip: "Port Equipment", cost: 90000 };
  const DISCHARGE_DEFAULTS = { qty: 27000, rate: 5000, waiting: 0, term: "SATNOON SHEX", equip: "Ship Equipment", cost: 60000 };

  let currentVesselId = null;
  let voyageId = null; // editing an existing saved voyage when set
  let draft = null;
  let phase = "route"; // "route" | "form"
  let formSteps = []; // [{kind:"loading"|"discharge", i} | {kind:"commercial"} | {kind:"review"}]
  let formStepIdx = 0;
  let reviewMap = null; // read-only Leaflet preview mounted on the Review step

  function defaultCommercial() {
    return {
      cargoQty: 27000, freightRate: 45, addrCommPct: 3.75, brokCommPct: 1.25, extraCommPct: 0,
      vlsfoPrice: 650, mgoPrice: 1200, weatherMarginPct: 5, canal1: 0, canal2: 0, misc: 0,
    };
  }

  function emptyDraft() {
    return { name: "", createdAt: null, stops: [], routeSummary: null, loading: [], discharges: [], commercial: defaultCommercial() };
  }

  function init() {
    const panel = document.getElementById("wizard");
    panel.innerHTML = `
      <div class="wiz-header">
        <button class="btn secondary" id="wiz-back-to-dash">&larr; Ship Dashboard</button>
        <span id="wiz-vessel-name" class="hint"></span>
      </div>
      <div class="wiz-steps" id="wiz-steps-indicator"></div>
      <div id="wiz-route-step">
        <div id="map"></div>
        <div class="actions-row">
          <button class="btn" id="wiz-route-continue">Continue to Port Details &rarr;</button>
        </div>
        <div class="hint" id="wiz-route-hint">Add at least one Load and one Discharge stop, Plot Voyage, then continue.</div>
      </div>
      <div id="wiz-form-step" style="display:none"></div>
    `;
    document.getElementById("wiz-back-to-dash").addEventListener("click", () => NavModule.activateTab("ship-dashboard"));
    document.getElementById("wiz-route-continue").addEventListener("click", onRouteContinue);
    // Plotting is async (network fetch + routing), so the Continue button's enabled state
    // can't be set synchronously after the click — map.js notifies us when it settles.
    document.addEventListener("voyage:routechange", () => {
      if (phase === "route") updateRouteContinueState();
    });
  }

  function onShow() {
    if (!draft) {
      document.getElementById("wiz-route-step").style.display = "none";
      const formEl = document.getElementById("wiz-form-step");
      formEl.style.display = "block";
      formEl.innerHTML = `<div class="card"><p class="empty-state">No voyage in progress. Start one from a vessel's Ship Dashboard.</p></div>`;
      document.getElementById("wiz-steps-indicator").innerHTML = "";
      return;
    }
    renderCurrentStep();
  }

  // --- Entry points ----------------------------------------------------------

  function startNew(vesselId) {
    currentVesselId = vesselId;
    voyageId = null;
    draft = emptyDraft();
    phase = "route";
    formSteps = [];
    formStepIdx = 0;
    MapModule.clearRoute();
    NavModule.activateTab("wizard");
  }

  function startFromOffer(offer) {
    const vessel = VesselsModule.getSelectedVessel();
    if (!vessel) return false;
    currentVesselId = vessel.id;
    voyageId = null;
    draft = emptyDraft();
    if (Number.isFinite(offer.cargoQty)) draft.commercial.cargoQty = offer.cargoQty;
    if (Number.isFinite(offer.addressCommPct)) draft.commercial.addrCommPct = offer.addressCommPct;
    if (Number.isFinite(offer.extraCommPct)) draft.commercial.extraCommPct = offer.extraCommPct;

    draft.loading = [{
      ...LOADING_DEFAULTS,
      portLabel: offer.loadPort ? offer.loadPort.label : "",
      qty: Number.isFinite(offer.cargoQty) ? offer.cargoQty : LOADING_DEFAULTS.qty,
      rate: Number.isFinite(offer.loadRate) ? offer.loadRate : LOADING_DEFAULTS.rate,
      term: offer.loadTerm || LOADING_DEFAULTS.term,
    }];
    draft.discharges = [{
      ...DISCHARGE_DEFAULTS,
      portLabel: offer.podLabel || (offer.dischargePort ? offer.dischargePort.label : ""),
      qty: Number.isFinite(offer.cargoQty) ? offer.cargoQty : DISCHARGE_DEFAULTS.qty,
      rate: Number.isFinite(offer.dischRate) ? offer.dischRate : DISCHARGE_DEFAULTS.rate,
      term: offer.dischTerm || DISCHARGE_DEFAULTS.term,
    }];

    MapModule.loadStops([
      { type: "load", port: offer.loadPort, text: offer.loadPort ? offer.loadPort.label : "" },
      { type: "discharge", port: offer.dischargePort, text: offer.dischargePort ? offer.dischargePort.label : "" },
    ]);
    phase = "route";
    formSteps = [];
    formStepIdx = 0;
    NavModule.activateTab("wizard");
    return true;
  }

  function startEdit(id) {
    const record = readVoyages().find((v) => v.id === id);
    if (!record) return;
    currentVesselId = record.vesselId;
    voyageId = record.id;
    draft = {
      name: record.name,
      createdAt: record.createdAt,
      stops: record.stops,
      routeSummary: record.legsSummary,
      loading: record.loading.map((l) => ({ ...l })),
      discharges: record.discharges.map((d) => ({ ...d })),
      commercial: { ...record.commercial },
    };
    MapModule.loadStops(record.stops);
    buildFormSteps();
    phase = "form";
    formStepIdx = formSteps.length - 1; // land on Review with cached results
    NavModule.activateTab("wizard");
  }

  // --- Route step --------------------------------------------------------

  function buildPortStepArray(existing, labels, defaults) {
    return labels.map((label, i) => {
      const base = existing[i] ? { ...existing[i] } : { ...defaults };
      base.portLabel = label;
      return base;
    });
  }

  function onRouteContinue() {
    if (!MapModule.hasPlottedRoute()) return;
    const summary = MapModule.getVoyageSummary();
    if (!summary || !summary.loadLabels.length || !summary.dischargeLabels.length) {
      document.getElementById("wiz-route-hint").textContent =
        "Add at least one Load stop and one Discharge stop, then Plot Voyage.";
      return;
    }
    draft.routeSummary = summary;
    draft.stops = summary.stops;
    draft.loading = buildPortStepArray(draft.loading, summary.loadLabels, LOADING_DEFAULTS);
    draft.discharges = buildPortStepArray(draft.discharges, summary.dischargeLabels, DISCHARGE_DEFAULTS);
    buildFormSteps();
    phase = "form";
    formStepIdx = 0;
    renderCurrentStep();
  }

  function buildFormSteps() {
    const steps = [];
    draft.loading.forEach((_, i) => steps.push({ kind: "loading", i }));
    draft.discharges.forEach((_, i) => steps.push({ kind: "discharge", i }));
    steps.push({ kind: "commercial" });
    steps.push({ kind: "review" });
    formSteps = steps;
  }

  function updateRouteContinueState() {
    const ok = MapModule.hasPlottedRoute();
    document.getElementById("wiz-route-continue").disabled = !ok;
    document.getElementById("wiz-route-hint").textContent = ok
      ? "Route plotted — continue when ready."
      : "Add at least one Load and one Discharge stop, Plot Voyage, then continue.";
  }

  // --- Step rendering ------------------------------------------------------

  function renderCurrentStep() {
    renderStepIndicator();
    const routeEl = document.getElementById("wiz-route-step");
    const formEl = document.getElementById("wiz-form-step");
    const vessel = VesselsModule.getSelectedVessel();
    document.getElementById("wiz-vessel-name").textContent = vessel
      ? `Vessel: ${vessel.name}${vessel.dwt ? ` — ${(VesselClasses.classify(vessel.dwt) || {}).name || ""}, ${Utils.formatNumber(vessel.dwt)} DWT` : ""}`
      : "";

    const onReview = phase === "form" && formSteps[formStepIdx] && formSteps[formStepIdx].kind === "review";
    if (!onReview && reviewMap) {
      reviewMap.remove();
      reviewMap = null;
    }

    if (phase === "route") {
      routeEl.style.display = "block";
      formEl.style.display = "none";
      updateRouteContinueState();
      MapModule.onShow();
    } else {
      routeEl.style.display = "none";
      formEl.style.display = "block";
      formEl.innerHTML = renderFormStep();
      wireFormStepEvents();
      if (onReview) renderReviewMap();
    }
  }

  function renderStepIndicator() {
    const el = document.getElementById("wiz-steps-indicator");
    if (!el) return;
    const labels = ["Route"];
    formSteps.forEach((s) => {
      if (s.kind === "loading") labels.push(`Loading${draft.loading.length > 1 ? ` ${s.i + 1}` : ""}`);
      else if (s.kind === "discharge") labels.push(`Discharge${draft.discharges.length > 1 ? ` ${s.i + 1}` : ""}`);
      else if (s.kind === "commercial") labels.push("Commercial");
      else if (s.kind === "review") labels.push("Review");
    });
    const currentIdx = phase === "route" ? 0 : formStepIdx + 1;
    el.innerHTML = labels
      .map((label, i) => {
        const cls = i === currentIdx ? "active" : i < currentIdx ? "done" : "";
        return `<span class="wiz-step ${cls}">${label}</span>`;
      })
      .join("");
  }

  function renderFormStep() {
    const step = formSteps[formStepIdx];
    if (step.kind === "loading") return renderPortStep("Loading", draft.loading[step.i], step.i, draft.loading.length);
    if (step.kind === "discharge") return renderPortStep("Discharge", draft.discharges[step.i], step.i, draft.discharges.length);
    if (step.kind === "commercial") return renderCommercialStep();
    if (step.kind === "review") return renderReviewStep();
    return "";
  }

  function laytimeSelectOptions(selected) {
    return SettingsModule.getLaytimeTerms().map((v) => ({
      value: v,
      label: `${v} (× ${SettingsModule.getMultiplier(v)})`,
    }));
  }

  function stepNavButtons() {
    return `
      <div class="actions-row">
        <button class="btn secondary" id="wiz-back-btn">&larr; Back</button>
        <button class="btn" id="wiz-next-btn">Continue &rarr;</button>
      </div>`;
  }

  function renderPortStep(kindLabel, entry, i, total) {
    return `
      <h2 class="panel-title">${kindLabel}${total > 1 ? ` (${i + 1} of ${total})` : ""} — ${escapeHtml(entry.portLabel || "Port")}</h2>
      <div class="card">
        <div class="form-grid">
          ${Utils.field("wf-qty", `${kindLabel} Quantity`, entry.qty, { unit: "mts" })}
          ${Utils.field("wf-rate", `${kindLabel} Rate`, entry.rate, { unit: "mts/day" })}
          ${Utils.field("wf-waiting", "Waiting Days", entry.waiting, { unit: "days" })}
          ${Utils.selectField("wf-term", "Laytime Term", laytimeSelectOptions(entry.term), entry.term)}
          ${Utils.selectField("wf-equip", "Equipment", VoyageCalc.EQUIPMENT_OPTIONS, entry.equip)}
          ${Utils.field("wf-cost", "Port Cost", entry.cost, { unit: "$" })}
        </div>
      </div>
      ${stepNavButtons()}
    `;
  }

  function renderCommercialStep() {
    const c = draft.commercial;
    const bunkerCost = (draft.routeSummary && draft.routeSummary.bunkerStopCost) || 0;
    const bunkerDelay = (draft.routeSummary && draft.routeSummary.bunkerStopDelay) || 0;
    return `
      <h2 class="panel-title">Commercial &amp; Costs</h2>
      <div class="card">
        <h3 class="card-title">Commercial</h3>
        <div class="form-grid">
          ${Utils.field("wc-cargo-qty", "Cargo Quantity", c.cargoQty, { unit: "mts" })}
          ${Utils.field("wc-freight-rate", "Freight Rate", c.freightRate, { unit: "$/mt" })}
          ${Utils.field("wc-addr-comm", "Address Commission", c.addrCommPct, { unit: "%" })}
          ${Utils.field("wc-brok-comm", "Brokerage Commission", c.brokCommPct, { unit: "%" })}
          ${Utils.field("wc-extra-comm", "Extra Commission", c.extraCommPct, { unit: "%" })}
        </div>
      </div>
      <div class="card">
        <h3 class="card-title">Bunkers &amp; Weather</h3>
        <div class="form-grid">
          ${Utils.field("wc-vlsfo-price", "VLSFO Bunker Price", c.vlsfoPrice, { unit: "$/mt" })}
          ${Utils.field("wc-mgo-price", "MGO Bunker Price", c.mgoPrice, { unit: "$/mt" })}
          ${Utils.field("wc-weather-margin", "Weather Margin", c.weatherMarginPct, { unit: "%" })}
        </div>
      </div>
      <div class="card">
        <h3 class="card-title">Other Costs</h3>
        <div class="form-grid">
          ${Utils.field("wc-canal1", "Canal Transit Cost 1", c.canal1, { unit: "$" })}
          ${Utils.field("wc-canal2", "Canal Transit Cost 2", c.canal2, { unit: "$" })}
          ${Utils.field("wc-misc", "Misc. Costs", c.misc, { unit: "$" })}
        </div>
        ${bunkerCost || bunkerDelay ? `<div class="hint">Bunkering stops from the route: ${Utils.formatCurrency(bunkerCost)} &middot; ${Utils.formatNumber(bunkerDelay, 1)} d (auto-included in the totals).</div>` : ""}
      </div>
      ${stepNavButtons()}
    `;
  }

  function tile(label, value, cls = "") {
    return `
      <div class="result-tile ${cls}">
        <div class="label">${label}</div>
        <div class="value">${value}</div>
      </div>`;
  }

  function buildComputeInputs() {
    const vessel = VesselsModule.getSelectedVessel();
    const rs = draft.routeSummary || { ballastNm: 0, ballastSeca: 0, ladenNm: 0, ladenSeca: 0, bunkerStopCost: 0, bunkerStopDelay: 0 };
    return {
      vessel,
      weatherMarginPct: draft.commercial.weatherMarginPct,
      ballastDist: rs.ballastNm,
      ballastSecaDist: rs.ballastSeca,
      ladenDist: rs.ladenNm,
      ladenSecaDist: rs.ladenSeca,
      loading: draft.loading,
      discharges: draft.discharges,
      bunkerStop: { cost: rs.bunkerStopCost, days: rs.bunkerStopDelay },
      commercial: draft.commercial,
      prices: { vlsfo: draft.commercial.vlsfoPrice, mgo: draft.commercial.mgoPrice },
      costs: { canal1: draft.commercial.canal1, canal2: draft.commercial.canal2, misc: draft.commercial.misc },
    };
  }

  function buildDashboardSummary(m) {
    return {
      ts: Date.now(),
      vlsfoMt: m.totalVlsfo,
      mgoMt: m.totalMgo,
      totalFuelMt: m.totalVlsfo + m.totalMgo,
      ballastNm: m.bDist,
      ladenNm: m.lDist,
      totalNm: m.bDist + m.lDist,
      revenues: m.grossFreight,
      costLines: [
        { label: "VLSFO bunkers", value: m.vlsfoCost },
        { label: "MGO bunkers", value: m.mgoCost },
        { label: "Port costs", value: m.loadPortCosts + m.dischPortCosts },
        { label: "Commissions", value: m.commissions },
        { label: "Bunkering stops", value: m.bunkerStopCost },
        { label: "Canal & misc", value: (draft.commercial.canal1 || 0) + (draft.commercial.canal2 || 0) + (draft.commercial.misc || 0) },
      ],
      totalCosts: m.totalVoyageCosts + m.commissions,
      netProfit: m.netResult,
      tce: m.tce,
      totalDays: m.totalDays,
    };
  }

  function defaultVoyageName() {
    const load = draft.loading[0] ? draft.loading[0].portLabel : "?";
    const disch = draft.discharges[draft.discharges.length - 1] ? draft.discharges[draft.discharges.length - 1].portLabel : "?";
    return `${load} → ${disch}`;
  }

  function renderReviewStep() {
    const fmt = Utils.formatNumber;
    const cur = Utils.formatCurrency;
    const m = VoyageCalc.computeVoyage(buildComputeInputs());

    return `
      <h2 class="panel-title">Review</h2>
      <div class="card">
        <div class="field">
          <label for="wf-voyage-name">Voyage Name</label>
          <input id="wf-voyage-name" type="text" value="${escapeAttr(draft.name || defaultVoyageName())}" />
        </div>
      </div>
      <div class="card">
        <h3 class="card-title">Route</h3>
        <div id="wiz-review-map-canvas"></div>
      </div>
      <div class="card">
        <h3 class="card-title">Trip Details</h3>
        <div class="result-grid">
          ${tile("Ballast Days (incl. WM)", `${fmt(m.bDaysWM, 1)} d`)}
          ${tile("Laden Days (incl. WM)", `${fmt(m.lDaysWM, 1)} d`)}
          ${tile("Loading Time", `${fmt(m.loadTime, 1)} d`)}
          ${tile("Discharging Time", `${fmt(m.dischTime, 1)} d`)}
          ${tile("Days in Port (incl. waiting)", `${fmt(m.portDays, 1)} d`)}
          ${tile("Bunkering Stop Delay", `${fmt(m.bunkerStopDays, 1)} d`)}
          ${tile("Total Voyage Days", `${fmt(m.totalDays, 1)} d`, "highlight")}
          ${tile("Total VLSFO Consumed", `${fmt(m.totalVlsfo, 1)} mt`)}
          ${tile("Total MGO Consumed", `${fmt(m.totalMgo, 1)} mt`)}
          ${tile("VLSFO Cost", cur(m.vlsfoCost))}
          ${tile("MGO Cost", cur(m.mgoCost))}
          ${tile("Total Bunker Cost", cur(m.bunkerCost))}
        </div>
      </div>
      ${DashboardModule.renderSummary(buildDashboardSummary(m))}
      <div class="card">
        <h3 class="card-title">Goal Seek</h3>
        <div class="actions-row">
          <span class="control-group">
            <input id="wf-target-tce" type="number" step="any" placeholder="Target TCE $/day" />
            <button class="btn secondary" id="wiz-goalseek-btn">Solve Freight Rate</button>
          </span>
          <span id="wiz-goalseek-msg" class="hint"></span>
        </div>
      </div>
      <div class="actions-row">
        <button class="btn secondary" id="wiz-back-btn">&larr; Back</button>
        <button class="btn secondary" id="wiz-edit-details-btn">Edit Details</button>
        <button class="btn" id="wiz-save-btn">Save Voyage Estimation</button>
      </div>
    `;
  }

  const REVIEW_STOP_COLORS = {
    "start-port": "#9db4c9", "start-vessel": "#9db4c9",
    load: "#2fb6a3", discharge: "#e0a53c", bunker: "#9085e9", waypoint: "#6a7f94",
  };

  // Read-only route preview for the Review step. Rebuilt each time the step is shown, so
  // any previous instance (bound to a now-discarded DOM node) is torn down first.
  function renderReviewMap() {
    const container = document.getElementById("wiz-review-map-canvas");
    if (!container) return;
    if (reviewMap) {
      reviewMap.remove();
      reviewMap = null;
    }

    const rs = draft.routeSummary;
    if (!rs || !rs.legs || !rs.legs.length) {
      container.innerHTML = `<p class="empty-state">No route data for this voyage.</p>`;
      return;
    }

    reviewMap = L.map(container, { worldCopyJump: true }).setView([20, 20], 2);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(reviewMap);

    let bounds = null;
    (rs.resolved || []).forEach((stop) => {
      const marker = L.circleMarker([stop.lat, stop.lon], {
        radius: stop.type === "waypoint" ? 5 : 7,
        color: REVIEW_STOP_COLORS[stop.type] || "#9db4c9",
        fillColor: REVIEW_STOP_COLORS[stop.type] || "#9db4c9",
        fillOpacity: 0.9,
      }).addTo(reviewMap).bindPopup(stop.label);
      bounds = bounds ? bounds.extend(marker.getLatLng()) : L.latLngBounds([marker.getLatLng()]);
    });
    rs.legs.forEach((leg) => {
      const line = L.polyline(leg.latLngs, {
        color: leg.laden ? "#2fb6a3" : "#9db4c9",
        weight: 2.5,
        dashArray: leg.laden ? "6 4" : "2 6",
      }).addTo(reviewMap);
      bounds = bounds ? bounds.extend(line.getBounds()) : line.getBounds();
    });

    if (bounds) {
      reviewMap.invalidateSize();
      reviewMap.fitBounds(bounds, { padding: [30, 30], animate: false });
    }
  }

  // --- Navigation / field collection ---------------------------------------

  function numVal(id) {
    const v = parseFloat(document.getElementById(id).value);
    return Number.isFinite(v) ? v : 0;
  }

  function collectPortFields(target) {
    target.qty = numVal("wf-qty");
    target.rate = numVal("wf-rate");
    target.waiting = numVal("wf-waiting");
    target.term = document.getElementById("wf-term").value;
    target.equip = document.getElementById("wf-equip").value;
    target.cost = numVal("wf-cost");
  }

  function collectCommercialFields() {
    const c = draft.commercial;
    c.cargoQty = numVal("wc-cargo-qty");
    c.freightRate = numVal("wc-freight-rate");
    c.addrCommPct = numVal("wc-addr-comm");
    c.brokCommPct = numVal("wc-brok-comm");
    c.extraCommPct = numVal("wc-extra-comm");
    c.vlsfoPrice = numVal("wc-vlsfo-price");
    c.mgoPrice = numVal("wc-mgo-price");
    c.weatherMarginPct = numVal("wc-weather-margin");
    c.canal1 = numVal("wc-canal1");
    c.canal2 = numVal("wc-canal2");
    c.misc = numVal("wc-misc");
  }

  function collectCurrentStepFields() {
    const step = formSteps[formStepIdx];
    if (!step) return;
    if (step.kind === "loading") collectPortFields(draft.loading[step.i]);
    else if (step.kind === "discharge") collectPortFields(draft.discharges[step.i]);
    else if (step.kind === "commercial") collectCommercialFields();
  }

  function onNext() {
    collectCurrentStepFields();
    formStepIdx++;
    renderCurrentStep();
  }

  function onBack() {
    collectCurrentStepFields();
    if (formStepIdx === 0) {
      phase = "route";
    } else {
      formStepIdx--;
    }
    renderCurrentStep();
  }

  function onGoalSeek() {
    const target = parseFloat(document.getElementById("wf-target-tce").value);
    if (!Number.isFinite(target)) {
      document.getElementById("wiz-goalseek-msg").textContent = "Enter a target TCE first.";
      return;
    }
    const m = VoyageCalc.computeVoyage(buildComputeInputs());
    const rate = VoyageCalc.solveFreightRate(m, target);
    if (rate === null) {
      document.getElementById("wiz-goalseek-msg").textContent =
        "Cannot solve: cargo quantity, commissions, or voyage days make the freight rate undefined.";
      return;
    }
    draft.commercial.freightRate = rate;
    renderCurrentStep();
    document.getElementById("wiz-goalseek-msg").textContent =
      `Freight rate solved: $${rate.toFixed(2)}/mt for TCE ${Utils.formatCurrency(target)}/day.`;
  }

  function readVoyages() {
    try {
      return JSON.parse(localStorage.getItem(VOYAGES_KEY)) || [];
    } catch {
      return [];
    }
  }

  function persistVoyage(record) {
    const voyages = readVoyages();
    const idx = voyages.findIndex((v) => v.id === record.id);
    if (idx >= 0) voyages[idx] = record;
    else voyages.push(record);
    localStorage.setItem(VOYAGES_KEY, JSON.stringify(voyages));
  }

  function onSave() {
    const nameInput = document.getElementById("wf-voyage-name");
    draft.name = (nameInput.value || "").trim() || defaultVoyageName();
    const m = VoyageCalc.computeVoyage(buildComputeInputs());
    const now = Date.now();
    const record = {
      id: voyageId || Utils.uid(),
      vesselId: currentVesselId,
      name: draft.name,
      createdAt: draft.createdAt || now,
      updatedAt: now,
      stops: draft.stops,
      legsSummary: draft.routeSummary,
      loading: draft.loading,
      discharges: draft.discharges,
      commercial: draft.commercial,
      results: m,
    };
    persistVoyage(record);
    voyageId = record.id;
    draft.createdAt = record.createdAt;
    NavModule.activateTab("ship-dashboard");
  }

  function wireFormStepEvents() {
    const backBtn = document.getElementById("wiz-back-btn");
    if (backBtn) backBtn.addEventListener("click", onBack);
    const nextBtn = document.getElementById("wiz-next-btn");
    if (nextBtn) nextBtn.addEventListener("click", onNext);
    const saveBtn = document.getElementById("wiz-save-btn");
    if (saveBtn) saveBtn.addEventListener("click", onSave);
    const editBtn = document.getElementById("wiz-edit-details-btn");
    if (editBtn) editBtn.addEventListener("click", () => { formStepIdx = 0; renderCurrentStep(); });
    const goalBtn = document.getElementById("wiz-goalseek-btn");
    if (goalBtn) goalBtn.addEventListener("click", onGoalSeek);
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str ?? "";
    return div.innerHTML;
  }

  function escapeAttr(str) {
    return (str ?? "").toString().replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  return { init, onShow, startNew, startFromOffer, startEdit };
})();
