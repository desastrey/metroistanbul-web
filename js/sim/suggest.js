// "Suggest a line": new metro lines that would save the most time, found by trying many.
//
// 1. Candidates: pairs of busy stations 3–14 km apart (as the crow flies) that the network
//    joins only by a long way round. Each becomes a straight line between them, stopping
//    at the stations in service it passes close to, with new stations filling gaps longer
//    than NEW_STOP_KM.
// 2. Screening: a sample of the simulation's trips (where and when real passengers board)
//    is routed as today (routing.js) and, for each candidate, as if the line were there:
//    to a stop of it, along it, and on from another stop, with a change at each end. The
//    candidate's score is the time it saves a day. New stations count only as places the
//    line passes (their own passengers would add to it).
// 3. The best few, no two with an end within MIN_APART_KM of each other, are returned; each can run as
//    a drawn line (drawn.js), whose own estimate (impact.js) is the full one.
//
// suggestLines({ network, router, sampleTrip, rate, scale, dayStart, onProgress, samples }) -> Promise of
//   [{ stops: [{ id } | { lat, lng }], km, savedHours (a day), riders (a day), from, to (names) }]

import { DEFAULT_DWELL, SPEED_KMH, TRANSFER_PENALTY } from './config.js';

const MIN_KM = 3;
const MAX_KM = 14;
const POOL = 140; // busiest stations considered as ends
const CANDIDATES = 60; // most promising pairs screened with the trips
const SAMPLES = 2500;
const NEAR_M = 550; // a station in service this close to the line is a stop
const NEW_STOP_KM = 1.4; // gaps longer than this get new stations
const MIN_APART_KM = 2;
const SLOT = 300;
const RAIL = new Set(['metro', 'marmaray', 'tram', 'bus']);

function km(a, b) {
  const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111.32;
  const dy = (b.lat - a.lat) * 110.574;
  return Math.hypot(dx, dy);
}

// Position of p along a→b (0..1) and its distance from the segment, in km.
function along(a, b, p) {
  const kx = Math.cos((a.lat * Math.PI) / 180) * 111.32;
  const ky = 110.574;
  const bx = (b.lng - a.lng) * kx;
  const by = (b.lat - a.lat) * ky;
  const px = (p.lng - a.lng) * kx;
  const py = (p.lat - a.lat) * ky;
  const len2 = bx * bx + by * by;
  const f = len2 ? (px * bx + py * by) / len2 : 0;
  const c = Math.min(1, Math.max(0, f));
  return { f, d: Math.hypot(px - c * bx, py - c * by) };
}

// Let the page draw a frame now and then (every SLICE ms of work).
const SLICE = 25;
let sliceStart = 0;
const pause = () => new Promise((r) => setTimeout(r, 0)).then(() => (sliceStart = performance.now()));
const maybePause = () => (performance.now() - sliceStart > SLICE ? pause() : null);

