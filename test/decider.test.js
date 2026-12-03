'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const D = require('../src/decider.js');

const root = path.join(__dirname, '..');
const ratesText = fs.readFileSync(path.join(root, 'rates.default.json'), 'utf8');
const samples = JSON.parse(fs.readFileSync(path.join(root, 'samples', 'shipments.json'), 'utf8'));
const fresh = () => JSON.parse(ratesText);
const R = fresh();
const box = (l, w, h, weight, extra) =>
  Object.assign({ pieces: [{ qty: 1, l, w, h, weight }], zone: '4', residential: false, liftgate: false }, extra);
const pallets = (weight, extra) =>
  Object.assign({ pieces: [{ qty: 2, l: 48, w: 40, h: 48, weight }], zone: '4', residential: false, liftgate: false }, extra);
const lineCodes = (q) => q.lines.map((l) => l.code);

// Dimensional weight
test('dim_rounds_each_dimension_up', () => {
  assert.equal(D.dimWeight(12.2, 8, 6, 139), (13 * 8 * 6) / 139);
  assert.deepEqual(D.billableWeightLb({ l: 12.2, w: 7.1, h: 6, weight: 1 }, R).dims, { l: 13, w: 8, h: 6 });
});
test('dim_golden_20x14x10', () => {
  const b = D.billableWeightLb({ l: 20, w: 14, h: 10, weight: 12 }, R);
  assert.equal(b.dim.toFixed(4), '20.1439');
  assert.equal(b.billable, 21);
});
test('dim_golden_fractional', () => {
  const b = D.billableWeightLb({ l: 12.2, w: 8, h: 6, weight: 3.2 }, R);
  assert.equal(b.dim.toFixed(4), '4.4892');
  assert.equal(b.billable, 5);
});
test('billable_uses_actual_when_heavier', () => {
  const b = D.billableWeightLb({ l: 10, w: 10, h: 10, weight: 60 }, R);
  assert.equal(b.billable, 60);
  assert.equal(b.actual, 60);
});
test('billable_rounds_up_to_whole_lb', () => {
  assert.equal(D.billableWeightLb({ l: 10, w: 10, h: 10, weight: 10.2 }, R).billable, 11);
});
test('divisor_change', () => {
  const r = fresh();
  r.dim_divisor = 166;
  assert.equal(D.billableWeightLb({ l: 20, w: 14, h: 10, weight: 12 }, r).billable, 17); // 2800/166 = 16.87
});

// Parcel
test('parcel_golden_total', () => {
  const q = D.parcelQuote(box(20, 14, 10, 12), R);
  assert.equal(q.eligible, true);
  assert.equal(q.cents, 2738);
  assert.equal(D.centsToText(q.cents), '$27.38');
  assert.equal(q.lines.find((l) => l.code === 'BASE_RATE').cents, 2402);
  assert.equal(q.lines.find((l) => l.code === 'FUEL').cents, 336);
});
test('parcel_residential_surcharge', () => {
  const q = D.parcelQuote(box(20, 14, 10, 12, { residential: true }), R);
  assert.equal(q.cents, 3251); // 2402 + 450 = 2852; fuel 399
});
test('parcel_additional_handling_by_length', () => {
  const q = D.parcelQuote(box(49, 10, 10, 5), R);
  assert.ok(lineCodes(q).includes('ADDITIONAL_HANDLING'));
  assert.equal(q.cents, 5850);
});
test('parcel_additional_handling_by_second_dim', () => {
  const q = D.parcelQuote(box(40, 31, 8, 5), R);
  assert.ok(lineCodes(q).includes('ADDITIONAL_HANDLING'));
  assert.equal(q.cents, 8395);
});
test('parcel_additional_handling_by_weight', () => {
  const q = D.parcelQuote(box(10, 10, 10, 60), R);
  assert.ok(lineCodes(q).includes('ADDITIONAL_HANDLING'));
  assert.equal(q.cents, 7547);
});
test('parcel_large_package_min_billable', () => {
  const q = D.parcelQuote(box(100, 10, 10, 20), R); // length plus girth 140; dim 72 lb lifts to 90
  assert.ok(lineCodes(q).includes('LARGE_PACKAGE'));
  assert.equal(q.lines.find((l) => l.code === 'BASE_RATE').cents, 6680);
  assert.equal(q.cents, 18445);
});
test('parcel_large_not_double_handling', () => {
  const q = D.parcelQuote(box(100, 10, 10, 20), R); // length is over 48 in, still no handling line
  assert.ok(!lineCodes(q).includes('ADDITIONAL_HANDLING'));
});
test('parcel_over_weight_ineligible', () => {
  const q = D.parcelQuote(box(20, 20, 20, 151), R);
  assert.equal(q.eligible, false);
  assert.ok(q.reasons.some((r) => r.startsWith('PARCEL_WEIGHT')));
});
test('parcel_over_length_ineligible', () => {
  const q = D.parcelQuote(box(109, 5, 5, 10), R);
  assert.equal(q.eligible, false);
  assert.ok(q.reasons.some((r) => r.startsWith('PARCEL_LENGTH')));
});
test('parcel_over_girth_ineligible', () => {
  const q = D.parcelQuote(box(100, 30, 30, 10), R);
  assert.equal(q.eligible, false);
  assert.ok(q.reasons.some((r) => r.startsWith('PARCEL_GIRTH')));
  assert.ok(!q.reasons.some((r) => r.startsWith('PARCEL_LENGTH')));
});
test('parcel_qty_multiplies', () => {
  const s = box(20, 14, 10, 12);
  s.pieces[0].qty = 3;
  assert.equal(D.parcelQuote(s, R).cents, 3 * 2738);
});
test('parcel_discount', () => {
  const r = fresh();
  r.parcel.discount_pct = 10;
  assert.equal(D.parcelQuote(box(20, 14, 10, 12), r).cents, 2465); // rate 2162, fuel 303
});

