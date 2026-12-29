import { BASE_SPAWN_RATE, BUS, CROWD, MAX_WAIT, RIDERSHIP, STATION_DEMAND, TRAIN_CAPACITY } from './config.js';
import { busKey, busPace, busRoom, busWait } from './buses.js';
import { createHeap } from './heap.js';
import { demandFactor } from './demand.js';
import { cancelledAt, forEachTrip, realTime, shiftsOf, tripsFrom, waitAt } from './scheduler.js';
import { createLoadRecorder } from './loads.js';
import { createCrossingRecorder } from './crossings.js';
import { createRidership } from './ridership.js';
import { createTripModel } from './trips.js';
import { createTripPairs } from './tripPairs.js';
export function byTime(events, t0, t1) {
const n = events.length;
if (n < 2) return events;
const place = new Int32Array(n);
const first = new Int32Array(n + 1);
const scale = (n - 1) / (t1 - t0);
for (let i = 0; i < n; i++) {
const at = Math.max(0, Math.min(n - 1, Math.floor((events[i].time - t0) * scale)));
place[i] = at;
first[at + 1]++;
}
for (let k = 1; k <= n; k++) first[k] += first[k - 1];
const out = new Array(n);
for (let i = 0; i < n; i++) out[first[place[i]]++] = events[i];
for (let i = 1; i < n; i++) {
const e = out[i];
let k = i;
while (k > 0 && out[k - 1].time > e.time) {
out[k] = out[k - 1];
k--;
}
out[k] = e;
}
return out;
}
export function boardingExtension(waiting, alighting, capacity) {
return Math.min(20, Math.max(0, Math.ceil(30 * ((waiting + alighting) / capacity - 0.15))));
}
export const lineCapacity = (line) => Math.max(1, Math.round((line.capacity ?? TRAIN_CAPACITY[line.type] ?? TRAIN_CAPACITY.metro) / RIDERSHIP.scale));
export const busRoomIn = (link, hour) => busRoom(link, hour * 3600) / RIDERSHIP.scale;
export function stationWeights(network, stationIds) {
const lineByCode = new Map(network.lines.map((l) => [l.code, l]));
const demandOf = (code) => {
const l = lineByCode.get(code);
return l.demandWeight ?? STATION_DEMAND[l.type] ?? 1;
};
return stationIds.map((id) => {
const s = network.stations.get(id);
const typeFactor = Math.max(...s.lines.map(demandOf));
return typeFactor * (1 + 1.5 * (s.lines.length - 1) + 0.5 * s.transfers.size);
});
}
export function queuePlaces(services) {
const out = [];
const seen = new Set();
for (const svc of services) {
for (const stop of svc.profile.stops.slice(0, -1)) {
const key = `${stop.station.id}|${svc.dirKey}`;
if (seen.has(key)) continue;
seen.add(key);
out.push([stop.station.id, svc.dirKey]);
}
}
return out;
}
export function createPassengerSim(network, services, router, options = {}) {
const stationIds = [...network.stations.keys()];
const timed = options.timed?.applied.length ? options.timed : null;
const lineByDirKey = new Map(services.map((s) => [s.dirKey, s.line]));
const servicesByDirKey = new Map();
for (const s of services) {
if (!servicesByDirKey.has(s.dirKey)) servicesByDirKey.set(s.dirKey, []);
servicesByDirKey.get(s.dirKey).push(s);
}
const waitFor = (dirKey, stationId, t) => waitOf(leaving(dirKey, stationId), t);
const departures = new Map();
function leaving(dirKey, stationId) {
let known = departures.get(dirKey);
if (!known) departures.set(dirKey, (known = new Map()));
let out = known.get(stationId);
if (out) return out;
known.set(stationId, (out = []));
for (const svc of servicesByDirKey.get(dirKey) ?? []) {
const i = svc.stopIndex.get(stationId);
if (i !== undefined && i < svc.profile.stops.length - 1) out.push({ svc, i, asked: Infinity, next: -Infinity });
}
return out;
}
function waitOf(list, t) {
let best = Infinity;
for (const x of list) {
const { svc } = x;
if (svc.maxDelay || svc.dropped || svc.cancel) {
best = Math.min(best, waitAt(svc, x.i, t));
continue;
}
if (!(t >= x.asked && t <= x.next)) {
x.next = t + waitAt(svc, x.i, t);
x.asked = x.next === Infinity ? Infinity : t;
}
best = Math.min(best, x.next - t);
}
return best;
}
const weights = stationWeights(network, stationIds);
const patience = new Map();
for (const svc of services) {
if (svc.timetabled) continue;
let gap = 0;
for (const starts of Object.values(svc.allStarts ?? svc.starts)) for (let k = 1; k < starts.length; k++) gap = Math.max(gap, starts[k] - starts[k - 1]);
patience.set(svc.dirKey, Math.max(patience.get(svc.dirKey) ?? MAX_WAIT, gap + 60));
}
const tooLong = (dirKey, wait) => wait > (patience.get(dirKey) ?? MAX_WAIT);
const CLOSED_EVERY = 300;
const stopsByDirKey = new Map();
for (const svc of services) {
if (!stopsByDirKey.has(svc.dirKey)) stopsByDirKey.set(svc.dirKey, new Set());
const ids = stopsByDirKey.get(svc.dirKey);
svc.profile.stops.slice(0, -1).forEach((stop) => ids.add(stop.station.id));
}
let closedSlot = null;
let closedNow = [];
let routes = router;
let crowd = null;
let crowdSlot = null;
let crowded = 0;
const busBoarded = new Map();
let busHour = null;
let fullBuses = [];
const turnedAway = new Map();
function updateClosed(t) {
const hour = Math.floor(t / 3600);
let changed = false;
if (hour !== busHour) {
busHour = hour;
fullBuses = [];
turnedAway.clear();
for (const k of busBoarded.keys()) if (Number(k.slice(k.lastIndexOf('|') + 1)) < hour) busBoarded.delete(k);
changed = true;
}
const slot = Math.floor(t / CLOSED_EVERY);
if (slot !== closedSlot) {
closedSlot = slot;
const at = (slot + 1) * CLOSED_EVERY;
closedNow = [];
for (const [dirKey, ids] of stopsByDirKey) for (const id of ids) if (tooLong(dirKey, waitFor(dirKey, id, at))) closedNow.push([dirKey, id]);
if (timed) closedNow.push(...timed.blockedAt(at).filter(([dirKey]) => dirKey === ''));
changed = true;
}
if (updateCrowd(t)) changed = true;
if (changed) routes = router.without(closedNow, [], crowd);
}
function updateCrowd(t) {
const slot = Math.floor(t / CROWD.every);
if (slot === crowdSlot) return false;
crowdSlot = slot;
const factors = new Map();
crowded = 0;
for (const line of network.lines) {
const x = loads.sum(line.code, t - CROWD.window, t, t);
if (!x || x.seconds < CROWD.window / 2) continue;
let f = null;
for (let k = 0; k < x.vol.length; k++) {
if (!(x.cap[k] > 0)) continue;
const over = (x.vol[k] / x.cap[k] - CROWD.from) / (1 - CROWD.from);
if (over <= 0) continue;
f ??= new Float32Array(x.vol.length).fill(1);
f[k] = 1 + CROWD.max * Math.min(1, over);
crowded++;
}
if (f) factors.set(line.code, f);
}
const before = crowd;
crowd = factors.size
? {
key: String(slot),
factor(svc, i) {
const f = factors.get(svc.line.code);
if (!f) return 1;
const idx = lineIndex.get(svc.line.code);
const stops = svc.profile.stops;
const a = idx.get(stops[i].station.id);
const b = idx.get(stops[i + 1].station.id);
if (a === undefined || b === undefined) return 1;
const seg = svc.line.loop ? a : Math.min(a, b);
return f[seg * 2 + (svc.dir === 1 ? 1 : 0)] ?? 1;
},
}
: null;
return Boolean(before || crowd);
}
function boardBus(link, time) {
const hour = Math.floor(time / 3600);
const bk = busKey(link);
const k = `${bk}|${hour}`;
const n = busBoarded.get(k) ?? 0;
const room = busRoomIn(link, hour);
if (n >= room) return false;
busBoarded.set(k, n + 1);
log?.buses.set(k, n + 1);
if (n + 1 >= room && hour === busHour && !fullBuses.includes(bk)) fullBuses = [...fullBuses, bk];
return true;
}
const log = options.log ? { loads: [], crossings: [], starts: [], fresh: false, buses: new Map() } : null;
const serviceNumber = log && new Map(services.map((s, i) => [s, i]));
const stationNumber = log && new Map(stationIds.map((id, i) => [id, i]));
const places = log && queuePlaces(services);
const ridership = createRidership(options.ridership, stationIds, weights);
const pairs = ridership && createTripPairs({ zones: options.ridership.zones, network, stationIds, router, ridership: options.ridership });
const tripModel = createTripModel(network, stationIds, weights, { ...options, ridership, pairs, costOf: (o, d) => routes.cost(o, d) });
const startsByHour = new Map(stationIds.map((id) => [id, new Float32Array(24)]));
let startsDay = null;
let startsFrom = 0;
function countStart(stationId, time) {
const day = Math.floor(time / 86400);
if (day !== startsDay) {
startsFrom = startsDay === day - 1 ? day * 86400 : time;
startsDay = day;
for (const a of startsByHour.values()) a.fill(0);
if (log) {
log.starts.length = 0;
log.fresh = true;
}
}
const hour = Math.floor((time - day * 86400) / 3600);
startsByHour.get(stationId)[hour]++;
log?.starts.push(stationNumber.get(stationId) * 24 + hour);
}
const capacityOf = (svc) => lineCapacity(svc.line);
const loads = createLoadRecorder(network);
const crossings = createCrossingRecorder(network, options.places, () => loads.since(), log?.crossings);
const queues = new Map(stationIds.map((id) => [id, new Map()]));
const waitingCount = new Map(stationIds.map((id) => [id, 0]));
const trips = new Map();
const stats = { spawned: 0, waiting: 0, onBoard: 0, walking: 0, onBus: 0, arrived: 0, gaveUp: 0, travelTimeSum: 0, toWork: 0, toHome: 0, event: 0, eventArrived: 0, busFull: 0, rerouted: 0 };
let extraTrips = null;
const walkers = createHeap();
const ways = new Map();
function wayOf(from, to) {
let m = ways.get(from);
if (!m) ways.set(from, (m = new Map()));
let way = m.get(to);
if (!way) m.set(to, (way = { from, to }));
return way;
}
let tracked = null;
const note = (p, e) => {
if (p === tracked) p.log.push(e);
};
function finish(p, time) {
if (p === tracked) note(p, { t: time, kind: 'arrived', at: p.dest });
stats.arrived++;
if (p.event) stats.eventArrived++;
stats.travelTimeSum += time - p.born;
}
function proceed(p, stationId, time) {
const leg = p.route[p.leg];
if (leg.walk) {
let seconds = leg.seconds;
if (leg.bus) {
const wait = busWait(leg.link, leg.at, time + BUS.access / 2);
if (wait > MAX_WAIT) {
stats.gaveUp++;
note(p, { t: time, kind: 'gaveUp', at: stationId });
return;
}
if (!boardBus(leg.link, time + BUS.access / 2 + wait) && (p.busTries ?? 0) < 3) {
const bk = busKey(leg.link);
const other = router.without(closedNow, fullBuses.includes(bk) ? fullBuses : [...fullBuses, bk], crowd).route(stationId, p.dest);
if (other?.length && !missing(other, time)) {
const x = turnedAway.get(bk) ?? { code: leg.bus, n: 0 };
x.n++;
turnedAway.set(bk, x);
stats.busFull++;
p.busTries = (p.busTries ?? 0) + 1;
note(p, { t: time, kind: 'busFull', at: stationId, code: leg.bus });
p.route = other;
p.leg = 0;
proceed(p, stationId, time);
return;
}
}
seconds = BUS.access + wait + leg.ride * busPace(leg.link, time + BUS.access / 2 + wait - leg.link.stops[leg.at][1]);
crossings.bus(leg, stationId, time, wait, p);
}
walkers.push(time + seconds, { p, from: stationId, start: time, at: time + seconds, to: leg.to, bus: Boolean(leg.bus), way: wayOf(stationId, leg.to) });
if (p === tracked) note(p, { t: time, kind: leg.bus ? 'bus' : 'walk', from: stationId, to: leg.to, until: time + seconds, code: leg.bus ?? null });
if (leg.bus) stats.onBus++;
else stats.walking++;
} else {
enqueue(p, stationId);
if (p === tracked) note(p, { t: time, kind: 'wait', at: stationId, line: leg.line, svcId: leg.svcId, to: leg.to });
}
}
function releaseWalkers(t) {
while (walkers.size && walkers.peek() <= t) {
const w = walkers.pop();
if (w.bus) stats.onBus--;
else stats.walking--;
if (w.to === w.p.dest) finish(w.p, w.at);
else {
w.p.leg++;
proceed(w.p, w.to, w.at);
}
}
}
function enqueue(p, stationId) {
const svcId = p.route[p.leg].svcId;
const byService = queues.get(stationId);
const queue = byService.get(svcId);
if (queue) queue.push(p);
else byService.set(svcId, [p]);
waitingCount.set(stationId, waitingCount.get(stationId) + 1);
stats.waiting++;
}
function spawn(t0, t1, events) {
updateClosed(t0);
const expected = BASE_SPAWN_RATE * demandFactor((t0 + t1) / 2) * (t1 - t0);
let n = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
while (n-- > 0) {
const born = t0 + Math.random() * (t1 - t0);
const trip = tripModel.pick(born);
if (trip) events.push({ time: born, trip });
}
if (extraTrips) for (const trip of extraTrips(t0, t1)) events.push({ time: trip.born, trip });
}
const rideSeconds = (leg) => (leg.aboard ??= secondsAboard(leg));
function secondsAboard(leg) {
for (const svc of servicesByDirKey.get(leg.svcId) ?? []) {
const i = svc.stopIndex.get(leg.from);
const j = svc.stopIndex.get(leg.to);
if (i !== undefined && j !== undefined && j > i) return svc.profile.stops[j].arrive - svc.profile.stops[i].depart;
}
return 0;
}
function missing(route, born) {
let t = born;
for (const leg of route) {
if (leg.walk) {
if (!leg.bus) {
t += leg.seconds;
continue;
}
const wait = busWait(leg.link, leg.at, t + BUS.access / 2);
if (wait > MAX_WAIT) return 'bus';
t += BUS.access + wait + leg.ride * busPace(leg.link, t + BUS.access / 2 + wait - leg.link.stops[leg.at][1]);
continue;
}
const wait = waitOf((leg.trains ??= leaving(leg.svcId, leg.from)), t);
if (tooLong(leg.svcId, wait)) return [leg.svcId, leg.from];
t += wait + rideSeconds(leg);
}
return null;
}
function start(trip, born) {
let { origin, dest } = trip;
if (timed) {
if (timed.isShut(origin, born)) origin = timed.substitute(origin, born)?.id;
const there = origin ? born + (router.cost(origin, dest)?.seconds ?? 0) : born;
if (timed.isShut(dest, there)) dest = timed.substitute(dest, there)?.id;
if (!origin || !dest || origin === dest) return;
}
let route = routes.route(origin, dest);
let off = closedNow;
for (let tries = 0; ; tries++) {
if (!route || route.length === 0) return;
const miss = missing(route, born);
if (!miss) break;
if (miss === 'bus' || tries === 2) return;
off = [...off, miss];
route = router.without(off, [], crowd).route(origin, dest);
}
stats.spawned++;
countStart(origin, born);
if (trip.kind === 'work') stats.toWork++;
else if (trip.kind === 'home') stats.toHome++;
if (trip.event) stats.event++;
proceed({ route, leg: 0, origin, dest, born, event: Boolean(trip.event) }, origin, born);
}
const lineIndex = new Map(network.lines.map((l) => [l.code, new Map(l.stationIds.map((id, i) => [id, i]))]));
function isAlongLeg(leg, stationId) {
const idx = lineIndex.get(leg.line);
const a = idx?.get(leg.from);
const b = idx?.get(leg.to);
const s = idx?.get(stationId);
if (a === undefined || b === undefined || s === undefined) return false;
return (s - a) * (b - s) > 0;
}
function arrive(p, stationId, time) {
if (stationId === p.dest) return finish(p, time);
const leg = p.route[p.leg];
if (leg.to === stationId && p.leg < p.route.length - 1) {
p.leg++;
} else if (timed?.isShut(leg.to, time)) {
return goRound(p, stationId, time);
} else if (!leg.walk && isAlongLeg(leg, stationId)) {
} else {
p.route = routes.route(stationId, p.dest);
p.leg = 0;
if (!p.route?.length) {
stats.gaveUp++;
note(p, { t: time, kind: 'gaveUp', at: stationId });
return;
}
}
proceed(p, stationId, time);
}
function goRound(p, stationId, time) {
updateClosed(time);
if (timed.isShut(p.dest, time)) p.dest = timed.substitute(p.dest, time)?.id ?? p.dest;
if (p.dest === stationId) return finish(p, time);
let route = routes.route(stationId, p.dest);
const sub = timed.isShut(stationId, time) ? timed.substitute(stationId, time) : null;
if (sub && (!route?.length || missing(route, time))) {
const on = sub.id === p.dest ? [] : routes.route(sub.id, p.dest);
route = on && [{ walk: true, from: stationId, to: sub.id, seconds: sub.seconds }, ...on];
}
if (!route?.length || missing(route, time)) {
stats.gaveUp++;
note(p, { t: time, kind: 'gaveUp', at: stationId });
return;
}
stats.rerouted++;
note(p, { t: time, kind: 'rerouted', at: stationId });
p.route = route;
p.leg = 0;
proceed(p, stationId, time);
}
function alightStop(svc, i, to) {
const { stops } = svc.profile;
if ((svc.stopIndex.get(to) ?? -1) > i) return to;
for (let k = i; svc.part && k < stops.length - 1; k++) if (stops[k].via?.includes(to)) return stops[k === i ? k + 1 : k].station.id;
return stops.at(-1).station.id;
}
function onDeparture(svc, k, i, time) {
const stops = svc.profile.stops;
const stationId = stops[i].station.id;
const isLast = i === stops.length - 1;
const tripId = `${svc.id}-${k}`;
let trip = trips.get(tripId);
if (!trip) {
if (isLast) return;
trip = { svc, k, load: 0, byStop: new Map() };
trips.set(tripId, trip);
}
const leaving = trip.byStop.get(stationId);
if (leaving) {
trip.byStop.delete(stationId);
trip.load -= leaving.length;
stats.onBoard -= leaving.length;
for (const p of leaving) {
if (p === tracked) note(p, { t: time, kind: 'alight', at: stationId });
arrive(p, stationId, time);
}
}
if (isLast) {
for (const rest of trip.byStop.values()) {
trip.load -= rest.length;
stats.onBoard -= rest.length;
for (const p of rest) {
if (p === tracked) note(p, { t: time, kind: 'alight', at: stationId });
arrive(p, stationId, time);
}
}
trips.delete(tripId);
return;
}
const queue = queues.get(stationId).get(svc.dirKey);
if (queue?.length) {
const boarding = queue.splice(0, Math.max(0, capacityOf(svc) - trip.load));
for (const p of boarding) {
const alightAt = alightStop(svc, i, p.route[p.leg].to);
const off = trip.byStop.get(alightAt);
if (off) off.push(p);
else trip.byStop.set(alightAt, [p]);
crossings.board(svc, i, alightAt, time, p);
if (p === tracked) note(p, { t: time, kind: 'board', at: stationId, trip: tripId, line: svc.line.code, svcId: svc.dirKey, to: alightAt, toward: svc.loop ? null : stops[stops.length - 1].station.id });
}
trip.load += boarding.length;
stats.onBoard += boarding.length;
stats.waiting -= boarding.length;
waitingCount.set(stationId, waitingCount.get(stationId) - boarding.length);
}
loads.record(svc, i, trip.load, capacityOf(svc), time);
log?.loads.push(serviceNumber.get(svc), i, trip.load, capacityOf(svc), time);
}
const SWEEP_EVERY = 300;
let lastSweep = -Infinity;
const weatherHit = new Set(services.filter((s) => s.cancel).map((s) => s.dirKey));
function sweep(t) {
if (t - lastSweep < SWEEP_EVERY) return;
lastSweep = t;
for (const [stationId, byService] of queues) {
for (const [dirKey, q] of byService) {
if (!q.length || !tooLong(dirKey, waitFor(dirKey, stationId, t))) continue;
const left = q.splice(0);
stats.waiting -= left.length;
waitingCount.set(stationId, waitingCount.get(stationId) - left.length);
if (timed && servicesByDirKey.get(dirKey).some((s) => s.when && !s.part && cancelledAt(s, t))) {
for (const p of left) goRound(p, stationId, t);
continue;
}
if (!weatherHit.has(dirKey)) {
stats.gaveUp += left.length;
for (const p of left) note(p, { t, kind: 'gaveUp', at: stationId });
continue;
}
updateClosed(t);
for (const p of left) {
const other = routes.route(stationId, p.dest);
if (!other?.length || other[0].svcId === dirKey || missing(other, t)) {
stats.gaveUp++;
note(p, { t, kind: 'gaveUp', at: stationId });
continue;
}
stats.rerouted++;
note(p, { t, kind: 'rerouted', at: stationId });
p.route = other;
p.leg = 0;
proceed(p, stationId, t);
}
}
}
}
function extend(svc, k, start, i, now) {
const stop = svc.profile.stops[i];
const id = stop.station.id;
const waiting = queues.get(id).get(svc.dirKey)?.length ?? 0;
const leaving = trips.get(svc.id + '-' + k)?.byStop.get(id)?.length ?? 0;
const extra = boardingExtension(waiting, leaving, capacityOf(svc));
if (!extra || svc.delays?.has(k)) return;
const list = svc.boarding.get(k) ?? [];
const used = list.reduce((total, s) => total + s.delay, 0);
const next = tripsFrom(svc, start + 0.01, 1)[0];
const room = next ? next.start - start - (svc.dispatch?.gap ?? 60) : 45;
const delay = Math.floor(Math.min(extra, Math.min(45, room) - used));
if (delay <= 0) return;
list.push({ from: stop.depart - 3, delay, known: now, boarding: true, index: i });
svc.boarding.set(k, list);
svc.maxDelay = Math.max(svc.maxDelay ?? 0, 45);
}
const variable = services.filter((s) => s.boarding);
let pruneAt = -Infinity;
function advance(t0, t1) {
if (variable.length && t1 > t0 + 5) {
for (let t = t0; t < t1; t += 5) advance(t, Math.min(t + 5, t1));
return;
}
if (variable.length && t0 >= pruneAt) {
pruneAt = t0 + 3600;
for (const svc of variable) for (const [k, list] of svc.boarding) {
if (list.at(-1).known < t0 - 86400) svc.boarding.delete(k);
}
}
if (!(t1 > t0)) return;
const events = [];
spawn(t0, t1, events);
for (const svc of services) {
const { profile } = svc;
forEachTrip(svc, t0 - profile.duration - (svc.maxDelay ?? 0), t1, (k, start) => {
const shifts = svc.maxDelay ? shiftsOf(svc, k) : null;
const { stops } = profile;
let lo = 0;
let hi = stops.length;
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (start + realTime(shifts, stops[mid].depart) <= t0) lo = mid + 1;
else hi = mid;
}
for (let i = lo; i < stops.length; i++) {
if (svc.boarding && i < stops.length - 1 && stops[i].depart - stops[i].arrive > 10) {
const check = start + realTime(shifts, stops[i].arrive) + 2;
if (check > t0 && check <= t1) events.push({ time: check, svc, k, i, start, check: true });
}
const time = start + realTime(shifts, stops[i].depart);
if (time > t1) break;
events.push({ time, svc, k, i });
}
});
}
for (const e of byTime(events, t0, t1)) {
releaseWalkers(e.time);
if (e.trip) start(e.trip, e.time);
else if (e.check) extend(e.svc, e.k, e.start, e.i, e.time);
else onDeparture(e.svc, e.k, e.i, e.time);
}
releaseWalkers(t1);
sweep(t1);
}
function reset() {
for (const svc of variable) svc.boarding.clear();
pruneAt = -Infinity;
tracked = null;
for (const known of departures.values()) for (const list of known.values()) for (const x of list) Object.assign(x, { asked: Infinity, next: -Infinity });
for (const byService of queues.values()) byService.clear();
for (const id of stationIds) waitingCount.set(id, 0);
trips.clear();
walkers.clear();
for (const k of Object.keys(stats)) stats[k] = 0;
lastSweep = -Infinity;
closedSlot = null;
crowdSlot = null;
crowd = null;
crowded = 0;
busHour = null;
busBoarded.clear();
startsDay = null;
loads.reset();
crossings.reset();
if (log) {
for (const list of [log.loads, log.crossings, log.starts]) list.length = 0;
log.buses.clear();
log.fresh = true;
}
}
function snapshot({ walkers: withWalkers = true } = {}) {
const waiting = new Int32Array(places.length);
let known = 0;
places.forEach(([id, dirKey], n) => (known += waiting[n] = queues.get(id).get(dirKey)?.length ?? 0));
const others = [];
if (known !== stats.waiting) {
const usual = new Set(places.map((x) => x.join('|')));
for (const [id, byService] of queues) for (const [dirKey, q] of byService) if (q.length && !usual.has(`${id}|${dirKey}`)) others.push([id, dirKey, q.length]);
}
const aboard = [];
for (const trip of trips.values()) {
aboard.push(serviceNumber.get(trip.svc), trip.k, trip.load, trip.byStop.size);
for (const [id, list] of trip.byStop) aboard.push(stationNumber.get(id), list.length);
}
let walking = null;
if (withWalkers) {
const list = [];
walkers.forEach((w) => {
if (!w.bus && w.at > w.start) list.push(stationNumber.get(w.way.from), stationNumber.get(w.way.to), w.start, w.at, w.p.born);
});
walking = Float64Array.from(list);
}
const plain = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v === null || typeof v !== 'object'));
const out = {
stats: { ...stats },
crowded,
fullBuses: fullest(),
waiting,
others,
trips: Int32Array.from(aboard),
walkers: walking,
loads: Float64Array.from(log.loads),
crossings: Int32Array.from(log.crossings),
starts: { day: startsDay, from: startsFrom, fresh: log.fresh, list: Int32Array.from(log.starts) },
buses: [...log.buses],
rider: tracked && { ...plain(tracked), log: tracked.log, route: tracked.route.map(plain) },
};
for (const list of [log.loads, log.crossings, log.starts]) list.length = 0;
log.buses.clear();
log.fresh = false;
return out;
}
snapshot.buffers = (s) => [s.waiting, s.trips, s.walkers, s.loads, s.crossings, s.starts.list].filter(Boolean).map((a) => a.buffer);
const fullest = () => [...turnedAway.values()].sort((a, b) => b.n - a.n);
function track(t) {
const pools = [[], [], []];
for (const [stationId, byService] of queues) {
for (const q of byService.values()) {
for (const p of q) {
const starting = p.leg === 0 && stationId === p.origin && t - p.born < 600;
const rides = p.route.filter((l) => !l.walk).length;
const entry = { p, stationId };
if (starting && rides >= 2) pools[0].push(entry);
else if (starting) pools[1].push(entry);
else pools[2].push(entry);
}
}
}
const pool = pools.find((x) => x.length);
if (!pool) return null;
const { p, stationId } = pool[Math.floor(Math.random() * pool.length)];
const leg = p.route[p.leg];
const fromStart = p.leg === 0 && stationId === p.origin;
p.log = [
{ t: p.born, kind: 'start', at: p.origin, joined: !fromStart ? t : null },
{ t: fromStart ? p.born : t, kind: 'wait', at: stationId, line: leg.line, svcId: leg.svcId, to: leg.to },
];
tracked = p;
return p;
}
return {
advance,
reset,
snapshot: log && snapshot,
track,
tracked: () => tracked,
untrack() {
tracked = null;
},
weatherChanged() {
weatherHit.clear();
for (const s of services) if (s.cancel) weatherHit.add(s.dirKey);
closedSlot = null;
lastSweep = -Infinity;
},
setExtraTrips(fn) {
extraTrips = fn;
},
stats,
busFill: (link, t) => {
const hour = Math.floor(t / 3600);
const room = busRoomIn(link, hour);
return room > 0 ? (busBoarded.get(`${busKey(link)}|${hour}`) ?? 0) / room : 0;
},
walkersNow() {
const out = [];
walkers.forEach((w) => {
if (!w.bus && w.at > w.start) out.push(w);
});
return out;
},
crowded: () => crowded,
fullBuses: fullest,
waitingCount,
loadOf: (tripId) => trips.get(tripId)?.load ?? 0,
loads,
crossings,
alightingAt: (tripId, stationId) => trips.get(tripId)?.byStop.get(stationId)?.length ?? 0,
crowdLevel(stationId) {
let level = 0;
for (const [svcId, q] of queues.get(stationId)) {
if (q.length) level = Math.max(level, q.length / lineCapacity(lineByDirKey.get(svcId)));
}
return level;
},
capacityOf,
areaOf: (stationId) => tripModel.areaOf(stationId),
tripMix: (t) => tripModel.mix(t),
sampleTrip: (t) => tripModel.pick(t),
ridership,
startsOn(stationId, time) {
return Math.floor(time / 86400) === startsDay ? { hours: startsByHour.get(stationId), from: startsFrom } : null;
},
waitingByService(stationId) {
return [...queues.get(stationId)]
.map(([svcId, q]) => ({ svcId, count: q.length }))
.filter((x) => x.count > 0)
.sort((a, b) => b.count - a.count);
},
};
}