export async function suggestLines({ network, router, sampleTrip, rate, scale = 1, dayStart, weightOf = () => 1, onProgress = () => {}, count = 5, samples = SAMPLES }) {
  sliceStart = performance.now();
  const typeOf = new Map(network.lines.map((l) => [l.code, l.type]));
  const rail = [...network.stations.values()].filter((s) => s.lines.some((c) => RAIL.has(typeOf.get(c))));
  const pool = [...rail].sort((a, b) => weightOf(b.id) - weightOf(a.id)).slice(0, POOL);
  const speed = (SPEED_KMH.metro * 1000) / 3600; // m/s

  // 1. Pairs worth a look: the time the network takes over the time a straight line would.
  const pairs = [];
  for (let i = 0; i < pool.length; i++) {
    const a = pool[i];
    for (let j = i + 1; j < pool.length; j++) {
      const b = pool[j];
      const d = km(a, b);
      if (d < MIN_KM || d > MAX_KM) continue;
      const now = router.seconds(a.id, b.id) ?? 2 * 3600;
      const direct = (d * 1000) / speed + (d / NEW_STOP_KM) * DEFAULT_DWELL + 2 * TRANSFER_PENALTY;
      const gain = now - direct;
      if (gain > 300) pairs.push({ a, b, d, gain, score: gain * Math.sqrt(weightOf(a.id) * weightOf(b.id)) });
    }
    onProgress(0.3 * (i / pool.length));
    await maybePause();
  }
  pairs.sort((x, y) => y.score - x.score);

  // Stops of a candidate: the ends, stations in service near the line, new ones in gaps.
  const build = ({ a, b }) => {
    const near = rail
      .filter((s) => s !== a && s !== b)
      .map((s) => ({ s, ...along(a, b, s) }))
      .filter((x) => x.f > 0.03 && x.f < 0.97 && x.d * 1000 <= NEAR_M)
      .sort((x, y) => x.f - y.f);
    // One stop per place: of stations close together keep the one nearest the line.
    const picked = [];
    for (const x of near) {
      const last = picked.at(-1);
      if (last && km(last.s, x.s) < 0.6) {
        if (x.d < last.d) picked[picked.length - 1] = x;
      } else picked.push(x);
    }
    const existing = [{ s: a, f: 0 }, ...picked, { s: b, f: 1 }];
    const stops = [];
    existing.forEach((x, i) => {
      if (i > 0) {
        const prev = existing[i - 1];
        const gap = km(prev.s, x.s);
        const n = Math.floor(gap / NEW_STOP_KM);
        for (let k = 1; k <= n; k++) {
          const f = prev.f + ((x.f - prev.f) * k) / (n + 1);
          stops.push({ lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, f });
        }
      }
      stops.push({ id: x.s.id, lat: x.s.lat, lng: x.s.lng, f: x.f });
    });
    // Running time from the first stop to each stop (s), stops included.
    let t = 0;
    const at = stops.map((s, i) => {
      if (i > 0) t += (km(stops[i - 1], s) * 1000) / speed + DEFAULT_DWELL;
      return t;
    });
    const served = stops.map((s, i) => ({ id: s.id, t: at[i] })).filter((s) => s.id);
    return { stops, served, km: km(a, b) };
  };
  const cands = [];
  for (const p of pairs) {
    if (cands.length >= CANDIDATES) break;
    // Skip near-copies of a candidate already in (both ends within MIN_APART_KM).
    if (cands.some((c) => (km(c.a, p.a) < MIN_APART_KM && km(c.b, p.b) < MIN_APART_KM) || (km(c.a, p.b) < MIN_APART_KM && km(c.b, p.a) < MIN_APART_KM))) continue;
    cands.push({ ...p, ...build(p), saved: 0, riders: 0 });
  }
  if (!cands.length) return [];
  // Every candidate stop, numbered; each candidate's stops as those numbers.
  const stopIds = [...new Set(cands.flatMap((c) => c.served.map((x) => x.id)))];
  const stopNo = new Map(stopIds.map((id, i) => [id, i]));
  for (const c of cands) c.no = c.served.map((x) => stopNo.get(x.id));
  // Seconds from a station to every candidate stop and back, worked out once per station.
  const NONE = 1e9;
  const toStops = new Map();
  const fromStops = new Map();
  const timesTo = (origin) => {
    let v = toStops.get(origin);
    if (!v) {
      v = new Float64Array(stopIds.length);
      stopIds.forEach((s, i) => {
        const x = s === origin ? 0 : router.seconds(origin, s);
        v[i] = x === null ? NONE : x + (s === origin ? 0 : TRANSFER_PENALTY);
      });
      toStops.set(origin, v);
    }
    return v;
  };
  const timesFrom = (dest) => {
    let v = fromStops.get(dest);
    if (!v) {
      v = new Float64Array(stopIds.length);
      stopIds.forEach((s, i) => {
        const y = s === dest ? 0 : router.seconds(s, dest);
        v[i] = y === null ? NONE : y + (s === dest ? 0 : TRANSFER_PENALTY);
      });
      fromStops.set(dest, v);
    }
    return v;
  };

  // 2. Trips over the day, as the simulation starts them.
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
  let made = 0;
  for (let k = 0; k < samples; k++) {
    const trip = sampleTrip(drawTime());
    onProgress(0.3 + 0.7 * (k / samples));
    await maybePause();
    if (!trip) continue;
    const before = router.seconds(trip.origin, trip.dest);
    if (before === null) continue;
    made++;
    const to = timesTo(trip.origin);
    const from = timesFrom(trip.dest);
    for (const c of cands) {
      // Best of: to stop i, along the line, from stop j on (i ≠ j), changing at each end.
      const n = c.no.length;
      let best = Infinity;
      for (let i = 0; i < n; i++) {
        const ti = to[c.no[i]];
        if (ti >= before) continue;
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const v = ti + Math.abs(c.served[i].t - c.served[j].t) + from[c.no[j]];
          if (v < best) best = v;
        }
      }
      if (best < before - 60) {
        c.saved += before - best;
        c.riders++;
      }
    }
  }
  onProgress(1);
  if (!made) return [];
  const perDay = (total * scale) / made;

  // 3. The best, keeping them apart.
  cands.sort((x, y) => y.saved - x.saved);
  const out = [];
  for (const c of cands) {
    if (out.length >= count || c.saved <= 0) break;
    // Each end only once, so the list isn't five lines from the same hub.
    if (out.some((o) => [o.a, o.b].some((e) => km(e, c.a) < MIN_APART_KM || km(e, c.b) < MIN_APART_KM))) continue;
    out.push(c);
  }
  return out.map((c) => ({
    stops: c.stops.map((s) => (s.id ? { id: s.id } : { lat: s.lat, lng: s.lng })),
    km: c.km,
    savedHours: (c.saved / 3600) * perDay,
    riders: c.riders * perDay,
    from: c.a.name,
    to: c.b.name,
    newStops: c.stops.filter((s) => !s.id).length,
  }));
}
