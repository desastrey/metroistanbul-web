// How much a new what-if line would be used (line panel, "Impact"): a rough estimate from
// a sample of the simulation's own trips (where and when real passengers board,
// ridership.js), each routed on the network with the line and without it (routing.js:
// fastest route by running times, changes and walks; waiting and crowding left out).
//
// estimateImpact({ sampleTrip, rate, scale, router, baseRouter, codes, dayStart, samples })
//   sampleTrip(t): { origin, dest } | null; rate(t): simulated passengers per second;
//   scale: real passengers per simulated one; codes: Set of the line's codes.
// -> { riders: per day (real people), share: of all trips, savedMinutes: average per
//      rider who could make the trip without the line, savedHours: per day, all riders,
//      newAccess: share of riders starting or ending at a new station,
//      busiest: [{ id, boardings per day }] (top 5) }

const SLOT = 300; // seconds: trips are drawn over the day in 5-minute slots

export function estimateImpact({ sampleTrip, rate, scale, router, baseRouter, codes, dayStart, samples = 4000 }) {
  // When trips start over the day, as cumulative weights per slot.
  const slots = 86400 / SLOT;
  const cum = new Float64Array(slots);
  let total = 0;
  for (let i = 0; i < slots; i++) cum[i] = total += rate(dayStart + (i + 0.5) * SLOT) * SLOT;
  const tripsPerDay = total * scale;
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

  let made = 0;
  let riders = 0;
  let compared = 0;
  let savedSum = 0;
  let newAccess = 0;
  const boardings = new Map();
  for (let k = 0; k < samples; k++) {
    const trip = sampleTrip(drawTime());
    if (!trip) continue;
    const route = router.route(trip.origin, trip.dest);
    if (!route?.length) continue;
    made++;
    const legs = route.filter((l) => !l.walk && codes.has(l.line));
    if (!legs.length) continue;
    riders++;
    for (const l of legs) boardings.set(l.from, (boardings.get(l.from) ?? 0) + 1);
    if (!baseRouter.has(trip.origin) || !baseRouter.has(trip.dest)) {
      newAccess++;
      continue;
    }
    const now = router.seconds(trip.origin, trip.dest);
    const before = baseRouter.seconds(trip.origin, trip.dest);
    if (now === null || before === null) continue;
    compared++;
    savedSum += Math.max(0, before - now);
  }
  if (!made) return null;
  const perDay = tripsPerDay / made; // real trips per sampled trip
  return {
    riders: riders * perDay,
    share: riders / made,
    savedMinutes: compared ? savedSum / compared / 60 : 0,
    // Riders without a journey today (new stations) aren't counted here.
    savedHours: (savedSum / 3600) * perDay,
    newAccess: riders ? newAccess / riders : 0,
    busiest: [...boardings]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, n]) => ({ id, boardings: n * perDay })),
  };
}
