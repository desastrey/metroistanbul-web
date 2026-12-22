// Park and ride: driving to a car park near a station (data/parks.js: İSPARK's, its own Park Et
// Devam Et ones first) and going on by train, as one journey of the route planner.
//
// createParkRide({ stations, parks(), drive(a, b, t) (car.js carTrip), plan(from, to, t, opts) and
//   reach(from, t) (planner.js), point(park) (the car park as a planner's point), full(park) })
//   -> find(from, to, t, opts) -> a journey like planner.plan's, or null.
//   from, to: station ids or points; opts: the planner's. Its first leg is
//     { kind: 'car', from, to: PARK, start, end, drive (s at the wheel, the rest is parking),
//       metres, path ([[lat, lng]] | null), fuel, tolls, toll, co2, park }
//   and then the planner's legs from the car park, PARK where they say START; points has the car
//   park at PARK. full(park): nothing free there now, leave it out.
//
// Which car park: those on this side of the Bosphorus, with the greater part of the way left to
// the train (DRIVE_MOST), open when the car gets there. They are ranked by an estimate (the
// straight line at CITY_KMH, parking, the walk, and the train's time the other way round from the
// destination, from one search), the first TRIES worked out along the roads and the timetable,
// and the one that gets there first taken; a car park that isn't a park and ride one counts
// OTHER_PENALTY later. The ranking is kept for the hour, with the KEPT best of it: searching for
// an arrival time asks for a dozen departures.

import { PARK_HOURS } from './car.js';
import { openAt } from '../data/parks.js';
import { START } from './planner.js';
import { isPoint, metresBetween, ROAD_FACTOR, sameSide, walkSeconds } from './points.js';

export const PARK = '@park';
export const PARK_LOT = 4 * 60; // s: into the car park, a space, out of the car
// Half price at İSPARK's park and ride car parks for a car whose plate is in the İstanbulkart app
// and whose driver goes on by public transport, by İSPARK's campaign page (19 March 2024 –
// 31 December 2026, no longer date given as of 22 December 2026; which of them take part isn't listed): said, not counted.
export const PD_HALF_UNTIL = '2026-12-31';

export const MIN_WAY = 4000; // m in a straight line: nearer than that nobody leaves the car half-way
const MIN_DRIVE = 1000; // m: a car park closer than that is a walk
const DRIVE_MOST = 0.6; // of the straight way, to the car park at most
const CITY_KMH = 28;
const WALK_TO = 1000; // m in a straight line from the car park to a station
const OTHER_PENALTY = 4 * 60;
const TRIES = 5;
const KEPT = 2;

// TL for so many hours at a car park.
export const parkFee = (park, hours) => park.fees[PARK_HOURS.findIndex((h) => hours <= h)] ?? park.fees.at(-1);

// A journey of the planner from the car park, its start named PARK: for one planned from there (or
// from a bus stop on the way of another, by its own id).
export function fromPark(plan, id = PARK) {
  if (!plan) return null;
  return {
    ...plan,
    legs: plan.legs.map((leg) => (leg.from === START ? { ...leg, from: id } : leg)),
    points: { ...plan.points, [START]: null, [id]: plan.points?.[START] ?? null },
  };
}

export function createParkRide({ stations, parks, drive, plan, reach, point, full = () => false }) {
  const near = new Map(); // park id -> [[station id, s on foot]]
  const stationsNear = (park) => {
    if (!near.has(park.id)) near.set(park.id, [...stations.values()].map((s) => [s.id, metresBetween(park, s)]).filter(([, m]) => m <= WALK_TO).map(([id, m]) => [id, walkSeconds(m)]));
    return near.get(park.id);
  };
  const place = (end) => (isPoint(end) ? end : stations.get(end));
  const keyOf = (end) => (isPoint(end) ? `${end.lat.toFixed(5)},${end.lng.toFixed(5)}` : end);
  const ranked = new Map(); // what was asked -> { list, best }: the last few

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
  // The roads or the streets are in: choose again along them.
  find.clear = () => {
    ranked.clear();
    near.clear();
  };
  return find;
}
