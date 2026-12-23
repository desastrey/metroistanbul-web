// Places off the network: a point on the map (or where you are) as the start or end of a
// journey (planner.js), joined on foot to the stations around it.
//
// A point is { lat, lng } (and, once placed on the map, x, y and the rest: main.js).
// walkLinks(stations, point) -> [{ id, metres, seconds }], nearest first: every station within
// WALK_REACH in a straight line, or, with none that close, the WALK_MORE nearest up to
// WALK_FAR; none beyond that (no station within walking distance). Only stations on the same
// side of the Bosphorus: no one walks across it (the bridges have no footway).
// bikeLinks(stations, point) -> [{ id, metres, seconds, bike: true }]: stations within BIKE_REACH
// by bicycle (one's own or a shared one), on the same side, cycling ROAD_FACTOR × the straight
// line at BIKE_KMH plus BIKE_LOCK, where that is quicker than walking there.
// accessLinks(stations, point, bike) -> walkLinks, and with bike the bikeLinks too (the quicker
// way to each station).
// Once the streets are loaded (walkgraph.js) these go along them: metres along the streets at
// STREET_M_PER_MIN (and BIKE_KMH), each link with street: true; a station whose way along the
// streets is far longer than the straight line (DETOUR: most likely joined to the wrong street,
// across the tracks from its entrances) is reckoned straight, as is everything when the point
// is far from any street.
// onFoot(stations, point) -> [{ id, metres, seconds, street? }], nearest first: every station up to
//   STREET_FAR away along the streets, or all of the point's side in a straight line (where there is
//   none, or before the streets are loaded): Near me.
// allTheWay(a, b, kind, far, free) -> { metres, seconds, street } | null: on foot ('walk', up to
//   far = WALK_FAR in a straight line) or by bicycle ('bike', BIKE_ALL_FAR) from one place to
//   another.
// legStreetPath(leg, plan, stations) -> [[lat, lng]] | null: a walk or bicycle leg of a journey
//   (planner.js) along the streets, the way its time was reckoned (null: straight).
//
// Step-free (free: the route planner's "Step-free", walkgraph.js): walks along streets without
// steps, the way along them taken however long it is against the straight line (up to
// FREE_DETOUR all the way): a long way round the stairs is the way. A place joined to the
// streets with no station within reach without steps has no walk to a station (not a straight
// line); one no street comes near, or before the streets are loaded, still walks straight.

import { sideOf } from './crossings.js';
import { joinsStreets, streetBetween, streetsFrom } from './walkgraph.js';

export const WALK_M_PER_MIN = 75; // straight-line metres a minute: ~1.25 × that along streets, at 1.55 m/s
const WALK_REACH = 1500; // m (20 minutes' walk)
export const WALK_FAR = 4000; // m (53 minutes' walk)
const WALK_MORE = 3;

export const metresBetween = (a, b) => Math.hypot((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180) * 111320, (b.lat - a.lat) * 110574);
export const walkSeconds = (metres) => (metres / WALK_M_PER_MIN) * 60;
export const isPoint = (end) => end !== null && typeof end === 'object';
// A leg of a journey (planner.js) on one's own: on foot, by bicycle, by car to a car park
// (parkRide.js); the others are on a train, a boat or a bus, and paid for.
export const onOwn = (leg) => leg.kind !== 'ride' && leg.kind !== 'bus';
export const sameSide = (a, b) => sideOf(a.lat, a.lng) === sideOf(b.lat, b.lng);

export const ROAD_FACTOR = 1.35; // streets against the straight line (Istanbul's hills and water)
export const BIKE_KMH = 14; // along the streets, hills included
export const BIKE_LOCK = 120; // s: unlocking at the start and locking at the end
const BIKE_REACH = 4000; // m in a straight line, to a station
// Seconds to cycle `metres` of straight line.
export const bikeSeconds = (metres) => (metres * ROAD_FACTOR) / ((BIKE_KMH * 1000) / 3600);

