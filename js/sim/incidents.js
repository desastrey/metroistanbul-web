// Breakdowns and the delays they spread.
//
// An incident stops one vehicle where it is (between two stations or at a platform)
// from t0 to t1. The vehicles behind it on the same line and direction can't pass: the
// first waits at the last station before it, the next one at the station before that,
// and so on (ones still at the terminus stay in the depot). When the line clears they
// leave one after another, at least GAP apart, so the delay shrinks down the queue
// until a train is on time again. The other direction keeps running.
//
// Delays are written onto the services as shifts (svc.delays, see scheduler.js), so
// train positions, passengers, departure lists and the route planner all follow them.
// Trains stay a pure function of the clock: incidents are fixed in advance, and the
// random ones come from a seeded generator per day, so jumping in time or replaying a
// day gives the same breakdowns.

import { activeTrips, currentHeadway, DAY, forEachTrip } from './scheduler.js';
import { INCIDENTS } from './config.js';

// Small seeded random generator (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (r, list, weight = () => 1) => {
  const total = list.reduce((sum, x) => sum + weight(x), 0);
  let u = r() * total;
  for (const x of list) {
    u -= weight(x);
    if (u <= 0) return x;
  }
  return list.at(-1);
};

export function createIncidents(services, { random = true } = {}) {
  const byDirKey = new Map();
  for (const s of services) {
    if (!byDirKey.has(s.dirKey)) byDirKey.set(s.dirKey, []);
    byDirKey.get(s.dirKey).push(s);
  }
  const lines = [...new Set(services.map((s) => s.line))].sort((a, b) => (a.code < b.code ? -1 : 1));

  let randomOn = random;
  const days = new Map(); // day index -> random incidents of that day
  const manual = [];
  let nextId = 1;

  // Where a trip of svc is e seconds into its nominal profile: { a, moving } — the last
  // stop it reached and whether it has left it. null: not running then.
  function placeOf(svc, e) {
    const { stops, duration } = svc.profile;
    if (e < 0 || e >= duration) return null;
    let a = 0;
    while (a < stops.length - 1 && stops[a + 1].arrive <= e) a++;
    return { a, moving: e >= stops[a].depart && a < stops.length - 1 };
  }

  // The shifts an incident puts on its own vehicle and the ones queued behind it.
  function effects(inc) {
    const { svc: s0, k: k0, start: st0, e0, t0, t1 } = inc;
    const D = t1 - t0;
    const { a, moving } = placeOf(s0, e0);
    const stops0 = s0.profile.stops;
    const out = [{ svc: s0, k: k0, from: e0, delay: D, known: t0, broken: true, incident: inc }];

    // Followers: the trips of this line and direction due to leave the blocked station P
    // after the broken vehicle, in order. (A dwelling vehicle blocks its own platform, so
    // the first follower waits one station further back.)
    const P = stops0[a].station.id;
    const slot0 = moving ? 0 : 1;
    const due0 = st0 + stops0[a].depart; // when the broken vehicle was due to leave P
    // Adaptive lines keep their signal gap even after a fault. For other lines
    // use half the time between trains in this direction (all patterns together), so the
    // queue always clears: within [gapMin, gapMax], but never more than that half.
    const rate = (byDirKey.get(s0.dirKey) ?? []).reduce((sum, svc) => sum + 1 / (currentHeadway(svc, t1) ?? Infinity), 0);
    const half = rate > 0 ? 0.5 / rate : INCIDENTS.gapMax;
    const gap = s0.dispatch?.gap ?? Math.min(half, INCIDENTS.gapMax, Math.max(INCIDENTS.gapMin, half));
    const followers = [];
    for (const svc of byDirKey.get(s0.dirKey) ?? []) {
      const b = svc.stopIndex.get(P);
      if (b === undefined || b === svc.profile.stops.length - 1) continue;
      const dep = svc.profile.stops[b].depart;
      forEachTrip(svc, due0 - dep, t1 + INCIDENTS.queueWindow - dep, (k, start) => {
        if (svc === s0 && k === k0) return;
        if (start + dep > due0) followers.push({ svc, k, start, b, due: start + dep });
      });
    }
    followers.sort((x, y) => x.due - y.due);

    let release = due0 + D; // when the vehicle ahead leaves P
    let j = 0;
    for (const f of followers) {
      const delay = release + gap - f.due;
      if (delay <= 0 || j >= INCIDENTS.maxQueue) break;
      j++;
      const stops = f.svc.profile.stops;
      // First stop it hasn't left yet when the incident starts.
      let first = 0;
      while (first < stops.length && f.start + stops[first].depart < t0) first++;
      let shift;
      if (first > f.b) {
        // Already past P (only when trains run very close together): stop where it is.
        shift = { from: t0 - f.start, delay };
      } else {
        const want = f.b - (j - 1) - slot0;
        if (want < 0 && f.start >= t0) shift = { from: 0, delay, depot: true };
        else shift = { from: stops[Math.max(want, first)].depart, delay };
      }
      out.push({ svc: f.svc, k: f.k, known: t0, incident: inc, ...shift });
      release = f.due + delay;
    }
    inc.queue = j;
    inc.clearsAt = release;
    return out;
  }

  // The vehicle names and where it stopped: "Şişli – Gayrettepe" / "Şişli".
  function describe(inc) {
    const { a, moving } = placeOf(inc.svc, inc.e0);
    const stops = inc.svc.profile.stops;
    inc.at = stops[a].station;
    inc.next = moving ? stops[a + 1].station : null;
  }

  // e0: how far into its nominal profile the vehicle is at t0 (behind the clock if it
  // was already late).
  function make({ svc, k, start, e0, t0, duration, kind, isRandom }) {
    const inc = { id: nextId++, svc, k, start, e0, tripId: `${svc.id}-${k}`, line: svc.line, t0, t1: t0 + duration, kind, random: isRandom };
    describe(inc);
    return inc;
  }

  // Random incidents of day d: a few each day, on lines picked by length, at times when
  // they run, each stopping a vehicle that is on its way between two stations.
  function generate(d) {
    const r = rng(0x9e3779b1 ^ Math.imul(d + 1013, 2654435761));
    const out = [];
    const n = INCIDENTS.perDay[0] + Math.floor(r() * (INCIDENTS.perDay[1] - INCIDENTS.perDay[0] + 1));
    for (let tries = 0; out.length < n && tries < n * 6; tries++) {
      const line = pick(r, lines, (l) => l.stationIds.length * (INCIDENTS.lineWeight[l.type] ?? 1));
      const t0 = Math.round(d * DAY + (INCIDENTS.hours[0] + r() * (INCIDENTS.hours[1] - INCIDENTS.hours[0])) * 3600);
      const kind = pick(r, INCIDENTS.kinds, (k) => k.weight);
      const duration = Math.round((kind.minutes[0] + r() ** 1.6 * (kind.minutes[1] - kind.minutes[0])) * 60);
      // Not two at once on one line.
      if (out.some((o) => o.line === line && t0 < o.t1 + 3600 && o.t0 < t0 + duration + 3600)) continue;
      const svcs = services.filter((s) => s.line === line);
      const running = activeTrips(svcs, t0).filter((tr) => !tr.shifts?.some((s) => !s.boarding) && placeOf(tr.service, tr.elapsed)?.moving);
      if (!running.length) continue;
      const tr = running[Math.floor(r() * running.length)];
      out.push(make({ svc: tr.service, k: tr.k, start: tr.start, e0: tr.elapsed, t0, duration, kind: kind.id, isRandom: true }));
    }
    return out;
  }

  const all = () => [...(randomOn ? [...days.values()].flat() : []), ...manual];

  // Write every incident's shifts onto the services.
  function apply() {
    for (const s of services) {
      s.delays = null;
      s.maxDelay = s.boarding?.size ? 45 : 0;
    }
    for (const inc of all()) {
      for (const sh of effects(inc)) {
        const { svc, k } = sh;
        if (!svc.delays) svc.delays = new Map();
        const list = svc.delays.get(k) ?? [];
        list.push(sh);
        list.sort((x, y) => x.from - y.from);
        svc.delays.set(k, list);
      }
    }
    for (const s of services) {
      if (!s.delays) continue;
      for (const list of s.delays.values()) s.maxDelay = Math.max(s.maxDelay, (s.boarding ? 45 : 0) + list.reduce((sum, x) => sum + x.delay, 0));
    }
  }

  // Make sure the random incidents around time t exist (days d-1 … d+1).
  function ensure(t) {
    if (!randomOn) return;
    const d = Math.floor(t / DAY);
    let changed = false;
    for (const x of [d - 1, d, d + 1]) {
      if (!days.has(x)) {
        days.set(x, generate(x));
        changed = true;
      }
    }
    for (const x of days.keys()) {
      if (x < d - 2 || x > d + 2) {
        days.delete(x);
        changed = true;
      }
    }
    if (changed) apply();
  }

  return {
    ensure,
    // Incidents in progress at time t (the vehicle still stopped), soonest to clear first.
    activeAt: (t) => all().filter((i) => i.t0 <= t && t < i.t1).sort((a, b) => a.t1 - b.t1),
    // Incidents whose delays are still being felt at t (queue not yet cleared).
    affectingAt: (t) => all().filter((i) => i.t0 <= t && t < Math.max(i.t1, i.clearsAt ?? i.t1)),
    // Incidents that started in (a, b].
    startedIn: (a, b) => all().filter((i) => i.t0 > a && i.t0 <= b),
    byId: (id) => all().find((i) => i.id === id) ?? null,
    // The incident that stopped trip tripId and is still holding it at t, or null.
    ofTrip: (tripId, t) => all().find((i) => i.tripId === tripId && i.t0 <= t && t < i.t1) ?? null,
    // Break a vehicle (from simulation.trainsAt) down now, for `duration` seconds.
    // A vehicle already standing still for a delay can't break down on top of it.
    breakDown(train, t, duration, kind = 'vehicle') {
      if (train.held) return null;
      const inc = make({ svc: train.service, k: train.k, start: train.start, e0: train.elapsed, t0: t, duration, kind, isRandom: false });
      manual.push(inc);
      apply();
      return inc;
    },
    // Clear an incident at time t (the vehicle moves on now).
    resolve(inc, t) {
      inc.t1 = Math.max(inc.t0 + 1, t);
      apply();
    },
    setRandom(on) {
      if (on === randomOn) return;
      randomOn = on;
      days.clear();
      apply();
    },
    get randomOn() {
      return randomOn;
    },
  };
}
