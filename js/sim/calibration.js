const SLOT = 300;
const STEP = 0.3;
const MOST_AT_ONE = 0.95;
const MIN_REAL = 20000;
function dayTimes(rate, dayStart) {
const slots = 86400 / SLOT;
const cum = new Float64Array(slots);
let total = 0;
for (let i = 0; i < slots; i++) cum[i] = total += rate(dayStart + (i + 0.5) * SLOT) * SLOT;
const draw = () => {
const r = Math.random() * total;
let lo = 0;
let hi = slots - 1;
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (cum[mid] <= r) lo = mid + 1;
else hi = mid;
}
return dayStart + (lo + Math.random()) * SLOT;
};
return { total, draw };
}
const groupsOf = (lines) => new Map(Object.keys(lines).flatMap((g) => g.split('+').map((code) => [code, g])));
function thereAndBack(counted, n) {
const want = Float64Array.from(counted);
for (let at = 0; at < want.length; at += n) {
const gates = [...want.keys()].slice(at, at + n).filter((g) => want[g] > 0);
if (gates.length < 2) continue;
const top = gates.reduce((a, g) => (want[g] > want[a] ? g : a));
const sum = gates.reduce((a, g) => a + want[g], 0);
const most = gates.length === 2 ? sum / 2 : (sum * MOST_AT_ONE) / (1 + MOST_AT_ONE);
if (want[top] <= most) continue;
const rest = (sum - most) / (sum - want[top]);
for (const g of gates) want[g] = g === top ? most : want[g] * rest;
}
return want;
}
export function fitGates({ pairs, router, stationIds, stations, rounds = 200 }) {
const base = [];
const from = [];
const through = [];
const first = [0];
stationIds.forEach((id, i) => {
const weight = pairs.from(i);
router.fan(id, pairs.groupOf, (j, seconds, changes, gates, count) => {
if (!(weight[j] > 0)) return;
base.push(weight[j]);
from.push(i);
for (let k = 0; k < count; k++) through.push(gates[k]);
first.push(through.length);
});
});
const { gateCount } = pairs;
const counted = thereAndBack(pairs.counted, stationIds.length);
const log = new Float64Array(gateCount);
const boarded = new Float64Array(gateCount);
const begun = new Float64Array(stationIds.length);
let level = 1;
for (let r = 0; r <= rounds; r++) {
boarded.fill(0);
begun.fill(0);
for (let p = 0; p < base.length; p++) {
let f = 0;
for (let k = first[p]; k < first[p + 1]; k++) f += log[through[k]];
const n = level * base[p] * Math.exp(f);
begun[from[p]] += n;
for (let k = first[p]; k < first[p + 1]; k++) boarded[through[k]] += n / 2;
}
if (r === 0) level = counted.reduce((a, b) => a + b, 0) / boarded.reduce((a, n, g) => a + (counted[g] > 0 ? n : 0), 0);
else if (r < rounds) for (let g = 0; g < gateCount; g++) if (counted[g] > 0 && boarded[g] > 0) log[g] += STEP * Math.max(-2, Math.min(2, Math.log(counted[g] / boarded[g])));
}
const gates = {};
pairs.gateNames.forEach(([group, id], g) => {
if (counted[g] > 0 && boarded[g] > 0) (gates[group] ??= {})[id] = Number(Math.exp(log[g]).toPrecision(3));
});
const starts = {};
stationIds.forEach((id, i) => {
const origins = stations[id]?.origins[0].reduce((a, b) => a + b, 0) ?? 0;
if (origins > 0) starts[id] = Math.round((begun[i] / origins) * 100) / 100;
});
return { gates, level: Number(level.toPrecision(4)), starts };
}
export function compareLines({ sampleTrip, rate, scale, router, lines, dayStart, dayType = 0, samples = 6000 }) {
const { total, draw: drawTime } = dayTimes(rate, dayStart);
const groups = Object.keys(lines);
const groupOf = groupsOf(lines);
const count = new Map(groups.map((g) => [g, 0]));
let made = 0;
let ridden = 0;
for (let k = 0; k < samples; k++) {
const trip = sampleTrip(drawTime());
if (!trip) continue;
const route = router.route(trip.origin, trip.dest);
if (!route?.length) continue;
made++;
const used = new Set();
for (const leg of route) {
if (leg.walk) continue;
ridden++;
const g = groupOf.get(leg.line.replace(/P\d+$/, ''));
if (g) used.add(g);
}
for (const g of used) count.set(g, count.get(g) + 1);
}
if (!made) return null;
const perDay = (total * scale) / made;
const rows = groups
.map((group) => ({ group, real: lines[group][dayType], model: count.get(group) * perDay }))
.filter((r) => r.real >= MIN_REAL)
.sort((a, b) => b.real - a.real);
let err = 0;
let w = 0;
for (const r of rows) {
const wi = Math.sqrt(r.real);
err += wi * Math.abs(Math.log(Math.max(r.model, 1) / r.real));
w += wi;
}
const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
return { rows, error: err / w, ratio: sum((r) => r.model) / sum((r) => r.real), perTrip: ridden / made };
}
