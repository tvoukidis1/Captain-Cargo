const Utils = (() => {
  const EARTH_RADIUS_NM = 3440.065;

  // Great-circle distance between two lat/lon points, in nautical miles.
  function haversineNm(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return EARTH_RADIUS_NM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // Point at fraction f along the great circle from (lat1,lon1) to (lat2,lon2).
  // The returned longitude is kept continuous with lon1 (no ±180° jumps), so
  // it stays drawable as one polyline even on unwrapped antimeridian routes.
  function gcPointAt(lat1, lon1, lat2, lon2, f) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const toDeg = (rad) => (rad * 180) / Math.PI;
    const phi1 = toRad(lat1);
    const lambda1 = toRad(lon1);
    const phi2 = toRad(lat2);
    const lambda2 = toRad(lon2);

    const d =
      2 *
      Math.asin(
        Math.sqrt(
          Math.sin((phi2 - phi1) / 2) ** 2 +
            Math.cos(phi1) * Math.cos(phi2) * Math.sin((lambda2 - lambda1) / 2) ** 2
        )
      );
    if (d === 0) return [lat1, lon1];

    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(phi1) * Math.cos(lambda1) + B * Math.cos(phi2) * Math.cos(lambda2);
    const y = A * Math.cos(phi1) * Math.sin(lambda1) + B * Math.cos(phi2) * Math.sin(lambda2);
    const z = A * Math.sin(phi1) + B * Math.sin(phi2);
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    let lon = toDeg(Math.atan2(y, x));
    while (lon - lon1 > 180) lon -= 360;
    while (lon - lon1 < -180) lon += 360;
    return [lat, lon];
  }

  function formatNumber(value, decimals = 0) {
    if (value === null || value === undefined || Number.isNaN(value)) return "--";
    return Number(value).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatCurrency(value, decimals = 0) {
    if (value === null || value === undefined || Number.isNaN(value)) return "--";
    const sign = value < 0 ? "-" : "";
    return `${sign}$${formatNumber(Math.abs(value), decimals)}`;
  }

  function uid() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  // Shared number-input field markup, used by any module building a form-grid.
  function field(id, label, value, opts = {}) {
    const step = opts.step ?? "any";
    const unit = opts.unit ? ` (${opts.unit})` : "";
    const type = opts.type || "number";
    const minAttr = type === "number" ? `min="${opts.min ?? 0}"` : "";
    const stepAttr = type === "number" ? `step="${step}"` : "";
    return `
      <div class="field">
        <label for="${id}">${label}${unit}</label>
        <input id="${id}" type="${type}" ${minAttr} ${stepAttr} value="${value ?? ""}" placeholder="${opts.placeholder || ""}" />
      </div>`;
  }

  function selectField(id, label, options, selected) {
    const opts = options
      .map((o) => `<option value="${o.value}" ${o.value === selected ? "selected" : ""}>${o.label || o.value}</option>`)
      .join("");
    return `
      <div class="field">
        <label for="${id}">${label}</label>
        <select id="${id}">${opts}</select>
      </div>`;
  }

  return { haversineNm, gcPointAt, formatNumber, formatCurrency, uid, field, selectField };
})();
