import { t as tr } from '../ui/i18n.js';
import { expose } from '../share.js';
export function createTimeMap(hub) {
Object.assign(hub, {
updateTimeMap,
});
expose(hub, {
get timeMapOn() { return timeMapOn; }, set timeMapOn(v) { timeMapOn = v; },
get timeOrigin() { return timeOrigin; },
});
const {
baseGeometry, geometry, map, morphTo, network, segIds,
} = hub;
const TIME_RINGS = [15, 30, 45, 60, 90];
const UNREACHED_S = 125 * 60;
let timeMapOn = false;
let timeOrigin = null;
function timeGeometry(originId, times) {
const g = geometry.geo;
const o = g.pos.get(originId);
const ds = [];
const ts = [];
for (const [id, p] of g.pos) {
if (id === originId || !times.has(id)) continue;
ds.push(Math.hypot(p.x - o.x, p.y - o.y));
ts.push(times.get(id));
}
const median = (a) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)] ?? 1;
const k = median(ds) / Math.max(60, median(ts));
const timeOf = (id) => (id === originId ? 0 : (times.get(id) ?? UNREACHED_S));
const warp = (px, py, sec) => {
const dx = px - o.x;
const dy = py - o.y;
const d = Math.hypot(dx, dy);
if (d < 1e-6) return [o.x, o.y];
return [o.x + (dx / d) * k * sec, o.y + (dy / d) * k * sec];
};
const pos = new Map();
for (const [id, p] of g.pos) {
const [x, y] = warp(p.x, p.y, timeOf(id));
pos.set(id, { x, y });
}
const track = new Map(
network.lines.map((l) => {
const ids = segIds(l);
return [
l,
ids.slice(1).map((b, i) => {
const a = ids[i];
const pts = g.track.get(l)?.[i] ?? [[g.pos.get(a).x, g.pos.get(a).y], [g.pos.get(b).x, g.pos.get(b).y]];
const ta = timeOf(a);
const tb = timeOf(b);
const cum = [0];
for (let q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]));
const total = cum.at(-1) || 1;
return pts.map(([px, py], q) => warp(px, py, ta + (tb - ta) * (cum[q] / total)));
}),
];
}),
);
return { pos, track, rings: TIME_RINGS.map((m) => ({ r: k * m * 60, label: tr('{n} min', { n: m }) })), center: o };
}
function updateTimeMap({ force = false } = {}) {
const v = hub.panel?.view();
const want = timeMapOn && v?.kind === 'reach' ? v.station.id : null;
if (want === timeOrigin && !force) return;
timeOrigin = want;
if (want) {
const g = timeGeometry(want, hub.reachTimes(want));
morphTo(g, 'time');
map.showRings(g.center, g.rings);
} else if (hub.shape === 'time') {
morphTo(baseGeometry(), hub.schematicOn ? 'schematic' : 'geo');
map.showRings(null);
}
}
}
