// Critical stretches: which stretch of line would cost the most time if it were closed.
//
// A sample of the day's trips (drawn like closureImpact.js draws them: where and when real
// passengers board) is routed once on the network, and each route lists the stretches it
// rides: two neighbouring stations of a line. Then, for every stretch that is ridden, only
// the trips riding it are routed again with its trains taken away, both ways
// (router.closing: the same graph without those edges). That is what closing the stretch
// does in closures.js, where the line splits there and each side turns back at the same
// speed; trips that don't ride the stretch can't get slower. (A loop line cut there would
// also run both ways; here it stays one way round.)
//
// Each stretch gets the trips a day that ride it, those that get slower (by NOTICE or more)
// and by how much, those left without a way, and the hours lost a day, where a trip with no
// way left counts as STRANDED_HOURS. Buses have no limit on how many they take, unlike in
// closureImpact.js; waiting and crowding are left out, as there. Closing one of them for a
// what-if gives the full estimate.
//
// findCritical({ network, router, sampleTrip, rate, scale, dayStart, samples, onProgress })
//   -> Promise of { stretches: [{ code, a, b, k, riders, affected, extraMinutes, extraHours,
//      stranded, hours }] (most hours lost first; k: segment index on the line, a → b),
//      trips: trips a day the sample stands for }

const SLOT = 300; // seconds: trips are drawn over the day in 5-minute slots
const NOTICE = 60; // s: a trip this much longer (or more) counts as slower
export const STRANDED_HOURS = 1;
const SLICE = 30; // ms of work between pauses, so a page running this keeps drawing

export async function findCritical({ network, router, sampleTrip, rate, scale, dayStart, samples = 6000, onProgress = () => {} }) {
  let sliceStart = performance.now();
  const maybePause = async () => {
    if (performance.now() - sliceStart < SLICE) return;
    await new Promise((r) => setTimeout(r, 0));
    sliceStart = performance.now();
  };

  const slots = 86400 / SLOT;
  const cum = new Float64Array(slots);
  let total = 0;
  for (let i = 0; i < slots; i++) cum[i] = total += rate(dayStart + (i + 0.5) * SLOT) * SLOT;
  const drawTime = () => {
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

  // 1. The trips, as origin → destination pairs with how many of the sample make each.
  const pairs = new Map(); // "o>d" -> { o, d, w, before }
  let made = 0;
  for (let n = 0; n < samples; n++) {
    const trip = sampleTrip(drawTime());
    if (!trip) continue;
    const k = `${trip.origin}>${trip.dest}`;
    let p = pairs.get(k);
    if (!p) {
      const before = router.seconds(trip.origin, trip.dest);
      if (before === null) continue;
      p = { o: trip.origin, d: trip.dest, w: 0, before };
      pairs.set(k, p);
    }
    p.w++;
    made++;
    if (n % 500 === 0) await maybePause();
  }
  if (!made) return null;
  const perDay = (total * scale) / made; // real trips a day per sampled trip

  // 2. The stretches each pair rides: "code|k" -> [pair].
  const lineOf = new Map(network.lines.map((l) => [l.code, l]));
  const indexOf = new Map(network.lines.map((l) => [l.code, new Map(l.stationIds.map((id, i) => [id, i]))]));
  const riders = new Map();
  for (const p of pairs.values()) {
    if (p.o === p.d) continue;
    for (const leg of router.route(p.o, p.d) ?? []) {
      if (leg.walk) continue;
      const line = lineOf.get(leg.line);
      const idx = indexOf.get(leg.line);
      const i = idx.get(leg.from);
      const j = idx.get(leg.to);
      const n = line.stationIds.length;
      const ks = [];
      if (line.loop) for (let k = i; k !== j; k = (k + 1) % n) ks.push(k);
      else for (let k = Math.min(i, j); k < Math.max(i, j); k++) ks.push(k);
      for (const k of ks) {
        const key = `${leg.line}|${k}`;
        if (!riders.has(key)) riders.set(key, []);
        riders.get(key).push(p);
      }
    }
  }
  await maybePause();

  // 3. Each stretch closed in turn: its riders routed again.
  const out = [];
  let done = 0;
  for (const [key, list] of riders) {
    const [code, ks] = key.split('|');
    const k = Number(ks);
    const ids = lineOf.get(code).stationIds;
    const a = ids[k];
    const b = ids[(k + 1) % ids.length];
    const closed = router.closing(code, a, b);
    let ride = 0;
    let affected = 0;
    let extra = 0;
    let stranded = 0;
    for (const p of list) {
      ride += p.w;
      const after = closed.seconds(p.o, p.d);
      if (after === null) stranded += p.w;
      else if (after - p.before >= NOTICE) {
        affected += p.w;
        extra += p.w * (after - p.before);
      }
    }
    const extraHours = (extra / 3600) * perDay;
    out.push({
      code,
      a,
      b,
      k,
      riders: ride * perDay,
      affected: affected * perDay,
      extraMinutes: affected ? extra / affected / 60 : 0,
      extraHours,
      stranded: stranded * perDay,
      hours: extraHours + stranded * perDay * STRANDED_HOURS,
    });
    done++;
    onProgress(done / riders.size);
    await maybePause();
  }
  out.sort((x, y) => y.hours - x.hours);
  return { stretches: out, trips: total * scale };
}
