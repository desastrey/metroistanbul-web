import { smoothSegs } from '../model/path.js';
import { CHANGE_TIME } from '../sim/config.js';
import { readZones } from '../sim/tripPairs.js';
import { AS_PRELOADED, given } from './early.js';
export async function loadNetwork(url = 'data/lines.json') {
return buildNetwork(await loadLinesData(url));
}
export async function loadLinesData(url = 'data/lines.json') {
const early = await given(url);
if (early) return early;
const res = await fetch(url, AS_PRELOADED);
if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
return res.json();
}
export async function loadDemand(url = 'data/demand.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
}
export async function loadRidership(url = 'data/ridership.json', zonesUrl = 'data/trips.bin') {
const get = async (from, read) => {
try {
const res = await fetch(from, AS_PRELOADED);
return res.ok ? await read(res) : null;
} catch {
return null;
}
};
const [numbers, zones] = await Promise.all([get(url, (res) => res.json()), get(zonesUrl, async (res) => readZones(await res.arrayBuffer()))]);
return numbers && { ...numbers, zones };
}
export async function loadCoastline(url = 'data/coastline.json', lakesUrl = 'data/lakes.json') {
const get = async (u) => {
const early = await given(u);
if (early) return early;
try {
const res = await fetch(u, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
};
const [coast, lakes] = await Promise.all([get(url), get(lakesUrl)]);
if (!coast) return null;
if (lakes?.rings) coast.rings = coast.rings.concat(lakes.rings);
return coast;
}
export async function loadConstruction(url = 'data/construction.json') {
try {
const res = await fetch(url, AS_PRELOADED);
if (!res.ok) return [];
return (await res.json()).projects ?? [];
} catch {
return [];
}
}
export async function loadLandmarks(url = 'data/landmarks.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? ((await res.json()).landmarks ?? []) : [];
} catch {
return [];
}
}
export async function loadPlaces(url = 'data/places.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
}
export async function loadTraffic(url = 'data/traffic.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
}
export async function loadMeetSpots(url = 'data/meetspots.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
}
export async function loadDepots(url = 'data/depots.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
}
export async function loadBuses(url = 'data/buses.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
}
export async function loadTracks(url = 'data/tracks.json') {
const early = await given(url);
if (early) return early.lines ?? null;
try {
const res = await fetch(url, AS_PRELOADED);
if (!res.ok) return null;
return (await res.json()).lines ?? null;
} catch {
return null;
}
}
function polylineMeters(pts) {
const rad = Math.PI / 180;
let sum = 0;
for (let i = 1; i < pts.length; i++) {
const [lng1, lat1] = pts[i - 1];
const [lng2, lat2] = pts[i];
const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
sum += 2 * 6371000 * Math.asin(Math.sqrt(h));
}
return sum;
}
export function attachTracks(network, tracks, project = null) {
if (!tracks) return;
const shared = new Map();
for (const line of network.lines) {
const segs = tracks[line.code];
const expected = line.stationIds.length - 1 + (line.loop ? 1 : 0);
if (!segs || segs.length !== expected) continue;
line.trackMeters = segs.map(polylineMeters);
if (!project) continue;
line.rawTrack = segs.map((seg) => seg.map(([lng, lat]) => project(lng, lat)));
if (line.type === 'ferry') {
line.track = line.rawTrack;
continue;
}
const ids = line.stationIds;
line.track = smoothSegs(line.rawTrack, line.loop).map((seg, i) => {
const [a, b] = [ids[i], ids[(i + 1) % ids.length]];
const key = `${a < b ? `${a}|${b}` : `${b}|${a}`}|${line.rawTrack[i].length}`;
if (!shared.has(key)) shared.set(key, a < b ? seg : [...seg].reverse());
const pts = shared.get(key);
return a < b ? pts : [...pts].reverse();
});
}
}
export function changeSeconds(st, a, b, fallback = CHANGE_TIME) {
for (const { between: [x, y], seconds } of st.changes ?? []) {
if ((x.includes(a) && y.includes(b)) || (y.includes(a) && x.includes(b))) return seconds;
}
return fallback;
}
function timetableGap(tt) {
const gaps = [];
for (const dir of ['0', '1']) {
const times = (tt[dir]?.weekday ?? []).map((s) => s.split(':').reduce((h, m) => h * 60 + Number(m), 0) * 60);
for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
}
if (!gaps.length) return null;
gaps.sort((a, b) => a - b);
return gaps[gaps.length >> 1];
}
export function buildNetwork(data) {
const stations = new Map();
const lines = data.lines.map((line) => {
const stationIds = line.stations.map((s) => {
let st = stations.get(s.id);
if (!st) {
st = { id: s.id, name: s.name, lat: s.lat, lng: s.lng, lines: [], transfers: new Set() };
stations.set(s.id, st);
}
if (!st.lines.includes(line.code)) st.lines.push(line.code);
for (const t of s.transfers ?? []) st.transfers.add(t);
return s.id;
});
return {
code: line.code,
label: line.label,
whatIf: Boolean(line.whatIf),
name: line.name,
type: line.type,
vehicle: line.vehicle,
color: line.color,
stationIds,
loop: Boolean(line.loop),
services: line.services,
headway: line.timetable && !line.timetableFrom ? timetableGap(line.timetable) ?? line.headway : line.headway,
timetable: line.timetable,
timetableFrom: line.timetableFrom,
hours: line.hours,
days: line.days,
dwellTime: line.dwellTime,
speedKmh: line.speedKmh,
tripMinutes: line.tripMinutes,
tripBetween: line.tripBetween,
speedFrom: line.speedFrom,
capacity: line.capacity,
freeUntil: line.freeUntil,
demandWeight: line.demandWeight,
opened: line.opened,
stepFree: line.stepFree !== false,
stepFreeNote: line.stepFreeNote,
};
});
for (const st of stations.values()) {
for (const code of st.lines) st.transfers.delete(code);
st.isTransfer = st.lines.length > 1 || st.transfers.size > 0;
}
for (const c of data.changeTimes ?? []) {
const st = stations.get(c.station);
if (st) (st.changes ??= []).push({ between: c.between, seconds: c.seconds });
}
const walks = (data.walkingTransfers ?? []).filter((w) => w.between.every((id) => stations.has(id)));
for (const w of walks) {
const [a, b] = w.between.map((id) => stations.get(id));
a.isTransfer = b.isTransfer = true;
}
const buses = (data.busLinks ?? [])
.map((l) => ({ ...l, stops: l.stops.filter(([id]) => stations.has(id)) }))
.filter((l) => l.stops.length >= 2);
return { lines, stations, walks, buses };
}
