import { trafficDay } from './calendar.js';
import { ROUTE_TL_PER_KM, TOLLS, TOLL_ROADS } from './tolls.js';
const M_LAT = 110574;
const M_LNG = 111320 * Math.cos((41 * Math.PI) / 180);
const ACCESS_CLASSES = new Set([4, 6, 8, 10]);
const CELL = 500;
const ACCESS_NEAR = 6;
export const ACCESS_FAR = 3000;
const ACCESS_KMH = 18;
const ACCESS_DETOUR = 1.3;
const MIN_RATIO = 0.2;
const CONGESTION = 1.5;
const VMAX = 115 / 3.6;
const TL_SECONDS = 2;
const GAP_M = 8000;
const DAY = 86400;
let R = null;
export const roadsReady = () => R !== null;
const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export function geohash5(lat, lng) {
let lo0 = -180;
let lo1 = -90;
let hi0 = 180;
let hi1 = 90;
let out = '';
let bits = 0;
for (let k = 0; k < 25; k++) {
if (k % 2 === 0) {
const mid = (lo0 + hi0) / 2;
bits = bits * 2 + (lng >= mid ? 1 : 0);
if (lng >= mid) lo0 = mid;
else hi0 = mid;
} else {
const mid = (lo1 + hi1) / 2;
bits = bits * 2 + (lat >= mid ? 1 : 0);
if (lat >= mid) lo1 = mid;
else hi1 = mid;
}
if (k % 5 === 4) {
out += B32[bits];
bits = 0;
}
}
return out;
}
export const dayType = (t) => trafficDay(Math.floor(t / DAY));
export const hourOf = (t) => Math.floor((((t % DAY) + DAY) % DAY) / 3600);
const tables = new WeakMap();
function trafficTable(traffic) {
let tab = tables.get(traffic);
if (tab) return tab;
const keys = Object.keys(traffic.cells);
const index = new Map(keys.map((k, i) => [k, i]));
const ratio = new Float32Array((keys.length + 1) * 72);
[...keys.map((k) => traffic.cells[k]), traffic.city].forEach((days, c) => {
const ref = Math.max(...days.flat());
days.forEach((hours, d) => hours.forEach((v, h) => (ratio[c * 72 + d * 24 + h] = Math.max(MIN_RATIO, Math.min(1, v / ref) ** CONGESTION))));
});
const cellOf = (lat, lng) => index.get(geohash5(lat, lng)) ?? keys.length;
const g = R;
const edgeCell = new Uint16Array(g.m);
for (let e = 0; e < g.m; e++) edgeCell[e] = cellOf((g.y[g.ea[e]] + g.y[g.eb[e]]) / 2 / M_LAT, (g.x[g.ea[e]] + g.x[g.eb[e]]) / 2 / M_LNG);
tab = { ratio, edgeCell, cellOf };
tables.set(traffic, tab);
return tab;
}
const ratioAt = (tab, cell, t) => tab.ratio[cell * 72 + dayType(t) * 24 + hourOf(t)];
export function setRoadGraph(buffer) {
return useGraph(readRoadGraph(buffer));
}
export function loadRoadGraph(buffer) {
return new Promise((resolve) => {
let worker = null;
let done = false;
const finish = (g) => {
if (done) return;
done = true;
worker?.terminate();
resolve(g === undefined ? setRoadGraph(buffer) : useGraph(g));
};
try {
worker = new Worker(new URL('./roadgraph.worker.js', import.meta.url), { type: 'module' });
worker.addEventListener('message', ({ data }) => finish(data));
worker.addEventListener('error', (e) => {
e.preventDefault?.();
finish(undefined);
});
worker.postMessage(buffer);
} catch {
finish(undefined);
}
});
}
export function readRoadGraph(buffer) {
const bytes = new Uint8Array(buffer);
if (bytes.length < 16 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'RG01') return null;
const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const n = dv.getUint32(4, true);
const m = dv.getUint32(8, true);
const k = dv.getUint32(12, true);
let o = 16;
const uv = () => {
let v = 0;
let mul = 1;
let b;
do {
b = bytes[o++];
v += (b & 0x7f) * mul;
mul *= 128;
} while (b & 0x80);
return v;
};
const zv = () => {
const v = uv();
return v % 2 ? -(v + 1) / 2 : v / 2;
};
const decoder = new TextDecoder();
const districts = [];
for (let i = uv(); i > 0; i--) {
const len = uv();
districts.push(decoder.decode(bytes.subarray(o, o + len)));
o += len;
}
const x = new Float64Array(n);
const y = new Float64Array(n);
let la = 0;
let lo = 0;
for (let i = 0; i < n; i++) {
la += zv();
lo += zv();
y[i] = (la / 1e5) * M_LAT;
x[i] = (lo / 1e5) * M_LNG;
}
const district = new Uint8Array(n);
for (let i = 0; i < n; i++) district[i] = uv();
const ea = new Uint32Array(m);
const eb = new Uint32Array(m);
const len = new Float32Array(m);
const cls = new Uint8Array(m);
const kmh = new Uint8Array(m);
const flags = new Uint8Array(m);
const road = new Uint8Array(m);
const fareAB = new Float32Array(m);
const fareBA = new Float32Array(m);
const shapeStart = new Uint32Array(m + 1);
let a = 0;
for (let e = 0; e < m; e++) {
a += uv();
ea[e] = a;
eb[e] = a + zv();
len[e] = Math.max(0.1, uv() / 10);
cls[e] = uv();
kmh[e] = uv();
flags[e] = uv();
road[e] = uv();
if (flags[e] & 32) {
fareAB[e] = uv() / 2;
fareBA[e] = uv() / 2;
}
shapeStart[e + 1] = shapeStart[e] + uv();
}
const sx = new Float64Array(k);
const sy = new Float64Array(k);
for (let e = 0; e < m; e++) {
let pla = Math.round((y[ea[e]] / M_LAT) * 1e5);
let plo = Math.round((x[ea[e]] / M_LNG) * 1e5);
for (let q = shapeStart[e]; q < shapeStart[e + 1]; q++) {
pla += zv();
plo += zv();
sy[q] = (pla / 1e5) * M_LAT;
sx[q] = (plo / 1e5) * M_LNG;
}
}
const outStart = new Uint32Array(n + 1);
for (let e = 0; e < m; e++) {
const d = flags[e] & 3;
if (d !== 2) outStart[ea[e] + 1]++;
if (d !== 1) outStart[eb[e] + 1]++;
}
for (let i = 0; i < n; i++) outStart[i + 1] += outStart[i];
const outArc = new Uint32Array(outStart[n]);
const fill = outStart.slice(0, n);
for (let e = 0; e < m; e++) {
const d = flags[e] & 3;
if (d !== 2) outArc[fill[ea[e]]++] = 2 * e;
if (d !== 1) outArc[fill[eb[e]]++] = 2 * e + 1;
}
const access = new Uint8Array(n);
for (let e = 0; e < m; e++) {
if (ACCESS_CLASSES.has(cls[e])) access[ea[e]] = access[eb[e]] = 1;
}
let x0 = Infinity;
let y0 = Infinity;
let x1 = -Infinity;
let y1 = -Infinity;
for (let i = 0; i < n; i++) {
x0 = Math.min(x0, x[i]);
y0 = Math.min(y0, y[i]);
x1 = Math.max(x1, x[i]);
y1 = Math.max(y1, y[i]);
}
const cols = Math.ceil((x1 - x0) / CELL) + 1;
const rows = Math.ceil((y1 - y0) / CELL) + 1;
const cellStart = new Uint32Array(cols * rows + 1);
const cellOf = (i) => Math.floor((y[i] - y0) / CELL) * cols + Math.floor((x[i] - x0) / CELL);
for (let i = 0; i < n; i++) cellStart[cellOf(i) + 1]++;
for (let c = 0; c < cols * rows; c++) cellStart[c + 1] += cellStart[c];
const cellNodes = new Uint32Array(n);
const at = cellStart.slice(0, cols * rows);
for (let i = 0; i < n; i++) cellNodes[at[cellOf(i)]++] = i;
return { n, m, x, y, district, districts, ea, eb, len, cls, kmh, flags, road, fareAB, fareBA, shapeStart, sx, sy, outStart, outArc, access, x0, y0, cols, rows, cellStart, cellNodes };
}
function useGraph(g) {
if (!g) return false;
const crossingLen = [0, 0, 0, 0, 0];
for (let e = 0; e < g.m; e++) crossingLen[(g.flags[e] >> 2) & 7] += g.len[e];
const crossingFare = [0, TOLLS.bridge, TOLLS.bridge, 0, TOLLS.tunnel];
g.tollTL = new Float32Array(g.m);
for (let e = 0; e < g.m; e++) {
const c = (g.flags[e] >> 2) & 7;
const road = TOLL_ROADS[g.road[e] - 1];
let tl = 0;
if (c && crossingFare[c]) tl = (crossingFare[c] * g.len[e]) / Math.max(1, crossingLen[c] / 2);
else if (road && ROUTE_TL_PER_KM[road]) tl = (ROUTE_TL_PER_KM[road] * g.len[e]) / 1000;
g.tollTL[e] = tl;
}
g.cost = new Float64Array(g.n);
g.time = new Float64Array(g.n);
g.prev = new Int32Array(g.n);
g.stamp = new Uint32Array(g.n);
g.done = new Uint32Array(g.n);
g.goal = new Float64Array(g.n);
g.goalStamp = new Uint32Array(g.n);
g.gen = 0;
R = g;
return true;
}
function nearNodes(place, all = false) {
const g = R;
const px = place.lng * M_LNG;
const py = place.lat * M_LAT;
const c = Math.floor((px - g.x0) / CELL);
const r = Math.floor((py - g.y0) / CELL);
const found = [];
for (let ring = 0; ring <= Math.ceil(ACCESS_FAR / CELL); ring++) {
for (let rr = r - ring; rr <= r + ring; rr++) {
if (rr < 0 || rr >= g.rows) continue;
for (let cc = c - ring; cc <= c + ring; cc++) {
if (cc < 0 || cc >= g.cols || (Math.abs(rr - r) !== ring && Math.abs(cc - c) !== ring)) continue;
const cell = rr * g.cols + cc;
for (let q = g.cellStart[cell]; q < g.cellStart[cell + 1]; q++) {
const i = g.cellNodes[q];
if (!all && !g.access[i]) continue;
const d = Math.hypot(g.x[i] - px, g.y[i] - py);
if (d <= ACCESS_FAR) found.push({ i, d });
}
}
}
if (found.length) {
found.sort((p, q) => p.d - q.d);
const want = Math.max(300, found[0].d * 1.5 + 150);
if (ring * CELL >= Math.min(want, ACCESS_FAR) || found.length >= 4 * ACCESS_NEAR) return found.filter((f) => f.d <= want).slice(0, ACCESS_NEAR);
}
}
return found.sort((p, q) => p.d - q.d).slice(0, ACCESS_NEAR);
}
export function districtAt(place) {
if (!R || !place) return null;
const near = nearNodes(place, true)[0];
if (!near) return null;
const d = R.district[near.i];
return d ? R.districts[d - 1] : null;
}
let H = { keys: new Float64Array(4096), vals: new Int32Array(4096), size: 0 };
function push(k, v) {
if (H.size === H.keys.length) {
const keys = new Float64Array(H.size * 2);
keys.set(H.keys);
const vals = new Int32Array(H.size * 2);
vals.set(H.vals);
H = { keys, vals, size: H.size };
}
const { keys, vals } = H;
let i = H.size++;
while (i > 0) {
const p = (i - 1) >> 1;
if (keys[p] <= k) break;
keys[i] = keys[p];
vals[i] = vals[p];
i = p;
}
keys[i] = k;
vals[i] = v;
}
function pop() {
const { keys, vals } = H;
const top = vals[0];
const k = keys[--H.size];
const v = vals[H.size];
const size = H.size;
let i = 0;
for (;;) {
let c = 2 * i + 1;
if (c >= size) break;
if (c + 1 < size && keys[c + 1] < keys[c]) c++;
if (keys[c] >= k) break;
keys[i] = keys[c];
vals[i] = vals[c];
i = c;
}
keys[i] = k;
vals[i] = v;
return top;
}
const accessSeconds = (tab, place, metres, t) => (metres * ACCESS_DETOUR) / ((ACCESS_KMH * ratioAt(tab, tab.cellOf(place.lat, place.lng), t)) / 3.6);
export function driveBetween(traffic, a, b, t0) {
const g = R;
if (!g || !traffic || !a || !b) return null;
const tab = trafficTable(traffic);
const from = nearNodes(a);
const to = nearNodes(b);
if (!from.length || !to.length) return null;
const gen = ++g.gen;
H.size = 0;
const bx = b.lng * M_LNG;
const by = b.lat * M_LAT;
const slack = to.at(-1).d;
const est = (i) => Math.max(0, Math.hypot(g.x[i] - bx, g.y[i] - by) - slack) / VMAX;
for (const { i, d } of to) {
g.goalStamp[i] = gen;
g.goal[i] = accessSeconds(tab, b, d, t0);
}
for (const { i, d } of from) {
const s = accessSeconds(tab, a, d, t0);
if (g.stamp[i] === gen && g.cost[i] <= s) continue;
g.stamp[i] = gen;
g.cost[i] = s;
g.time[i] = s;
g.prev[i] = -1;
push(s + est(i), i);
}
let best = Infinity;
let bestNode = -1;
while (H.size) {
if (H.keys[0] >= best) break;
const u = pop();
if (g.done[u] === gen) continue;
g.done[u] = gen;
const cu = g.cost[u];
const tu = g.time[u];
if (g.goalStamp[u] === gen && cu + g.goal[u] < best) {
best = cu + g.goal[u];
bestNode = u;
}
const at = t0 + tu;
const dk = dayType(at) * 24 + hourOf(at);
for (let q = g.outStart[u]; q < g.outStart[u + 1]; q++) {
const arc = g.outArc[q];
const e = arc >> 1;
const v = arc & 1 ? g.ea[e] : g.eb[e];
if (g.done[v] === gen) continue;
const secs = g.len[e] / ((g.kmh[e] * tab.ratio[tab.edgeCell[e] * 72 + dk]) / 3.6);
const tl = g.tollTL[e] + (arc & 1 ? g.fareBA[e] : g.fareAB[e]);
const cv = cu + secs + tl * TL_SECONDS;
if (g.stamp[v] !== gen || cv < g.cost[v]) {
g.stamp[v] = gen;
g.cost[v] = cv;
g.time[v] = tu + secs;
g.prev[v] = arc;
push(cv + est(v), v);
}
}
}
if (bestNode < 0) return null;
const arcs = [];
for (let i = bestNode, guard = 0; g.prev[i] >= 0 && guard < g.n; guard++) {
const arc = g.prev[i];
arcs.push(arc);
i = arc & 1 ? g.eb[arc >> 1] : g.ea[arc >> 1];
}
arcs.reverse();
const first = arcs.length ? (arcs[0] & 1 ? g.eb[arcs[0] >> 1] : g.ea[arcs[0] >> 1]) : bestNode;
const startD = from.find((f) => f.i === first).d;
const endD = to.find((f) => f.i === bestNode).d;
return describe(g, tab, a, b, t0, first, bestNode, arcs, startD, endD);
}
function describe(g, tab, a, b, t0, first, last, arcs, startD, endD) {
const steps = [[startD * ACCESS_DETOUR, g.time[first]]];
const path = [[a.lat, a.lng], [g.y[first] / M_LAT, g.x[first] / M_LNG]];
const pieces = [];
const crossings = [];
let piece = null;
let gap = 0;
let left = false;
for (const arc of arcs) {
const e = arc >> 1;
const back = arc & 1;
const u = back ? g.eb[e] : g.ea[e];
const v = back ? g.ea[e] : g.eb[e];
steps.push([g.len[e], g.time[v] - g.time[u]]);
const pts = [];
for (let q = g.shapeStart[e]; q < g.shapeStart[e + 1]; q++) pts.push([g.sy[q] / M_LAT, g.sx[q] / M_LNG]);
if (back) pts.reverse();
path.push(...pts, [g.y[v] / M_LAT, g.x[v] / M_LNG]);
const crossing = (g.flags[e] >> 2) & 7;
if (crossing && crossings.at(-1) !== crossing) crossings.push(crossing);
const fare = back ? g.fareBA[e] : g.fareAB[e];
if (fare) pieces.push({ sgs: fare });
const road = TOLL_ROADS[g.road[e] - 1];
if (road) {
const here = [g.y[u] / M_LAT, g.x[u] / M_LNG];
const there = [g.y[v] / M_LAT, g.x[v] / M_LNG];
if (piece && piece.road === road && (road === 'bridge' || road === 'tunnel' ? piece.crossing === crossing : gap < GAP_M && !left)) {
piece.metres += g.len[e];
piece.to = there;
} else {
piece = { road, crossing, metres: g.len[e], from: here, to: there, at: t0 + g.time[u] };
pieces.push(piece);
}
if (crossing) piece.crossing = crossing;
gap = 0;
left = false;
} else {
gap += g.len[e];
if (g.cls[e] > 1) left = true;
}
}
path.push([b.lat, b.lng]);
const endSeconds = accessSeconds(tab, b, endD, t0 + g.time[last]);
steps.push([endD * ACCESS_DETOUR, endSeconds]);
const seconds = g.time[last] + endSeconds;
const metres = steps.reduce((s, [m]) => s + m, 0);
return { seconds, metres, steps, path, pieces, crossings };
}
