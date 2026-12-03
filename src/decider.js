'use strict';
// Parcel versus LTL decider. Pure functions. Money is integer cents.
// All rates are synthetic and editable.

function roundCents(x) {
  return Math.floor(x * 100 + 0.5 + 1e-9);
}

// Round a cent amount that comes from a percentage.
function pctCents(pct, cents) {
  return Math.floor((pct / 100) * cents + 0.5 + 1e-9);
}

function centsToText(cents) {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const d = Math.floor(abs / 100);
  const c = String(abs % 100).padStart(2, '0');
  return (neg ? '-' : '') + '$' + d + '.' + c;
}

function dimWeight(l, w, h, divisor) {
  return (Math.ceil(l) * Math.ceil(w) * Math.ceil(h)) / divisor;
}

function billableWeightLb(piece, rates) {
  const dims = { l: Math.ceil(piece.l), w: Math.ceil(piece.w), h: Math.ceil(piece.h) };
  const actual = piece.weight;
  const dim = dimWeight(piece.l, piece.w, piece.h, rates.dim_divisor);
  return { actual, dim, billable: Math.ceil(Math.max(actual, dim)), dims };
}

function sortedDims(dims) {
  const s = [dims.l, dims.w, dims.h].sort((x, y) => y - x);
  const girth = 2 * (s[1] + s[2]);
  return { a: s[0], b: s[1], c: s[2], girth, lengthPlusGirth: s[0] + girth };
}

function addLine(lines, code, label, cents) {
  if (cents !== 0) lines.push({ code, label, cents });
}

function parcelQuote(shipment, rates) {
  const p = rates.parcel;
  const reasons = [];
  const lines = [];
  const zone = p.zones[shipment.zone];
  if (!zone) {
    return { eligible: false, reasons: ['ZONE_UNKNOWN: parcel zone ' + shipment.zone + ' is not in the rate table'], cents: 0, lines };
  }
  const failed = {};
  let base = 0, resi = 0, handling = 0, large = 0, fuel = 0;
  for (const piece of shipment.pieces) {
    const b = billableWeightLb(piece, rates);
    const g = sortedDims(b.dims);
    if (b.actual > p.max_weight_lb && !failed.PARCEL_WEIGHT) {
      failed.PARCEL_WEIGHT = true;
      reasons.push('PARCEL_WEIGHT: box weight ' + b.actual + ' lb is over the ' + p.max_weight_lb + ' lb limit');
    }
    if (g.a > p.max_length_in && !failed.PARCEL_LENGTH) {
      failed.PARCEL_LENGTH = true;
      reasons.push('PARCEL_LENGTH: longest side ' + g.a + ' in is over the ' + p.max_length_in + ' in limit');
    }
    if (g.lengthPlusGirth > p.max_length_plus_girth_in && !failed.PARCEL_GIRTH) {
      failed.PARCEL_GIRTH = true;
      reasons.push('PARCEL_GIRTH: length plus girth ' + g.lengthPlusGirth + ' in is over the ' + p.max_length_plus_girth_in + ' in limit');
    }
    let billable = b.billable;
    const isLarge = g.lengthPlusGirth > 130;
    if (isLarge) billable = Math.max(billable, p.large_package_min_billable_lb);
    const isHandling = !isLarge && (g.a > 48 || g.b > 30 || b.actual > 50);
    const rate = roundCents((zone.base + zone.per_lb * billable) * (1 - p.discount_pct / 100));
    const sResi = shipment.residential ? roundCents(p.surcharges.residential) : 0;
    const sHand = isHandling ? roundCents(p.surcharges.additional_handling) : 0;
    const sLarge = isLarge ? roundCents(p.surcharges.large_package) : 0;
    const f = pctCents(p.surcharges.fuel_pct, rate + sResi + sHand + sLarge);
    base += piece.qty * rate;
    resi += piece.qty * sResi;
    handling += piece.qty * sHand;
    large += piece.qty * sLarge;
    fuel += piece.qty * f;
  }
  addLine(lines, 'BASE_RATE', 'Zone rate on billable weight', base);
  addLine(lines, 'RESIDENTIAL', 'Residential surcharge', resi);
  addLine(lines, 'ADDITIONAL_HANDLING', 'Additional handling', handling);
  addLine(lines, 'LARGE_PACKAGE', 'Large package', large);
  addLine(lines, 'FUEL', 'Fuel surcharge', fuel);
  return { eligible: reasons.length === 0, reasons, cents: base + resi + handling + large + fuel, lines };
}

