import { makePath, pointAlong } from '../model/path.js';
import { FLEET } from './config.js';
import { cancelledAt, DAY, scheduledStarts, startsOn, tripKey } from './scheduler.js';
export const lineCode = (code) => code.replace(/[PW]\d+$/, '');
const lowerBound = (list, x) => {
let lo = 0;
let hi = list.length;
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (list[mid] < x) lo = mid + 1;
else hi = mid;
}
return lo;
};
export function createFleet(services, depots = null, repairs = {}) {
const groups = [];
const placeOf = new Map();
for (const svc of services) {
let g = groups.find((x) => x.line === svc.line && x.name === svc.pattern);
if (!g) {
const n = groups.filter((x) => x.line === svc.line).length;
groups.push((g = { id: n ? `${svc.line.code}.${n + 1}` : svc.line.code, line: svc.line, name: svc.pattern, services: [], ways: new Map(), days: new Map(), plain: [], scheduled: [] }));
}
placeOf.set(svc, { g, s: g.services.length });
g.services.push(svc);
}
const turnOf = (g) => FLEET.turn[g.line.type] ?? FLEET.turn.metro;
const hopSeconds = ({ svc, i }) => svc.profile.stops[i + 1].arrive - svc.profile.stops[i].depart;
function hopsBetween(line, from, to) {
if (from === to) return [];
let best = null;
for (const svc of services) {
if (svc.line !== line) continue;
const last = svc.profile.stops.length - 1;
const b = svc.stopIndex.get(to);
let a = svc.stopIndex.get(from);
if (svc.loop && a === last) a = 0;
if (a === undefined || b === undefined || a >= b || (best && best.length <= b - a)) continue;
best = Array.from({ length: b - a }, (_, n) => ({ svc, i: a + n }));
}
return best;
}
function wayHome(g, id) {
if (g.ways.has(id)) return g.ways.get(id);
let best = null;
for (const way of depots?.ways[lineCode(g.line.code)] ?? []) {
const [goIn, goOut] = [hopsBetween(g.line, id, way.to), hopsBetween(g.line, way.to, id)];
if (!goIn || !goOut) continue;
const spur = way.metres / FLEET.spur;
const run = (hops) => ({ hops, seconds: spur + hops.reduce((sum, h) => sum + hopSeconds(h), 0) });
const found = { depot: way.depot, way, spur, in: run(goIn), out: run(goOut) };
if (!best || found.out.seconds < best.out.seconds) best = found;
}
g.ways.set(id, best);
return best;
}
function listsOf(g, d, departures = startsOn) {
const out = [];
g.services.forEach((svc, s) => {
for (const off of [-1, 0, 1]) {
const starts = departures(svc, d + off);
const lo = lowerBound(starts, FLEET.day - off * DAY);
const hi = lowerBound(starts, FLEET.day + DAY - off * DAY);
if (hi > lo) out.push({ s, off, starts, lo, hi });
}
});
return out;
}
const sameLists = (a, b) => a.length === b.length && a.every((x, i) => x.starts === b[i].starts && x.s === b[i].s && x.off === b[i].off);
function share(g, d, lists, { before = null, now = -Infinity, delays = null, trains = 0 } = {}) {
const turn = turnOf(g);
const trips = [];
const index = g.services.map(() => [null, null, null]);
const find = (x) => { const row = index[x.s][x.off + 1]; return (row && row[x.i - row.lo]) ?? null; };
for (const { s, off, starts, lo, hi } of lists) {
const svc = g.services[s];
const { stops, duration } = svc.profile;
const from = stops[0].station.id;
const to = stops.at(-1).station.id;
const row = (index[s][off + 1] = []);
row.lo = lo;
for (let i = lo; i < hi; i++) {
const plan = off * DAY + starts[i];
if (svc.cancel && cancelledAt(svc, d * DAY + plan)) continue;
const slow = delays?.(s, off, i) ?? null;
const trip = {
s, off, i, from, to, plan, due: slow ? Math.max(plan, slow.hold) : plan, start: 0, end: 0, leave: 0, length: duration,
unit: -1, out: false, home: false, dropped: false, prev: null, next: null, clear: 0, slot: 0,
};
if (before) {
trip.old = before.trip(s, off, i);
trip.slow = slow;
trip.gap = i + 1 < hi ? starts[i + 1] - starts[i] : Infinity;
trip.gone = trip.old && !trip.old.dropped && trip.old.start < now ? 1 : 0;
}
row[i - lo] = trip;
trips.push(trip);
}
}
trips.sort((a, b) => (b.gone ?? 0) - (a.gone ?? 0) || a.due - b.due || a.s - b.s);
const units = before ? before.units.map(() => []) : [];
const waiting = new Map();
const inside = new Map();
const at = (map, key) => map.get(key) ?? map.set(key, []).get(key);
const goIn = (trip, leave = Math.max(trip.end, now) + FLEET.ready) => {
const w = wayHome(g, trip.to);
trip.home = true;
trip.leave = leave;
if (w) at(inside, w.depot).push({ unit: trip.unit, ready: leave + w.in.seconds + turn + FLEET.rest });
};
const outside = (t) => {
let n = 0;
for (const own of units) if (own.length) n++;
for (const list of inside.values()) for (const v of list) if (v.ready <= t) n--;
return n;
};
const promised = new Set();
for (const { old, gone } of before ? trips : []) if (old?.out && !gone) promised.add(old.unit);
const fromDepot = (trip, w, fixed) => {
const back = w ? at(inside, w.depot) : [];
const old = trip.old?.out ? trip.old.unit : -1;
const by = fixed ? Infinity : trip.start - (w?.out.seconds ?? 0) - FLEET.ready;
let n = back.findIndex((v) => v.unit === old && v.ready <= by);
if (n < 0 && old >= 0 && (fixed || !units[old].length)) return old;
if (n < 0) n = back.findIndex((v) => v.ready <= by && !promised.has(v.unit));
return n >= 0 ? back.splice(n, 1)[0].unit : units.push([]) - 1;
};
const left = new Map();
for (const trip of trips) {
const { old, gone } = trip;
if (old?.dropped && old.plan < now) {
trip.dropped = true;
continue;
}
const w = wayHome(g, trip.from);
const list = at(waiting, trip.from);
let first = null;
let fixed = Boolean(gone);
if (gone) {
trip.start = old.start;
if (old.prev && !old.out) {
first = find(old.prev);
list.splice(list.indexOf(first), 1);
}
} else if (old?.out && !old.dropped && leaves(g, old) < now + FLEET.call) {
trip.start = Math.max(trip.due, old.start);
fixed = true;
} else {
while (w && list.length && trip.plan - list[0].end > FLEET.layover) {
const other = list[1] && list[1].end + turn <= trip.due;
if (!other && trip.plan - list[0].end < Math.max(FLEET.away, w.in.seconds + w.out.seconds + 2 * FLEET.ready + 2 * FLEET.rest)) break;
goIn(list.shift());
}
const ahead = left.get(trip.from);
const due = Math.max(trip.due, now, ahead ? ahead.start + Math.min(FLEET.gap, Math.max(0, trip.plan - ahead.plan) / 2) : 0);
const came = list.length ? list[0].end : Infinity;
let here = came + turn <= due;
trip.start = due;
if (!here && before && !old?.out) {
const ready = Math.max(due, came + turn * FLEET.hurry);
const spare = w && outside(due) < trains ? Math.max(due, now + FLEET.call + w.out.seconds + FLEET.ready) : Infinity;
here = ready <= spare || ready - due <= (spare > due ? FLEET.patience : 30);
trip.start = here ? ready : spare;
}
if (before && trip.start - trip.due > Math.max(FLEET.patience, trip.gap / 2)) {
trip.dropped = true;
continue;
}
if (here && list.length) first = list.shift();
else if (here) trip.start = due;
}
if (first) {
first.next = trip;
trip.prev = first;
trip.unit = first.unit;
} else {
trip.out = true;
trip.unit = fromDepot(trip, w, fixed);
promised.delete(trip.unit);
}
trip.end = trip.slow ? trip.slow.end(trip.start) : trip.start + trip.length;
units[trip.unit].push(trip);
left.set(trip.from, trip);
if (gone && old.home && old.leave < now && old.end <= now) goIn(trip, old.leave);
else {
const there = at(waiting, trip.to);
let n = there.length;
while (n && there[n - 1].end > trip.end) n--;
there.splice(n, 0, trip);
}
}
for (const list of waiting.values()) for (const trip of list) goIn(trip);
if (before) {
for (const trip of trips) for (const key of ['old', 'slow', 'gap', 'gone']) delete trip[key];
trips.sort((a, b) => a.due - b.due || a.s - b.s);
}
standing(trips);
const roster = {
g, d, lists, trips, units, cursor: new Int32Array(units.length), keys: [], needed: 0,
cancel: g.services.map((s) => s.cancel ?? null),
trip: (s, off, i) => find({ s, off, i }),
};
roster.needed = mostOut(roster);
return roster;
}
function standing(trips) {
const stations = new Map();
const waits = trips.filter((t) => t.next).sort((a, b) => a.end - b.end);
for (const trip of waits) {
const st = stations.get(trip.to) ?? stations.set(trip.to, { left: -Infinity, slots: [] }).get(trip.to);
trip.clear = Math.max(trip.end, st.left);
if (trip.clear > trip.end) {
let n = 0;
while (st.slots[n] > trip.end) n++;
st.slots[n] = trip.clear + 30;
trip.slot = n + 1;
}
st.left = Math.max(st.left, trip.next.start);
}
}
const leaves = (g, trip) => trip.start - (wayHome(g, trip.from)?.out.seconds ?? 0) - FLEET.ready;
const backIn = (g, trip) => trip.leave + (wayHome(g, trip.to)?.in.seconds ?? 0);
function outThrough(roster) {
if (roster.out) return roster.out;
const steps = [];
for (const trip of roster.trips) {
if (trip.dropped) continue;
if (trip.out) steps.push([leaves(roster.g, trip), 1]);
if (trip.home) steps.push([backIn(roster.g, trip), -1]);
}
steps.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
let n = 0;
roster.out = { times: steps.map((x) => x[0]), n: steps.map((x) => (n += x[1])) };
return roster.out;
}
const mostOut = (roster) => outThrough(roster).n.reduce((most, n) => Math.max(most, n), 0);
function rosterOf(g, d) {
const kept = g.days.get(d);
const lists = listsOf(g, d);
const cancel = g.services.some((s) => s.cancel);
if (kept && sameLists(kept.lists, lists) && kept.cancel.every((c, s) => c === (g.services[s].cancel ?? null))) return kept;
let plan = cancel ? null : g.plain.find((r) => sameLists(r.lists, lists));
if (!plan) {
plan = share(g, d, lists);
if (!cancel) g.plain.push(plan);
}
const roster = { ...plan, d, base: plan, cursor: new Int32Array(plan.units.length), keys: [] };
if (g.days.size > 12) for (const [x, r] of g.days) if (Math.abs(x - d) > 4 && r.trips === r.base.trips) g.days.delete(x);
g.days.set(d, roster);
return roster;
}
const trains = new Map();
const fleetOf = (code) => depots?.fleets.find((f) => f.lines.includes(lineCode(code))) ?? null;
const halfOf = (g) => (depots?.half?.includes(lineCode(g.line.code)) ? 0.5 : 1);
const needOf = (g) => (g.need ??= share(g, 1, listsOf(g, 1, scheduledStarts)).needed);
function trainsOf(g) {
if (trains.has(g)) return trains.get(g);
const fleet = fleetOf(g.line.code);
const same = fleet ? groups.filter((x) => fleet.lines.includes(lineCode(x.line.code))) : [g];
const needs = same.map((x) => needOf(x) * halfOf(x));
const total = needs.reduce((a, b) => a + b, 0);
let left = Math.max(0, fleet ? Math.floor(fleet.trains - total) : wayHome(g, g.services[0].profile.stops[0].station.id) ? Math.ceil(total / 10) : 0);
[...same.keys()].sort((a, b) => needs[b] - needs[a]).forEach((n, k, order) => {
const rest = order.slice(k).reduce((sum, m) => sum + needs[m], 0);
const own = rest ? Math.round((left * needs[n]) / rest) : 0;
trains.set(same[n], needOf(same[n]) + own);
left -= own;
});
return trains.get(g);
}
const dayOfTrip = (start) => Math.floor((start - FLEET.day) / DAY);
function replan(hits, delays, t) {
const days = new Map();
for (const { svc, start } of hits) {
const { g } = placeOf.get(svc);
(days.get(g) ?? days.set(g, new Set()).get(g)).add(dayOfTrip(start));
}
const out = [];
for (const [g, set] of days) {
for (const d of set) {
const before = rosterOf(g, d);
const { base, lists } = before;
const zero = d * DAY;
const roster = share(g, d, lists, {
before, now: t - zero, trains: Math.max(base.needed, trainsOf(g) - (repairs[lineCode(g.line.code)] ?? 0)),
delays: (s, off, i) => {
const x = delays(g.services[s], tripKey(d + off, i));
return x && { hold: x.hold - zero, end: (start) => x.end(start + zero) - zero };
},
});
g.days.set(d, { ...roster, base, needed: base.needed });
for (const x of roster.trips) {
if (x.dropped || x.start >= t - zero) out.push({ svc: g.services[x.s], k: tripKey(d + x.off, x.i), plan: x.plan + zero, start: x.start + zero, dropped: x.dropped });
}
}
}
return out;
}
function forget() {
for (const g of groups) g.days.clear();
}
function yardsOf(roster) {
if (roster.yards) return roster.yards;
const steps = new Map();
const add = (id, at, by) => {
const w = wayHome(roster.g, id);
if (w) (steps.get(w.depot) ?? steps.set(w.depot, []).get(w.depot)).push([at, by]);
};
for (const trip of roster.trips) {
if (trip.dropped) continue;
if (trip.out) add(trip.from, leaves(roster.g, trip), -1);
if (trip.home) add(trip.to, backIn(roster.g, trip), 1);
}
roster.yards = new Map();
for (const [depot, list] of steps) {
list.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
let n = 0;
const sums = list.map((x) => (n += x[1]));
roster.yards.set(depot, { times: list.map((x) => x[0]), n: sums, need: Math.max(0, -Math.min(0, ...sums)) });
}
return roster.yards;
}
const upTo = (steps, r) => {
const i = lowerBound(steps.times, r + 1e-6);
return i ? steps.n[i - 1] : 0;
};
const depotsOf = (g) => [...new Set((depots?.ways[lineCode(g.line.code)] ?? []).map((w) => w.depot))];
function stockAt(t) {
const d = Math.floor((t - FLEET.day) / DAY);
const r = t - d * DAY;
const out = new Map();
for (const g of groups) {
const ids = depotsOf(g).filter((id) => g.services.some((s) => [s.profile.stops[0], s.profile.stops.at(-1)].some((x) => wayHome(g, x.station.id)?.depot === id)));
if (!ids.length) continue;
const today = current(g, d);
const plan = yardsOf(today.base);
const need = ids.map((id) => plan.get(id)?.need ?? 0);
const spare = trainsOf(g) - need.reduce((a, b) => a + b, 0);
ids.forEach((id, i) => {
const start = Math.max(0, need[i] + (i === 0 ? spare : 0));
const yard = yardsOf(today).get(id);
const before = yardsOf(current(g, d - 1)).get(id);
const after = yardsOf(current(g, d + 1)).get(id);
const inside = start + (yard ? upTo(yard, r) : 0) - (before ? before.n.at(-1) - upTo(before, r + DAY) : 0) + (after ? upTo(after, r - DAY) : 0);
(out.get(id) ?? out.set(id, []).get(id)).push({ g, inside: Math.max(0, inside), trains: Math.max(start, inside) });
});
}
return out;
}
function movesFrom(depot, t, out, count) {
const list = [];
const d = Math.floor((t - FLEET.day) / DAY);
for (const g of groups) {
if (!depotsOf(g).includes(depot)) continue;
for (const x of [d - 1, d, d + 1]) {
const roster = current(g, x);
for (const trip of roster.trips) {
if (trip.dropped || !(out ? trip.out : trip.home)) continue;
if (wayHome(g, out ? trip.from : trip.to)?.depot !== depot) continue;
const at = x * DAY + (out ? leaves(g, trip) : backIn(g, trip));
if (at > t) list.push({ at, key: keyOf(roster, trip.unit), n: trip.unit + 1, line: g.line, trip: tripOut(roster, trip) });
}
}
}
return list.sort((a, b) => a.at - b.at).slice(0, count);
}
let shown = { project: null, geographic: () => false };
let paths = new Map();
const pathOf = (way) => paths.get(way) ?? paths.set(way, makePath(way.path.map(([lng, lat]) => shown.project(lng, lat)))).get(way);
function onRun(w, goingOut, seconds) {
const { hops } = goingOut ? w.out : w.in;
let r = seconds;
const spur = (f) => {
if (!shown.project || !shown.geographic()) return null;
const p = pointAlong(pathOf(w.way), goingOut ? f : 1 - f);
return { x: p.x, y: p.y, angle: goingOut ? p.angle : p.angle + 180, at: null, next: null, speed: FLEET.spur, fraction: 0 };
};
if (goingOut) {
if (r < w.spur) return spur(r / w.spur);
r -= w.spur;
}
for (const hop of hops) {
const seconds = hopSeconds(hop);
if (r < seconds) {
const [a, b] = [hop.svc.profile.stops[hop.i], hop.svc.profile.stops[hop.i + 1]];
const f = r / seconds;
const p = a.path ? pointAlong(a.path, f) : { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
return { x: p.x, y: p.y, angle: p.angle, at: a.station, next: b.station, speed: a.meters ? a.meters / seconds : undefined, fraction: f };
}
r -= seconds;
}
return goingOut ? null : spur(Math.min(1, r / w.spur));
}
function endOf(svc, arriving) {
const { stops } = svc.profile;
const [a, b] = arriving ? [stops.at(-2), stops.at(-1)] : [stops[0], stops[1]];
const here = arriving ? b : a;
const angle = a.path ? pointAlong(a.path, arriving ? 1 : 0).angle : (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
return { x: here.x, y: here.y, station: here.station, angle, lane: [a.station.id, b.station.id] };
}
const keyOf = (roster, unit) => (roster.keys[unit] ??= `${roster.g.id}#${roster.d}.${unit + 1}`);
const idOf = (roster, trip) => `${roster.g.services[trip.s].id}-${tripKey(roster.d + trip.off, trip.i)}`;
const tripOut = (roster, trip) => trip && {
id: idOf(roster, trip), svc: roster.g.services[trip.s], k: tripKey(roster.d + trip.off, trip.i),
start: roster.d * DAY + trip.start, end: roster.d * DAY + trip.end, late: trip.start - trip.plan, out: trip.out, home: trip.home,
};
const MOVE = 30;
function between(roster, unit, r) {
const { g } = roster;
const own = roster.units[unit];
let n = roster.cursor[unit];
while (n < own.length && own[n].start <= r) n++;
while (n > 0 && own[n - 1].start > r) n--;
roster.cursor[unit] = n;
const last = own[n - 1] ?? null;
const next = own[n] ?? null;
if (last && r < last.end) return null;
const key = keyOf(roster, unit);
const vehicle = (idle, svc, end) => ({
id: key, unit: key, number: unit + 1, idle, service: svc, line: g.line, dir: svc.dir, terminus: svc.terminus,
x: end.x, y: end.y, angle: end.angle, at: end.station, next: null, lane: end.lane, state: 'dwelling', speed: 0, fraction: 0, doors: 0,
stopIndex: 0, nextIn: null, departIn: null, held: null, broken: false, late: 0, slot: 0, away: 0, heading: end.angle,
depot: null, until: next ? roster.d * DAY + next.start : null,
});
const running = (v, p, w) => p && { ...v, ...p, state: p.speed === 0 ? 'dwelling' : 'moving', lane: null, depot: w.depot };
if (last && !last.home) {
const came = endOf(g.services[last.s], true);
const to = g.services[next.s];
const since = r - last.end;
const turned = g.line.loop || since > Math.min(75, (next.start - last.end) / 2);
const v = vehicle('waiting', to, turned ? { ...endOf(to, false), x: came.x, y: came.y } : came);
v.heading = came.angle;
v.slot = last.slot;
if (last.slot) v.away = Math.max(0, Math.min(1, since / MOVE, (last.clear + MOVE - r) / MOVE));
return v;
}
if (last) {
const svc = g.services[last.s];
const w = wayHome(g, last.to);
const v = vehicle('in', svc, endOf(svc, true));
if (!w) return next || r > FLEET.day + DAY ? null : { ...v, idle: 'waiting' };
const since = r - last.leave;
if (since < 0) return { ...v, depot: w.depot };
if (since < w.in.seconds) return running(v, onRun(w, false, since), w);
}
if (next) {
const svc = g.services[next.s];
const w = wayHome(g, next.from);
const v = vehicle('out', svc, endOf(svc, false));
if (!w) return r < FLEET.day ? null : { ...v, idle: 'waiting' };
const left = next.start - r;
if (left <= FLEET.ready) return { ...v, depot: w.depot };
const since = w.out.seconds + FLEET.ready - left;
if (since >= 0) return running(v, onRun(w, true, since), w);
}
return null;
}
let now = { minute: null, list: [] };
let stamp = 0;
function rostersAt(t) {
const minute = Math.floor(t / 60);
if (now.minute === minute) return now.list;
stamp++;
const d = Math.floor((t - FLEET.day) / DAY);
now = { minute, list: groups.flatMap((g) => [d - 1, d, d + 1].map((x) => current(g, x))).filter((r) => {
if (!r.trips.length) return false;
const rel = t - r.d * DAY;
return rel > FLEET.day - 7200 && rel < FLEET.day + DAY + 14400;
}) };
return now.list;
}
function current(g, d) {
const kept = g.days.get(d);
if (kept?.stamp === stamp) return kept;
const roster = rosterOf(g, d);
roster.stamp = stamp;
return roster;
}
function changed() {
stamp++;
now = { minute: null, list: [] };
}
return {
groups,
replan(...args) {
changed();
return replan(...args);
},
forget() {
changed();
forget();
},
changed,
showOn(project, geographic) {
shown = { project, geographic };
paths = new Map();
},
ofTrip(svc, k, start) {
const { g, s } = placeOf.get(svc);
const d = dayOfTrip(start);
const roster = current(g, d);
const day = Math.floor(k / tripKey(1, 0));
const trip = roster.trip(s, day - d, k - tripKey(day, 0));
return trip && !trip.dropped ? { key: keyOf(roster, trip.unit), n: trip.unit + 1 } : null;
},
idleAt(t, busy = null) {
const out = [];
for (const roster of rostersAt(t)) {
const r = t - roster.d * DAY;
for (let u = 0; u < roster.units.length; u++) {
const v = between(roster, u, r);
if (v && !busy?.has(v.unit)) out.push(v);
}
}
return out;
},
day(key) {
const m = /^(.+)#(-?\d+)\.(\d+)$/.exec(key ?? '');
const g = m && groups.find((x) => x.id === m[1]);
if (!g) return null;
const roster = current(g, Number(m[2]));
const own = roster.units[m[3] - 1];
if (!own?.length) return null;
const zero = roster.d * DAY;
const spans = [];
for (const trip of own) {
if (trip.out || !spans.length) spans.push({ from: zero + leaves(g, trip), depot: wayHome(g, trip.from)?.depot ?? null });
if (trip.home) Object.assign(spans.at(-1), { to: zero + backIn(g, trip), depotIn: wayHome(g, trip.to)?.depot ?? null });
}
return { key, n: Number(m[3]), line: g.line, from: zero + FLEET.day, to: zero + FLEET.day + DAY, trips: own.map((trip) => tripOut(roster, trip)), spans };
},
stockAt,
movesFrom,
linesOf: (depot) => [...new Set(groups.filter((g) => depotsOf(g).includes(depot)).map((g) => g.line.code))],
groupOf: (svc) => placeOf.get(svc).g,
scheduledOut(svc, d, departures = null) {
const { g } = placeOf.get(svc);
if (departures) return outThrough(share(g, d, listsOf(g, d, departures)));
const lists = listsOf(g, d, scheduledStarts);
let plan = g.scheduled.find((r) => sameLists(r.lists, lists));
if (!plan) g.scheduled.push((plan = share(g, d, lists)));
return outThrough(plan);
},
outAndBack(svc) {
const { g } = placeOf.get(svc);
const w = wayHome(g, svc.profile.stops[0].station.id);
const back = g.services.find((s) => s.dir !== svc.dir) ?? svc;
return { lead: (w?.out.seconds ?? 0) + FLEET.ready, cycle: svc.profile.duration + back.profile.duration + 2 * turnOf(g) + (w?.in.seconds ?? 0) };
},
after(svc, k, start) {
const { g, s } = placeOf.get(svc);
const roster = current(g, dayOfTrip(start));
const day = Math.floor(k / tripKey(1, 0));
const next = roster.trip(s, day - roster.d, k - tripKey(day, 0))?.next;
return next ? { start: roster.d * DAY + next.start, svc: g.services[next.s] } : null;
},
lineAt(line, t) {
const own = groups.filter((g) => g.line === line);
const count = (g, d) => {
const steps = outThrough(current(g, d));
return upTo(steps, t - d * DAY);
};
const d = Math.floor((t - FLEET.day) / DAY);
return {
trains: own.reduce((sum, g) => sum + trainsOf(g), 0), official: fleetOf(line.code),
need: own.reduce((sum, g) => sum + needOf(g), 0),
out: own.reduce((sum, g) => sum + count(g, d - 1) + count(g, d) + count(g, d + 1), 0),
depots: [...new Set(own.flatMap(depotsOf))],
};
},
rosterOf, wayHome, trainsOf, needOf, fleetOf, outThrough, leaves, backIn,
};
}