// ---- Along the streets ----
export const STREET_M_PER_MIN = 84; // 1.4 m/s (5 km/h)
const STREET_REACH = 2000; // m along the streets (about WALK_REACH in a straight line)
const STREET_FAR = 5500; // m along the streets, when no station is within STREET_REACH
const BIKE_STREET_REACH = 5500;
export const BIKE_ALL_FAR = 15000; // m in a straight line: cycling all the way is tried up to this
const DETOUR = (straight) => straight * 2.5 + 300; // m: longer along the streets, reckoned straight
const FREE_DETOUR = (straight) => straight * 4 + 500; // m: the furthest a step-free way all the way is looked for
const CORRIDOR_M = 300; // m: a change on foot between stations closer than this isn't drawn on the streets
export const streetSeconds = (metres) => (metres / STREET_M_PER_MIN) * 60;
const bikeStreetSeconds = (metres) => metres / ((BIKE_KMH * 1000) / 3600);

// Stations within `reach` of the point along the streets: [{ id, metres (along the streets) }],
// or null when the point is far from any street (or the streets aren't loaded). free: step-free.
function alongStreets(stations, point, reach, free = false) {
  const from = streetsFrom(point, reach, free);
  if (!from) return null;
  const out = [];
  for (const s of stations.values()) {
    const straight = metresBetween(point, s);
    if (straight > reach || !sameSide(point, s)) continue;
    const r = from.to(s);
    if (!r || r.metres > reach) continue;
    out.push(free || r.metres <= DETOUR(straight) ? { id: s.id, metres: r.metres, street: true } : { id: s.id, metres: straight * 1.25, straight });
  }
  return out.sort((a, b) => a.metres - b.metres);
}
const walkOf = (x) => ({ ...x, seconds: x.street ? streetSeconds(x.metres) : walkSeconds(x.straight) });

export function walkLinks(stations, point, free = false) {
  const near = alongStreets(stations, point, STREET_REACH, free);
  if (near?.length) return near.map(walkOf);
  const far = near && alongStreets(stations, point, STREET_FAR, free);
  if (far?.length) return far.slice(0, WALK_MORE).map(walkOf);
  return free && near ? [] : straightWalkLinks(stations, point);
}

export function onFoot(stations, point) {
  const near = alongStreets(stations, point, STREET_FAR);
  if (near?.length) return near.map(walkOf);
  return [...stations.values()].filter((s) => sameSide(point, s)).map((s) => {
    const metres = metresBetween(point, s);
    return { id: s.id, metres, seconds: walkSeconds(metres) };
  }).sort((a, b) => a.metres - b.metres);
}

function straightWalkLinks(stations, point) {
  const all = [];
  for (const s of stations.values()) {
    const metres = metresBetween(point, s);
    if (metres <= WALK_FAR && sameSide(point, s)) all.push({ id: s.id, metres, seconds: walkSeconds(metres) });
  }
  all.sort((a, b) => a.metres - b.metres);
  const close = all.filter((x) => x.metres <= WALK_REACH);
  return close.length ? close : all.slice(0, WALK_MORE);
}

export function bikeLinks(stations, point) {
  const streets = alongStreets(stations, point, BIKE_STREET_REACH);
  if (streets) {
    const out = [];
    for (const x of streets) {
      if (!x.street) continue;
      const seconds = bikeStreetSeconds(x.metres) + BIKE_LOCK;
      if (seconds < streetSeconds(x.metres)) out.push({ id: x.id, metres: x.metres, seconds, bike: true, street: true });
    }
    return out;
  }
  const all = [];
  for (const s of stations.values()) {
    const metres = metresBetween(point, s);
    if (metres > BIKE_REACH || !sameSide(point, s)) continue;
    const seconds = bikeSeconds(metres) + BIKE_LOCK;
    if (seconds < walkSeconds(metres)) all.push({ id: s.id, metres, seconds, bike: true });
  }
  return all.sort((a, b) => a.metres - b.metres);
}