function ltlQuote(shipment, rates) {
  const t = rates.ltl;
  const reasons = [];
  const lines = [];
  let totalLb = 0, cubeIn = 0;
  for (const piece of shipment.pieces) {
    totalLb += piece.qty * piece.weight;
    cubeIn += piece.qty * piece.l * piece.w * piece.h;
  }
  totalLb = Math.round(totalLb * 1e6) / 1e6; // remove float noise from sweep scaling
  const cubeFt = cubeIn / 1728;
  const density = totalLb / cubeFt;
  const classes = t.density_classes.slice().sort((x, y) => y.min_pcf - x.min_pcf);
  const row = classes.find((r) => density >= r.min_pcf);
  const freightClass = row ? row.class : null;
  const cwt = t.zone_cwt[shipment.zone];
  if (cwt === undefined || freightClass === null) {
    return { eligible: false, reasons: ['ZONE_UNKNOWN: LTL zone ' + shipment.zone + ' or class is not in the rate table'], cents: 0, lines, density, freightClass };
  }
  if (totalLb < t.min_weight_lb) {
    reasons.push('LTL_MIN_WEIGHT: total weight ' + totalLb + ' lb is under the ' + t.min_weight_lb + ' lb minimum');
  }
  const classFactor = t.class_factor[freightClass];
  const disc = 1 - t.discount_pct / 100;
  const chargeAt = (w, factor) => (w / 100) * cwt * classFactor * factor * disc;
  let brk = t.weight_breaks[0];
  for (const b of t.weight_breaks) if (b.min_lb <= totalLb && b.min_lb >= brk.min_lb) brk = b;
  const next = t.weight_breaks.filter((b) => b.min_lb > totalLb).sort((x, y) => x.min_lb - y.min_lb)[0];
  let charge = roundCents(chargeAt(totalLb, brk.factor));
  let usedBreak = false;
  if (next) {
    const alt = roundCents(chargeAt(next.min_lb, next.factor));
    if (alt < charge) {
      charge = alt;
      usedBreak = true;
    }
  }
  const minC = roundCents(t.min_charge);
  let linehaul = charge;
  let minApplied = false;
  if (minC > charge) {
    linehaul = minC;
    minApplied = true;
  }
  if (usedBreak && !minApplied) {
    addLine(lines, 'WEIGHT_BREAK', 'Linehaul priced at the ' + next.min_lb + ' lb break', linehaul);
  } else if (minApplied) {
    addLine(lines, 'MIN_CHARGE', 'Minimum charge applies', linehaul);
  } else {
    addLine(lines, 'LINEHAUL', 'Linehaul, class ' + freightClass + ', break factor ' + brk.factor, linehaul);
  }
  let acc = 0;
  if (shipment.liftgate) {
    const v = roundCents(t.accessorials.liftgate);
    acc += v;
    addLine(lines, 'LIFTGATE', 'Liftgate', v);
  }
  if (shipment.residential) {
    const v = roundCents(t.accessorials.residential);
    acc += v;
    addLine(lines, 'RESIDENTIAL', 'Residential delivery', v);
  }
  const fuel = pctCents(t.accessorials.fuel_pct, linehaul + acc);
  addLine(lines, 'FUEL', 'Fuel surcharge', fuel);
  return { eligible: reasons.length === 0, reasons, cents: linehaul + acc + fuel, lines, density, freightClass };
}

function decide(shipment, rates) {
  const bad = validateShipment(shipment, rates);
  const empty = { eligible: false, reasons: [], cents: 0, lines: [] };
  if (bad.length) {
    return { mode: 'none', parcel: empty, ltl: Object.assign({ density: 0, freightClass: null }, empty), savingsCents: 0, reason: 'INVALID_SHIPMENT: ' + bad.join('; ') };
  }
  const parcel = parcelQuote(shipment, rates);
  const ltl = ltlQuote(shipment, rates);
  let mode, savingsCents = 0, reason;
  if (parcel.eligible && ltl.eligible) {
    if (ltl.cents < parcel.cents) {
      mode = 'ltl';
      savingsCents = parcel.cents - ltl.cents;
      reason = 'LTL is cheaper by ' + centsToText(savingsCents);
    } else {
      mode = 'parcel';
      savingsCents = ltl.cents - parcel.cents;
      reason = savingsCents === 0 ? 'Tie: parcel chosen' : 'Parcel is cheaper by ' + centsToText(savingsCents);
    }
  } else if (parcel.eligible) {
    mode = 'parcel';
    reason = 'Only parcel is eligible. ' + ltl.reasons.join('; ');
  } else if (ltl.eligible) {
    mode = 'ltl';
    reason = 'Only LTL is eligible. ' + parcel.reasons.join('; ');
  } else {
    mode = 'none';
    reason = 'No mode is eligible. ' + parcel.reasons.concat(ltl.reasons).join('; ');
  }
  return { mode, parcel, ltl, savingsCents, reason };
}

function totalWeight(shipment) {
  return shipment.pieces.reduce((s, p) => s + p.qty * p.weight, 0);
}

function sweepWeight(shipment, rates, fromLb, toLb, stepLb) {
  const rows = [];
  if (!(stepLb > 0)) return rows;
  const base = totalWeight(shipment);
  for (let i = 0; ; i++) {
    const t = fromLb + i * stepLb;
    if (t > toLb + 1e-9) break;
    const scaled = Object.assign({}, shipment, {
      pieces: shipment.pieces.map((p) => Object.assign({}, p, { weight: (p.weight * t) / base })),
    });
    const d = decide(scaled, rates);
    rows.push({ totalLb: t, mode: d.mode, parcelCents: d.parcel.cents, ltlCents: d.ltl.cents });
  }
  return rows;
}

