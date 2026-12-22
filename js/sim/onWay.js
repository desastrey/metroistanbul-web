// A live journey against where one really is (ui/guide.js, with the phone's location): still on the
// platform with the train gone, behind the timetable, past the stop, or somewhere else.
//
// wayOf(plan, { stations, shiftOf }) -> the plan's legs as places and times (for judge)
//   shiftOf(leg) -> { board, arrive }: how many seconds late the ride is known to be
// judge(way, t, fix) -> { kind, k (the leg), … } or null: the fix can't tell
//   fix: { lat, lng, accuracy (m) }
//   kind: 'ok'
//       | 'missed'                  at the stop leg k was to be boarded at, the train gone
//       | 'late', late (s)          in leg k's vehicle, behind its times
//       | 'passed', id (a station, or a bus stop: search.js)  ridden on past the stop to get off at
//       | 'off'                     away from the way altogether
// Below ground a phone knows its place roughly or not at all: a fix worse than ACCURACY isn't
// judged, and the distances allowed grow with how rough it is.

import { busNet } from './busnet.js';
import { END, START } from './planner.js';
import { metresBetween, onOwn } from './points.js';
import { busStopId } from './search.js';

export const ACCURACY = 200; // m
const AT_STOP = 180; // m: at the station (its entrances are this far from its middle)
const BESIDE = 500; // m from the straight line between two stops: on that stretch
const BESIDE_SEA = 1200; // m: a boat keeps off the shore
const ASTRAY = 900; // m from the way on foot
const GONE = 90; // s after a train left: missed, if still at the stop
export const LATE = 150; // s behind: worth saying
const PAST = 600; // m beyond the stop to get off at

// Where between two places ({ lat, lng }) a point is nearest: { d (m), f (0–1) }.
function nearestOn(p, a, b) {
  const kx = Math.cos((a.lat * Math.PI) / 180) * 111320;
  const ky = 110574;
  const [bx, by, px, py] = [(b.lng - a.lng) * kx, (b.lat - a.lat) * ky, (p.lng - a.lng) * kx, (p.lat - a.lat) * ky];
  const len = bx * bx + by * by;
  const f = len ? Math.max(0, Math.min(1, (px * bx + py * by) / len)) : 0;
  return { d: Math.hypot(px - f * bx, py - f * by), f };
}

export function wayOf(plan, { stations, shiftOf = () => ({ board: 0, arrive: 0 }) }) {
  const place = (id) => plan.points?.[id] ?? (id === START || id === END ? null : stations.get(id)) ?? null;
  return plan.legs.map((leg, k) => {
    const [from, to] = [place(leg.from), place(leg.to)];
    if (onOwn(leg)) return { k, own: true, start: leg.start, end: leg.end, from, to };
    const s = shiftOf(leg);
    const start = leg.board + s.board;
    const end = leg.arrive + s.arrive;
    // Its stops with the time it is at each: the timetable's, stretched by the delay known; else (a
    // loop's two trips, a bus between stations) by the distance.
    const stops = leg.stops.map((id) => ({ id, ...place(id) })).filter((x) => Number.isFinite(x.lat));
    const profile = leg.kind === 'ride' && !leg.then ? leg.svc.profile.stops : null;
    const i = profile ? leg.svc.stopIndex.get(leg.from) : undefined;
    const j = profile ? leg.svc.stopIndex.get(leg.to) : undefined;
    let onward = [];
    let at;
    if (i !== undefined && j !== undefined && j > i) {
      const nominal = new Map(profile.slice(i, j + 1).map((x) => [x.station.id, x.depart - profile[i].depart]));
      const whole = profile[j].arrive - profile[i].depart;
      at = (x, n) => (n === stops.length - 1 ? 1 : (nominal.get(x.id) ?? 0) / whole);
      onward = profile.slice(j + 1).map((x) => ({ id: x.station.id, lat: x.station.lat, lng: x.station.lng }));
    } else if (leg.times) {
      at = (_, n) => (leg.times[n] - leg.board) / (leg.arrive - leg.board || 1);
      const net = busNet();
      const { pStart, seqStop } = net;
      for (let s = pStart[leg.pattern] + leg.j + 1; s < pStart[leg.pattern + 1]; s++) onward.push({ id: busStopId(seqStop[s]), lat: net.lat[seqStop[s]], lng: net.lng[seqStop[s]] });
    } else {
      const along = [0];
      for (let n = 1; n < stops.length; n++) along.push(along[n - 1] + metresBetween(stops[n - 1], stops[n]));
      at = (_, n) => along[n] / (along.at(-1) || 1);
    }
    stops.forEach((x, n) => (x.t = start + Math.min(1, at(x, n)) * (end - start)));
    return { k, own: false, start, end, from, to, stops, onward, beside: leg.kind === 'ride' && leg.line.type === 'ferry' ? BESIDE_SEA : BESIDE };
  });
}

// Where along a ride a place is: { d (m off it), t (when the timetable has it there) }.
function along(ride, fix) {
  let best = { d: Infinity, t: ride.start };
  for (let n = 1; n < ride.stops.length; n++) {
    const [a, b] = [ride.stops[n - 1], ride.stops[n]];
    const { d, f } = nearestOn(fix, a, b);
    if (d < best.d) best = { d, t: a.t + f * (b.t - a.t) };
  }
  return best;
}

export function judge(way, t, fix) {
  if (!fix || !(fix.accuracy <= ACCURACY)) return null;
  const rough = fix.accuracy;
  let c = -1;
  while (c + 1 < way.length && way[c + 1].start <= t) c++;
  if (c < 0) return { kind: 'ok', k: 0 };
  const leg = way[c];
  const ok = { kind: 'ok', k: leg.k };
  const atStop = (place, more = 0) => Boolean(place) && metresBetween(fix, place) <= AT_STOP + rough + more;

  if (!leg.own && t <= leg.end) {
    if (t < leg.start + GONE) return null; // (it has only just left)
    const { d, t: there } = along(leg, fix);
    const late = t - there;
    if (atStop(leg.from) && !atStop(leg.to) && late > GONE) return { kind: 'missed', k: leg.k };
    if (d > leg.beside + rough) return { kind: 'off', k: leg.k };
    return late > LATE ? { kind: 'late', k: leg.k, late } : ok;
  }
  // A ride is over by its times: off it, still on it, or past the stop.
  const ride = leg.own ? (way[c - 1]?.own === false ? way[c - 1] : null) : leg;
  if (ride && ride.to && !atStop(ride.to, leg.own ? ASTRAY - AT_STOP : 0)) {
    const { d, t: there } = along(ride, fix);
    const past = ride.onward.map((x) => ({ id: x.id, d: metresBetween(fix, x) })).sort((a, b) => a.d - b.d)[0];
    const toStop = metresBetween(fix, ride.to);
    if (past && past.d < toStop && past.d <= AT_STOP + rough && toStop > PAST) return { kind: 'passed', k: ride.k, id: past.id };
    if (atStop(ride.from)) return { kind: 'missed', k: ride.k };
    if (d <= ride.beside + rough && ride.end - there > 60) {
      const late = t - there;
      return late > LATE ? { kind: 'late', k: ride.k, late } : ok;
    }
  }
  if (leg.own && leg.from && leg.to && t <= leg.end + 600) return nearestOn(fix, leg.from, leg.to).d > ASTRAY + rough ? { kind: 'off', k: leg.k } : ok;
  return ok;
}
