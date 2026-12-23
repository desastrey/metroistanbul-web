import { TRIP_PAIRS } from './config.js';
import { sideOf } from './crossings.js';
const PIECE = /[PW]\d+$/;
const FERRIES = 'ferry';
export function readZones(buffer) {
const bytes = new Uint8Array(buffer);
if (bytes.length < 16 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'TP01') return null;
const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const n = dv.getUint32(4, true);
if (bytes.length !== 16 + 12 * n + (n * (n + 1)) / 2) return null;
const column = (c) => Float64Array.from({ length: n }, (_, z) => dv.getFloat32(16 + 12 * z + 4 * c, true));
return { n, lat: column(0), lng: column(1), spread: column(2), most: dv.getFloat32(8, true), span: dv.getFloat32(12, true), pairs: bytes.slice(16 + 12 * n) };
}
const matrices = new WeakMap();
function matrixOf(zones) {
let trips = matrices.get(zones);
if (!trips) {
const { n, most, span, pairs } = zones;
const value = Float32Array.from({ length: 256 }, (_, v) => (v ? most * Math.exp(((v - 1) / 254 - 1) * span) : 0));
trips = new Float32Array(n * n);
let k = 0;
for (let a = 0; a < n; a++) for (let b = a; b < n; b++) trips[a * n + b] = trips[b * n + a] = value[pairs[k++]];
matrices.set(zones, trips);
}
return trips;
}
const eastOf = (lng) => lng * Math.cos((41.03 * Math.PI) / 180) * 111.32;
const northOf = (lat) => lat * 110.57;
const length = (x, y) => Math.sqrt(x * x + y * y);
function catchments(zones, east, north, sides) {
const { near, none, reach } = TRIP_PAIRS.walk;
const out = Array.from(east, () => ({ zone: [], share: [] }));
for (let z = 0; z < zones.n; z++) {
const side = sideOf(zones.lat[z], zones.lng[z]);
const x = eastOf(zones.lng[z]);
const y = northOf(zones.lat[z]);
const found = [];
let sum = none;
for (let i = 0; i < east.length; i++) {
if (sides[i] !== side) continue;
const d = length(east[i] - x, north[i] - y);
if (d >= reach) continue;
const w = Math.exp(-length(d, zones.spread[z]) / near);
found.push(i, w);
sum += w;
}
for (let k = 0; k < found.length; k += 2) {
out[found[k]].zone.push(z);
out[found[k]].share.push(found[k + 1] / sum);
}
}
return out;
}
export function createTripPairs({ zones, network, stationIds, router, ridership }) {
if (!zones || !ridership?.gates) return null;
const n = stationIds.length;
const stations = stationIds.map((id) => network.stations.get(id));
const sides = stations.map((s) => sideOf(s.lat, s.lng));
const east = Float64Array.from(stations, (s) => eastOf(s.lng));
const north = Float64Array.from(stations, (s) => northOf(s.lat));
const trips = matrixOf(zones);
const near = catchments(zones, east, north, sides);
const names = Object.keys(ridership.gates);
const byCode = new Map(names.flatMap((name) => name.split('+').map((code) => [code, name])));
const number = new Map();
const groupOf = new Map();
for (const line of network.lines) {
const own = line.code.replace(PIECE, '');
const name = line.type === 'ferry' ? FERRIES : (byCode.get(own) ?? own);
if (!number.has(name)) number.set(name, number.size);
groupOf.set(line.code, number.get(name));
}
const gateCount = number.size * n;
const factor = new Float64Array(gateCount).fill(1);
const counted = new Float64Array(gateCount);
const gateNames = [];
for (const [name, g] of number) {
stationIds.forEach((id, i) => {
gateNames.push([name, id]);
const [entries, f] = ridership.gates[name]?.[id] ?? [];
counted[g * n + i] = entries ?? 0;
factor[g * n + i] = f ?? 1;
});
}
const { bus, change, strait, evenly } = TRIP_PAIRS;
function byRail(i, j, seconds, changes) {
const across = sides[i] !== sides[j];
const road = bus.start + (length(east[i] - east[j], north[i] - north[j]) / bus.kmh) * 3600 + (across ? bus.strait : 0);
return ((across ? strait : 1) * change ** changes) / (1 + Math.exp((seconds + changes * bus.change - road) / bus.spread));
}
const users = new Float64Array(zones.n);
for (const { zone, share } of near) zone.forEach((z, k) => (users[z] += share[k]));
let all = 0;
for (let a = 0; a < zones.n; a++) if (users[a]) for (let b = 0; b < zones.n; b++) all += users[a] * users[b] * trips[a * zones.n + b];
const anywhere = (evenly * all) / (n * n);
const rows = new Array(n);
function row(i) {
if (rows[i]) return rows[i];
const to = new Float64Array(zones.n);
near[i].zone.forEach((z, k) => {
const share = near[i].share[k];
for (let b = 0, at = z * zones.n; b < zones.n; b++) to[b] += share * trips[at + b];
});
const weight = new Float32Array(n);
const rail = new Float32Array(n);
let total = 0;
router.fan(stationIds[i], groupOf, (j, seconds, changes, gates, count) => {
const { zone, share } = near[j];
let w = anywhere;
for (let k = 0; k < zone.length; k++) w += share[k] * to[zone[k]];
rail[j] = byRail(i, j, seconds, changes);
w *= rail[j] * (ridership.level ?? 1);
for (let k = 0; k < count; k++) w *= factor[gates[k]];
weight[j] = w;
total += w;
});
return (rows[i] = { weight, rail, total });
}
return {
from: (i) => row(i).weight,
total: (i) => row(i).total,
stays(i, j, now) {
if (!now) return 0;
const usual = row(i).rail[j];
return usual > 0 ? Math.min(1, byRail(i, j, now.seconds, now.changes) / usual) : 0;
},
groupOf,
gateCount,
counted,
gateNames,
};
}
