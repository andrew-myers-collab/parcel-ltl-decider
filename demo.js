'use strict';
// Print the decision for each sample shipment, then the weight crossover.
const fs = require('node:fs');
const path = require('node:path');
const D = require('./src/decider.js');

const rates = JSON.parse(fs.readFileSync(path.join(__dirname, 'rates.default.json'), 'utf8'));
const shipments = JSON.parse(fs.readFileSync(path.join(__dirname, 'samples', 'shipments.json'), 'utf8'));

function cell(label, q) {
  if (q.eligible) return label + ' ' + D.centsToText(q.cents);
  const codes = q.reasons.map((r) => r.split(':')[0]).join(',');
  return label + ' n/a (' + codes + ')';
}

const width = Math.max(...shipments.map((s) => s.name.length));
for (const s of shipments) {
  const d = D.decide(s, rates);
  console.log(
    s.name.padEnd(width) + '  ' + cell('parcel', d.parcel) + '  ' + cell('ltl', d.ltl) + '  -> ' + d.mode.toUpperCase()
  );
}

const near = shipments[shipments.length - 1];
const c = D.crossover(D.sweepWeight(near, rates, 100, 500, 1));
if (c) {
  console.log('Crossover at ' + c.totalLb + ' lb: LTL ' + D.centsToText(c.ltlCents) + ' cheaper than parcel ' + D.centsToText(c.parcelCents));
} else {
  console.log('No crossover between 100 and 500 lb');
}
