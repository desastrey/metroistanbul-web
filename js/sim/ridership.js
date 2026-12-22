// Real passenger numbers turned into where and when simulated trips start and end.
//
// data/ridership.json (built by tools/build_ridership.py) holds İstanbulkart entries per
// station and hour of a weekday, a Saturday, a Sunday and three kinds of holiday, over a year, and how
// each month differs from it, from İBB's open data:
//
//   - When: trips start across the network at the rate of real first boardings at that
//     time of that day of the week in that month (calendar.js monthOf; none: the year's average),
//     one simulated passenger for every RIDERSHIP.scale real ones.
//   - Where from: each station's share of the first boardings in that half hour. Most changes
//     inside the network aren't marked as such in the data (at the Metrobüs none is), so counting every
//     entry as a new trip and then adding the simulation's own changes filled the lines twice:
//     `starts` is how many trips begin at a station for one of its `origins` (calibration.js fitGates,
//     written by tools/fit_ridership.py; none: one).
//   - Where to: the data only counts people tapping in, not out. A station draws trips
//     in proportion to its boardings at the "return" time of day (whoever boards somewhere
//     at 18:00 mostly arrived there around 08:30: a business district), blended with its
//     daily total (RIDERSHIP.returnShare). From which station they come: tripPairs.js.
//
// Stations without data (opened later, what-if lines) get an estimate: their size weight
// (passengers.js) times the median boardings per unit of weight of the stations with data,
// spread over the day and the year like the network as a whole.

import { crowdDay, monthOf } from './calendar.js';
import { RIDERSHIP } from './config.js';

const SLOTS = 48; // half hours: samplers are cached per day type and half hour
const DAY_TYPES = 6; // weekday, Saturday, Sunday; a religious holiday, a national one, the eve of one

export const dayTypeOf = (t) => crowdDay(Math.floor(t / 86400));
const ORDINARY = 3; // the kinds of day with a season: a holiday's numbers are of its own dates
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
  // How a month (1–12) differs from the year on an ordinary day, station by station: 1 as the year.
  // Those without data go by the whole network.
  const seasons = Array.from({ length: ORDINARY }, (_, d) => Array.from({ length: 12 }, (_, m) => {
    let sum = 0;
    let total = 0;
    const own = stationIds.map((id, i) => {
      const f = raw.stations[id]?.months?.[d]?.[m];
      if (f === undefined) return null;
      sum += daily[i][d] * f;
      total += daily[i][d];
      return f / 100;
    });
    const all = total > 0 ? sum / total / 100 : 1;
    return own.map((f) => f ?? all);
  }));
  const season = (i, d, m) => (m === null || d >= ORDINARY ? 1 : seasons[d][m - 1][i]);

  const cache = new Map();
  // The network's boardings hour by hour on a day of kind d in month m.
  function network(d, m) {
    const key = `n${d}-${m}`;
    if (!cache.has(key)) {
      const sum = new Array(24).fill(0);
      origins.forEach((o, i) => o[d].forEach((v, h) => (sum[h] += v * season(i, d, m))));
      cache.set(key, sum);
    }
    return cache.get(key);
  }
  const slotHour = (s) => (s + 0.5) / 2;
  function originSampler(d, m, s) {
    const key = `o${d}-${m}-${s}`;
    if (!cache.has(key)) cache.set(key, sampler(origins.map((o, i) => at(o[d], slotHour(s)) * season(i, d, m))));
    return cache.get(key);
  }
  function arrivals(d, m, s) {
    const key = `a${d}-${m}-${s}`;
    if (!cache.has(key)) {
      const back = (((RIDERSHIP.returnHourSum - slotHour(s)) % 24) + 24) % 24;
      const ret = origins.map((o, i) => at(o[d], back) * season(i, d, m));
      const retSum = ret.reduce((a, b) => a + b, 0);
      const day = daily.map((o, i) => o[d] * season(i, d, m));
      const daySum = day.reduce((a, b) => a + b, 0) || 1;
      const share = retSum > 0 ? RIDERSHIP.returnShare : 0;
      cache.set(key, ret.map((v, i) => (share ? (share * v) / retSum : 0) + ((1 - share) * day[i]) / daySum));
    }
    return cache.get(key);
  }
  function destSampler(d, m, s) {
    const key = `d${d}-${m}-${s}`;
    if (!cache.has(key)) cache.set(key, sampler(arrivals(d, m, s)));
    return cache.get(key);
  }
  const slotOf = (t) => Math.min(SLOTS - 1, Math.floor(hourOf(t) * 2));
  const monthAt = (t) => monthOf(Math.floor(t / 86400));
  const indexOf = new Map(stationIds.map((id, i) => [id, i]));

  return {
    scale: RIDERSHIP.scale,
    // Which numbers a time has: { year, month (1–12; null: the year's average, or a holiday's) }.
    from: (t) => ({ year: raw.year, month: dayTypeOf(t) < ORDINARY ? monthAt(t) : null }),
    // Real first boardings per hour across the network at time t (all stations of this network).
    realRate: (t) => at(network(dayTypeOf(t), monthAt(t)), hourOf(t)),
    // The most of that in any hour of the year's months.
    peakRate: () => Math.max(...Array.from({ length: 12 }, (_, m) => Math.max(...network(0, m + 1)))) / 3600 / RIDERSHIP.scale,
    // Simulated passengers per second starting at time t.
    rate: (t) => at(network(dayTypeOf(t), monthAt(t)), hourOf(t)) / 3600 / RIDERSHIP.scale,
    // Station indexes (into stationIds) for a trip starting at time t; dest() is given the
    // origin's index so it can retry for a different station.
    origin(t) {
      const pick = originSampler(dayTypeOf(t), monthAt(t), slotOf(t));
      return pick ? pick() : null;
    },
    destSampler: (t) => destSampler(dayTypeOf(t), monthAt(t), slotOf(t)),
    // The share of the trips at time t that end at each station (the same array for the whole half hour).
    arrivals: (t) => arrivals(dayTypeOf(t), monthAt(t), slotOf(t)),
    // Trips that end at station i a weekday (as many as start there), or null where its numbers aren't
    // its own count: an estimate, or with a closed station's added (closures.js moveRidership).
    counted: (i) => (known[i] && !raw.stations[stationIds[i]].moved ? daily[i][0] : null),
    // A station's real numbers for the day of time t: { hours: trips started per hour (`starts`),
    // entries: all entries that day, estimated: true without data }, or null.
    station(id, t) {
      const i = indexOf.get(id);
      if (i === undefined) return null;
      const d = dayTypeOf(t);
      const f = season(i, d, monthAt(t));
      return { hours: origins[i][d].map((v) => v * f), entries: known[i] ? known[i].entries[d] * f : null, estimated: !known[i] };
    },
  };
}
