// How well the simulation's trips match what lines really carry: a sample of a day's trips
// is routed (routing.js, fastest route) and each line counts the trips that ride it, set
// against İstanbulkart validations per line (ridership.json "lines", built by
// tools/build_ridership.py). A card is tapped at almost every change of line in İstanbul,
// so validations are close to boardings per line.
//
// compareLines({ sampleTrip, rate, scale, router, lines, dayStart, dayType, samples })
//   lines: ridership.json "lines" ({ "M1A+M1B": [weekday, saturday, sunday] });
//   dayType: 0 weekday, 1 saturday, 2 sunday.
// -> { rows: [{ group, real, model }] (real ≥ MIN_REAL), error: mean |log(model / real)|
//      weighted by √real, ratio: Σ model / Σ real, perTrip: lines ridden per trip }
//
// fitGates({ pairs, router, stationIds, stations, rounds }) -> { gates: { group: { station id: factor } },
//   level, starts: { station id: share } } for ridership.json
// A factor for each gate (a line's at a station) on the trips that go through it (tripPairs.js), such that
// a weekday's boardings there come out as counted, changes of line included. Every trip goes there and
// back, so it counts at the gates of both ways, half each. The factors are found together, each put up
// or down by what its gate lacks or has too much, over and over: what comes out departs least from the
// trips `pairs` gives without them (maximum entropy). Then:
//   level: the trips a weekday for one by İBB's model;
//   starts: the trips begun at a station for each of its `origins`. Under 1 where many change lines
//   there, which the data doesn't tell from starting; over 1 where those the data does mark as
//   changing came by a bus, and so begin their trip there as far as the simulation goes.
//   pairs: createTripPairs with gates without factors; stations: ridership.json "stations".

const SLOT = 300;
const STEP = 0.3; // of what a gate lacks, in one round: a trip goes through two gates at least
const MOST_AT_ONE = 0.95; // a line's busiest gate against the others together (fitGates)
const MIN_REAL = 20000; // small lines (funiculars, T2) are too noisy to compare

// Times of a day drawn as its trips start: { total: trips, draw() -> time }.
function dayTimes(rate, dayStart) {
  const slots = 86400 / SLOT;
  const cum = new Float64Array(slots);
  let total = 0;
  for (let i = 0; i < slots; i++) cum[i] = total += rate(dayStart + (i + 0.5) * SLOT) * SLOT;
  const draw = () => {
    const r = Math.random() * total;
    let lo = 0;
    let hi = slots - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= r) lo = mid + 1;
      else hi = mid;
    }
    return dayStart + (lo + Math.random()) * SLOT;
  };
  return { total, draw };
}
// Line code -> the group its validations are counted in.
const groupsOf = (lines) => new Map(Object.keys(lines).flatMap((g) => g.split('+').map((code) => [code, g])));

// What the gates count, made such that everybody can come back: a line's busiest gate can't have more
// boardings than all its others (a funicular fuller going up than down; the M6 at Levent). Where it has, the
// line keeps its sum and the two sides meet; a few still ride between the others.
function thereAndBack(counted, n) {
  const want = Float64Array.from(counted);
  for (let at = 0; at < want.length; at += n) {
    const gates = [...want.keys()].slice(at, at + n).filter((g) => want[g] > 0);
    if (gates.length < 2) continue;
    const top = gates.reduce((a, g) => (want[g] > want[a] ? g : a));
    const sum = gates.reduce((a, g) => a + want[g], 0);
    const most = gates.length === 2 ? sum / 2 : (sum * MOST_AT_ONE) / (1 + MOST_AT_ONE);
    if (want[top] <= most) continue;
    const rest = (sum - most) / (sum - want[top]);
    for (const g of gates) want[g] = g === top ? most : want[g] * rest;
  }
  return want;
}

export function fitGates({ pairs, router, stationIds, stations, rounds = 200 }) {
  // Every pair of stations: its trips without factors, and the gates it goes through.
  const base = [];
  const from = [];
  const through = [];
  const first = [0];
  stationIds.forEach((id, i) => {
    const weight = pairs.from(i);
    router.fan(id, pairs.groupOf, (j, seconds, changes, gates, count) => {
      if (!(weight[j] > 0)) return;
      base.push(weight[j]);
      from.push(i);
      for (let k = 0; k < count; k++) through.push(gates[k]);
      first.push(through.length);
    });
  });
  const { gateCount } = pairs;
  const counted = thereAndBack(pairs.counted, stationIds.length);
  const log = new Float64Array(gateCount);
  const boarded = new Float64Array(gateCount);
  const begun = new Float64Array(stationIds.length);
  let level = 1;
  for (let r = 0; r <= rounds; r++) {
    boarded.fill(0);
    begun.fill(0);
    for (let p = 0; p < base.length; p++) {
      let f = 0;
      for (let k = first[p]; k < first[p + 1]; k++) f += log[through[k]];
      const n = level * base[p] * Math.exp(f);
      begun[from[p]] += n;
      for (let k = first[p]; k < first[p + 1]; k++) boarded[through[k]] += n / 2;
    }
    if (r === 0) level = counted.reduce((a, b) => a + b, 0) / boarded.reduce((a, n, g) => a + (counted[g] > 0 ? n : 0), 0);
    else if (r < rounds) for (let g = 0; g < gateCount; g++) if (counted[g] > 0 && boarded[g] > 0) log[g] += STEP * Math.max(-2, Math.min(2, Math.log(counted[g] / boarded[g])));
  }
  const gates = {};
  pairs.gateNames.forEach(([group, id], g) => {
    if (counted[g] > 0 && boarded[g] > 0) (gates[group] ??= {})[id] = Number(Math.exp(log[g]).toPrecision(3));
  });
  const starts = {};
  stationIds.forEach((id, i) => {
    const origins = stations[id]?.origins[0].reduce((a, b) => a + b, 0) ?? 0;
    if (origins > 0) starts[id] = Math.round((begun[i] / origins) * 100) / 100;
  });
  return { gates, level: Number(level.toPrecision(4)), starts };
}

export function compareLines({ sampleTrip, rate, scale, router, lines, dayStart, dayType = 0, samples = 6000 }) {
  const { total, draw: drawTime } = dayTimes(rate, dayStart);
  const groups = Object.keys(lines);
  const groupOf = groupsOf(lines);
  const count = new Map(groups.map((g) => [g, 0]));
  let made = 0;
  let ridden = 0;
  for (let k = 0; k < samples; k++) {
    const trip = sampleTrip(drawTime());
    if (!trip) continue;
    const route = router.route(trip.origin, trip.dest);
    if (!route?.length) continue;
    made++;
    // One boarding per line group (M1A then M1B is one M1 ride, as the gates count it).
    const used = new Set();
    for (const leg of route) {
      if (leg.walk) continue;
      ridden++;
      const g = groupOf.get(leg.line.replace(/P\d+$/, ''));
      if (g) used.add(g);
    }
    for (const g of used) count.set(g, count.get(g) + 1);
  }
  if (!made) return null;
  const perDay = (total * scale) / made;
  const rows = groups
    .map((group) => ({ group, real: lines[group][dayType], model: count.get(group) * perDay }))
    .filter((r) => r.real >= MIN_REAL)
    .sort((a, b) => b.real - a.real);
  let err = 0;
  let w = 0;
  for (const r of rows) {
    const wi = Math.sqrt(r.real);
    err += wi * Math.abs(Math.log(Math.max(r.model, 1) / r.real));
    w += wi;
  }
  const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
  return { rows, error: err / w, ratio: sum((r) => r.model) / sum((r) => r.real), perTrip: ridden / made };
}