function crossover(rows) {
  return rows.find((r) => r.mode === 'ltl') || null;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function validateRates(rates) {
  const errs = [];
  const need = (obj, path, keys) => {
    if (!obj || typeof obj !== 'object') {
      errs.push('Missing ' + path);
      return false;
    }
    for (const k of keys) {
      if (!(k in obj)) errs.push('Missing ' + path + '.' + k);
      else if (!isNum(obj[k])) errs.push(path + '.' + k + ' is not a finite number');
    }
    return true;
  };
  const table = (obj, path, keys) => {
    if (!obj || typeof obj !== 'object') {
      errs.push('Missing ' + path);
      return;
    }
    for (const z of Object.keys(obj)) {
      if (keys) need(obj[z], path + '.' + z, keys);
      else if (!isNum(obj[z])) errs.push(path + '.' + z + ' is not a finite number');
    }
  };
  if (!rates || typeof rates !== 'object') return ['Rates is not an object'];
  if (!('dim_divisor' in rates)) errs.push('Missing dim_divisor');
  else if (!isNum(rates.dim_divisor)) errs.push('dim_divisor is not a finite number');
  else if (rates.dim_divisor <= 0) errs.push('dim_divisor must be above 0');
  const p = rates.parcel;
  if (need(p, 'parcel', ['max_weight_lb', 'max_length_in', 'max_length_plus_girth_in', 'large_package_min_billable_lb', 'discount_pct'])) {
    table(p.zones, 'parcel.zones', ['base', 'per_lb']);
    need(p.surcharges, 'parcel.surcharges', ['residential', 'additional_handling', 'large_package', 'fuel_pct']);
    if (isNum(p.discount_pct) && (p.discount_pct < 0 || p.discount_pct > 100)) errs.push('parcel.discount_pct must be 0 to 100');
  }
  const t = rates.ltl;
  if (need(t, 'ltl', ['min_weight_lb', 'min_charge', 'discount_pct'])) {
    table(t.zone_cwt, 'ltl.zone_cwt');
    table(t.class_factor, 'ltl.class_factor');
    need(t.accessorials, 'ltl.accessorials', ['liftgate', 'residential', 'fuel_pct']);
    if (isNum(t.discount_pct) && (t.discount_pct < 0 || t.discount_pct > 100)) errs.push('ltl.discount_pct must be 0 to 100');
    if (!Array.isArray(t.density_classes) || t.density_classes.length === 0) {
      errs.push('Missing ltl.density_classes');
    } else {
      t.density_classes.forEach((r, i) => {
        need(r, 'ltl.density_classes[' + i + ']', ['min_pcf']);
        if (!r || !('class' in r)) errs.push('Missing ltl.density_classes[' + i + '].class');
        else if (!t.class_factor || !(String(r.class) in t.class_factor)) errs.push('ltl.density_classes[' + i + '].class ' + r.class + ' is not in class_factor');
      });
    }
    if (!Array.isArray(t.weight_breaks) || t.weight_breaks.length === 0) {
      errs.push('Missing ltl.weight_breaks');
    } else {
      t.weight_breaks.forEach((r, i) => need(r, 'ltl.weight_breaks[' + i + ']', ['min_lb', 'factor']));
      if (t.weight_breaks[0] && t.weight_breaks[0].min_lb !== 0) errs.push('ltl.weight_breaks must start at min_lb 0');
      for (let i = 1; i < t.weight_breaks.length; i++) {
        if (!(t.weight_breaks[i].min_lb > t.weight_breaks[i - 1].min_lb)) errs.push('ltl.weight_breaks must be ascending by min_lb');
      }
    }
  }
  return errs;
}

function validateShipment(shipment, rates) {
  const errs = [];
  if (!shipment || typeof shipment !== 'object') return ['Shipment is not an object'];
  if (!Array.isArray(shipment.pieces) || shipment.pieces.length === 0) {
    errs.push('pieces must be a non-empty list');
  } else {
    shipment.pieces.forEach((p, i) => {
      for (const k of ['qty', 'l', 'w', 'h', 'weight']) {
        if (!p || !(k in p)) errs.push('pieces[' + i + '].' + k + ' is missing');
        else if (!isNum(p[k])) errs.push('pieces[' + i + '].' + k + ' is not a finite number');
        else if (p[k] <= 0) errs.push('pieces[' + i + '].' + k + ' must be above 0');
      }
      if (p && isNum(p.qty) && !Number.isInteger(p.qty)) errs.push('pieces[' + i + '].qty must be an integer');
    });
  }
  const z = String(shipment.zone);
  const inP = rates && rates.parcel && rates.parcel.zones && z in rates.parcel.zones;
  const inL = rates && rates.ltl && rates.ltl.zone_cwt && z in rates.ltl.zone_cwt;
  if (shipment.zone === undefined || !inP || !inL) errs.push('zone ' + shipment.zone + ' is not in both zone tables');
  return errs;
}

const api = {
  roundCents, centsToText, dimWeight, billableWeightLb, parcelQuote, ltlQuote,
  decide, sweepWeight, crossover, validateRates, validateShipment,
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.Decider = api;
