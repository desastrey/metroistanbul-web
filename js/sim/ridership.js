import { crowdDay, monthOf } from './calendar.js';
import { RIDERSHIP } from './config.js';
const SLOTS = 48;
const DAY_TYPES = 6;
export const dayTypeOf = (t) => crowdDay(Math.floor(t / 86400));
const ORDINARY = 3;
const hourOf = (t) => (((t % 86400) + 86400) % 86400) / 3600;
function at(hours, x) {
const y = x - 0.5;
const i = Math.floor(y);
const f = y - i;
const a = hours[(i + 24) % 24];
const b = hours[(i + 25) % 24];
return a + (b - a) * f;
}
function sampler(weights) {
const cum = new Float64Array(weights.length);
let sum = 0;
weights.forEach((w, i) => (cum[i] = sum += w));
if (!(sum > 0)) return null;
return () => {
const r = Math.random() * sum;
let lo = 0;
let hi = cum.length - 1;
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (cum[mid] <= r) lo = mid + 1;
else hi = mid;
}
return lo;
};
}
function median(values) {
const v = values.filter((x) => x > 0).sort((a, b) => a - b);
return v.length ? v[v.length >> 1] : 0;
}
export function createRidership(raw, stationIds, sizeWeights) {
if (!raw?.stations) return null;
const n = stationIds.length;
const full = (list) => Array.from({ length: DAY_TYPES }, (_, d) => list[d] ?? list[2]);
const known = stationIds.map((id) => (raw.stations[id] ? { origins: full(raw.stations[id].origins).map((hours) => hours.map((v) => v * (raw.stations[id].starts ?? 1))), entries: full(raw.stations[id].entries) } : null));
if (!known.some(Boolean)) return null;
const shape = [];
for (let d = 0; d < DAY_TYPES; d++) {
const sum = new Array(24).fill(0);
for (const k of known) if (k) k.origins[d].forEach((v, h) => (sum[h] += v));
const total = sum.reduce((a, b) => a + b, 0) || 1;
shape.push(sum.map((v) => v / total));
}
const perWeight = [];
for (let d = 0; d < DAY_TYPES; d++) {
perWeight.push(median(known.map((k, i) => (k && sizeWeights[i] > 0 ? k.origins[d].reduce((a, b) => a + b, 0) / sizeWeights[i] : 0))));
}
const origins = known.map((k, i) => (k ? k.origins : shape.map((s, d) => s.map((v) => v * sizeWeights[i] * perWeight[d]))));
const daily = origins.map((o) => o.map((hours) => hours.reduce((a, b) => a + b, 0)));
const seasons = Array.from({ length: ORDINARY }, (_, d) => Array.from({ length: 12 }, (_, m) => {
let sum = 0;
let total = 0;
const own = stationIds.map((id, i) => {
const f = raw.stations[id]?.months?.[d]?.[m];
if (f === undefined) return null;
sum += daily[i][d] * f;
total += daily[i][d];
return f / 100;
});
const all = total > 0 ? sum / total / 100 : 1;
return own.map((f) => f ?? all);
}));
const season = (i, d, m) => (m === null || d >= ORDINARY ? 1 : seasons[d][m - 1][i]);
const cache = new Map();
function network(d, m) {
const key = `n${d}-${m}`;
if (!cache.has(key)) {
const sum = new Array(24).fill(0);
origins.forEach((o, i) => o[d].forEach((v, h) => (sum[h] += v * season(i, d, m))));
cache.set(key, sum);
}
return cache.get(key);
}
const slotHour = (s) => (s + 0.5) / 2;
function originSampler(d, m, s) {
const key = `o${d}-${m}-${s}`;
if (!cache.has(key)) cache.set(key, sampler(origins.map((o, i) => at(o[d], slotHour(s)) * season(i, d, m))));
return cache.get(key);
}
function arrivals(d, m, s) {
const key = `a${d}-${m}-${s}`;
if (!cache.has(key)) {
const back = (((RIDERSHIP.returnHourSum - slotHour(s)) % 24) + 24) % 24;
const ret = origins.map((o, i) => at(o[d], back) * season(i, d, m));
const retSum = ret.reduce((a, b) => a + b, 0);
const day = daily.map((o, i) => o[d] * season(i, d, m));
const daySum = day.reduce((a, b) => a + b, 0) || 1;
const share = retSum > 0 ? RIDERSHIP.returnShare : 0;
cache.set(key, ret.map((v, i) => (share ? (share * v) / retSum : 0) + ((1 - share) * day[i]) / daySum));
}
return cache.get(key);
}
function destSampler(d, m, s) {
const key = `d${d}-${m}-${s}`;
if (!cache.has(key)) cache.set(key, sampler(arrivals(d, m, s)));
return cache.get(key);
}
const slotOf = (t) => Math.min(SLOTS - 1, Math.floor(hourOf(t) * 2));
const monthAt = (t) => monthOf(Math.floor(t / 86400));
const indexOf = new Map(stationIds.map((id, i) => [id, i]));
return {
scale: RIDERSHIP.scale,
from: (t) => ({ year: raw.year, month: dayTypeOf(t) < ORDINARY ? monthAt(t) : null }),
realRate: (t) => at(network(dayTypeOf(t), monthAt(t)), hourOf(t)),
peakRate: () => Math.max(...Array.from({ length: 12 }, (_, m) => Math.max(...network(0, m + 1)))) / 3600 / RIDERSHIP.scale,
rate: (t) => at(network(dayTypeOf(t), monthAt(t)), hourOf(t)) / 3600 / RIDERSHIP.scale,
origin(t) {
const pick = originSampler(dayTypeOf(t), monthAt(t), slotOf(t));
return pick ? pick() : null;
},
destSampler: (t) => destSampler(dayTypeOf(t), monthAt(t), slotOf(t)),
arrivals: (t) => arrivals(dayTypeOf(t), monthAt(t), slotOf(t)),
counted: (i) => (known[i] && !raw.stations[stationIds[i]].moved ? daily[i][0] : null),
station(id, t) {
const i = indexOf.get(id);
if (i === undefined) return null;
const d = dayTypeOf(t);
const f = season(i, d, monthAt(t));
return { hours: origins[i][d].map((v) => v * f), entries: known[i] ? known[i].entries[d] * f : null, estimated: !known[i] };
},
};
}
