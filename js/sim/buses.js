// İETT buses between rail stations (network.buses, from data/buses.json "links"): how often
// one comes and how many people it has room for.
//
// A link is one direction of a bus line: { code, dir, headway, trips, departs, stops:
// [[stationId, seconds from the first]] }. trips: buses reaching its first station in each
// hour of a weekday, a Saturday and a Sunday ([3][24]); departs: when they leave it, in
// minutes after midnight as differences from the one before (İETT's GTFS timetable; a
// bus's time at stop i is that plus its seconds). Without departs a wait is half the
// hour's gap; without trips either (an older buses.json) a bus every `headway` seconds from
// 06:00 to 23:00.
//
// busKey(link) -> "12A/G": the same link in two networks (before and after a closure)
// busesInHour(link, t) -> buses passing its first station in the hour of time t
// busWait(link, i, t) -> seconds someone at its stop i at time t waits (Infinity: none)
// nextBus(link, i, t) -> { time, dep, k }: the first bus at stop i at or after t (dep: when it
//   left the first station; k: its departure, an id), or null within two days
// busBoard(link, i, t) -> { time, dep } | null: the bus someone there at t takes
// busBoardAt(link, s, t, within) -> the same at a bus stop s seconds (at a weekday noon) from
//   the link's first station, one of its path's (by the timetable; null without one)
// busDepartures(link, dayType) -> seconds after midnight its buses leave the first station
// busRoom(link, t) -> real passengers an hour the buses can take on top of their own riders
// busPace(link, t) -> how much longer than at a weekday noon a bus setting off at t takes (traffic:
//   link.pace, percent by day type and hour, from İBB's hourly traffic speeds; 1 without)
// busPaceMax(link) -> the most busPace is for it, any day and hour
// busAt(link, i, dep) -> seconds after leaving the first station at dep that it reaches stop i

import { dayNumber, trafficDay } from './calendar.js';
import { BUS } from './config.js';

const DAY = 86400;
const dayType = (t) => dayNumber(Math.floor(t / DAY));
const roadDay = (t) => trafficDay(Math.floor(t / DAY));
const hourOf = (t) => Math.floor((((t % DAY) + DAY) % DAY) / 3600);

export const busKey = (link) => `${link.code}/${link.dir}`;

export const busPace = (link, t) => (link.pace ? link.pace[roadDay(t)][hourOf(t)] / 100 : 1);
export const busAt = (link, i, dep) => link.stops[i][1] * busPace(link, dep);

export function busesInHour(link, t) {
  if (!link.trips) {
    const h = hourOf(t);
    return h >= 6 && h < 23 ? 3600 / link.headway : 0;
  }
  return link.trips[dayType(t)][hourOf(t)];
}

const decoded = new WeakMap(); // link -> [Float64Array × 3] (departs, in seconds)
export function busDepartures(link, type) {
  if (!link.departs) return null;
  let d = decoded.get(link);
  if (!d) {
    d = link.departs.map((diffs) => {
      let m = 0;
      return Float64Array.from(diffs, (x) => (m += x) * 60);
    });
    decoded.set(link, d);
  }
  return d[type];
}

export const busPaceMax = (link) => paceBounds(link)[1];

// The fewest and most times longer than at a weekday noon any of its buses takes (link.pace).
const paceRange = new WeakMap();
function paceBounds(link) {
  let r = paceRange.get(link);
  if (!r) {
    const all = link.pace ? link.pace.flat().map((x) => x / 100) : [1];
    r = [Math.min(...all), Math.max(...all)];
    paceRange.set(link, r);
  }
  return r;
}

// Traffic stretches a bus's way by the hour it sets off (busPace), so far down the line the
// bus that leaves next isn't always the next one there: where traffic builds up at the turn of
// an hour there is a long gap (16S at Kozyatağı: the 07:50 is there at 08:57, the 08:10 at
// 09:36), and where it eases one can overtake the one before. Every departure that could reach
// stop i at t or after is looked at (from the slowest way there to the quickest), and the one
// there first wins.
export const nextBus = (link, i, t) => nextBusAt(link, link.stops[i][1], t);

function nextBusAt(link, s, t) {
  const [fast, slow] = paceBounds(link);
  const from = t - s * slow; // leaving earlier than this, no bus is there by t
  let best = null;
  // A day's last buses can leave after its midnight (minutes past 1440): the day before counts.
  for (let d = Math.floor(from / DAY) - 1; d <= Math.floor(t / DAY) + 2; d++) {
    const deps = busDepartures(link, dayType(d * DAY));
    const base = d * DAY;
    let lo = 0;
    let hi = deps.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (base + deps[mid] < from) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < deps.length; k++) {
      const dep = base + deps[k];
      // (none leaving later can be there sooner than the best so far)
      if (best && dep + s * fast >= best.time) break;
      const time = dep + s * busPace(link, dep);
      if (time >= t && (!best || time < best.time)) best = { time, dep, k: d * 1000 + k };
    }
    if (best && base + DAY + s * fast >= best.time) break;
  }
  return best;
}

// The bus someone at its stop i at time t takes, within `within` seconds: { time (there), dep
// (when it left the link's first station) } or null. By the timetable (departs); without one,
// half the gap between buses in that hour, or when none run then, the wait until the first
// hour that has one, plus half its gap.
export function busBoard(link, i, t, within = 6 * 3600) {
  if (link.departs) {
    const next = nextBus(link, i, t);
    return next && next.time - t <= within ? next : null;
  }
  const at = t - busAt(link, i, t - link.stops[i][1]); // when the bus would have left the link's first station
  const hour0 = Math.floor(at / 3600) * 3600;
  for (let h = hour0; h < at + within; h += 3600) {
    const n = busesInHour(link, h);
    if (n > 0) {
      const wait = Math.max(0, h - at) + 1800 / n;
      return { time: t + wait, dep: at + wait };
    }
  }
  return null;
}

export function busBoardAt(link, s, t, within = 6 * 3600) {
  if (!link.departs) return null;
  const next = nextBusAt(link, s, t);
  return next && next.time - t <= within ? next : null;
}

// Seconds someone at its stop i at time t waits for a bus (Infinity: none within `within`).
export function busWait(link, i, t, within = 6 * 3600) {
  const b = busBoard(link, i, t, within);
  return b ? b.time - t : Infinity;
}

export const busRoom = (link, t) => busesInHour(link, t) * BUS.vehicle * BUS.spare;
