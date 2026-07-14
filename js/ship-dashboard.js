const ShipDashboardModule = (() => {
  const VOYAGES_KEY = "captainCargo.voyages";

  function readVoyages() {
    try {
      return JSON.parse(localStorage.getItem(VOYAGES_KEY)) || [];
    } catch {
      return [];
    }
  }

  function writeVoyages(voyages) {
    localStorage.setItem(VOYAGES_KEY, JSON.stringify(voyages));
  }

  function render() {
    const panel = document.getElementById("ship-dashboard");
    const vessel = VesselsModule.getSelectedVessel();

    if (!vessel) {
      panel.innerHTML = `
        <h2 class="panel-title">Ship Dashboard</h2>
        <div class="card">
          <p class="empty-state">No vessel selected.</p>
          <div class="actions-row">
            <button class="btn" id="sd-go-vessels-btn">Go to Vessels</button>
          </div>
        </div>
      `;
      document.getElementById("sd-go-vessels-btn").addEventListener("click", () => NavModule.activateTab("vessels"));
      return;
    }

    const voyages = readVoyages()
      .filter((v) => v.vesselId === vessel.id)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const rows = voyages
      .map((v) => {
        const load = v.loading && v.loading[0] ? v.loading[0].portLabel : "?";
        const disch = v.discharges && v.discharges.length ? v.discharges[v.discharges.length - 1].portLabel : "?";
        const r = v.results || {};
        const profitable = (r.netResult || 0) >= 0;
        return `
          <tr data-voyage-id="${v.id}">
            <td>${escapeHtml(v.name)}</td>
            <td>${new Date(v.createdAt).toLocaleDateString()}</td>
            <td>${escapeHtml(load)} &rarr; ${escapeHtml(disch)}</td>
            <td class="num">${Utils.formatCurrency(r.tce)}/day</td>
            <td class="num"><span class="status-badge ${profitable ? "good" : "bad"}">${Utils.formatCurrency(r.netResult)}</span></td>
            <td class="num">${Utils.formatNumber(r.totalDays, 1)} d</td>
            <td class="row-actions">
              <button class="btn secondary" data-open-voyage="${v.id}">Open</button>
              <button class="icon-btn" data-dup-voyage="${v.id}" title="Duplicate">&#10697;</button>
              <button class="icon-btn" data-del-voyage="${v.id}" title="Delete">&#10005;</button>
            </td>
          </tr>`;
      })
      .join("");

    panel.innerHTML = `
      <h2 class="panel-title">Ship Dashboard</h2>

      <div class="card">
        <div class="vessel-card-head">
          <span class="vessel-card-name">${escapeHtml(vessel.name)}</span>
          ${vessel.dwt ? `<span class="status-badge">${escapeHtml((VesselClasses.classify(vessel.dwt) || {}).name || "")}</span>` : ""}
        </div>
        <div class="vessel-card-meta">
          IMO ${escapeHtml(vessel.imo || "--")} &middot; MMSI ${escapeHtml(vessel.mmsi || "--")} &middot;
          DWT ${vessel.dwt ? Utils.formatNumber(vessel.dwt) : "--"} &middot;
          Ballast ${vessel.ballastSpeed} kn / Laden ${vessel.ladenSpeed} kn
        </div>
        <div class="actions-row">
          <button class="btn" id="sd-new-voyage-btn">+ New Voyage Estimation</button>
          <button class="btn secondary" id="sd-change-vessel-btn">Change Vessel</button>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Saved Voyage Estimations</h3>
        ${
          voyages.length
            ? `<table class="legs-table">
                <thead>
                  <tr><th>Name</th><th>Created</th><th>Route</th><th class="num">TCE</th><th class="num">Net Profit</th><th class="num">Days</th><th></th></tr>
                </thead>
                <tbody>${rows}</tbody>
              </table>`
            : '<p class="empty-state">No voyage estimations saved yet for this vessel.</p>'
        }
      </div>
    `;

    document.getElementById("sd-new-voyage-btn").addEventListener("click", () => WizardModule.startNew(vessel.id));
    document.getElementById("sd-change-vessel-btn").addEventListener("click", () => NavModule.activateTab("vessels"));

    panel.querySelectorAll("[data-open-voyage]").forEach((btn) => {
      btn.addEventListener("click", () => WizardModule.startEdit(btn.dataset.openVoyage));
    });
    panel.querySelectorAll("[data-dup-voyage]").forEach((btn) => {
      btn.addEventListener("click", () => duplicateVoyage(btn.dataset.dupVoyage));
    });
    panel.querySelectorAll("[data-del-voyage]").forEach((btn) => {
      btn.addEventListener("click", () => deleteVoyage(btn.dataset.delVoyage));
    });
  }

  function duplicateVoyage(id) {
    const voyages = readVoyages();
    const record = voyages.find((v) => v.id === id);
    if (!record) return;
    const now = Date.now();
    const copy = { ...record, id: Utils.uid(), name: `${record.name} (copy)`, createdAt: now, updatedAt: now };
    voyages.push(copy);
    writeVoyages(voyages);
    render();
  }

  function deleteVoyage(id) {
    const voyages = readVoyages();
    const record = voyages.find((v) => v.id === id);
    if (!record) return;
    if (!confirm(`Delete voyage estimation "${record.name}"?`)) return;
    writeVoyages(voyages.filter((v) => v.id !== id));
    render();
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str ?? "";
    return div.innerHTML;
  }

  function onShow() {
    render();
  }

  function init() {
    render();
  }

  return { init, onShow };
})();
