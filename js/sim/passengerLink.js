import { busKey } from './buses.js';
import { calendarState } from './calendar.js';
import { createCrossingRecorder } from './crossings.js';
import { eventTrips } from './events.js';
import { createLoadRecorder } from './loads.js';
import { busRoomIn, createPassengerSim, lineCapacity, queuePlaces, stationWeights } from './passengers.js';
import { createRidership } from './ridership.js';
import { createTripModel } from './trips.js';
const STEP = 5;
const ASK_EVERY = 100;
const makeOne = () => new Worker(new URL('./passengers.worker.js', import.meta.url), { type: 'module' });
export function createPassengers({ network, services, router, places, demand, ridership, timed, setup, onPage = () => {}, makeWorker = makeOne }) {
let event = null;
const eventOn = (homeOf) => event && eventTrips(event, { homeOf, has: (id) => network.stations.has(id), scale: now.ridership?.scale ?? 1 });
function onThePage() {
const sim = createPassengerSim(network, services, router(), { places, demand, ridership, timed });
let time = 0;
return {
...sim,
inWorker: false,
get time() {
return time;
},
start(t) {
sim.reset();
time = t;
},
follow(t, { now: at = 0, since = null, moving = false } = {}) {
if (since === null) {
sim.advance(time, t);
time = Math.max(time, t);
return;
}
const end = performance.now() + (moving ? 5 : 12) + (at - since) / 400;
while (time < t) {
const to = Math.min(t, time + STEP);
sim.advance(time, to);
time = to;
if (performance.now() >= end) break;
}
},
behind: (t) => time < t,
eventChanged(gen) {
sim.setExtraTrips(gen ? (t0, t1) => gen.trips(t0, t1) : null);
},
homeOf: (dayStart) => sim.sampleTrip(dayStart + 8 * 3600)?.origin ?? null,
track: async (t) => sim.track(t),
};
}
function inAWorker(worker) {
const stationIds = [...network.stations.keys()];
const loads = createLoadRecorder(network);
const crossings = createCrossingRecorder(network, places, () => loads.since());
const weights = stationWeights(network, stationIds);
const riders = createRidership(ridership, stationIds, weights);
let model = null;
const trips = () => (model ??= createTripModel(network, stationIds, weights, { places, demand, ridership: riders }));
const post = (message) => worker.postMessage(message);
let run = 0;
let time = 0;
let asked = null;
let askedAt = -Infinity;
let reached = false;
const stats = { spawned: 0, waiting: 0, onBoard: 0, walking: 0, onBus: 0, arrived: 0, gaveUp: 0, travelTimeSum: 0, toWork: 0, toHome: 0, event: 0, eventArrived: 0, busFull: 0, rerouted: 0 };
const waitingCount = new Map(stationIds.map((id) => [id, 0]));
const queues = new Map(stationIds.map((id) => [id, []]));
const slots = queuePlaces(services).map(([id, svcId]) => {
const q = { svcId, count: 0 };
queues.get(id).push(q);
return { id, q };
});
let others = [];
const room = new Map(services.map((s) => [s.dirKey, lineCapacity(s.line)]));
const aboard = new Map();
let riding = new Int32Array(0);
let walking = null;
let walkers = [];
let crowded = 0;
let fullBuses = [];
const busBoarded = new Map();
const starts = new Map(stationIds.map((id) => [id, new Float32Array(24)]));
let startsDay = null;
let startsFrom = 0;
let rider = null;
let riderNumber = 0;
let wanted = null;
const ways = new Map();
function clear() {
for (const k of Object.keys(stats)) stats[k] = 0;
for (const id of stationIds) waitingCount.set(id, 0);
clearQueues();
aboard.clear();
walking = null;
walkers = [];
crowded = 0;
fullBuses = [];
busBoarded.clear();
startsDay = null;
rider = null;
loads.reset();
crossings.reset();
}
function clearQueues() {
for (const { q } of slots) q.count = 0;
for (const id of others) queues.set(id, queues.get(id).filter((q) => !q.other));
others = [];
}
function read(m) {
time = m.time;
if (m.done) asked = null;
reached = m.done;
Object.assign(stats, m.stats);
clearQueues();
for (const id of stationIds) waitingCount.set(id, 0);
const wait = (id, n) => waitingCount.set(id, waitingCount.get(id) + n);
for (let i = 0; i < slots.length; i++) {
const n = m.waiting[i];
if (!n) continue;
slots[i].q.count = n;
wait(slots[i].id, n);
}
for (const [id, svcId, count] of m.others) {
queues.get(id).push({ svcId, count, other: true });
others.push(id);
wait(id, count);
}
aboard.clear();
riding = m.trips;
for (let i = 0; i < riding.length; i += 4 + 2 * riding[i + 3]) aboard.set(`${services[riding[i]].id}-${riding[i + 1]}`, i);
if (m.walkers) walking = m.walkers;
crowded = m.crowded;
fullBuses = m.fullBuses;
for (const [key, n] of m.buses) busBoarded.set(key, n);
if (busBoarded.size > 3000) for (const key of busBoarded.keys()) if (Number(key.slice(key.lastIndexOf('|') + 1)) < Math.floor(time / 3600)) busBoarded.delete(key);
if (m.starts.fresh) for (const hours of starts.values()) hours.fill(0);
startsDay = m.starts.day;
startsFrom = m.starts.from;
for (const x of m.starts.list) starts.get(stationIds[Math.floor(x / 24)])[x % 24]++;
for (let i = 0; i < m.loads.length; i += 5) loads.record(services[m.loads[i]], m.loads[i + 1], m.loads[i + 2], m.loads[i + 3], m.loads[i + 4]);
crossings.add(m.crossings);
if (m.riderNumber > riderNumber) {
rider = m.rider;
riderNumber = m.riderNumber;
} else if (rider && m.rider) Object.assign(rider, m.rider);
}
worker.addEventListener('message', ({ data: m }) => {
if (m.run !== run) return;
if (m.type === 'snapshot') read(m);
else if (m.type === 'tracked') found(m.found ? rider : null);
});
function found(who) {
wanted?.(who);
wanted = null;
}
let calendar = null;
const told = services.map(() => ({ delays: null, dropped: null, maxDelay: 0, cancel: null }));
const copied = (delays) => delays && new Map([...delays].map(([k, list]) => [k, list.map(({ incident, ...shift }) => shift)]));
function tell() {
if (calendarState() !== calendar) {
calendar = calendarState();
post({ type: 'calendar', calendar });
}
const list = [];
services.forEach((svc, i) => {
const [delays, dropped, maxDelay, cancel] = [svc.delays ?? null, svc.dropped ?? null, svc.maxDelay ?? 0, svc.cancel ?? null];
const was = told[i];
if (was.delays === delays && was.dropped === dropped && was.maxDelay === maxDelay && was.cancel === cancel) return;
told[i] = { delays, dropped, maxDelay, cancel };
list.push([i, { delays: copied(delays), dropped, maxDelay, cancel }]);
});
if (list.length) post({ type: 'services', list });
}
post({ type: 'setup', setup: { ...setup, places, demand }, ids: services.map((s) => s.id) });
return {
inWorker: true,
get time() {
return time;
},
start(t) {
clear();
found(undefined);
tell();
run++;
time = t;
asked = null;
askedAt = -Infinity;
reached = false;
post({ type: 'reset', run, from: t });
},
follow(t, { now: at = 0, soon = false } = {}) {
if (asked !== null || (t <= time && reached) || (!soon && at - askedAt < ASK_EVERY)) return;
tell();
asked = t;
askedAt = at;
post({ type: 'advance', to: t });
},
behind: (t, slack = 0) => t - time > (reached ? slack : 0),
eventChanged() {
post({ type: 'event', event });
},
homeOf: () => null,
weatherChanged() {
tell();
post({ type: 'weather' });
},
track(t) {
found(undefined);
return new Promise((resolve) => {
wanted = resolve;
post({ type: 'track', t });
});
},
tracked: () => rider,
untrack() {
rider = null;
post({ type: 'untrack' });
},
stats,
waitingCount,
loads,
crossings,
ridership: riders,
capacityOf: (svc) => lineCapacity(svc.line),
loadOf: (tripId) => (aboard.has(tripId) ? riding[aboard.get(tripId) + 2] : 0),
alightingAt(tripId, stationId) {
const at = aboard.get(tripId);
if (at === undefined) return 0;
for (let i = 0; i < riding[at + 3]; i++) if (stationIds[riding[at + 4 + 2 * i]] === stationId) return riding[at + 5 + 2 * i];
return 0;
},
crowdLevel(stationId) {
let level = 0;
for (const { svcId, count } of queues.get(stationId)) if (count) level = Math.max(level, count / room.get(svcId));
return level;
},
waitingByService: (stationId) => queues.get(stationId).filter((q) => q.count > 0).map(({ svcId, count }) => ({ svcId, count })).sort((a, b) => b.count - a.count),
crowded: () => crowded,
fullBuses: () => fullBuses,
busFill(link, t) {
const hour = Math.floor(t / 3600);
const most = busRoomIn(link, hour);
return most > 0 ? (busBoarded.get(`${busKey(link)}|${hour}`) ?? 0) / most : 0;
},
startsOn: (stationId, t) => (Math.floor(t / 86400) === startsDay ? { hours: starts.get(stationId), from: startsFrom } : null),
areaOf: (stationId) => trips().areaOf(stationId),
tripMix: (t) => trips().mix(t),
walkersNow() {
if (walking) {
const n = stationIds.length;
walkers = [];
for (let i = 0; i < walking.length; i += 5) {
const key = walking[i] * n + walking[i + 1];
let way = ways.get(key);
if (!way) ways.set(key, (way = { from: stationIds[walking[i]], to: stationIds[walking[i + 1]] }));
walkers.push({ way, start: walking[i + 2], at: walking[i + 3], p: { born: walking[i + 4] } });
}
walking = null;
}
return walkers;
},
};
}
let now = null;
function fallBack(reason, worker) {
if (now && !now.inWorker) return;
console.warn('Passengers run on the page:', reason);
worker?.terminate();
const was = now;
now = onThePage();
if (!was) return;
now.eventChanged(eventOn(now.homeOf));
onPage();
}
if (!setup) now = onThePage();
else {
let worker = null;
try {
worker = makeWorker();
worker.addEventListener('error', (e) => fallBack(e.message || 'the worker failed to start', worker));
now = inAWorker(worker);
} catch (err) {
fallBack(err, worker);
}
}
const out = {
setEvent(next) {
event = next;
const gen = eventOn(now.homeOf);
if (!gen) event = null;
now.eventChanged(gen);
return gen;
},
};
for (const name of [
'inWorker', 'time', 'start', 'follow', 'behind', 'weatherChanged', 'track', 'tracked', 'untrack', 'stats', 'waitingCount', 'loads', 'crossings',
'ridership', 'capacityOf', 'loadOf', 'alightingAt', 'crowdLevel', 'waitingByService', 'crowded', 'fullBuses', 'busFill', 'startsOn', 'areaOf', 'tripMix', 'walkersNow',
]) Object.defineProperty(out, name, { get: () => now[name], enumerable: true });
return out;
}
