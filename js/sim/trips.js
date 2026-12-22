// Where passengers start and end their trips.
//
// Every station belongs to a district (the nearest district centre in places.json),
// which has residents (`homes`) and workplaces (`jobs`) in data/demand.json. In the
// morning peak most of the extra trips go from homes to jobs, in the evening back;
// other trips go between any two stations. A station's own size (lines, transfers,
// line type — `baseWeights`) still scales everything. Long trips are less likely
// than short ones (TRIP_LENGTH_KM).
//
// Without district data every trip is "other", weighted by station size only.
//
// With real ridership (ridership.js, data/ridership.json) trips start where real passengers board
// at that time of day instead; districts then only name the station's area. They end where a
// weekday's trips from that station go (tripPairs.js), each station drawing as many more or fewer than
// over a weekday as it does at that time (ridership.js arrivals): in the morning the offices, in the
// evening the homes. Where the way has become longer meanwhile (a line shut, a crowd), some go
// somewhere else. Without data/trips.bin they end where people arrive at that time, near rather than far.

import { COMMUTE_SHARE, TRIP_CHOICE, TRIP_LENGTH_KM } from './config.js';
import { peakShares } from './demand.js';

const DEFAULT_DISTRICT = { homes: 250, jobs: 1 };
const AVG_HOMES = 400; // thousand residents: a district this size counts as 1
const MAX_TRIES = 12;
const HALF_HOURS = 8; // the last ones whose draws are kept

function km(a, b) {
  const rad = Math.PI / 180;
  const dx = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * rad) * 111.32;
  const dy = (b.lat - a.lat) * 110.57;
  return Math.hypot(dx, dy);
}

// Random index from cumulative weights.
function draw(cum) {
  const r = Math.random() * cum[cum.length - 1];
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= r) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function sampler(weights) {
  const cum = new Float64Array(weights.length);
  let sum = 0;
  weights.forEach((w, i) => (cum[i] = sum += w));
  return () => draw(cum);
}

// stationIds, baseWeights: parallel arrays. places: places.json (districts), demand: demand.json,
// ridership: ridership.js model (optional), pairs: tripPairs.js (optional), costOf(originId, destId):
// { seconds, changes } on the network as it runs (routing.js cost).
export function createTripModel(network, stationIds, baseWeights, { places = null, demand = null, ridership = null, pairs = null, costOf = null } = {}) {
  const st = stationIds.map((id) => network.stations.get(id));
  const centres = places?.districts ?? [];
  const districtOf = st.map((s) => {
    let best = null;
    let bestD = Infinity;
    for (const c of centres) {
      const d = km(s, c);
      if (d < bestD) [best, bestD] = [c.name, d];
    }
    return best;
  });
  const info = (name) => (name && demand?.districts?.[name]) || DEFAULT_DISTRICT;

  const homes = baseWeights.map((w, i) => w * (info(districtOf[i]).homes / AVG_HOMES));
  const jobs = baseWeights.map((w, i) => w * info(districtOf[i]).jobs);
  const enabled = Boolean(demand && centres.length);
  const any = enabled ? homes.map((h, i) => h + jobs[i]) : baseWeights;
  const pickHome = sampler(homes);
  const pickJob = sampler(jobs);
  const pickAny = sampler(any);

  // How likely a trip from i to j is kept (0..1): by time and changes on the network, or
  // by distance without a router.
  function keep(i, j) {
    if (!costOf) return Math.exp(-km(st[i], st[j]) / TRIP_LENGTH_KM);
    const c = costOf(stationIds[i], stationIds[j]);
    if (!c) return 0;
    return Math.exp(-(c.seconds + c.changes * TRIP_CHOICE.changeCost) / TRIP_CHOICE.timeScale);
  }

  // Draw a destination from `pick`, preferring ones closer to `origin`; after MAX_TRIES
  // draws, the likeliest of them.
  function destination(origin, pick) {
    let best = -1;
    let bestP = -1;
    for (let k = 0; k < MAX_TRIES; k++) {
      const j = pick();
      if (j === origin) continue;
      const p = keep(origin, j);
      if (Math.random() < p) return j;
      if (p > bestP) [best, bestP] = [j, p];
    }
    return best >= 0 ? best : null;
  }

  // The same with tripPairs.js: from station i at time t.
  const halfHours = new Map(); // arrivals (ridership.js) -> { pull, from: station -> cumulative weights }
  let usual = null; // the trips a weekday to each station
  function halfHour(t) {
    const arrivals = ridership.arrivals(t);
    let x = halfHours.get(arrivals);
    if (!x) {
      // (A station whose own count the pairs weren't made to match: against what they give it.)
      usual ??= Float64Array.from(stationIds, (id, j) => (ridership.counted(j) ?? pairs.total(j)) || Infinity);
      const pull = new Float64Array(usual.length);
      for (let j = 0; j < pull.length; j++) pull[j] = arrivals[j] / usual[j];
      x = { pull, from: [] };
      if (halfHours.size >= HALF_HOURS) halfHours.delete(halfHours.keys().next().value);
      halfHours.set(arrivals, x);
    }
    return x;
  }
  function pairedDestination(i, t) {
    const { pull, from } = halfHour(t);
    let cum = from[i];
    if (!cum) {
      const weight = pairs.from(i);
      cum = from[i] = new Float32Array(weight.length);
      let sum = 0;
      for (let j = 0; j < cum.length; j++) cum[j] = sum += weight[j] * pull[j];
    }
    if (!(cum[cum.length - 1] > 0)) return null;
    let best = null;
    let bestP = -1;
    for (let k = 0; k < MAX_TRIES; k++) {
      const j = draw(cum);
      const p = costOf ? pairs.stays(i, j, costOf(stationIds[i], stationIds[j])) : 1;
      if (p >= 1 || Math.random() < p) return j;
      if (p > bestP) [best, bestP] = [j, p];
    }
    return best;
  }

  // What kind of trips start at time t: { toWork, toHome, other } (sums to 1), or null
  // with real ridership (which doesn't tell commuting from other trips).
  function mix(t) {
    if (ridership) return null;
    if (!enabled) return { toWork: 0, toHome: 0, other: 1 };
    const { morning, evening } = peakShares(t);
    const toWork = COMMUTE_SHARE * morning;
    const toHome = COMMUTE_SHARE * evening;
    return { toWork, toHome, other: 1 - toWork - toHome };
  }

  return {
    mix,
    // One trip starting at time t: { origin, dest, kind } (station ids), or null.
    pick(t) {
      if (ridership) {
        const o = ridership.origin(t);
        const to = pairs ? null : ridership.destSampler(t);
        const d = o === null ? null : pairs ? pairedDestination(o, t) : to && destination(o, to);
        return d === null ? null : { origin: stationIds[o], dest: stationIds[d], kind: 'other' };
      }
      const m = mix(t);
      const r = Math.random();
      let kind = 'other';
      let from = pickAny;
      let to = pickAny;
      if (r < m.toWork) [kind, from, to] = ['work', pickHome, pickJob];
      else if (r < m.toWork + m.toHome) [kind, from, to] = ['home', pickJob, pickHome];
      const o = from();
      const d = destination(o, to);
      return d === null ? null : { origin: stationIds[o], dest: stationIds[d], kind };
    },
    // { district, homes, jobs } for a station (homes/jobs of its district), or null.
    areaOf(stationId) {
      const i = stationIds.indexOf(stationId);
      if (i < 0 || !districtOf[i]) return null;
      return { district: districtOf[i], ...info(districtOf[i]) };
    },
  };
}