export function accessLinks(stations, point, bike = false, free = false) {
  const walks = walkLinks(stations, point, free);
  if (!bike || free) return walks;
  const best = new Map(walks.map((w) => [w.id, w]));
  for (const b of bikeLinks(stations, point)) if (!best.has(b.id) || b.seconds < best.get(b.id).seconds) best.set(b.id, b);
  return [...best.values()].sort((a, b) => a.metres - b.metres);
}

// On foot or by bicycle all the way from a to b (points or stations).
export function allTheWay(a, b, kind = 'walk', far = kind === 'bike' ? BIKE_ALL_FAR : WALK_FAR, free = false) {
  if (!a || !b || !sameSide(a, b)) return null;
  const straight = metresBetween(a, b);
  if (straight > far) return null;
  const st = streetBetween(a, b, (free ? FREE_DETOUR : DETOUR)(straight), free);
  // (step-free, both on the streets: no way without steps)
  if (!st && free && joinsStreets(a, true) && joinsStreets(b, true)) return null;
  const street = Boolean(st);
  const metres = st ? st.metres : straight * (kind === 'bike' ? ROAD_FACTOR : 1.25);
  const seconds = kind === 'bike' ? (st ? bikeStreetSeconds(metres) : bikeSeconds(straight)) + BIKE_LOCK : st ? streetSeconds(metres) : walkSeconds(straight);
  return { metres, seconds, street };
}

export function legStreetPath(leg, plan, stations) {
  if (leg.kind !== 'walk' && leg.kind !== 'bike') return null;
  const pointA = plan.points?.[leg.from];
  const pointB = plan.points?.[leg.to];
  const a = pointA ?? stations.get(leg.from);
  const b = pointB ?? stations.get(leg.to);
  if (!a || !b) return null;
  const straight = metresBetween(a, b);
  const free = Boolean(plan.stepFree);
  // From (or to) a point: from the search its links came from (walkLinks / bikeLinks); all the
  // way (planner.js leg.all), as allTheWay found it.
  const one = leg.all ? null : pointA && !pointB ? [a, b, false] : pointB && !pointA ? [b, a, true] : null;
  if (one) {
    const [root, other, back] = one;
    const reaches = leg.kind === 'bike' ? [BIKE_STREET_REACH] : [STREET_REACH, STREET_FAR];
    for (const reach of reaches) {
      const r = straight <= reach ? streetsFrom(root, reach, free)?.to(other) : null;
      if (r && r.metres <= reach) return free || r.metres <= DETOUR(straight) ? (back ? r.path().reverse() : r.path()) : null;
    }
    return null;
  }
  // Between two stations (a change on foot: closer than CORRIDOR_M it's most likely through a
  // passage underground, left straight) or two points (all the way).
  if (!pointA && !pointB && straight < CORRIDOR_M) return null;
  const st = streetBetween(a, b, (free && leg.all ? FREE_DETOUR : DETOUR)(straight), free && leg.all);
  return st ? st.path : null;
}

// Whether a place is on the water: inside an odd number of rings ([[lng, lat]]: the sea and
// the lakes, loader.js loadCoastline, drawn even-odd the same way).
export function onWater(rings, lat, lng) {
  let inside = false;
  for (const ring of rings ?? []) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

// In links: "lat,lng" to 5 decimals (about a metre), and after "~" the name of a place found
// by name (p.named: the search boxes), without commas, colons or tildes.
export const formatPoint = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}${p.named && p.label ? `~${p.label.replace(/[,:~]/g, ' ').trim()}` : ''}`;
export function parsePoint(text) {
  const m = /^(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)(?:~(.+))?$/.exec(text ?? '');
  return m ? { lat: Number(m[1]), lng: Number(m[2]), label: m[3] ?? null } : null;
}
