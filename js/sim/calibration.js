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
// fitStarts({ stations, simWith, router, lines, dayStart, samples, rounds }) -> { id: share }
// The share of each station's entries that begin a trip (ridership.json `starts`; those not given: all).
// The data marks few of the changes inside the network, so a day is routed, the changes onto each
// station's gates counted, and what is left of its entries are the trips begun there; again a few
// times, as fewer trips make fewer changes. Never under MIN_STARTS: the model's favourite
// places to change aren't all people's.
//   stations: ridership.json "stations"; simWith(shares) -> { sampleTrip, rate } with those shares.

const SLOT = 300;
const MIN_STARTS = 0.5;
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

export function fitStarts({ stations, simWith, router, lines, dayStart, samples = 100000, rounds = 6 }) {
  const groupOf = groupsOf(lines);
  let shares = {};
  for (let n = 0; n < rounds; n++) {
    const { sampleTrip, rate } = simWith(shares);
    const times = dayTimes(rate, dayStart);
    const changes = new Map(); // station -> changes onto its gates, of the trips drawn
    let made = 0;
    for (let k = 0; k < samples; k++) {
      const trip = sampleTrip(times.draw());
      const route = trip && router.route(trip.origin, trip.dest);
      if (!route?.length) continue;
      made++;
      let last = null;
      for (const leg of route) {
        if (leg.walk) continue;
        const g = groupOf.get(leg.line.replace(/P\d+$/, '')) ?? leg.line;
        if (last !== null && g !== last) changes.set(leg.from, (changes.get(leg.from) ?? 0) + 1);
        last = g;
      }
    }
    const perDay = times.total / made;
    const next = {};
    for (const [id, st] of Object.entries(stations)) {
      const boarded = st.origins[0].reduce((a, b) => a + b, 0);
      const own = boarded > 0 ? (st.entries[0] - (changes.get(id) ?? 0) * perDay) / boarded : 1;
      // (Half-way each time: it would swing to and fro otherwise.)
      next[id] = ((shares[id] ?? 1) + Math.min(1, Math.max(MIN_STARTS, own))) / 2;
    }
    shares = next;
  }
  return Object.fromEntries(Object.entries(shares).map(([id, x]) => [id, Math.round(x * 100) / 100]).filter(([, x]) => x < 1));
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
