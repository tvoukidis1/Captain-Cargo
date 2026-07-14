const OfferModule = (() => {
  const EXAMPLE_TEXT = `QNTY : 8,000 MT - 10,000 MT
CARGO : SUGAR BAGGED
POL : KANDLA
POD : BERBERA
LOAD RATE : 500 MT PER HOOK SATPMSHEX EIU
DISCHARGE RATE : 500 MT PER HOOK SATPMSHEX EIU
LAYCAN : SPOT / PROMPT
ADC : 2.50% + 1.25% MMC`;

  // Two freeform (non-labeled) offers pasted together, to exercise the block-chooser and the
  // freeform parser at once.
  const FREEFORM_EXAMPLE_TEXT = `Any size 20k- 50k blk salt, stw-dwt 1 Egypt Med port / 1 Gdansk port, Poland l/d 10000pwwd fhinc / 5000ts pwwd shex SPOT tonnage 3,75% ttl comm
53000ts/5% moloo bagged PTA(Dims of bags – 1.2m x1.2m x1,0mtr) Yangkhou PT( draft 11,9m) , Jiangsu , China /Hazira, India L/c 18-  25th Aug  L/d: 5000 mts  pwwd/ 4000 mts pwwd 1,25% comm`;

  // Ordered longest-match-first: compound terms (e.g. SATPMSHEX) contain SHEX as a
  // substring, so they must be checked before the shorter terms they contain.
  const LAYTIME_PATTERNS = [
    { re: /THU\s*NOON\s*SHEX/, value: "THUNOONSHEX" },
    { re: /SAT\s*NOON\s*SHEX/, value: "SATNOON SHEX" },
    { re: /SAT\s*PM\s*SHEX/, value: "SATPM SHEX" },
    { re: /SHEX/, value: "SHEX" },
    { re: /SHINC/, value: "SHINC" },
  ];

  const LABEL_MAP = [
    { key: "quantity", patterns: ["QNTY", "QTY", "QUANTITY", "CARGO QTY", "CARGO QUANTITY"] },
    { key: "cargo", patterns: ["CARGO", "COMMODITY", "CGO"] },
    { key: "pol", patterns: ["POL", "LOAD PORT", "LOADPORT", "LOADING PORT"] },
    { key: "pod", patterns: ["POD", "DISCH PORT", "DISCHARGE PORT", "DISCHARGING PORT"] },
    { key: "loadRate", patterns: ["LOAD RATE", "LOADING RATE", "L/RATE", "LRATE"] },
    { key: "dischRate", patterns: ["DISCHARGE RATE", "DISCHARGING RATE", "DISCH RATE", "D/RATE", "DRATE"] },
    { key: "laycan", patterns: ["LAYCAN", "L/CAN", "LCAN"] },
    { key: "commission", patterns: ["ADC", "ADDRESS COMMISSION", "ADDRESS COMM", "COMMISSION", "COMM"] },
    { key: "freight", patterns: ["FRT", "FREIGHT", "FREIGHT RATE"] },
    { key: "vessel", patterns: ["VESSEL", "VSL"] },
  ];

  // Known bulk/bagged commodity names the freeform parser can recognize without a label.
  const KNOWN_CARGOES = [
    "soybean meal", "iron ore", "scrap metal", "wood chips", "pta", "salt", "wheat", "corn",
    "maize", "soybeans", "sugar", "coal", "clinker", "cement", "fertilizer", "urea", "dap",
    "bauxite", "scrap", "grain", "barley", "rice", "gypsum", "petcoke", "coke", "woodchips", "logs",
  ];

  let parsedOffers = []; // [{ model, unresolved, mode, raw }] — one per offer, review is per-index
  let pendingBlocks = null; // set while the multi-offer chooser is showing

  function render() {
    const panel = document.getElementById("offer");
    panel.innerHTML = `
      <h2 class="panel-title">Charter Offer</h2>

      <div class="note-banner">
        Paste a raw charter offer below and click Parse. Both labeled offers (QNTY :, POL :, ...)
        and freeform recap-style text are supported. Fields it can identify are pulled into an
        editable review panel — check them over, then Apply to start a new voyage estimation for
        the selected vessel. Pasting more than one offer at once will ask which to parse.
      </div>

      <div id="offer-vessel-status"></div>

      <div class="card">
        <div class="field">
          <label for="offer-text">Offer Text</label>
          <textarea id="offer-text" rows="10" placeholder="Paste offer text here..."></textarea>
        </div>
        <div class="actions-row">
          <button class="btn" id="offer-parse-btn">Parse</button>
          <button class="btn secondary" id="offer-example-btn">Load Example</button>
          <button class="btn secondary" id="offer-freeform-example-btn">Load Freeform Example</button>
        </div>
      </div>

      <div id="offer-review"></div>
    `;

    document.getElementById("offer-parse-btn").addEventListener("click", handleParse);
    document.getElementById("offer-example-btn").addEventListener("click", () => {
      document.getElementById("offer-text").value = EXAMPLE_TEXT;
    });
    document.getElementById("offer-freeform-example-btn").addEventListener("click", () => {
      document.getElementById("offer-text").value = FREEFORM_EXAMPLE_TEXT;
    });
    renderVesselStatus();
  }

  function renderVesselStatus() {
    const el = document.getElementById("offer-vessel-status");
    if (!el) return;
    const vessels = VesselsModule.getVesselProfiles();
    let vessel = VesselsModule.getSelectedVessel();

    if (!vessels.length) {
      el.innerHTML = `<div class="note-banner">No vessels yet — <a href="#" id="offer-goto-vessels">create one</a> before applying an offer.</div>`;
      const link = document.getElementById("offer-goto-vessels");
      if (link) link.addEventListener("click", (e) => { e.preventDefault(); NavModule.activateTab("vessels"); });
      return;
    }

    // Default the internal selection to match what the dropdown will visually show first.
    if (!vessel) {
      VesselsModule.selectVessel(vessels[0].id);
      vessel = vessels[0];
    }

    const options = vessels
      .map((v) => `<option value="${v.id}" ${vessel && v.id === vessel.id ? "selected" : ""}>${escapeHtml(v.name)}</option>`)
      .join("");
    el.innerHTML = `
      <div class="field" style="max-width:280px">
        <label for="offer-vessel-select">Applying to</label>
        <select id="offer-vessel-select">${options}</select>
      </div>
    `;
    document.getElementById("offer-vessel-select").addEventListener("change", (e) => {
      VesselsModule.selectVessel(e.target.value);
    });
  }

  function onShow() {
    renderVesselStatus();
  }

  function handleParse() {
    const text = document.getElementById("offer-text").value;
    const blocks = splitOfferBlocks(text);
    if (blocks.length > 1) {
      pendingBlocks = blocks;
      renderBlockChooser(blocks);
      return;
    }
    pendingBlocks = null;
    parseBlocksAndReview(blocks);
  }

  function parseBlocksAndReview(blocks) {
    parsedOffers = blocks.map((block) => parseOneOffer(block));
    renderReview();
  }

  function parseOneOffer(text) {
    if (looksLikeLabeledOffer(text)) {
      const { fields, unresolved } = parseOfferText(text);
      return { model: buildReviewModel(fields), unresolved, mode: "labeled", raw: text };
    }
    const fields = parseFreeformFields(text);
    const ports = parseFreeformPorts(fields._portSection || "");
    fields.pol = ports.polRaw;
    fields.pod = ports.podRaw;
    return { model: buildReviewModel(fields), unresolved: [], mode: "freeform", raw: text };
  }

  // --- Multi-offer detection -------------------------------------------------

  // A block "looks labeled" if most of its non-empty lines are `LABEL : value` pairs — that
  // format is intentionally spread across many lines for a single offer, so it should never be
  // split by line even though a freeform paste might be.
  function looksLikeLabeledOffer(text) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return false;
    const labeled = lines.filter((l) => /^[A-Za-z][A-Za-z /]*:/.test(l));
    return labeled.length / lines.length > 0.5;
  }

  // Splits a paste into candidate separate offers: blank-line paragraphs first, and if that
  // finds nothing, individual lines that each independently look like a complete offer (contain
  // a quantity-like token) — this catches offers pasted one-per-line with no blank line between.
  function splitOfferBlocks(text) {
    if (looksLikeLabeledOffer(text)) return [text.trim()].filter(Boolean);

    const paragraphs = text.split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
    if (paragraphs.length > 1) return paragraphs;

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const qtyLine = /\d[\d.,]*\s*(k\b|ts\b|mt\b|mts\b)|\bany\s+size\b/i;
    const candidateLines = lines.filter((l) => qtyLine.test(l));
    if (candidateLines.length > 1) return candidateLines;

    return [text.trim()].filter(Boolean);
  }

  function renderBlockChooser(blocks) {
    const container = document.getElementById("offer-review");
    container.innerHTML = `
      <div class="card">
        <h3 class="panel-subtitle">Multiple offers detected</h3>
        <div class="note-banner">
          This looks like ${blocks.length} separate offers pasted together. Choose how to parse them.
        </div>
        ${blocks
          .map(
            (b, i) => `
          <label class="field" style="display:flex;gap:0.5rem;align-items:flex-start;">
            <input type="checkbox" class="chooser-block" data-idx="${i}" checked style="margin-top:0.3rem" />
            <span>${escapeHtml(b.length > 200 ? b.slice(0, 200) + "…" : b)}</span>
          </label>`
          )
          .join("")}
        <div class="actions-row">
          <button class="btn" id="chooser-parse-selected">Parse Selected as Separate Offers</button>
          <button class="btn secondary" id="chooser-parse-first">Parse First Only</button>
          <button class="btn secondary" id="chooser-cancel">Back to Edit</button>
        </div>
      </div>
    `;
    document.getElementById("chooser-parse-selected").addEventListener("click", () => {
      const idxs = Array.from(container.querySelectorAll(".chooser-block:checked")).map((el) => parseInt(el.dataset.idx, 10));
      pendingBlocks = null;
      parseBlocksAndReview(idxs.map((i) => blocks[i]));
    });
    document.getElementById("chooser-parse-first").addEventListener("click", () => {
      pendingBlocks = null;
      parseBlocksAndReview([blocks[0]]);
    });
    document.getElementById("chooser-cancel").addEventListener("click", () => {
      pendingBlocks = null;
      container.innerHTML = "";
    });
  }

  // --- Labeled parsing -------------------------------------------------------------

  function parseOfferText(text) {
    const fields = {};
    const unresolved = [];
    const lines = text.split(/\r?\n/);

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const sepIdx = line.indexOf(":");
      if (sepIdx === -1) {
        unresolved.push(line);
        continue;
      }
      const label = line.slice(0, sepIdx).trim().toUpperCase();
      const value = line.slice(sepIdx + 1).trim();
      const match = LABEL_MAP.find((m) => m.patterns.some((p) => p === label));
      if (!match) {
        unresolved.push(line);
        continue;
      }
      fields[match.key] = value;
    }

    return { fields, unresolved };
  }

  // --- Freeform parsing -------------------------------------------------------------

  // "3,75" (comma + 1-2 trailing digits) is a European decimal; "8,000" (comma + 3 digits) is a
  // thousands separator. Freeform recaps mix both conventions, labeled offers only use the latter.
  function normalizeNumber(s) {
    return s.replace(/,(\d{1,2})$/, ".$1").replace(/,/g, "");
  }

  function extractLaycan(work) {
    let m = work.match(/\bL\/c\b\s*[:\-]?\s*(.*?)(?=\s*\bL\/d\b)/i);
    if (m && m[1].trim()) return { text: m[1].trim(), match: m[0] };
    m = work.match(/\b(SPOT|PROMPT)(?:\s+TONNAGE)?\b/i);
    if (m) return { text: m[0].trim(), match: m[0] };
    return null;
  }

  function extractFreeformQuantity(text) {
    let m = text.match(/\bany\s+size\s+([\d.,]+)\s*k?\s*-\s*([\d.,]+)\s*k\b/i);
    if (m) return { text: m[0].replace(/any\s+size\s+/i, ""), match: m[0] };
    m = text.match(/\b([\d.,]+)\s*k\s*-\s*([\d.,]+)\s*k\b/i);
    if (m) return { text: m[0], match: m[0] };
    m = text.match(/\b([\d.,]{3,})\s*(?:mt|mts|ts)?\s*\/\s*(\d+(?:[.,]\d+)?)\s*%\s*(?:moloo|molco|molou)?/i);
    if (m) return { text: m[0], match: m[0] };
    m = text.match(/\b([\d.,]{3,})\s*(?:mt|mts|ts)\b(?!\s*p?wwd)/i);
    if (m) return { text: m[0], match: m[0] };
    return null;
  }

  function extractFreeformCargo(text) {
    let m = text.match(/\b(blk|bulk|bagged|bags?)\s+([a-zA-Z]+)/i);
    if (m) {
      const kind = /bag/i.test(m[1]) ? "Bagged" : "Bulk";
      return { text: `${kind} ${m[2]}`, match: m[0] };
    }
    const lower = text.toLowerCase();
    for (const k of KNOWN_CARGOES) {
      const idx = lower.indexOf(k);
      if (idx !== -1) {
        return { text: k.replace(/\b\w/g, (c) => c.toUpperCase()), match: text.substr(idx, k.length) };
      }
    }
    return null;
  }

  function parseFreeformFields(text) {
    const fields = {};
    let work = text.replace(/\s+/g, " ").trim();

    // Parenthetical asides (bag dims, draft notes) aren't modeled — strip them so they don't
    // pollute the fields extracted around them.
    work = work.replace(/\([^)]*\)/g, " ");

    const commRe = /(\d+(?:[.,]\d+)?)\s*%\s*(?:ttl\s+|total\s+)?comm(?:ission)?(?:\s*\+\s*(\d+(?:[.,]\d+)?)\s*%\s*\w*)?/i;
    const commM = work.match(commRe);
    if (commM) {
      fields.commission = commM[2] ? `${commM[1]}% + ${commM[2]}%` : `${commM[1]}%`;
      work = work.replace(commRe, " ");
    }

    const laycanInfo = extractLaycan(work);
    if (laycanInfo) {
      fields.laycan = laycanInfo.text;
      work = work.replace(laycanInfo.match, " ");
    }

    const ldRe = /\bl\/d\b\s*:?\s*([\d.,]+\s*(?:mts?|ts)?\s*p?wwd[a-z\s]*?)\/\s*([\d.,]+\s*(?:mts?|ts)?\s*p?wwd[a-z\s]*?)(?=\s+\d|\s*$|\s+spot|\s+l\/c)/i;
    const ldM = work.match(ldRe);
    if (ldM) {
      fields.loadRate = ldM[1].trim();
      fields.dischRate = ldM[2].trim();
      work = work.replace(ldRe, " ");
    }

    const qtyInfo = extractFreeformQuantity(work);
    if (qtyInfo) {
      fields.quantity = qtyInfo.text;
      work = work.replace(qtyInfo.match, " ");
    }

    const cargoInfo = extractFreeformCargo(work);
    if (cargoInfo) {
      fields.cargo = cargoInfo.text;
      work = work.replace(cargoInfo.match, " ");
    }

    work = work.replace(/\bstw[-\/]dwt\b/gi, " ").replace(/\bmoloo\b|\bmolco\b|\bmolou\b/gi, " ");

    fields._portSection = work.replace(/\s+/g, " ").replace(/^[,\s]+|[,\s]+$/g, "").trim();
    return fields;
  }

  // The port section is whatever's left after stripping qty/cargo/rates/laycan/commission —
  // typically "<load port(s)> / <discharge port(s)>". Split on the first "/" into the two sides.
  function parseFreeformPorts(section) {
    const strip = (s) =>
      s
        .replace(/^\d+\s+/, "")
        .replace(/\s*,\s*/g, ", ")
        .replace(/^,\s*|,\s*$/g, "")
        .trim();

    const cleaned = section.replace(/\bPT\b/g, "Port").replace(/\s+/g, " ").trim();
    const parts = cleaned.split("/").map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) return { polRaw: strip(cleaned), podRaw: "" };
    return { polRaw: strip(parts[0]), podRaw: strip(parts.slice(1).join(" / ")) };
  }

  // --- Shared field parsing -------------------------------------------------------------

  function parseQuantity(raw) {
    if (!raw) return null;
    const text = raw.trim();

    // "53000ts/5% moloo" — base quantity with a +/- tolerance percentage (More/Less at Owner's Option).
    const tolM = text.match(/^([\d.,]+)\s*(?:mt|mts|ts)?\s*\/\s*(\d+(?:[.,]\d+)?)\s*%/i);
    if (tolM) {
      const base = parseFloat(normalizeNumber(tolM[1]));
      const tol = parseFloat(normalizeNumber(tolM[2])) / 100;
      if (Number.isFinite(base) && Number.isFinite(tol)) {
        return { min: base * (1 - tol), max: base * (1 + tol) };
      }
    }

    const nums = [];
    const numRe = /([\d.,]+)\s*(k\b)?/gi;
    let m;
    while ((m = numRe.exec(text))) {
      if (!m[1] || !/\d/.test(m[1])) continue;
      let n = parseFloat(normalizeNumber(m[1]));
      if (isNaN(n)) continue;
      if (m[2]) n *= 1000;
      nums.push(n);
    }
    if (!nums.length) return null;
    if (nums.length >= 2 && /-|TO/i.test(text)) {
      return { min: Math.min(nums[0], nums[1]), max: Math.max(nums[0], nums[1]) };
    }
    return { min: nums[0], max: nums[0] };
  }

  function parseRate(raw) {
    if (!raw) return null;
    const numMatch = raw.match(/[\d,]+(?:\.\d+)?/);
    const rate = numMatch ? parseFloat(numMatch[0].replace(/,/g, "")) : null;

    let unit = "DAY";
    if (/HOOK/i.test(raw)) unit = "HOOK";
    else if (/HATCH/i.test(raw)) unit = "HATCH";
    else if (/W\.?\s*DAY|WORKING\s*DAY|WD\b|P?WWD/i.test(raw)) unit = "DAY";

    const compact = raw.toUpperCase().replace(/[\s.]/g, "");
    let term = null;
    for (const p of LAYTIME_PATTERNS) {
      if (p.re.test(compact) || p.re.test(raw.toUpperCase())) {
        term = p.value;
        break;
      }
    }

    return { rate, unit, term };
  }

  function parseCommission(raw) {
    if (!raw) return null;
    const parts = raw.split("+");
    const pctOf = (s) => {
      const m = s.match(/[\d.,]+/);
      return m ? parseFloat(normalizeNumber(m[0])) : 0;
    };
    const address = parts.length ? pctOf(parts[0]) : 0;
    const extra = parts.slice(1).reduce((sum, p) => sum + pctOf(p), 0);
    return { address, extra };
  }

  function cleanPortText(raw) {
    if (!raw) return "";
    // Strip common trailing qualifiers like "1 SAFE BERTH", "ANYPORT", etc. — keep it simple,
    // just take the leading text before a parenthetical.
    return raw.split(/[(]/)[0].trim();
  }

  // Resolves a port slot's raw text to a best-guess port. Full-phrase matches win outright; when
  // that fails (e.g. "Egypt Med port" or "Gdansk port, Poland" — regional wording, or a name mixed
  // with country/province context), falls back to searching individual words and, if that still
  // yields more than one plausible match, surfaces them all as pickable options instead of
  // silently guessing — the review UI shows these as quick-pick chips next to the port field.
  function resolvePort(raw) {
    if (!raw) return { text: "", port: null, options: [] };
    const trimmed = raw.replace(/^\d+\s+/, "").trim();
    const cleaned = cleanPortText(trimmed);
    if (!cleaned) return { text: raw, port: null, options: [] };

    let matches = MapModule.searchPorts(cleaned, 8);
    let query = cleaned;

    if (!matches.length) {
      const words = cleaned
        .replace(/\bport\b/gi, "")
        .split(/[\s,]+/)
        .filter((w) => w.length > 2);
      words.sort((a, b) => b.length - a.length);
      for (const w of words) {
        const found = MapModule.searchPorts(w, 8);
        if (found.length) {
          matches = found;
          query = w;
          break;
        }
      }
    }
    if (!matches.length) return { text: cleaned, port: null, options: [] };

    const exact = matches.find(
      (p) => p.name.toLowerCase() === cleaned.toLowerCase() || p.name.toLowerCase() === query.toLowerCase()
    );
    if (exact) return { text: exact.label, port: exact, options: [] };

    if (matches.length > 1) {
      return { text: cleaned, port: matches[0], options: matches.slice(0, 6) };
    }
    return { text: matches[0].label, port: matches[0], options: [] };
  }

  function buildReviewModel(fields) {
    const qty = parseQuantity(fields.quantity);
    const loadRate = parseRate(fields.loadRate);
    const dischRate = parseRate(fields.dischRate);
    const commission = parseCommission(fields.commission);
    const pol = resolvePort(fields.pol);
    const pod = resolvePort(fields.pod);

    return {
      cargo: fields.cargo || "",
      qtyMin: qty ? qty.min : null,
      qtyMax: qty ? qty.max : null,
      pol,
      pod,
      loadRate: loadRate ? loadRate.rate : null,
      loadRateUnit: loadRate ? loadRate.unit : "DAY",
      dischRate: dischRate ? dischRate.rate : null,
      dischRateUnit: dischRate ? dischRate.unit : "DAY",
      loadTerm: (loadRate && loadRate.term) || null,
      dischTerm: (dischRate && dischRate.term) || null,
      laycan: fields.laycan || "",
      addressComm: commission ? commission.address : null,
      extraComm: commission ? commission.extra : null,
      freight: fields.freight || "",
      vessel: fields.vessel || "",
    };
  }

  // --- Review UI -------------------------------------------------------------

  function laytimeOptionsHtml(selected) {
    return SettingsModule.getLaytimeTerms()
      .map((v) => `<option value="${v}" ${v === selected ? "selected" : ""}>${v}</option>`)
      .join("");
  }

  function portFieldHtml(idx, slot, label, p) {
    const chips =
      p.options && p.options.length > 1
        ? `<div class="hint">Multiple matches for "${escapeHtml(p.text)}" — pick one, or keep typing to search:
            ${p.options
              .map(
                (o) =>
                  `<button type="button" class="chip-btn" data-role="offer-port-chip" data-idx="${idx}" data-slot="${slot}" data-label="${escapeAttr(o.label)}">${escapeHtml(o.label)}</button>`
              )
              .join(" ")}
          </div>`
        : "";
    return `
      <div class="field">
        <label for="or-${slot}-${idx}">${label}</label>
        <div class="ac-wrap">
          <input id="or-${slot}-${idx}" type="text" data-role="offer-port" data-idx="${idx}" data-slot="${slot}" value="${escapeAttr(p.text)}" autocomplete="off" />
          <div class="ac-list" style="display:none"></div>
        </div>
        ${!p.port && p.text ? '<div class="hint">Not resolved — search and pick a port.</div>' : ""}
        ${chips}
      </div>`;
  }

  function renderOfferCard(offer, idx) {
    const p = offer.model;

    const rateHint = (unit) =>
      unit !== "DAY"
        ? `<div class="hint">Parsed as "per ${unit.toLowerCase()}" — verify the mts/day figure, it can't be derived automatically without knowing gang/hook count.</div>`
        : "";

    const unresolvedHtml = offer.unresolved.length
      ? `<div class="hint">Not recognized: ${offer.unresolved.map((l) => escapeHtml(l)).join("; ")}</div>`
      : "";
    const freeformHint =
      offer.mode === "freeform"
        ? `<div class="hint">Parsed as freeform text — double-check every field below before applying.</div>`
        : "";
    const multiOptHint =
      (p.pol.options && p.pol.options.length > 1) || (p.pod.options && p.pod.options.length > 1)
        ? `<div class="hint">Tip: switch a port option above and Apply again to build another voyage estimate for a different port.</div>`
        : "";

    return `
      <div class="card" data-offer-idx="${idx}">
        <h3 class="panel-subtitle">Review Parsed Offer${parsedOffers.length > 1 ? ` #${idx + 1}` : ""}</h3>
        ${freeformHint}
        <div class="form-grid">
          <div class="field">
            <label for="or-cargo-${idx}">Cargo</label>
            <input id="or-cargo-${idx}" type="text" value="${escapeAttr(p.cargo)}" />
          </div>
          <div class="field">
            <label for="or-qty-min-${idx}">Quantity Min (mt)</label>
            <input id="or-qty-min-${idx}" type="number" step="any" value="${p.qtyMin ?? ""}" />
          </div>
          <div class="field">
            <label for="or-qty-max-${idx}">Quantity Max (mt)</label>
            <input id="or-qty-max-${idx}" type="number" step="any" value="${p.qtyMax ?? ""}" />
          </div>
          ${portFieldHtml(idx, "pol", "Load Port (POL)", p.pol)}
          ${portFieldHtml(idx, "pod", "Discharge Port (POD)", p.pod)}
          <div class="field">
            <label for="or-load-rate-${idx}">Load Rate (mts/day)</label>
            <input id="or-load-rate-${idx}" type="number" step="any" value="${p.loadRate ?? ""}" />
            ${rateHint(p.loadRateUnit)}
          </div>
          <div class="field">
            <label for="or-load-term-${idx}">Load Laytime Term</label>
            <select id="or-load-term-${idx}">${laytimeOptionsHtml(p.loadTerm)}</select>
          </div>
          <div class="field">
            <label for="or-disch-rate-${idx}">Discharge Rate (mts/day)</label>
            <input id="or-disch-rate-${idx}" type="number" step="any" value="${p.dischRate ?? ""}" />
            ${rateHint(p.dischRateUnit)}
          </div>
          <div class="field">
            <label for="or-disch-term-${idx}">Discharge Laytime Term</label>
            <select id="or-disch-term-${idx}">${laytimeOptionsHtml(p.dischTerm)}</select>
          </div>
          <div class="field">
            <label for="or-addr-comm-${idx}">Address Commission (%)</label>
            <input id="or-addr-comm-${idx}" type="number" step="any" value="${p.addressComm ?? ""}" />
          </div>
          <div class="field">
            <label for="or-extra-comm-${idx}">Extra Commission (%)</label>
            <input id="or-extra-comm-${idx}" type="number" step="any" value="${p.extraComm ?? ""}" />
          </div>
          <div class="field">
            <label for="or-laycan-${idx}">Laycan (informational)</label>
            <input id="or-laycan-${idx}" type="text" value="${escapeAttr(p.laycan)}" disabled />
          </div>
          <div class="field">
            <label for="or-freight-${idx}">Freight Rate ($/mt, if quoted)</label>
            <input id="or-freight-${idx}" type="text" value="${escapeAttr(p.freight)}" disabled />
          </div>
        </div>
        ${unresolvedHtml}
        ${multiOptHint}
        <div class="actions-row">
          <button class="btn" data-role="offer-apply-btn" data-idx="${idx}">Apply to Voyage Wizard</button>
        </div>
        <div id="offer-apply-status-${idx}"></div>
      </div>
    `;
  }

  function renderReview() {
    const container = document.getElementById("offer-review");
    if (!parsedOffers.length) {
      container.innerHTML = "";
      return;
    }
    container.innerHTML = parsedOffers.map((offer, idx) => renderOfferCard(offer, idx)).join("");
    wireReviewEvents(container);
  }

  function wireReviewEvents(container) {
    container.querySelectorAll('input[data-role="offer-port"]').forEach((input) => {
      input.addEventListener("input", () => showPortSuggestions(input));
    });

    container.addEventListener("click", (e) => {
      const applyBtn = e.target.closest('[data-role="offer-apply-btn"]');
      if (applyBtn) {
        applyToApp(parseInt(applyBtn.dataset.idx, 10));
        return;
      }

      const chip = e.target.closest('[data-role="offer-port-chip"]');
      if (chip) {
        const idx = parseInt(chip.dataset.idx, 10);
        const slot = chip.dataset.slot;
        const port = MapModule.getPortByLabel(chip.dataset.label);
        const prevOptions = parsedOffers[idx].model[slot].options;
        parsedOffers[idx].model[slot] = { text: port ? port.label : chip.dataset.label, port, options: prevOptions };
        const input = document.getElementById(`or-${slot}-${idx}`);
        if (input) input.value = parsedOffers[idx].model[slot].text;
        return;
      }

      const item = e.target.closest(".ac-item");
      if (item) {
        const wrap = item.closest(".ac-wrap");
        const input = wrap.querySelector("input");
        const idx = parseInt(input.dataset.idx, 10);
        const slot = input.dataset.slot;
        const port = MapModule.getPortByLabel(item.dataset.label);
        input.value = port ? port.label : item.dataset.label;
        const prevOptions = parsedOffers[idx].model[slot].options;
        parsedOffers[idx].model[slot] = { text: input.value, port, options: prevOptions };
        wrap.querySelector(".ac-list").style.display = "none";
      }
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".ac-wrap")) {
        container.querySelectorAll(".ac-list").forEach((el) => (el.style.display = "none"));
      }
    });
  }

  function showPortSuggestions(input) {
    const list = input.parentElement.querySelector(".ac-list");
    const q = input.value.trim();
    if (q.length < 2) {
      list.style.display = "none";
      return;
    }
    const matches = MapModule.searchPorts(q, 12);
    list.innerHTML = matches.length
      ? matches
          .map((p) => `<div class="ac-item" data-label="${escapeAttr(p.label)}">${p.label}${p.code ? ` <span class="ac-code">${p.code}</span>` : ""}</div>`)
          .join("")
      : `<div class="ac-empty">No matching ports</div>`;
    list.style.display = "block";
  }

  function applyToApp(idx) {
    const status = document.getElementById(`offer-apply-status-${idx}`);
    const offer = parsedOffers[idx];
    if (!offer) return;
    if (!VesselsModule.getSelectedVessel()) {
      status.innerHTML = `<div class="hint">Select or create a vessel first.</div>`;
      return;
    }

    const qtyMin = parseFloat(document.getElementById(`or-qty-min-${idx}`).value);
    const qtyMax = parseFloat(document.getElementById(`or-qty-max-${idx}`).value);
    const avgQty = Number.isFinite(qtyMin) && Number.isFinite(qtyMax) ? (qtyMin + qtyMax) / 2 : (qtyMin || qtyMax);
    const loadRate = parseFloat(document.getElementById(`or-load-rate-${idx}`).value);
    const dischRate = parseFloat(document.getElementById(`or-disch-rate-${idx}`).value);
    const loadTerm = document.getElementById(`or-load-term-${idx}`).value;
    const dischTerm = document.getElementById(`or-disch-term-${idx}`).value;
    const addressCommPct = parseFloat(document.getElementById(`or-addr-comm-${idx}`).value);
    const extraCommPct = parseFloat(document.getElementById(`or-extra-comm-${idx}`).value);

    WizardModule.startFromOffer({
      loadPort: offer.model.pol.port,
      dischargePort: offer.model.pod.port,
      cargoQty: avgQty,
      loadRate,
      dischRate,
      loadTerm,
      dischTerm,
      addressCommPct,
      extraCommPct,
      podLabel: offer.model.pod.port ? offer.model.pod.port.label : offer.model.pod.text,
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str ?? "";
    return div.innerHTML;
  }

  function escapeAttr(str) {
    return (str || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function init() {
    render();
  }

  return { init, onShow };
})();
