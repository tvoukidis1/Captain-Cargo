const VoyageCalc = (() => {
  const EQUIPMENT_OPTIONS = [
    { value: "Port Equipment", label: "Port Equipment (vessel idle)" },
    { value: "Ship Equipment", label: "Ship Equipment (own cranes working)" },
  ];

  function laytimeMult(term) {
    return SettingsModule.getMultiplier(term);
  }

  function portFuelRate(equip, idleRate, workingRate) {
    return equip === "Port Equipment" ? idleRate : workingRate;
  }

  // Pure voyage-costing engine (mirrors the TCE_calc.xlsx reference sheet). Takes the
  // vessel's fixed consumption/speed profile plus the voyage's route/port/commercial
  // inputs and returns the full trip/financial breakdown. No DOM access.
  function computeVoyage({
    vessel,
    weatherMarginPct = 0,
    ballastDist = 0,
    ballastSecaDist = 0,
    ladenDist = 0,
    ladenSecaDist = 0,
    loading = [],
    discharges = [],
    bunkerStop = { cost: 0, days: 0 },
    commercial = {},
    prices = { vlsfo: 0, mgo: 0 },
    costs = { canal1: 0, canal2: 0, misc: 0 },
  }) {
    const wm = (weatherMarginPct || 0) / 100;

    // Ballast leg
    const bDist = ballastDist;
    const bSeca = Math.min(ballastSecaDist, bDist);
    const bSpeed = vessel.ballastSpeed;
    const bDaysWM = bSpeed > 0 ? (bDist / bSpeed / 24) * (1 + wm) : 0;
    const bSecaDaysWM = bSpeed > 0 ? (bSeca / bSpeed / 24) * (1 + wm) : 0;
    const bRegDaysWM = bDaysWM - bSecaDaysWM;
    const bVlsfo = bRegDaysWM * vessel.ballastVlsfo;
    const bMgoReg = bRegDaysWM * vessel.ballastMgo;
    const bMgoSeca = bSecaDaysWM * vessel.ballastSecaMgo;

    // Laden leg
    const lDist = ladenDist;
    const lSeca = Math.min(ladenSecaDist, lDist);
    const lSpeed = vessel.ladenSpeed;
    const lDaysWM = lSpeed > 0 ? (lDist / lSpeed / 24) * (1 + wm) : 0;
    const lSecaDaysWM = lSpeed > 0 ? (lSeca / lSpeed / 24) * (1 + wm) : 0;
    const lRegDaysWM = lDaysWM - lSecaDaysWM;
    const lVlsfo = lRegDaysWM * vessel.ladenVlsfo;
    const lMgoReg = lRegDaysWM * vessel.ladenMgo;
    const lMgoSeca = lSecaDaysWM * vessel.ladenSecaMgo;

    // Loading (one or more load ports)
    let loadTime = 0;
    let loadWaiting = 0;
    let loadPortCosts = 0;
    let loadMgo = 0;
    let loadVlsfo = 0;
    loading.forEach((l) => {
      const mult = laytimeMult(l.term);
      const t = l.rate > 0 ? (l.qty / l.rate) * mult : 0;
      loadTime += t;
      loadWaiting += l.waiting || 0;
      loadPortCosts += l.cost || 0;
      loadMgo += t * portFuelRate(l.equip, vessel.portMgoIdle, vessel.portMgoWorking);
      loadVlsfo += t * portFuelRate(l.equip, vessel.portVlsfoIdle, vessel.portVlsfoWorking);
    });

    // Discharging (one or more discharge ports)
    let dischTime = 0;
    let dischWaiting = 0;
    let dischPortCosts = 0;
    let dischMgo = 0;
    let dischVlsfo = 0;
    discharges.forEach((d) => {
      const mult = laytimeMult(d.term);
      const t = d.rate > 0 ? (d.qty / d.rate) * mult : 0;
      dischTime += t;
      dischWaiting += d.waiting || 0;
      dischPortCosts += d.cost || 0;
      dischMgo += t * portFuelRate(d.equip, vessel.portMgoIdle, vessel.portMgoWorking);
      dischVlsfo += t * portFuelRate(d.equip, vessel.portVlsfoIdle, vessel.portVlsfoWorking);
    });

    const waitingDays = loadWaiting + dischWaiting;
    const bunkerStopDays = bunkerStop.days || 0;
    const portDays = loadTime + dischTime + waitingDays;
    const totalDays = bDaysWM + lDaysWM + portDays + bunkerStopDays;

    // Bunkers
    const totalVlsfo = bVlsfo + lVlsfo + loadVlsfo + dischVlsfo;
    const totalMgo = bMgoReg + bMgoSeca + lMgoReg + lMgoSeca + loadMgo + dischMgo;
    const vlsfoCost = totalVlsfo * (prices.vlsfo || 0);
    const mgoCost = totalMgo * (prices.mgo || 0);
    const bunkerCost = vlsfoCost + mgoCost;

    // Financials
    const cargoQty = commercial.cargoQty || 0;
    const freightRate = commercial.freightRate || 0;
    const commPct =
      ((commercial.addrCommPct || 0) + (commercial.brokCommPct || 0) + (commercial.extraCommPct || 0)) / 100;
    const grossFreight = cargoQty * freightRate;
    const commissions = grossFreight * commPct;
    const netFreight = grossFreight - commissions;
    const bunkerStopCost = bunkerStop.cost || 0;
    const otherCosts =
      loadPortCosts + dischPortCosts + (costs.canal1 || 0) + (costs.canal2 || 0) + bunkerStopCost + (costs.misc || 0);
    const totalVoyageCosts = bunkerCost + otherCosts;
    const netResult = netFreight - totalVoyageCosts;
    const tce = totalDays > 0 ? netResult / totalDays : 0;

    return {
      bDist, lDist, bDaysWM, lDaysWM, loadTime, dischTime, portDays, bunkerStopDays, totalDays,
      totalVlsfo, totalMgo, vlsfoCost, mgoCost, bunkerCost, bunkerStopCost,
      cargoQty, commPct, grossFreight, commissions, netFreight,
      loadPortCosts, dischPortCosts, otherCosts, totalVoyageCosts, netResult, tce,
    };
  }

  // TCE is linear in freight rate, so the target solves exactly:
  // rate = (tce * days + voyageCosts) / (qty * (1 - comm%))
  function solveFreightRate(model, targetTce) {
    const denom = model.cargoQty * (1 - model.commPct);
    if (model.totalDays <= 0 || denom <= 0) return null;
    return (targetTce * model.totalDays + model.totalVoyageCosts) / denom;
  }

  return { computeVoyage, solveFreightRate, EQUIPMENT_OPTIONS };
})();
