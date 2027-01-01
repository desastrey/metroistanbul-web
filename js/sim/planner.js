import { changeSeconds } from '../data/loader.js';
import { BUS, CHANGE_TIME, liftSeconds } from './config.js';
import { busesInHour } from './buses.js';
import { busNet } from './busnet.js';
import { accessLinks, allTheWay, isPoint, onOwn, walkLinks } from './points.js';
import { realTime } from './scheduler.js';
import { busStopId, createSearch } from './search.js';
export const START = '@from';
export const END = '@to';
const TRANSFER_WEIGHT = 180;
const SAME_LINE_CHANGE = 60;
const STOP_REACH = 900;
const STOP_FAR = [2500, 4];
const EVERY_SPAN = 2700;
export function timesOf({ ids, seconds }) {
const times = new Map();
ids.forEach((id, k) => seconds[k] < Infinity && times.set(id, seconds[k]));
return times;
}
export function createPlanner(network, services, { changeTime = CHANGE_TIME, transferWeight = TRANSFER_WEIGHT, buses = true, stepFree = false, closed = null, place = (p) => p } = {}) {
if (stepFree) services = services.filter((svc) => svc.line.stepFree !== false);
const servedFree = stepFree ? new Set(services.flatMap((svc) => svc.profile.stops.map((st) => st.station.id))) : null;
const search = createSearch(network, services, { changeTime, transferWeight, sameLineChange: SAME_LINE_CHANGE, buses, lifts: stepFree ? liftSeconds : null });
function around(point, bike) {
const out = accessLinks(network.stations, point, bike, stepFree).filter((w) => !stepFree || servedFree.has(w.id)).map((w) => ({ id: w.id, seconds: w.seconds, bike: Boolean(w.bike) }));
const net = buses ? busNet() : null;
if (!net) return out;
let near = net.near(point.lat, point.lng, STOP_REACH);
if (!near.length) near = net.near(point.lat, point.lng, STOP_FAR[0]).slice(0, STOP_FAR[1]);
const stops = near.map(({ stop }) => ({ id: stop, lat: net.lat[stop], lng: net.lng[stop] }));
for (const w of walkLinks({ values: () => stops }, point, stepFree)) out.push({ stop: w.id, seconds: w.seconds });
return out;
}
function everyBus(net, p, from, to, t) {
const line = net.lines[net.pLine[p]];
let n = 0;
for (let q = line.first; q < line.end; q++) {
if (net.pWay[q] !== net.pWay[p]) continue;
let i = -1;
for (let s = net.pStart[q]; s < net.pStart[q + 1]; s++) {
if (net.seqStop[s] === from) i = s - net.pStart[q];
else if (i >= 0 && net.seqStop[s] === to) {
n += net.laterAt(q, i, t - EVERY_SPAN, 200, t + EVERY_SPAN).length;
break;
}
}
}
return (2 * EVERY_SPAN) / Math.max(1, n);
}
function toPlan(way, t0) {
const points = {};
const legs = way.steps.map((x) => {
const from = x.from ?? START;
const to = x.to ?? END;
if (x.kind === 'walk' || x.kind === 'bike') return { kind: x.kind, from, to, start: x.start, end: x.end, ...(x.lift ? { lift: x.lift } : {}) };
if (x.kind === 'link') {
const { link, i, j, board } = x;
const stops = link.stops.slice(i, j + 1).map(([id]) => id);
const every = 3600 / Math.max(1, busesInHour(link, board - link.stops[i][1]));
const ride = x.end - BUS.access / 2 - board;
return { kind: 'bus', code: link.code, link, from, to, stops, start: x.start, wait: board - x.start - BUS.access / 2, board, ride, arrive: x.end, every };
}
if (x.kind === 'bus') {
const { net, pattern: p, i, j, dep } = x;
const s0 = net.pStart[p];
const board = dep + net.offset(s0 + i, dep);
const stops = [];
const times = [];
for (let k = i; k <= j; k++) {
const stop = net.seqStop[s0 + k];
const id = busStopId(stop);
stops.push(id);
times.push(dep + net.offset(s0 + k, dep));
points[id] ??= place({ lat: net.lat[stop], lng: net.lng[stop], label: net.title(net.name[stop]), stop });
}
return {
kind: 'bus', code: net.lines[net.pLine[p]].code, pattern: p, i, j, head: net.title(net.pHead[p]), trip: `bus-${p}-${x.day}-${x.k}`, dep, from, to, stops, times,
start: x.start, wait: board - x.start, board, ride: x.end - board, arrive: x.end, every: everyBus(net, p, net.seqStop[s0 + i], net.seqStop[s0 + j], board),
};
}
const { svc, i, j } = x;
const { start, shifts, k } = x.trip;
const stops = svc.profile.stops.slice(i, j + 1).map((s) => s.station.id);
const board = start + realTime(shifts, svc.profile.stops[i].depart);
const late = x.end - (start + svc.profile.stops[j].arrive);
return { kind: 'ride', line: svc.line, svc, trip: `${svc.id}-${k}`, k, start, from, to, stops, wait: board - x.start - (x.lift ?? 0), board, arrive: x.end, late, ...(x.lift ? { lift: x.lift } : {}) };
});
for (let k = legs.length - 1; k > 0; k--) {
const a = legs[k - 1];
const b = legs[k];
if (a.kind === 'ride' && b.kind === 'ride' && a.line === b.line && a.line.loop && a.to === b.from) {
legs.splice(k - 1, 2, { ...a, to: b.to, stops: [...a.stops, ...b.stops.slice(1)], arrive: b.arrive, late: b.late, svc: b.svc, then: { trip: b.trip, at: b.board } });
}
}
let ridden = false;
legs.forEach((leg, i) => {
if (onOwn(leg)) return;
const prev = legs[i - 1];
if (ridden && leg.kind === 'ride') {
let change = 0;
if (prev.kind === 'ride') {
change = prev.svc.dirKey !== leg.svc.dirKey
? changeSeconds(network.stations.get(leg.from), prev.line.code, leg.line.code, changeTime)
: prev.svc.profile.stops.at(-1).station.id === prev.to ? 0 : SAME_LINE_CHANGE;
}
leg.spare = Math.max(0, leg.wait - change);
}
ridden = true;
});
const rides = legs.filter((l) => !onOwn(l));
const firstBoard = onOwn(legs[0]) ? legs[0].start : legs[0].board;
const first = rides[0];
const leaveBy = first?.kind === 'ride' ? t0 + first.wait : first && !first.link ? Math.max(t0, t0 + first.wait - BUS.early) : t0 + 60;
return { legs, depart: t0, firstBoard, leaveBy, arrive: way.time, duration: way.time - t0, transfers: Math.max(0, rides.length - 1), points, ...(way.lift ? { lift: way.lift } : {}) };
}
const doorOf = (end) => {
if (!stepFree || isPoint(end) || servedFree.has(end)) return end;
const st = network.stations.get(end);
return st ? { lat: st.lat, lng: st.lng, label: st.name, station: end } : end;
};
const placeOf = (id) => {
const st = network.stations.get(id);
return { lat: st.lat, lng: st.lng, label: st.name, station: id };
};
const shutAt = (end, t) => Boolean(closed?.applied.length) && !isPoint(end) && closed.isShut(end, t);
const api = {
plan(from, to, t, opts = {}) {
if (!from || !to || from === to) return null;
const start = shutAt(from, t) ? placeOf(from) : from;
const plan = api.planBetween(start, to, t, opts);
if (!closed?.applied.length || isPoint(to) || !closed.everShut(to, t, plan?.arrive ?? t + 3600)) return plan;
const near = api.planBetween(start, placeOf(to), t, opts);
return near && (!plan || near.arrive < plan.arrive) ? near : plan;
},
planBetween(from, to, t, { bike = false, crowd = null, avoid = null, inside = false, shut = null } = {}) {
if (shut) {
const [full, not] = [crowd, avoid];
crowd = (svc, i) => (shut.stretch(svc, i) ? Infinity : (full?.(svc, i) ?? 0));
avoid = (id, code) => shut.station(id, code) || Boolean(not?.(id, code));
}
if (stepFree) {
bike = false;
from = doorOf(from);
to = doorOf(to);
}
let own = null;
if (isPoint(from) || isPoint(to)) {
const a = isPoint(from) ? from : network.stations.get(from);
const b = isPoint(to) ? to : network.stations.get(to);
const walk = allTheWay(a, b, 'walk', undefined, stepFree)?.seconds ?? Infinity;
const cycle = bike ? (allTheWay(a, b, 'bike')?.seconds ?? Infinity) : Infinity;
const [kind, secs] = cycle < walk ? ['bike', cycle] : ['walk', walk];
if (secs < Infinity) own = { kind, secs };
}
const start = isPoint(from) ? around(from, bike) : from;
const way = search.run(start, t, { ...(isPoint(to) ? { egress: around(to, bike), goal: to } : { to }), bound: own ? t + own.secs : Infinity, crowd, avoid, inside });
let plan = way ? toPlan(way, t) : null;
if (own && !way) {
const leg = { kind: own.kind, from: isPoint(from) ? START : from, to: isPoint(to) ? END : to, start: t, end: t + own.secs, all: true };
plan = { legs: [leg], depart: t, firstBoard: t, leaveBy: t + 60, arrive: t + own.secs, duration: own.secs, transfers: 0 };
}
if (plan) {
plan.points = { ...plan.points, [START]: isPoint(from) ? from : null, [END]: isPoint(to) ? to : null };
if (stepFree) plan.stepFree = true;
}
return plan;
},
reach: (from, t, maxSeconds, opts) => timesOf(api.reachAll(from, t, maxSeconds, opts)),
reachAll(from, t, maxSeconds = 2 * 3600, { avoid = null } = {}) {
const start = doorOf(shutAt(from, t) ? placeOf(from) : from);
return search.all(isPoint(start) ? around(start, false) : start, t, { maxSeconds, avoid: avoid && ((id, code) => id !== from && avoid(id, code)) });
},
};
return api;
}
