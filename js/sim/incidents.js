import { activeTrips, cancelledAt, currentHeadway, DAY, forEachTrip, nominalAt, realTime, startsOn, tripKey } from './scheduler.js';
import { INCIDENTS } from './config.js';
function rng(seed) {
let a = seed >>> 0;
return () => {
a = (a + 0x6d2b79f5) >>> 0;
let x = Math.imul(a ^ (a >>> 15), 1 | a);
x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
}
const pick = (r, list, weight = () => 1) => {
const total = list.reduce((sum, x) => sum + weight(x), 0);
let u = r() * total;
for (const x of list) {
u -= weight(x);
if (u <= 0) return x;
}
return list.at(-1);
};
export function createIncidents(services, { random = true, fleet = null } = {}) {
const byDirKey = new Map();
for (const s of services) {
if (!byDirKey.has(s.dirKey)) byDirKey.set(s.dirKey, []);
byDirKey.get(s.dirKey).push(s);
}
const lines = [...new Set(services.map((s) => s.line))].sort((a, b) => (a.code < b.code ? -1 : 1));
let randomOn = random;
const days = new Map();
const manual = [];
const slow = [];
let nextId = 1;
function placeOf(svc, e) {
const { stops, duration } = svc.profile;
if (e < 0 || e >= duration) return null;
let a = 0;
while (a < stops.length - 1 && stops[a + 1].arrive <= e) a++;
return { a, moving: e >= stops[a].depart && a < stops.length - 1 };
}
const real = (svc, k, e) => realTime(svc.delays?.get(k), e);
function effects(inc) {
const { svc: s0, k: k0, start: st0, e0, t0, t1 } = inc;
const D = t1 - t0;
const { a, moving } = placeOf(s0, e0);
const stops0 = s0.profile.stops;
const out = [{ svc: s0, k: k0, from: e0, delay: D, known: t0, broken: true, incident: inc }];
const P = stops0[a].station.id;
const slot0 = moving ? 0 : 1;
const due0 = st0 + real(s0, k0, stops0[a].depart);
const rate = (byDirKey.get(s0.dirKey) ?? []).reduce((sum, svc) => sum + 1 / (currentHeadway(svc, t1) ?? Infinity), 0);
const half = rate > 0 ? 0.5 / rate : INCIDENTS.gapMax;
const gap = s0.dispatch?.gap ?? Math.min(half, INCIDENTS.gapMax, Math.max(INCIDENTS.gapMin, half));
const followers = [];
for (const svc of byDirKey.get(s0.dirKey) ?? []) {
const b = svc.stopIndex.get(P);
if (b === undefined || b === svc.profile.stops.length - 1) continue;
const dep = svc.profile.stops[b].depart;
forEachTrip(svc, due0 - dep - (svc.maxDelay ?? 0), t1 + INCIDENTS.queueWindow - dep, (k, start) => {
if (svc === s0 && k === k0) return;
const due = start + real(svc, k, dep);
if (due > due0) followers.push({ svc, k, start, b, due });
});
}
followers.sort((x, y) => x.due - y.due);
let release = due0 + D;
let j = 0;
for (const f of followers) {
const delay = release + gap - f.due;
if (delay <= 0 || j >= INCIDENTS.maxQueue) break;
j++;
const stops = f.svc.profile.stops;
let first = 0;
while (first < stops.length && f.start + real(f.svc, f.k, stops[first].depart) < t0) first++;
let shift;
if (first > f.b) {
shift = { from: nominalAt(f.svc.delays?.get(f.k) ?? null, t0 - f.start).e };
} else {
const want = f.b - (j - 1) - slot0;
if (want < 0 && f.start + real(f.svc, f.k, 0) >= t0) shift = { from: 0, depot: true };
else shift = { from: stops[Math.max(want, first)].depart };
}
out.push({ svc: f.svc, k: f.k, known: t0, incident: inc, ...shift, delay, until: f.start + real(f.svc, f.k, shift.from) + delay });
release = f.due + delay;
}
inc.queue = j;
inc.clearsAt = release;
return out;
}
function slowEffects(inc) {
const out = [];
const ids = inc.line.stationIds;
const [lo, hi] = [ids.indexOf(inc.a), ids.indexOf(inc.b)].sort((x, y) => x - y);
inc.clearsAt = inc.t1;
for (const svcs of byDirKey.values()) {
if (svcs[0].line !== inc.line) continue;
const ref = svcs.reduce((x, y) => (y.profile.stops.length > x.profile.stops.length ? y : x));
const rate = svcs.reduce((sum, svc) => sum + 1 / (currentHeadway(svc, inc.t0) ?? Infinity), 0);
const gap = Math.min(INCIDENTS.gapMin, rate > 0 ? 0.5 / rate : INCIDENTS.gapMin);
const runs = [];
for (const svc of svcs) {
const { stops, duration } = svc.profile;
const inside = [];
stops.forEach((s, i) => {
const n = ids.indexOf(s.station.id);
if (i < stops.length - 1 && n >= lo && n <= hi) inside.push(i);
});
const end = ids.indexOf(stops[inside.at(-1)]?.station.id);
if (inside.length > 1 && (end === lo || end === hi)) inside.pop();
if (!inside.length) continue;
const common = stops.findIndex((s) => ref.stopIndex.has(s.station.id));
const offset = common < 0 ? 0 : stops[common].depart - ref.profile.stops[ref.stopIndex.get(stops[common].station.id)].depart;
forEachTrip(svc, inc.t0 - duration - (svc.maxDelay ?? 0), inc.t1 + INCIDENTS.queueWindow, (k, start) => runs.push({ svc, k, start, inside, order: start + offset + real(svc, k, 0) }));
}
runs.sort((x, y) => x.order - y.order);
const left = new Map();
for (const { svc, k, start, inside } of runs) {
const { stops } = svc.profile;
const each = inc.delay / inside.length;
let behind = 0;
for (let i = inside[0]; i < stops.length - 1; i++) {
const due = start + real(svc, k, stops[i].depart) + behind;
if (due < inc.t0) continue;
const want = due < inc.t1 && inside.includes(i) ? each : 0;
const before = left.get(stops[i].station.id);
const hold = Math.max(want, before === undefined ? 0 : before + gap - due);
left.set(stops[i].station.id, due + hold);
if (hold < 1) continue;
behind += hold;
out.push({ svc, k, from: stops[i].depart, delay: hold, known: inc.t0, slow: true, incident: inc });
}
if (behind) inc.clearsAt = Math.max(inc.clearsAt, start + real(svc, k, stops.at(-1).arrive) + behind);
else if (start > inc.t1) break;
}
}
return out;
}
function describe(inc) {
const { a, moving } = placeOf(inc.svc, inc.e0);
const stops = inc.svc.profile.stops;
inc.at = stops[a].station;
inc.next = moving ? stops[a + 1].station : null;
}
function make({ svc, k, start, e0, t0, duration, kind, isRandom }) {
const inc = { id: nextId++, line: svc.line, t0, t1: t0 + duration, kind, random: isRandom };
if (isRandom) inc.drawn = { svc, k, start, e0 };
stop(inc, { svc, k, start, e0 });
return inc;
}
function stop(inc, { svc, k, start, e0 }) {
Object.assign(inc, { svc, k, start, e0, tripId: `${svc.id}-${k}` });
describe(inc);
}
function settle(inc) {
const { svc, k, start, e0 } = inc.drawn;
if (!svc.delays?.has(k) && !svc.dropped?.has(k) && !(svc.cancel && cancelledAt(svc, start))) {
stop(inc, inc.drawn);
return true;
}
const free = (tr) => !tr.held && placeOf(tr.service, tr.elapsed)?.moving;
const on = activeTrips(services.filter((s) => s.line === inc.line), inc.t0).filter(free);
if (!on.length) return false;
const tr = on.find((x) => x.service === svc && x.k === k) ?? on[Math.floor(((e0 % 60) / 60) * on.length)];
stop(inc, { svc: tr.service, k: tr.k, start: tr.start, e0: tr.elapsed });
return true;
}
function generate(d) {
const r = rng(0x9e3779b1 ^ Math.imul(d + 1013, 2654435761));
const out = [];
const n = INCIDENTS.perDay[0] + Math.floor(r() * (INCIDENTS.perDay[1] - INCIDENTS.perDay[0] + 1));
for (let tries = 0; out.length < n && tries < n * 6; tries++) {
const line = pick(r, lines, (l) => l.stationIds.length * (INCIDENTS.lineWeight[l.type] ?? 1));
const t0 = Math.round(d * DAY + (INCIDENTS.hours[0] + r() * (INCIDENTS.hours[1] - INCIDENTS.hours[0])) * 3600);
const kind = pick(r, INCIDENTS.kinds, (k) => k.weight);
const duration = Math.round((kind.minutes[0] + r() ** 1.6 * (kind.minutes[1] - kind.minutes[0])) * 60);
if (out.some((o) => o.line === line && t0 < o.t1 + 3600 && o.t0 < t0 + duration + 3600)) continue;
const svcs = services.filter((s) => s.line === line);
const running = activeTrips(svcs, t0).filter((tr) => !tr.shifts?.some((s) => !s.boarding) && placeOf(tr.service, tr.elapsed)?.moving);
if (!running.length) continue;
const tr = running[Math.floor(r() * running.length)];
out.push(make({ svc: tr.service, k: tr.k, start: tr.start, e0: tr.elapsed, t0, duration, kind: kind.id, isRandom: true }));
}
return out;
}
const drawn = () => (randomOn ? [...days.values()].flat() : []);
const all = () => [...drawn().filter((i) => !i.void), ...manual];
const everything = () => [...all(), ...slow];
function write({ svc, k, ...shift }) {
svc.delays ??= new Map();
const list = svc.delays.get(k) ?? [];
list.push(shift);
list.sort((x, y) => x.from - y.from);
svc.delays.set(k, list);
svc.maxDelay = Math.max(svc.maxDelay, (svc.boarding ? 45 : 0) + list.reduce((sum, x) => sum + x.delay, 0));
}
function onTheWay(shifts, start) {
let late = 0;
return shifts.map((s) => {
const delay = s.until === undefined ? s.delay : Math.max(0, s.until - (start + s.from + late));
late += delay;
return delay;
});
}
const sum = (list) => list.reduce((a, b) => a + b, 0);
const waitsFirst = (s) => s.depot && !s.carried;
function delaysOf(svc, k) {
const own = svc.delays?.get(k)?.filter((s) => !s.carried);
if (!own?.length) return null;
const way = own.filter((s) => !s.depot);
return {
hold: Math.max(-Infinity, ...own.filter(waitsFirst).map((s) => s.until)),
end: (start) => start + svc.profile.duration + sum(onTheWay(way, start)),
};
}
function carryOver(inc, shifts, t) {
const hits = shifts.map(({ svc, k }) => ({ svc, k, start: startOf(svc, k) }));
for (const { svc, k, plan, start, dropped } of fleet.replan(hits, delaysOf, t)) {
const list = svc.delays?.get(k) ?? [];
if (dropped !== Boolean(svc.dropped?.has(k))) {
if (dropped) {
(svc.dropped ??= new Map()).set(k, t);
inc.dropped = (inc.dropped ?? 0) + 1;
if (list.some((s) => s.incident === inc)) inc.queue--;
} else svc.dropped.delete(k);
}
if (dropped) continue;
const old = list.filter((s) => s.carried);
const holds = list.filter(waitsFirst);
let late = start - plan - sum(holds.map((s) => s.delay));
if (Math.abs(late - sum(old.map((s) => s.delay))) < 0.5) continue;
const way = list.filter((s) => !s.depot);
onTheWay(way, start).forEach((delay, i) => (way[i].delay = delay));
const carried = [];
for (const s of old) {
const delay = Math.min(late, s.delay);
if (delay > 0) carried.push({ ...s, delay });
late -= Math.max(0, delay);
}
if (late >= 0.5) carried.push({ from: 0, delay: late, known: t, depot: true, carried: true, incident: inc });
const all = [...holds, ...carried, ...way];
svc.delays ??= new Map();
if (all.length) svc.delays.set(k, all);
else svc.delays.delete(k);
svc.maxDelay = Math.max(svc.maxDelay, (svc.boarding ? 45 : 0) + sum(all.map((s) => s.delay)));
}
}
function apply() {
for (const s of services) {
s.delays = null;
s.dropped = null;
s.maxDelay = s.boarding?.size ? 45 : 0;
}
fleet?.forget();
for (const inc of [...drawn(), ...manual, ...slow].sort((a, b) => a.t0 - b.t0 || a.id - b.id)) {
if (inc.drawn && (inc.void = !settle(inc))) continue;
inc.dropped = 0;
const shifts = inc.kind === 'slow' ? slowEffects(inc) : effects(inc);
shifts.forEach(write);
if (fleet && shifts.length) carryOver(inc, shifts, inc.t0);
}
fleet?.changed();
}
function startOf(svc, k) {
const day = Math.floor(k / tripKey(1, 0));
const start = startsOn(svc, day)[k - tripKey(day, 0)];
return start === undefined ? undefined : day * DAY + start;
}
function ensure(t) {
if (!randomOn) return;
const d = Math.floor(t / DAY);
let changed = false;
for (const x of [d - 1, d, d + 1]) {
if (!days.has(x)) {
days.set(x, generate(x));
changed = true;
}
}
for (const x of days.keys()) {
if (x < d - 2 || x > d + 2) {
days.delete(x);
changed = true;
}
}
if (changed) apply();
}
return {
ensure,
again: apply,
newDays() {
days.clear();
for (let i = manual.length - 1; i >= 0; i--) if (startOf(manual[i].svc, manual[i].k) !== manual[i].start) manual.splice(i, 1);
apply();
},
activeAt: (t) => all().filter((i) => i.t0 <= t && t < i.t1).sort((a, b) => a.t1 - b.t1),
affectingAt: (t) => everything().filter((i) => i.t0 <= t && t < Math.max(i.t1, i.clearsAt ?? i.t1)),
startedIn: (a, b) => all().filter((i) => i.t0 > a && i.t0 <= b),
byId: (id) => everything().find((i) => i.id === id) ?? null,
ofTrip: (tripId, t) => all().find((i) => i.tripId === tripId && i.t0 <= t && t < i.t1) ?? null,
breakDown(train, t, duration, kind = 'vehicle') {
if (train.held) return null;
const inc = make({ svc: train.service, k: train.k, start: train.start, e0: train.elapsed, t0: t, duration, kind, isRandom: false });
manual.push(inc);
apply();
return inc;
},
slowDown({ line, a, b, delay, t0, t1, listed = false }) {
const [x, y] = [a, b].map((id) => line.stationIds.indexOf(id));
if (x < 0 || y < 0 || !(delay > 0)) return null;
const stationOf = (id) => services.find((s) => s.line === line && s.stopIndex.has(id))?.profile.stops.find((s) => s.station.id === id)?.station;
const inc = { id: nextId++, kind: 'slow', line, a, b, at: stationOf(a), next: a === b ? null : stationOf(b), delay, t0, t1, listed };
if (!inc.at || (a !== b && !inc.next)) return null;
for (const s of slow.filter((s) => s.line === line)) slow.splice(slow.indexOf(s), 1);
slow.push(inc);
apply();
return inc;
},
resolve(inc, t) {
inc.t1 = Math.max(inc.t0 + 1, t);
apply();
},
setRandom(on) {
if (on === randomOn) return;
randomOn = on;
days.clear();
apply();
},
get randomOn() {
return randomOn;
},
};
}
