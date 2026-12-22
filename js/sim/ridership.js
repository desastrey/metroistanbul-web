// Real passenger numbers turned into where and when simulated trips start and end.
//
// data/ridership.json (built by tools/build_ridership.py) holds İstanbulkart entries per
// station and hour of a weekday, a Saturday, a Sunday and three kinds of holiday, from İBB's open data:
//
//   - When: trips start across the network at the rate of real first boardings at that
//     time of that day of the week, one simulated passenger for every RIDERSHIP.scale real ones.
//   - Where from: each station's share of the first boardings in that half hour. Most changes
//     inside the network aren't marked as such in the data (at the Metrobüs none is), so counting every
//     entry as a new trip and then adding the simulation's own changes filled the lines twice:
//     `starts` is the share of a station's entries that begin a trip (calibration.js fitStarts,
//     written by tools/fit_ridership.py; none: all of them).
//   - Where to: the data only counts people tapping in, not out. A station attracts trips
//     in proportion to its boardings at the "return" time of day (whoever boards somewhere
//     at 18:00 mostly arrived there around 08:30: a business district), blended with its
//     daily total (RIDERSHIP.returnShare).
//
// Stations without data (opened later, what-if lines) get an estimate: their size weight
// (passengers.js) times the median boardings per unit of weight of the stations with data,
// spread over the day like the network as a whole.

import { crowdDay } from './calendar.js';
import { RIDERSHIP } from './config.js';

const SLOTS = 48; // half hours: samplers are cached per day type and half hour
const DAY_TYPES = 6; // weekday, Saturday, Sunday; a religious holiday, a national one, the eve of one

export const dayTypeOf = (t) => crowdDay(Math.floor(t / 86400));
const hourOf = (t) => (((t % 86400) + 86400) % 86400) / 3600;

// Value at hour x (0–24, fractional) from 24 hourly values, each the average over its
// hour: linear between hour midpoints, wrapping round midnight.
function at(hours, x) {
  const y = x - 0.5;
  const i = Math.floor(y);
  const f = y - i;
  const a = hours[(i + 24) % 24];
  const b = hours[(i + 25) % 24];
  return a + (b - a) * f;
}

// Weighted random index from weights (null if they are all zero).
function sampler(weights) {
  const cum = new Float64Array(weights.length);
  let sum = 0;
  weights.forEach((w, i) => (cum[i] = sum += w));
  if (!(sum > 0)) return null;
  return () => {
    const r = Math.random() * sum;
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= r) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}

function median(values) {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : 0;
}

// raw: data/ridership.json; stationIds and sizeWeights: parallel arrays (passengers.js).
// Returns null without data.
export function createRidership(raw, stationIds, sizeWeights) {
  if (!raw?.stations) return null;
  const n = stationIds.length;
  // (A kind of day the file hasn't got, as before the holidays were in it, is like a Sunday.)
  const full = (list) => Array.from({ length: DAY_TYPES }, (_, d) => list[d] ?? list[2]);
  const known = stationIds.map((id) => (raw.stations[id] ? { origins: full(raw.stations[id].origins).map((hours) => hours.map((v) => v * (raw.stations[id].starts ?? 1))), entries: full(raw.stations[id].entries) } : null));
  if (!known.some(Boolean)) return null;

  // Average shape of a day (shares per hour) over the stations with data, per day type.
  const shape = [];
  for (let d = 0; d < DAY_TYPES; d++) {
    const sum = new Array(24).fill(0);
    for (const k of known) if (k) k.origins[d].forEach((v, h) => (sum[h] += v));
    const total = sum.reduce((a, b) => a + b, 0) || 1;
    shape.push(sum.map((v) => v / total));
  }
  // Boardings per unit of size weight (median), to estimate stations without data.
  const perWeight = [];
  for (let d = 0; d < DAY_TYPES; d++) {
    perWeight.push(median(known.map((k, i) => (k && sizeWeights[i] > 0 ? k.origins[d].reduce((a, b) => a + b, 0) / sizeWeights[i] : 0))));
  }

  // origins[i][d]: 24 hourly first boardings; daily[i][d]: their sum; entries[i]: [3] daily totals or null.
  const origins = known.map((k, i) => (k ? k.origins : shape.map((s, d) => s.map((v) => v * sizeWeights[i] * perWeight[d]))));
  const daily = origins.map((o) => o.map((hours) => hours.reduce((a, b) => a + b, 0)));
  const network = [];
  for (let d = 0; d < DAY_TYPES; d++) {
    const sum = new Array(24).fill(0);
    for (const o of origins) o[d].forEach((v, h) => (sum[h] += v));
    network.push(sum);
  }

  const cache = new Map();
  const slotHour = (s) => (s + 0.5) / 2;
  function originSampler(d, s) {
    const key = `o${d}-${s}`;
    if (!cache.has(key)) cache.set(key, sampler(origins.map((o) => at(o[d], slotHour(s)))));
    return cache.get(key);
  }
  function destSampler(d, s) {
    const key = `d${d}-${s}`;
    if (!cache.has(key)) {
      const back = (((RIDERSHIP.returnHourSum - slotHour(s)) % 24) + 24) % 24;
      const ret = origins.map((o) => at(o[d], back));
      const retSum = ret.reduce((a, b) => a + b, 0);
      const daySum = daily.reduce((a, o) => a + o[d], 0) || 1;
      const share = retSum > 0 ? RIDERSHIP.returnShare : 0;
      cache.set(key, sampler(ret.map((v, i) => (share ? (share * v) / retSum : 0) + ((1 - share) * daily[i][d]) / daySum)));
    }
    return cache.get(key);
  }
  const slotOf = (t) => Math.min(SLOTS - 1, Math.floor(hourOf(t) * 2));
  const indexOf = new Map(stationIds.map((id, i) => [id, i]));

  return {
    scale: RIDERSHIP.scale,
    month: raw.month,
    // Real first boardings per hour across the network at time t (all stations of this network).
    realRate: (t) => at(network[dayTypeOf(t)], hourOf(t)),
    // Simulated passengers per second starting at time t.
    rate: (t) => at(network[dayTypeOf(t)], hourOf(t)) / 3600 / RIDERSHIP.scale,
    // Station indexes (into stationIds) for a trip starting at time t; dest() is given the
    // origin's index so it can retry for a different station.
    origin(t) {
      const pick = originSampler(dayTypeOf(t), slotOf(t));
      return pick ? pick() : null;
    },
    destSampler: (t) => destSampler(dayTypeOf(t), slotOf(t)),
    // A station's real numbers for the day of time t: { hours: trips started per hour (`starts`),
    // entries: all entries that day, estimated: true without data }, or null.
    station(id, t) {
      const i = indexOf.get(id);
      if (i === undefined) return null;
      const d = dayTypeOf(t);
      return { hours: origins[i][d], entries: known[i] ? known[i].entries[d] : null, estimated: !known[i] };
    },
  };
}
