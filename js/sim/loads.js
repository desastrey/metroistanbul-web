export const SLOT = 300;
const SLOTS = 288;
const SETTLE = 15 * 60;
const ringOf = (s) => ((s % SLOTS) + SLOTS) % SLOTS;
export function createLoadRecorder(network) {
const byLine = new Map();
for (const line of network.lines) {
const n = line.stationIds.length;
const segs = line.loop ? n : n - 1;
if (segs < 1) continue;
byLine.set(line.code, { segs, width: segs * 2, index: new Map(line.stationIds.map((id, i) => [id, i])), vol: null, cap: null });
}
const stamp = new Float64Array(SLOTS).fill(NaN);
let started = null;
let since = Infinity;
const segsOf = new Map();
function segOf(svc, i) {
let segs = segsOf.get(svc);
if (!segs) {
const { index } = byLine.get(svc.line.code) ?? {};
const stops = svc.profile.stops;
segs = Array.from({ length: Math.max(0, stops.length - 1) }, () => [-1, 0]);
if (index) {
for (let k = 0; k < segs.length; k++) {
const a = index.get(stops[k].station.id);
const b = index.get(stops[k + 1].station.id);
if (a === undefined || b === undefined) continue;
segs[k] = [svc.line.loop ? a : Math.min(a, b), 1 + (stops[k].via?.length ?? 0)];
}
}
segsOf.set(svc, segs);
}
return segs[i] ?? [-1, 0];
}
function slot(s) {
const r = ringOf(s);
if (stamp[r] !== s) {
for (const l of byLine.values()) {
if (!l.vol) continue;
l.vol.fill(0, r * l.width, (r + 1) * l.width);
l.cap.fill(0, r * l.width, (r + 1) * l.width);
}
stamp[r] = s;
}
return r;
}
return {
record(svc, i, load, capacity, time) {
if (started === null) {
started = time;
since = time + SETTLE;
}
if (time < since) return;
const l = byLine.get(svc.line.code);
const [seg, count] = l ? segOf(svc, i) : [-1, 0];
if (seg < 0) return;
if (!l.vol) {
l.vol = new Float32Array(SLOTS * l.width);
l.cap = new Float32Array(SLOTS * l.width);
}
const base = slot(Math.floor(time / SLOT)) * l.width + (svc.dir === 1 ? 1 : 0);
for (let n = 0; n < count; n++) {
const k = base + ((seg + n) % l.segs) * 2;
l.vol[k] += load;
l.cap[k] += capacity;
}
},
sum(code, a, b, now) {
const l = byLine.get(code);
if (!l) return null;
const vol = new Float64Array(l.width);
const cap = new Float64Array(l.width);
const from = Math.max(a, since);
const to = Math.min(b, now);
const seconds = Math.max(0, to - from);
if (seconds > 0 && l.vol) {
for (let s = Math.floor(from / SLOT); s * SLOT < to; s++) {
const r = ringOf(s);
if (stamp[r] !== s) continue;
const base = r * l.width;
for (let k = 0; k < l.width; k++) {
vol[k] += l.vol[base + k];
cap[k] += l.cap[base + k];
}
}
}
return { segs: l.segs, vol, cap, seconds };
},
since: () => since,
reset() {
for (const l of byLine.values()) {
l.vol?.fill(0);
l.cap?.fill(0);
}
stamp.fill(NaN);
started = null;
since = Infinity;
},
};
}
