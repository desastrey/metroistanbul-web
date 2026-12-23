import { DEFAULT_DWELL, SPEED_KMH, TRANSFER_PENALTY } from './config.js';
const MIN_KM = 3;
const MAX_KM = 14;
const POOL = 140;
const CANDIDATES = 60;
const SAMPLES = 2500;
const NEAR_M = 550;
const NEW_STOP_KM = 1.4;
const MIN_APART_KM = 2;
const SLOT = 300;
const RAIL = new Set(['metro', 'marmaray', 'tram', 'bus']);
function km(a, b) {
const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111.32;
const dy = (b.lat - a.lat) * 110.574;
return Math.hypot(dx, dy);
}
function along(a, b, p) {
const kx = Math.cos((a.lat * Math.PI) / 180) * 111.32;
const ky = 110.574;
const bx = (b.lng - a.lng) * kx;
const by = (b.lat - a.lat) * ky;
const px = (p.lng - a.lng) * kx;
const py = (p.lat - a.lat) * ky;
const len2 = bx * bx + by * by;
const f = len2 ? (px * bx + py * by) / len2 : 0;
const c = Math.min(1, Math.max(0, f));
return { f, d: Math.hypot(px - c * bx, py - c * by) };
}
const SLICE = 25;
let sliceStart = 0;
const pause = () => new Promise((r) => setTimeout(r, 0)).then(() => (sliceStart = performance.now()));
const maybePause = () => (performance.now() - sliceStart > SLICE ? pause() : null);
export async function suggestLines({ network, router, sampleTrip, rate, scale = 1, dayStart, weightOf = () => 1, onProgress = () => {}, count = 5, samples = SAMPLES }) {
sliceStart = performance.now();
const typeOf = new Map(network.lines.map((l) => [l.code, l.type]));
const rail = [...network.stations.values()].filter((s) => s.lines.some((c) => RAIL.has(typeOf.get(c))));
const pool = [...rail].sort((a, b) => weightOf(b.id) - weightOf(a.id)).slice(0, POOL);
const speed = (SPEED_KMH.metro * 1000) / 3600;
const pairs = [];
for (let i = 0; i < pool.length; i++) {
const a = pool[i];
for (let j = i + 1; j < pool.length; j++) {
const b = pool[j];
const d = km(a, b);
if (d < MIN_KM || d > MAX_KM) continue;
const now = router.seconds(a.id, b.id) ?? 2 * 3600;
const direct = (d * 1000) / speed + (d / NEW_STOP_KM) * DEFAULT_DWELL + 2 * TRANSFER_PENALTY;
const gain = now - direct;
if (gain > 300) pairs.push({ a, b, d, gain, score: gain * Math.sqrt(weightOf(a.id) * weightOf(b.id)) });
}
onProgress(0.3 * (i / pool.length));
await maybePause();
}
pairs.sort((x, y) => y.score - x.score);
const build = ({ a, b }) => {
const near = rail
.filter((s) => s !== a && s !== b)
.map((s) => ({ s, ...along(a, b, s) }))
.filter((x) => x.f > 0.03 && x.f < 0.97 && x.d * 1000 <= NEAR_M)
.sort((x, y) => x.f - y.f);
const picked = [];
for (const x of near) {
const last = picked.at(-1);
if (last && km(last.s, x.s) < 0.6) {
if (x.d < last.d) picked[picked.length - 1] = x;
} else picked.push(x);
}
const existing = [{ s: a, f: 0 }, ...picked, { s: b, f: 1 }];
const stops = [];
existing.forEach((x, i) => {
if (i > 0) {
const prev = existing[i - 1];
const gap = km(prev.s, x.s);
const n = Math.floor(gap / NEW_STOP_KM);
for (let k = 1; k <= n; k++) {
const f = prev.f + ((x.f - prev.f) * k) / (n + 1);
stops.push({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, f });
}
}
stops.push({ id: x.s.id, lat: x.s.lat, lng: x.s.lng, f: x.f });
});
let t = 0;
const at = stops.map((s, i) => {
if (i > 0) t += (km(stops[i - 1], s) * 1000) / speed + DEFAULT_DWELL;
return t;
});
const served = stops.map((s, i) => ({ id: s.id, t: at[i] })).filter((s) => s.id);
return { stops, served, km: km(a, b) };
};
const cands = [];
for (const p of pairs) {
if (cands.length >= CANDIDATES) break;
if (cands.some((c) => (km(c.a, p.a) < MIN_APART_KM && km(c.b, p.b) < MIN_APART_KM) || (km(c.a, p.b) < MIN_APART_KM && km(c.b, p.a) < MIN_APART_KM))) continue;
cands.push({ ...p, ...build(p), saved: 0, riders: 0 });
}
if (!cands.length) return [];
const stopIds = [...new Set(cands.flatMap((c) => c.served.map((x) => x.id)))];
const stopNo = new Map(stopIds.map((id, i) => [id, i]));
for (const c of cands) c.no = c.served.map((x) => stopNo.get(x.id));
const NONE = 1e9;
const toStops = new Map();
const fromStops = new Map();
const timesTo = (origin) => {
let v = toStops.get(origin);
if (!v) {
v = new Float64Array(stopIds.length);
stopIds.forEach((s, i) => {
const x = s === origin ? 0 : router.seconds(origin, s);
v[i] = x === null ? NONE : x + (s === origin ? 0 : TRANSFER_PENALTY);
});
toStops.set(origin, v);
}
return v;
};
const timesFrom = (dest) => {
let v = fromStops.get(dest);
if (!v) {
v = new Float64Array(stopIds.length);
stopIds.forEach((s, i) => {
const y = s === dest ? 0 : router.seconds(s, dest);
v[i] = y === null ? NONE : y + (s === dest ? 0 : TRANSFER_PENALTY);
});
fromStops.set(dest, v);
}
return v;
};
const slots = 86400 / SLOT;
const cum = new Float64Array(slots);
let total = 0;
for (let i = 0; i < slots; i++) cum[i] = total += rate(dayStart + (i + 0.5) * SLOT) * SLOT;
const drawTime = () => {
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
let made = 0;
for (let k = 0; k < samples; k++) {
const trip = sampleTrip(drawTime());
onProgress(0.3 + 0.7 * (k / samples));
await maybePause();
if (!trip) continue;
const before = router.seconds(trip.origin, trip.dest);
if (before === null) continue;
made++;
const to = timesTo(trip.origin);
const from = timesFrom(trip.dest);
for (const c of cands) {
const n = c.no.length;
let best = Infinity;
for (let i = 0; i < n; i++) {
const ti = to[c.no[i]];
if (ti >= before) continue;
for (let j = 0; j < n; j++) {
if (i === j) continue;
const v = ti + Math.abs(c.served[i].t - c.served[j].t) + from[c.no[j]];
if (v < best) best = v;
}
}
if (best < before - 60) {
c.saved += before - best;
c.riders++;
}
}
}
onProgress(1);
if (!made) return [];
const perDay = (total * scale) / made;
cands.sort((x, y) => y.saved - x.saved);
const out = [];
for (const c of cands) {
if (out.length >= count || c.saved <= 0) break;
if (out.some((o) => [o.a, o.b].some((e) => km(e, c.a) < MIN_APART_KM || km(e, c.b) < MIN_APART_KM))) continue;
out.push(c);
}
return out.map((c) => ({
stops: c.stops.map((s) => (s.id ? { id: s.id } : { lat: s.lat, lng: s.lng })),
km: c.km,
savedHours: (c.saved / 3600) * perDay,
riders: c.riders * perDay,
from: c.a.name,
to: c.b.name,
newStops: c.stops.filter((s) => !s.id).length,
}));
}
