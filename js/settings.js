const SettingsModule = (() => {
  const STORAGE_KEY = "captainCargo.laytimeMultipliers";
  const AIS_STATUS_ID = "stg-ais-status";
  const AIS_STATUS_DEFAULT =
    "aisstream.io is a live AIS feed, not an instant database lookup — it waits for the " +
    "vessel to actually broadcast its data (can take up to ~30s), and only covers vessels " +
    "within range of a community AIS receiver. It never returns DWT.";

  // Order shown in the Settings page and in the Charter Calculator's term selects.
  const LAYTIME_TERM_ORDER = ["SHINC", "SHEX", "SATPM SHEX", "SATNOON SHEX", "THUNOONSHEX"];
  const DEFAULT_LAYTIME_MULTS = {
    SHINC: 1.0,
    SHEX: 1.4,
    "SATPM SHEX": 1.25,
    "SATNOON SHEX": 1.3,
    THUNOONSHEX: 1.45,
  };

  let laytimeMults = { ...DEFAULT_LAYTIME_MULTS };

  function load() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
      laytimeMults = { ...DEFAULT_LAYTIME_MULTS, ...stored };
    } catch {
      laytimeMults = { ...DEFAULT_LAYTIME_MULTS };
    }
  }

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(laytimeMults));
  }

  function getMultiplier(term) {
    const v = laytimeMults[term];
    return Number.isFinite(v) ? v : 1.0;
  }

  function getLaytimeMultipliers() {
    return { ...laytimeMults };
  }

  function inputId(term) {
    return "stg-mult-" + term.replace(/\s+/g, "-").toLowerCase();
  }

  function render() {
    const panel = document.getElementById("settings");

    const rows = LAYTIME_TERM_ORDER.map(
      (term) => `
      <div class="field">
        <label for="${inputId(term)}">${term}</label>
        <input id="${inputId(term)}" type="number" min="0" step="0.01" value="${laytimeMults[term]}" />
      </div>`
    ).join("");

    const aisKey = AisStreamModule.getApiKey();

    panel.innerHTML = `
      <h2 class="panel-title">Settings</h2>

      <div class="card">
        <h3 class="card-title">Laytime Term Multipliers</h3>
        <div class="form-grid">${rows}</div>
        <div class="actions-row">
          <button class="btn" id="stg-save-btn">Save Settings</button>
          <button class="btn secondary" id="stg-reset-btn">Reset to Defaults</button>
        </div>
        <div id="stg-status" class="hint"></div>
      </div>

      <div class="card">
        <h3 class="card-title">AIS Tracking (aisstream.io)</h3>
        <div class="form-grid">
          <div class="field">
            <label for="stg-ais-key">aisstream.io API Key</label>
            <input id="stg-ais-key" type="text" placeholder="Free at aisstream.io, stored locally" value="${escapeAttr(aisKey)}" />
          </div>
        </div>
        <div class="actions-row">
          <button class="btn secondary" id="stg-ais-check-btn">Check API Key</button>
        </div>
        <div id="${AIS_STATUS_ID}" class="hint">${AIS_STATUS_DEFAULT}</div>
      </div>

      <div class="card">
        <h3 class="card-title">Standard Consumption by Vessel Class</h3>
        <div class="hint">
          Rough dry-bulk-carrier rule-of-thumb figures used by "Prefill Typical Values" on a new
          vessel's Speed &amp; Consumption step. Edit and save a class to tune it to your fleet
          or trade — changes persist across sessions. Starting points, not authoritative data.
        </div>
        <div class="actions-row" style="margin:0.6rem 0 0">
          <button type="button" class="btn secondary" id="stg-tc-reset-all-btn">Reset All Classes to Defaults</button>
        </div>
        <div id="stg-tc-status-all" class="hint"></div>
        <div class="class-fold-list">${renderClassFolds()}</div>
      </div>
    `;

    document.getElementById("stg-save-btn").addEventListener("click", saveFromForm);
    document.getElementById("stg-reset-btn").addEventListener("click", resetToDefaults);

    const aisKeyInput = document.getElementById("stg-ais-key");
    aisKeyInput.addEventListener("change", () => AisStreamModule.setApiKey(aisKeyInput.value.trim()));
    document.getElementById("stg-ais-check-btn").addEventListener("click", checkAisApiKey);

    document.getElementById("stg-tc-reset-all-btn").addEventListener("click", resetAllClassFigures);
    document.querySelectorAll("[data-tc-save]").forEach((btn) => {
      btn.addEventListener("click", () => saveClassFigures(btn.dataset.tcSave));
    });
    document.querySelectorAll("[data-tc-reset]").forEach((btn) => {
      btn.addEventListener("click", () => resetClassFigures(btn.dataset.tcReset));
    });
  }

  function classSlug(name) {
    return name.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  }

  function renderClassFolds() {
    return VesselClasses.CLASSES.map((c) => {
      const slug = classSlug(c.name);
      const figures = VesselClasses.getTypicalFigures(c.name) || {};
      const fieldsHtml = VesselClasses.CONSUMPTION_FIELDS.map((f) =>
        Utils.field(`stg-tc-${slug}-${f.id}`, f.label, figures[f.id], { unit: f.unit, min: 0 })
      ).join("");
      const range = c.max === Infinity
        ? `${Utils.formatNumber(c.min)}+ DWT`
        : `${Utils.formatNumber(c.min)}–${Utils.formatNumber(c.max)} DWT`;
      return `
        <details class="class-fold">
          <summary>${c.name} <span class="hint">(${range})</span></summary>
          <div class="class-fold-body">
            <div class="form-grid">${fieldsHtml}</div>
            <div class="actions-row">
              <button type="button" class="btn secondary" data-tc-save="${escapeAttr(c.name)}">Save ${c.name}</button>
              <button type="button" class="btn secondary" data-tc-reset="${escapeAttr(c.name)}">Reset to Default</button>
            </div>
            <div class="hint" data-tc-status="${escapeAttr(c.name)}"></div>
          </div>
        </details>`;
    }).join("");
  }

  function applyFiguresToInputs(className, figures) {
    const slug = classSlug(className);
    VesselClasses.CONSUMPTION_FIELDS.forEach((f) => {
      const el = document.getElementById(`stg-tc-${slug}-${f.id}`);
      if (el && figures[f.id] !== undefined) el.value = figures[f.id];
    });
  }

  function saveClassFigures(className) {
    const slug = classSlug(className);
    const statusEl = document.querySelector(`[data-tc-status="${className}"]`);
    const figures = {};
    for (const f of VesselClasses.CONSUMPTION_FIELDS) {
      const v = parseFloat(document.getElementById(`stg-tc-${slug}-${f.id}`).value);
      if (!Number.isFinite(v) || v < 0) {
        statusEl.textContent = `"${f.label}" needs a non-negative number.`;
        return;
      }
      figures[f.id] = v;
    }
    VesselClasses.setTypicalFigures(className, figures);
    statusEl.textContent = "Saved — used next time you prefill a vessel of this class.";
  }

  function resetClassFigures(className) {
    VesselClasses.resetTypicalFigures(className);
    applyFiguresToInputs(className, VesselClasses.getTypicalFigures(className));
    document.querySelector(`[data-tc-status="${className}"]`).textContent = "Reset to the built-in default figures.";
  }

  function resetAllClassFigures() {
    VesselClasses.resetAllTypicalFigures();
    VesselClasses.CLASSES.forEach((c) => applyFiguresToInputs(c.name, VesselClasses.getTypicalFigures(c.name)));
    document.getElementById("stg-tc-status-all").textContent = "All classes reset to their built-in default figures.";
  }

  async function checkAisApiKey() {
    const status = document.getElementById(AIS_STATUS_ID);
    const apiKey = document.getElementById("stg-ais-key").value.trim();
    AisStreamModule.setApiKey(apiKey);
    status.textContent = "Checking key...";
    try {
      await AisStreamModule.testApiKey(apiKey);
      status.textContent = "Key is valid — connected to aisstream.io and received live AIS data.";
    } catch (e) {
      status.textContent = `Key check failed: ${e.message}`;
    }
  }

  function escapeAttr(str) {
    return (str || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function saveFromForm() {
    const status = document.getElementById("stg-status");
    const next = {};
    for (const term of LAYTIME_TERM_ORDER) {
      const v = parseFloat(document.getElementById(inputId(term)).value);
      if (!Number.isFinite(v) || v <= 0) {
        status.textContent = `"${term}" needs a positive number.`;
        return;
      }
      next[term] = v;
    }
    laytimeMults = next;
    save();
    status.textContent = "Saved.";
  }

  function resetToDefaults() {
    laytimeMults = { ...DEFAULT_LAYTIME_MULTS };
    save();
    render();
    document.getElementById("stg-status").textContent = "Reset to defaults.";
  }

  function getLaytimeTerms() {
    return [...LAYTIME_TERM_ORDER];
  }

  function init() {
    load();
    render();
  }

  return { init, getMultiplier, getLaytimeMultipliers, getLaytimeTerms };
})();
