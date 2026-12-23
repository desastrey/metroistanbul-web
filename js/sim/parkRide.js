import { PARK_HOURS } from './car.js';
import { openAt } from '../data/parks.js';
import { START } from './planner.js';
import { isPoint, metresBetween, ROAD_FACTOR, sameSide, walkSeconds } from './points.js';
export const PARK = '@park';
export const PARK_LOT = 4 * 60;
export const PD_HALF_UNTIL = '2026-12-31';
export const MIN_WAY = 4000;
const MIN_DRIVE = 1000;
const DRIVE_MOST = 0.6;
const CITY_KMH = 28;
const WALK_TO = 1000;
const OTHER_PENALTY = 4 * 60;
const TRIES = 5;
const KEPT = 2;
export const parkFee = (park, hours) => park.fees[PARK_HOURS.findIndex((h) => hours <= h)] ?? park.fees.at(-1);
export function fromPark(plan, id = PARK) {
if (!plan) return null;
return {
...plan,
legs: plan.legs.map((leg) => (leg.from === START ? { ...leg, from: id } : leg)),
points: { ...plan.points, [START]: null, [id]: plan.points?.[START] ?? null },
};
}
export function createParkRide({ stations, parks, drive, plan, reach, point, full = () => false }) {
const near = new Map();
const stationsNear = (park) => {
if (!near.has(park.id)) near.set(park.id, [...stations.values()].map((s) => [s.id, metresBetween(park, s)]).filter(([, m]) => m <= WALK_TO).map(([id, m]) => [id, walkSeconds(m)]));
return near.get(park.id);
};
const place = (end) => (isPoint(end) ? end : stations.get(end));
const keyOf = (end) => (isPoint(end) ? `${end.lat.toFixed(5)},${end.lng.toFixed(5)}` : end);
const ranked = new Map();
function rank(a, b, to, t) {
const way = metresBetween(a, b);
if (way < MIN_WAY) return [];
const back = reach(to, t);
const out = [];
for (const park of parks()) {
const d = metresBetween(a, park);
if (d < MIN_DRIVE || d > DRIVE_MOST * way || !sameSide(a, park)) continue;
const secs = (d * ROAD_FACTOR) / (CITY_KMH / 3.6) + PARK_LOT;
if (!openAt(park, t + secs)) continue;
const ride = Math.min(...stationsNear(park).map(([id, walk]) => walk + (back.get(id) ?? Infinity)));
if (ride < Infinity) out.push({ park, about: secs + ride + (park.pd ? 0 : OTHER_PENALTY) });
}
return out.sort((x, y) => x.about - y.about).map((x) => x.park);
}
function by(park, from, to, a, t, opts) {
const car = drive(a, park, t);
if (!car || car.none) return null;
const end = t + car.drive + PARK_LOT;
if (!openAt(park, end)) return null;
const rest = fromPark(plan(point(park), to, end, { ...opts, bike: false }));
if (!rest || !rest.legs.some((l) => l.kind === 'ride')) return null;
const leg = {
kind: 'car', from: isPoint(from) ? START : from, to: PARK, start: t, end, park,
drive: car.drive, metres: car.metres, path: car.path, fuel: car.fuel, tolls: car.tolls, toll: car.toll, co2: car.co2,
};
return {
...rest,
legs: [leg, ...rest.legs],
points: { ...rest.points, [START]: isPoint(from) ? from : null },
depart: t,
firstBoard: t,
leaveBy: t + Math.max(60, rest.leaveBy - end),
duration: rest.arrive - t,
park,
};
}
function find(from, to, t, opts = {}) {
const a = place(from);
const b = place(to);
if (!a || !b || !parks().length) return null;
const key = `${keyOf(from)}>${keyOf(to)}|${Math.floor(t / 3600)}|${opts.stepFree ? 1 : 0}${opts.avoid ? 1 : 0}`;
if (!ranked.has(key)) {
if (ranked.size >= 12) ranked.delete(ranked.keys().next().value);
ranked.set(key, { list: rank(a, b, to, t), best: null });
}
const r = ranked.get(key);
const free = (list) => list.filter((p) => !full(p)).slice(0, TRIES);
const tries = r.best && free(r.best).length ? free(r.best) : free(r.list);
const found = tries.map((park) => by(park, from, to, a, t, opts)).filter(Boolean);
found.sort((x, y) => x.arrive + (x.park.pd ? 0 : OTHER_PENALTY) - y.arrive - (y.park.pd ? 0 : OTHER_PENALTY));
if (!r.best && found.length) r.best = found.slice(0, KEPT).map((p) => p.park);
return found[0] ?? null;
}
find.clear = () => {
ranked.clear();
near.clear();
};
return find;
}