// LTL
test('ltl_density_and_class', () => {
  const q = D.ltlQuote(pallets(500), R);
  assert.equal(q.density.toFixed(3), '9.375');
  assert.equal(q.freightClass, '100');
});
test('ltl_class_boundary_inclusive', () => {
  const q = D.ltlQuote({ pieces: [{ qty: 1, l: 12, w: 12, h: 12, weight: 9 }], zone: '4' }, R);
  assert.equal(q.density, 9);
  assert.equal(q.freightClass, '100');
});
test('ltl_min_weight_ineligible', () => {
  const q = D.ltlQuote(box(20, 14, 10, 99), R);
  assert.equal(q.eligible, false);
  assert.ok(q.reasons[0].startsWith('LTL_MIN_WEIGHT'));
});
test('ltl_break_factor_selected', () => {
  assert.ok(D.ltlQuote(pallets(250), R).lines[0].label.includes('break factor 0.85')); // 500 lb
  assert.ok(D.ltlQuote(pallets(500), R).lines[0].label.includes('break factor 0.72')); // 1000 lb
});
test('ltl_weight_break_check_uses_next_break', () => {
  const s = { pieces: [{ qty: 1, l: 72, w: 60, h: 76, weight: 1900 }], zone: '4' }; // density 10, class 100
  const q = D.ltlQuote(s, R);
  assert.ok(lineCodes(q).includes('WEIGHT_BREAK'));
  assert.equal(q.lines[0].cents, 14400); // priced as 2000 lb, not 16416
  assert.equal(q.cents, 17568);
});
test('ltl_min_charge_applies', () => {
  const q = D.ltlQuote({ pieces: [{ qty: 1, l: 48, w: 40, h: 48, weight: 100 }], zone: '4' }, R);
  assert.ok(lineCodes(q).includes('MIN_CHARGE'));
  assert.equal(q.cents, 7320);
});
test('ltl_accessorials', () => {
  const q = D.ltlQuote(pallets(500, { liftgate: true, residential: true }), R);
  assert.ok(lineCodes(q).includes('LIFTGATE') && lineCodes(q).includes('RESIDENTIAL'));
  assert.equal(q.cents, 28841); // 8640 + 6500 + 8500 = 23640; fuel 5201
});
test('ltl_golden_total', () => {
  const q = D.ltlQuote(pallets(500), R);
  assert.equal(q.eligible, true);
  assert.equal(q.lines[0].cents, 8640);
  assert.equal(q.lines.find((l) => l.code === 'FUEL').cents, 1901);
  assert.equal(q.cents, 10541);
  assert.equal(D.centsToText(q.cents), '$105.41');
});

// Decision
test('decide_picks_cheaper', () => {
  const near = samples[5];
  assert.equal(D.decide(near, R).mode, 'ltl');
  const lowWeight = JSON.parse(JSON.stringify(near));
  lowWeight.pieces[0].weight = 40; // 200 lb
  const d = D.decide(lowWeight, R);
  assert.equal(d.mode, 'parcel');
  assert.equal(d.savingsCents, d.ltl.cents - d.parcel.cents);
});
test('decide_tie_picks_parcel', () => {
  const r = fresh();
  r.ltl.min_weight_lb = 1;
  r.ltl.min_charge = 27.38;
  r.ltl.accessorials.fuel_pct = 0;
  const d = D.decide(box(20, 14, 10, 12), r);
  assert.equal(d.parcel.cents, d.ltl.cents);
  assert.equal(d.mode, 'parcel');
  assert.equal(d.savingsCents, 0);
});
test('decide_only_ltl_when_parcel_ineligible', () => {
  const d = D.decide(pallets(500), R);
  assert.equal(d.mode, 'ltl');
  assert.match(d.reason, /PARCEL_WEIGHT/);
});
test('decide_none', () => {
  const d = D.decide(box(110, 10, 10, 40), R);
  assert.equal(d.mode, 'none');
  assert.match(d.reason, /PARCEL_LENGTH/);
  assert.match(d.reason, /LTL_MIN_WEIGHT/);
});

