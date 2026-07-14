// Shared results visualization (hero profit figure, KPI row, cost breakdown bar/table).
// Pure rendering — no storage, no DOM target of its own. Used by the Wizard's Review step
// and by Ship Dashboard when viewing a saved voyage's cached results.
const DashboardModule = (() => {
  // Validated dark-surface categorical palette (fixed slot order — never cycled).
  const COST_COLORS = ["#3987e5", "#199e70", "#c98500", "#008300", "#9085e9", "#e66767"];

  function compact(value, currency = false) {
    const prefix = currency ? "$" : "";
    const abs = Math.abs(value);
    const sign = value < 0 ? "-" : "";
    if (abs >= 1e6) return `${sign}${prefix}${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e4) return `${sign}${prefix}${(abs / 1e3).toFixed(1)}K`;
    return `${sign}${prefix}${Utils.formatNumber(abs)}`;
  }

  // summary: { ts, vlsfoMt, mgoMt, totalFuelMt, ballastNm, ladenNm, totalNm, revenues,
  //            costLines: [{label, value}], totalCosts, netProfit, tce, totalDays }
  function renderSummary(s) {
    const fmt = Utils.formatNumber;
    const cur = Utils.formatCurrency;
    const profitable = s.netProfit >= 0;
    const when = s.ts ? new Date(s.ts).toLocaleString() : "";

    const lines = s.costLines.map((l, i) => ({ ...l, color: COST_COLORS[i % COST_COLORS.length] }));
    const costTotal = lines.reduce((acc, l) => acc + l.value, 0);
    const segments = lines.filter((l) => l.value > 0);

    const barSegments = segments
      .map((l, i) => {
        const pct = costTotal > 0 ? (l.value / costTotal) * 100 : 0;
        const isLast = i === segments.length - 1;
        return `<div class="cost-seg${isLast ? " last" : ""}" style="flex-basis:${pct}%;background:${l.color}"
          title="${l.label}: ${cur(l.value)} (${pct.toFixed(1)}%)"></div>`;
      })
      .join("");

    const legendItems = segments
      .map(
        (l) => `
        <span class="legend-chip">
          <span class="legend-dot" style="background:${l.color}"></span>
          ${l.label}&nbsp;<strong>${compact(l.value, true)}</strong>
        </span>`
      )
      .join("");

    const costRows = lines
      .map(
        (l) => `
        <tr>
          <td><span class="legend-dot" style="background:${l.color}"></span> ${l.label}</td>
          <td class="num">${cur(l.value)}</td>
          <td class="num">${costTotal > 0 ? ((l.value / costTotal) * 100).toFixed(1) : "0.0"}%</td>
        </tr>`
      )
      .join("");

    return `
      <div class="card hero-card">
        <div class="stat-label">Net Voyage Profit</div>
        <div class="hero-figure ${profitable ? "positive" : "negative"}">${cur(s.netProfit)}</div>
        <div class="hero-meta">
          <span class="status-badge ${profitable ? "good" : "bad"}">${profitable ? "&#9650; Profitable" : "&#9660; Loss-making"}</span>
          <span class="hint">TCE ${cur(s.tce)}/day &middot; ${fmt(s.totalDays, 1)} voyage days${when ? ` &middot; calculated ${when}` : ""}</span>
        </div>
      </div>

      <div class="kpi-row">
        <div class="stat-tile">
          <div class="stat-label">Total fuel burn</div>
          <div class="stat-value">${fmt(s.totalFuelMt, 1)} <span class="stat-unit">mt</span></div>
          <div class="stat-sub">VLSFO ${fmt(s.vlsfoMt, 1)} &middot; MGO ${fmt(s.mgoMt, 1)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Total distance</div>
          <div class="stat-value">${fmt(s.totalNm)} <span class="stat-unit">nm</span></div>
          <div class="stat-sub">Ballast ${fmt(s.ballastNm)} &middot; Laden ${fmt(s.ladenNm)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Total revenues</div>
          <div class="stat-value">${compact(s.revenues, true)}</div>
          <div class="stat-sub">Gross freight</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">Total costs</div>
          <div class="stat-value">${compact(s.totalCosts, true)}</div>
          <div class="stat-sub">Bunkers, ports, commissions, canal &amp; misc</div>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Cost breakdown</h3>
        <div class="cost-bar">${barSegments}</div>
        <div class="chip-row">${legendItems}</div>
        <table class="legs-table cost-table">
          <thead><tr><th>Cost line</th><th class="num">Amount</th><th class="num">Share</th></tr></thead>
          <tbody>${costRows}</tbody>
          <tfoot><tr><td>Total</td><td class="num">${cur(costTotal)}</td><td class="num">100%</td></tr></tfoot>
        </table>
      </div>
    `;
  }

  return { renderSummary };
})();
