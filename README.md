# parcel-ltl-decider

[![ci](https://github.com/andrew-myers-collab/parcel-ltl-decider/actions/workflows/ci.yml/badge.svg)](https://github.com/andrew-myers-collab/parcel-ltl-decider/actions/workflows/ci.yml)

A shipper must choose between sending a shipment as parcel boxes or as LTL (less-than-truckload) freight, and dimensional weight changes the answer. This tool computes billable weight, parcel cost, and LTL cost from editable rate tables, picks the cheaper eligible mode, and shows the weight at which the choice flips. Node 22, no dependencies, no build step.

All rates and all sample data are synthetic. The rates are not any carrier's rates. The freight classes are a simplified teaching table, not NMFC.

## Quick start

```
node demo.js        # print the decision for each sample shipment and the crossover
node --test         # run the tests
```

Open `index.html` in a browser for the page. The page loads `src/decider.js` from the same folder and makes no network request.

## The page

Three panels. Shipment: pieces (quantity, size, weight each), zone, residential and liftgate options, and the sweep range. Rates: the rate tables as JSON in a text area, with a Validate button; the text is saved in `localStorage` when storage is available, and the page works without it. Results: the decision, a cost table for both modes, and the sweep table with the crossover.

## Sample output

Output of `node demo.js`:

```
small-light-box          parcel $27.38  ltl n/a (LTL_MIN_WEIGHT)  -> PARCEL
light-bulky-box          parcel $238.26  ltl n/a (LTL_MIN_WEIGHT)  -> PARCEL
heavy-60lb-box           parcel $70.22  ltl n/a (LTL_MIN_WEIGHT)  -> PARCEL
oversize-110in           parcel n/a (PARCEL_LENGTH)  ltl n/a (LTL_MIN_WEIGHT)  -> NONE
two-pallet-ltl           parcel n/a (PARCEL_WEIGHT,PARCEL_GIRTH)  ltl $105.41  -> LTL
five-box-near-crossover  parcel $407.55  ltl $256.20  -> LTL
Crossover at 251 lb: LTL $256.20 cheaper than parcel $324.90
```

The last shipment is residential with a liftgate, which adds cost to LTL. The sweep scales the weight of every piece and keeps size and count fixed.

## Dimensional weight

Round each dimension up to the next whole inch. Divide the cubic inches by the divisor (default 139 cubic inches per pound). The billable weight is the larger of actual and dimensional weight, rounded up to a whole pound. Edit the divisor to match your own contract.

- 20 x 14 x 10 in, 12 lb: 2800 / 139 = 20.1439, so billable is 21 lb.
- 12.2 x 8 x 6 in, 3.2 lb: 13 x 8 x 6 = 624 / 139 = 4.4892, so billable is 5 lb.

## Rules

Money is integer cents. `roundCents(x) = Math.floor(x * 100 + 0.5 + 1e-9)`. Rate tables are in dollars.

Parcel (each piece unit is one box; cost per box times `qty`):

1. Round dimensions up. Dimensional weight is the rounded volume divided by `dim_divisor`.
2. Billable weight is `ceil(max(actual, dimWeight))`.
3. Sort the rounded dimensions `a >= b >= c`. Girth is `2 * (b + c)`. Length plus girth is `a + girth`.
4. A box is eligible when `actual <= max_weight_lb`, `a <= max_length_in`, and length plus girth `<= max_length_plus_girth_in`. Reasons are `PARCEL_WEIGHT`, `PARCEL_LENGTH`, `PARCEL_GIRTH`.
5. Large package: length plus girth over 130 raises billable weight to `large_package_min_billable_lb` and adds the large package surcharge.
6. Additional handling: `a > 48`, or `b > 30`, or actual weight over 50 lb. Not combined with large package.
7. Box rate: `(base + per_lb * billable) * (1 - discount_pct / 100)`.
8. Box surcharges: residential, and additional handling or large package. Fuel is `fuel_pct` of rate plus surcharges, rounded per box.
9. Parcel total is the sum over pieces of `qty * (rate + surcharges + fuel)`, in cents.

LTL (each piece is a handling unit):

10. `totalLb = sum(qty * weight)`. `cubeFt = sum(qty * l * w * h) / 1728` with the entered dimensions. `density = totalLb / cubeFt`.
11. Class: the first `density_classes` row (by `min_pcf` descending) with `density >= min_pcf`.
12. Eligible only when `totalLb >= min_weight_lb` (`LTL_MIN_WEIGHT`).
13. Break factor: the `weight_breaks` row with the largest `min_lb <= totalLb`.
14. `chargeAt(w, factor) = (w / 100) * zone_cwt * class_factor * factor * (1 - discount_pct / 100)`.
15. Weight-break check: also price the next break above `totalLb` at its own minimum weight. Use the lower charge. Line `WEIGHT_BREAK` marks the higher break.
16. Linehaul is `max(min_charge, charge)`. Line `MIN_CHARGE` marks the minimum.
17. Accessorials: liftgate and residential, if set. Fuel is `fuel_pct` of linehaul plus accessorials. Each part is rounded to cents before the sum.

Decision and sweep:

18. Both eligible: the lower total wins. A tie picks parcel. `savingsCents` is the difference.
19. One eligible: that mode wins, and the reason names the failed limit of the other. None eligible: mode `none` with all reasons.
20. `sweepWeight` scales every piece weight by `t / totalLb` for each `t` from `fromLb` to `toLb`. `crossover` returns the first row where the mode is `ltl`, or null.

Golden results with the default rates: parcel, 20 x 14 x 10 in, 12 lb, zone 4: $27.38. LTL, two pieces of 48 x 40 x 48 in at 500 lb each, zone 4: density 9.375, class 100, $105.41.

## Edit the rates

Change the JSON in the Rates panel and press Validate. The page lists every problem it finds. `rates.default.json` holds the same default text, and a test checks that the page and the file match. Copy values from your own quote or contract.

## Module API

`src/decider.js` (CommonJS, also `window.Decider`): `dimWeight`, `billableWeightLb`, `parcelQuote`, `ltlQuote`, `decide`, `sweepWeight`, `crossover`, `validateRates`, `validateShipment`, `centsToText`. All functions are pure.

## Limits

- The rates are synthetic. They are not real carrier rates.
- The density table is a simplified teaching table. It is not NMFC and does not follow any current tariff.
- No live rates, address or zone lookup, hazardous goods, international, insurance, pickup scheduling, or metric units.
- Inches, pounds, and US dollars only.

## Data

All data in this repository is synthetic.

## License

MIT. See `LICENSE`.