// Sweep
test('sweep_rows_and_step', () => {
  const rows = D.sweepWeight(samples[5], R, 100, 500, 100);
  assert.deepEqual(rows.map((r) => r.totalLb), [100, 200, 300, 400, 500]);
  assert.ok(rows.every((r) => ['parcel', 'ltl', 'none'].includes(r.mode)));
});
test('crossover_found', () => {
  const rows = D.sweepWeight(samples[5], R, 100, 500, 1);
  const c = D.crossover(rows);
  assert.equal(c.totalLb, 251);
  assert.equal(c.mode, 'ltl');
  assert.equal(rows[rows.indexOf(c) - 1].mode, 'parcel');
});
test('crossover_null_when_parcel_always_wins', () => {
  const rows = D.sweepWeight(box(20, 14, 10, 12), R, 10, 90, 10); // LTL needs 100 lb
  assert.equal(rows.length, 9);
  assert.equal(D.crossover(rows), null);
});

// Validation and data
test('rates_valid_default', () => {
  assert.deepEqual(D.validateRates(R), []);
});
test('rates_missing_key', () => {
  const r = fresh();
  delete r.parcel.zones;
  delete r.dim_divisor;
  const e = D.validateRates(r);
  assert.ok(e.some((m) => m.includes('parcel.zones')));
  assert.ok(e.some((m) => m.includes('dim_divisor')));
});
test('rates_bad_class_ref', () => {
  const r = fresh();
  r.ltl.density_classes[0].class = '999';
  assert.ok(D.validateRates(r).some((m) => m.includes('999')));
});
test('rates_other_bad_values', () => {
  const r = fresh();
  r.dim_divisor = 0;
  r.ltl.discount_pct = 101;
  r.ltl.weight_breaks[0].min_lb = 5;
  r.parcel.surcharges.fuel_pct = 'x';
  assert.equal(D.validateRates(r).length, 4);
});
test('shipment_bad_qty', () => {
  const s = box(10, 10, 10, 5);
  s.pieces[0].qty = 1.5;
  assert.ok(D.validateShipment(s, R).some((m) => m.includes('qty must be an integer')));
  s.pieces[0].qty = 0;
  assert.ok(D.validateShipment(s, R).some((m) => m.includes('qty must be above 0')));
});
test('shipment_unknown_zone', () => {
  assert.ok(D.validateShipment(box(10, 10, 10, 5, { zone: '9' }), R).some((m) => m.includes('zone 9')));
  assert.deepEqual(D.validateShipment(box(10, 10, 10, 5), R), []);
});
test('page_rates_match_json', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const m = html.match(/<textarea id="rates"[^>]*>([\s\S]*?)<\/textarea>/);
  assert.ok(m);
  assert.deepEqual(JSON.parse(m[1]), JSON.parse(ratesText));
  assert.equal(m[1].trim(), ratesText.trim());
});
test('cents_rounding_half_up', () => {
  assert.equal(D.roundCents(0.125), 13);
  assert.equal(D.roundCents(1.005), 101);
  assert.equal(D.roundCents(2.675), 268);
  assert.equal(D.centsToText(5), '$0.05');
});
test('no_floats_in_money_output', () => {
  for (const s of samples) {
    const d = D.decide(s, R);
    for (const q of [d.parcel, d.ltl]) {
      assert.ok(Number.isInteger(q.cents));
      for (const l of q.lines) assert.ok(Number.isInteger(l.cents));
    }
    assert.ok(Number.isInteger(d.savingsCents));
  }
  for (const r of D.sweepWeight(samples[5], R, 100, 400, 7)) {
    assert.ok(Number.isInteger(r.parcelCents) && Number.isInteger(r.ltlCents));
  }
});

// Static checks for the acceptance criteria
test('module_has_no_require_and_page_has_no_external_urls', () => {
  const src = fs.readFileSync(path.join(root, 'src', 'decider.js'), 'utf8');
  assert.ok(!/require\s*\(/.test(src));
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.ok(!/https?:\/\//i.test(html));
  assert.ok(!/@import|<link/i.test(html));
});
