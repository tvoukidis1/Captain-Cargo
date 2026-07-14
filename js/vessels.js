const VesselsModule = (() => {
  const STORAGE_KEY = "captainCargo.vesselProfiles";
  const OLD_STORAGE_KEY = "captainCargo.vessels";
  const SELECTED_KEY = "captainCargo.selectedVesselId";
  const VOYAGES_KEY = "captainCargo.voyages";

  // Consumption/speed spec, entered once per vessel and reused by every voyage estimation.
  // Field metadata (id/label/unit/def) is shared with Settings' per-class standard-values
  // editor — see js/vessel-classes.js. `def` only backfills vessels saved before DWT/
  // consumption existed (see migrateOldVessels) — new vessels start with these fields blank,
  // filled either by hand or via the "Prefill Typical Values" button on the Speed &
  // Consumption step.
  const CONSUMPTION_FIELDS = VesselClasses.CONSUMPTION_FIELDS;

  let vessels = [];
  let selectedVesselId = null;
  let editingId = null; // null = list view, "new" = create form, else vessel id = edit form
  let formStep = 1; // 1 = Identify the Ship, 2 = Speed & Consumption
  let formDraft = null; // in-progress vessel object, carried across step navigation

  function load() {
    try {
      vessels = JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
    } catch {
      vessels = [];
    }
    if (!vessels.length) migrateOldVessels();
    selectedVesselId = localStorage.getItem(SELECTED_KEY) || null;
  }

  // Old key held bare {id,name,imo,mmsi,dwt} rows with no consumption spec — backfill defaults.
  function migrateOldVessels() {
    let old;
    try {
      old = JSON.parse(localStorage.getItem(OLD_STORAGE_KEY));
    } catch {
      old = null;
    }
    if (!Array.isArray(old) || !old.length) return;
    vessels = old.map((v) => ({ ...defaultProfile(), ...v }));
    save();
  }

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(vessels));
  }

  function defaultProfile() {
    const p = {};
    CONSUMPTION_FIELDS.forEach((f) => (p[f.id] = f.def));
    return p;
  }

  function blankConsumption() {
    const p = {};
    CONSUMPTION_FIELDS.forEach((f) => (p[f.id] = null));
    return p;
  }

  function blankVessel() {
    return { id: null, name: "", imo: "", mmsi: "", dwt: null, ...blankConsumption() };
  }

  function render() {
    const panel = document.getElementById("vessels");
    panel.innerHTML = editingId !== null ? renderForm() : renderList();
    wireEvents();
  }

  function renderList() {
    const cards = vessels
      .map(
        (v) => `
        <div class="vessel-card" data-vessel-id="${v.id}">
          <button class="icon-btn vessel-delete-btn" data-delete-vessel="${v.id}" title="Delete vessel">&#128465;</button>
          <div class="vessel-card-head">
            <span class="vessel-card-name">${escapeHtml(v.name)}</span>
            ${v.dwt ? `<span class="status-badge">${escapeHtml((VesselClasses.classify(v.dwt) || {}).name || "")}</span>` : ""}
            ${v.id === selectedVesselId ? '<span class="status-badge good">Selected</span>' : ""}
          </div>
          <div class="vessel-card-meta">
            IMO ${escapeHtml(v.imo || "--")} &middot; MMSI ${escapeHtml(v.mmsi || "--")} &middot; DWT ${v.dwt ? Utils.formatNumber(v.dwt) : "--"}
          </div>
          <div class="vessel-card-meta">
            Ballast ${v.ballastSpeed ?? "--"} kn / Laden ${v.ladenSpeed ?? "--"} kn
          </div>
          <div class="actions-row">
            <button class="btn" data-open-dash="${v.id}">Open Ship Dashboard</button>
            <button class="btn secondary" data-edit-vessel="${v.id}">Edit</button>
          </div>
        </div>`
      )
      .join("");

    return `
      <h2 class="panel-title">Vessels</h2>

      <div class="note-banner">
        Pick a vessel to open its Ship Dashboard, or add a new one. Each vessel's speed and
        consumption figures are entered once here and reused by every voyage estimation for
        that ship.
      </div>

      <div class="actions-row">
        <button class="btn" id="add-vessel-btn">+ New Vessel</button>
        <button class="btn secondary" id="export-fleet-btn">Export Fleet</button>
        <button class="btn secondary" id="import-fleet-btn">Import Fleet</button>
        <input type="file" id="import-fleet-file" accept="application/json,.json" style="display:none" />
      </div>
      <div id="fleet-io-status" class="hint"></div>

      ${vessels.length ? `<div class="vessel-grid">${cards}</div>` : '<div class="card"><p class="empty-state">No vessels yet. Add one to get started.</p></div>'}
    `;
  }

  // Downloads every vessel profile and its saved voyages as one JSON file — the only way to
  // move a fleet between browsers/devices/installs, since everything otherwise lives only in
  // this browser's localStorage.
  function exportFleet() {
    const status = document.getElementById("fleet-io-status");
    let voyages;
    try {
      voyages = JSON.parse(localStorage.getItem(VOYAGES_KEY)) || [];
    } catch {
      voyages = [];
    }
    const data = {
      app: "captain-cargo",
      kind: "fleet-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      vesselProfiles: vessels,
      voyages,
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `captain-cargo-fleet-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    if (status) status.textContent = `Exported ${vessels.length} vessel(s) and ${voyages.length} saved voyage(s).`;
  }

  // Merges an exported fleet file into this browser's data — vessels/voyages sharing an id
  // with one already here are overwritten (so re-importing an updated export is safe to
  // repeat), everything else is added alongside what's already there.
  function importFleet(file) {
    const status = document.getElementById("fleet-io-status");
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try {
        data = JSON.parse(reader.result);
      } catch {
        if (status) status.textContent = "Import failed: not a valid JSON file.";
        return;
      }
      if (!data || !Array.isArray(data.vesselProfiles)) {
        if (status) status.textContent = "Import failed: doesn't look like a Captain Cargo fleet export.";
        return;
      }

      const names = data.vesselProfiles.map((v) => v.name).join(", ") || "(none)";
      const voyageCount = Array.isArray(data.voyages) ? data.voyages.length : 0;
      const ok = confirm(
        `Import ${data.vesselProfiles.length} vessel(s) — ${names} — and ${voyageCount} saved ` +
        `voyage(s)? Any vessel or voyage with an id matching one you already have will be ` +
        `overwritten; everything else is added.`
      );
      if (!ok) return;

      const byId = new Map(vessels.map((v) => [v.id, v]));
      data.vesselProfiles.forEach((v) => byId.set(v.id, v));
      vessels = [...byId.values()];
      save();

      if (Array.isArray(data.voyages)) {
        let existingVoyages;
        try {
          existingVoyages = JSON.parse(localStorage.getItem(VOYAGES_KEY)) || [];
        } catch {
          existingVoyages = [];
        }
        const voyById = new Map(existingVoyages.map((v) => [v.id, v]));
        data.voyages.forEach((v) => voyById.set(v.id, v));
        localStorage.setItem(VOYAGES_KEY, JSON.stringify([...voyById.values()]));
      }

      render();
      const s = document.getElementById("fleet-io-status");
      if (s) s.textContent = `Imported ${data.vesselProfiles.length} vessel(s) and ${voyageCount} saved voyage(s).`;
    };
    reader.onerror = () => {
      if (status) status.textContent = "Import failed: could not read the file.";
    };
    reader.readAsText(file);
  }

  function renderForm() {
    const isNew = !formDraft.id;
    return `
      <h2 class="panel-title">${isNew ? "New Vessel" : "Edit Vessel"}</h2>
      <div class="wiz-steps">
        <span class="wiz-step ${formStep === 1 ? "active" : "done"}">1. Identify the Ship</span>
        <span class="wiz-step ${formStep === 2 ? "active" : ""}">2. Speed &amp; Consumption</span>
      </div>
      ${formStep === 1 ? renderIdentifyStep() : renderConsumptionStep()}
    `;
  }

  function renderIdentifyStep() {
    const v = formDraft;
    return `
      <div class="card">
        <h3 class="card-title">Identify the Ship</h3>
        <div class="form-grid">
          <div class="field">
            <label for="vp-name">Vessel Name</label>
            <input id="vp-name" type="text" placeholder="e.g. MV Ocean Star" value="${escapeAttr(v.name)}" />
          </div>
          <div class="field">
            <label for="vp-imo">IMO Number</label>
            <input id="vp-imo" type="text" placeholder="e.g. 9321483" value="${escapeAttr(v.imo)}" />
          </div>
          <div class="field">
            <label for="vp-mmsi">MMSI</label>
            <input id="vp-mmsi" type="text" placeholder="e.g. 205540000" value="${escapeAttr(v.mmsi)}" />
          </div>
          <div class="field">
            <label for="vp-dwt">DWT (mt) — required</label>
            <input id="vp-dwt" type="number" min="0" placeholder="e.g. 82000" value="${v.dwt ?? ""}" />
            <div class="hint" id="vp-dwt-class">${v.dwt ? VesselClasses.classLabel(v.dwt) : "Determines size class, which canals/passages the ship fits through, and the Step 2 prefill. Not available from AIS — always entered by hand."}</div>
          </div>
        </div>
        <div class="actions-row" style="margin-top:0.6rem">
          <span class="control-group-label">Find DWT (enter IMO first):</span>
          <button class="btn secondary" id="vp-dwt-vesselfinder-btn">VesselFinder &#8599;</button>
        </div>
        <div class="hint">
          No free source publishes a downloadable global DWT database — DWT is exactly what the
          paid registries (Clarksons, IHS Sea-web) sell. VesselFinder is free and needs no login,
          and opens the ship's page directly from its IMO number.
        </div>
        <div class="actions-row" style="margin-top:0.6rem">
          <button class="btn secondary" id="vp-lookup-btn">Look Up on aisstream.io (by MMSI)</button>
        </div>
        <div id="vp-lookup-status" class="hint">
          Uses the aisstream.io API key set in Settings. It's a live AIS feed, not an instant
          database lookup — it waits for the vessel to actually broadcast its data, which can
          take up to 5 minutes, and only covers vessels within range of a community AIS
          receiver. The search runs in the background so you can keep working; it updates this
          box automatically when it finds something (or fills in from a cached result
          instantly, if this vessel's been looked up before). It never returns DWT.
        </div>
      </div>

      <div class="actions-row">
        <button class="btn" id="vp-step1-continue-btn">Continue to Speed &amp; Consumption →</button>
        <button class="btn secondary" id="vp-cancel-btn">Cancel</button>
      </div>
      <div id="vp-save-status" class="hint"></div>
    `;
  }

  function renderConsumptionStep() {
    const v = formDraft;
    const isNew = !v.id;
    const cls = VesselClasses.classify(v.dwt);
    const consumptionFields = CONSUMPTION_FIELDS.map((f) =>
      Utils.field(`vp-${f.id}`, f.label, v[f.id], { unit: f.unit, min: 0 })
    ).join("");

    return `
      <div class="card">
        <h3 class="card-title">Speed &amp; Consumption</h3>
        <div class="note-banner">
          ${escapeHtml(v.name || "This vessel")}${cls ? ` — ${cls.name}` : ""}${v.dwt ? `, ${Utils.formatNumber(v.dwt)} DWT` : ""}.
          ${cls
            ? "Prefill sets rough dry-bulk-carrier figures for this size class as a starting point — always adjust to the ship's actual particulars."
            : "Go back and set DWT to enable the typical-values prefill."}
        </div>
        <div class="actions-row">
          <button class="btn secondary" id="vp-prefill-btn" ${cls ? "" : "disabled"}>Prefill Typical Values${cls ? ` for ${cls.name}` : ""}</button>
        </div>
        <div class="form-grid" style="margin-top:0.9rem">${consumptionFields}</div>
      </div>

      <div class="actions-row">
        <button class="btn secondary" id="vp-back-btn">&larr; Back</button>
        <button class="btn" id="vp-save-btn">${isNew ? "Save &amp; Open Ship Dashboard" : "Save Changes"}</button>
        <button class="btn secondary" id="vp-cancel-btn">Cancel</button>
      </div>
      <div id="vp-save-status" class="hint"></div>
    `;
  }

  function wireEvents() {
    const addBtn = document.getElementById("add-vessel-btn");
    if (addBtn) {
      addBtn.addEventListener("click", () => {
        editingId = "new";
        formDraft = blankVessel();
        formStep = 1;
        render();
      });
    }

    const exportBtn = document.getElementById("export-fleet-btn");
    if (exportBtn) exportBtn.addEventListener("click", exportFleet);
    const importBtn = document.getElementById("import-fleet-btn");
    const importFile = document.getElementById("import-fleet-file");
    if (importBtn && importFile) {
      importBtn.addEventListener("click", () => importFile.click());
      importFile.addEventListener("change", (e) => {
        const file = e.target.files[0];
        if (file) importFleet(file);
        importFile.value = "";
      });
    }

    document.querySelectorAll("[data-open-dash]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectVessel(btn.dataset.openDash);
        if (typeof NavModule !== "undefined") NavModule.activateTab("ship-dashboard");
      });
    });
    document.querySelectorAll("[data-edit-vessel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingId = btn.dataset.editVessel;
        formDraft = { ...vessels.find((v) => v.id === editingId) };
        formStep = 1;
        render();
      });
    });
    document.querySelectorAll("[data-delete-vessel]").forEach((btn) => {
      btn.addEventListener("click", () => deleteVessel(btn.dataset.deleteVessel));
    });

    document.querySelectorAll("#vp-cancel-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingId = null;
        formDraft = null;
        formStep = 1;
        render();
      });
    });

    const continueBtn = document.getElementById("vp-step1-continue-btn");
    if (continueBtn) continueBtn.addEventListener("click", goToConsumptionStep);
    const backBtn = document.getElementById("vp-back-btn");
    if (backBtn) backBtn.addEventListener("click", goToIdentifyStep);
    const prefillBtn = document.getElementById("vp-prefill-btn");
    if (prefillBtn) prefillBtn.addEventListener("click", prefillTypicalValues);
    const saveBtn = document.getElementById("vp-save-btn");
    if (saveBtn) saveBtn.addEventListener("click", saveForm);
    const lookupBtn = document.getElementById("vp-lookup-btn");
    if (lookupBtn) lookupBtn.addEventListener("click", lookupOnAisStream);
    const vfBtn = document.getElementById("vp-dwt-vesselfinder-btn");
    if (vfBtn) vfBtn.addEventListener("click", openVesselFinder);

    const dwtInput = document.getElementById("vp-dwt");
    if (dwtInput) {
      dwtInput.addEventListener("input", () => {
        const dwt = parseFloat(dwtInput.value);
        const label = VesselClasses.classLabel(dwt);
        document.getElementById("vp-dwt-class").textContent =
          label || "Determines size class, which canals/passages the ship fits through, and the Step 2 prefill.";
      });
    }
  }

  function goToConsumptionStep() {
    const status = document.getElementById("vp-save-status");
    const name = document.getElementById("vp-name").value.trim();
    if (!name) {
      status.textContent = "Vessel name is required.";
      return;
    }
    const dwt = parseFloat(document.getElementById("vp-dwt").value);
    if (!Number.isFinite(dwt) || dwt <= 0) {
      status.textContent = "DWT is required — it sets the vessel's size class and which canals/passages it fits through.";
      return;
    }
    formDraft = {
      ...formDraft,
      name,
      imo: document.getElementById("vp-imo").value.trim(),
      mmsi: document.getElementById("vp-mmsi").value.trim(),
      dwt,
    };
    formStep = 2;
    render();
  }

  function goToIdentifyStep() {
    captureConsumptionIntoDraft();
    formStep = 1;
    render();
  }

  function captureConsumptionIntoDraft() {
    CONSUMPTION_FIELDS.forEach((f) => {
      const el = document.getElementById(`vp-${f.id}`);
      if (!el) return;
      const v = parseFloat(el.value);
      formDraft[f.id] = Number.isFinite(v) ? v : null;
    });
  }

  function prefillTypicalValues() {
    const t = VesselClasses.typicalConsumption(formDraft.dwt);
    const status = document.getElementById("vp-save-status");
    if (!t) return;
    CONSUMPTION_FIELDS.forEach((f) => {
      const el = document.getElementById(`vp-${f.id}`);
      if (el && t.figures[f.id] !== undefined) el.value = t.figures[f.id];
    });
    status.textContent = `Filled with typical ${t.className} figures — review and adjust before saving.`;
  }

  // No free source publishes a bulk-downloadable global DWT database (that's what paid
  // registries like Clarksons/IHS Sea-web sell), so this opens VesselFinder's free,
  // no-login ship page for the typed IMO in a new tab — the DWT is right there to copy over.
  function openVesselFinder() {
    const status = document.getElementById("vp-lookup-status");
    const imo = document.getElementById("vp-imo").value.trim();
    if (!/^\d{7}$/.test(imo)) {
      status.textContent = "Enter a valid 7-digit IMO number first, then click VesselFinder.";
      return;
    }
    window.open(`https://www.vesselfinder.com/vessels/details/${encodeURIComponent(imo)}`, "_blank", "noopener");
  }

  function formatAgo(timestamp) {
    const mins = Math.round((Date.now() - timestamp) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} h ago`;
    return `${Math.round(hrs / 24)} d ago`;
  }

  // Fills the identify-step fields from a resolved AIS lookup. Guards against the form having
  // moved on (step 2, cancelled, editing a different vessel) since this can be called from a
  // background tracker's callback long after the user stopped looking at this exact screen —
  // if the status element is gone, the result is already cached for next time, so just no-op.
  function applyVesselInfo(v, prefix) {
    const status = document.getElementById("vp-lookup-status");
    if (!status) return;
    const nameEl = document.getElementById("vp-name");
    const imoEl = document.getElementById("vp-imo");
    const mmsiEl = document.getElementById("vp-mmsi");
    if (nameEl && v.name) nameEl.value = v.name;
    if (imoEl && v.imo) imoEl.value = v.imo;
    if (mmsiEl) mmsiEl.value = v.mmsi;
    status.textContent =
      `${prefix}Found ${v.name || "vessel"}${v.callSign ? ` (${v.callSign})` : ""}` +
      `${v.imo ? `, IMO ${v.imo}` : ""}${v.draught ? `, draught ${v.draught}m` : ""}. ` +
      `DWT isn't broadcast over AIS — enter it manually.`;
  }

  function lookupOnAisStream() {
    const status = document.getElementById("vp-lookup-status");
    const apiKey = AisStreamModule.getApiKey();
    const mmsi = document.getElementById("vp-mmsi").value.trim();

    if (!mmsi) {
      status.textContent = "Enter the vessel's MMSI first — aisstream.io can only look vessels up by MMSI.";
      return;
    }

    // Showing a cached result never needs a key — only starting a new background search does.
    const cached = AisStreamModule.getCachedVesselInfo(mmsi);
    if (cached) applyVesselInfo(cached, `Cached from ${formatAgo(cached.timestamp)} — `);

    if (!apiKey) {
      status.textContent =
        (cached ? status.textContent + " " : "") +
        "No aisstream.io API key set — add one on the Settings tab to search for fresh data.";
      return;
    }

    const tracker = AisStreamModule.trackVesselInfo(mmsi, apiKey);
    if (tracker.status === "found") {
      applyVesselInfo(tracker.result, "");
    } else if (tracker.status === "error") {
      status.textContent = `aisstream.io lookup failed: ${tracker.error.message}`;
    } else {
      status.textContent =
        (cached ? status.textContent + " " : "") +
        "Searching in the background (can take up to 5 minutes) — this updates automatically " +
        "when found, or you can keep working and check back.";
      AisStreamModule.onVesselInfoUpdate(mmsi, (t) => {
        if (t.status === "found") applyVesselInfo(t.result, "");
        else if (t.status === "error") {
          const s = document.getElementById("vp-lookup-status");
          if (s) s.textContent = `aisstream.io lookup failed: ${t.error.message}`;
        }
      });
    }
  }

  function saveForm() {
    const status = document.getElementById("vp-save-status");
    captureConsumptionIntoDraft();

    for (const f of CONSUMPTION_FIELDS) {
      if (!Number.isFinite(formDraft[f.id]) || formDraft[f.id] < 0) {
        status.textContent = `"${f.label}" is required — fill it in or use Prefill Typical Values.`;
        return;
      }
    }

    const isNew = !formDraft.id;
    const profile = { ...formDraft, id: formDraft.id || Utils.uid() };

    if (isNew) {
      vessels.push(profile);
    } else {
      vessels = vessels.map((v) => (v.id === profile.id ? profile : v));
    }
    save();
    editingId = null;
    formDraft = null;
    formStep = 1;

    if (isNew) {
      selectVessel(profile.id);
      render();
      if (typeof NavModule !== "undefined") NavModule.activateTab("ship-dashboard");
    } else {
      render();
    }
  }

  function deleteVessel(id) {
    const v = vessels.find((x) => x.id === id);
    if (!v) return;
    if (!confirm(`Delete "${v.name}"? This also deletes all of its saved voyage estimations.`)) return;
    vessels = vessels.filter((x) => x.id !== id);
    save();
    deleteVoyagesForVessel(id);
    if (selectedVesselId === id) {
      selectedVesselId = null;
      localStorage.removeItem(SELECTED_KEY);
    }
    render();
  }

  function deleteVoyagesForVessel(vesselId) {
    let voyages;
    try {
      voyages = JSON.parse(localStorage.getItem(VOYAGES_KEY)) || [];
    } catch {
      voyages = [];
    }
    voyages = voyages.filter((v) => v.vesselId !== vesselId);
    localStorage.setItem(VOYAGES_KEY, JSON.stringify(voyages));
  }

  function selectVessel(id) {
    selectedVesselId = id;
    localStorage.setItem(SELECTED_KEY, id);
  }

  function getSelectedVessel() {
    return vessels.find((v) => v.id === selectedVesselId) || null;
  }

  function getVesselProfiles() {
    return vessels;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str ?? "";
    return div.innerHTML;
  }

  function escapeAttr(str) {
    return (str ?? "").toString().replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function init() {
    load();
    render();
  }

  function onShow() {
    editingId = null;
    formDraft = null;
    formStep = 1;
    render();
  }

  return { init, onShow, getVesselProfiles, getSelectedVessel, selectVessel };
})();
