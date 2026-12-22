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
//
// Faults are worked out in the order they happen, each with the delays the ones before it have left on the
// trains. A train that comes in late at its terminus also sets off late on its next trip, unless another one
// is ready to take it, and a trip nobody can run in time is dropped (svc.dropped): the vehicles' rosters
// (fleet.js) say which, after every fault (carryOver). A random fault whose train isn't there any more, for a
// delay before it, stops another one of the line.
//
// Slow running (slowDown: a line's delays as Metro İstanbul announces them, js/app/liveFaults.js) is no single
// vehicle's: every train stands a little longer at each station of a stretch, both ways, for as long as it
// lasts, until it is `delay` behind at the end of it. Trains keep their order and a gap there and after it.

import { activeTrips, cancelledAt, currentHeadway, DAY, forEachTrip, nominalAt, realTime, startsOn, tripKey } from './scheduler.js';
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

// fleet: the vehicles' rosters (createFleet), or null: every trip then sets off on time, whatever came before.
export function createIncidents(services, { random = true, fleet = null } = {}) {
  const byDirKey = new Map();
  for (const s of services) {
    if (!byDirKey.has(s.dirKey)) byDirKey.set(s.dirKey, []);
    byDirKey.get(s.dirKey).push(s);
  }
  const lines = [...new Set(services.map((s) => s.line))].sort((a, b) => (a.code < b.code ? -1 : 1));

  let randomOn = random;
  const days = new Map(); // day index -> random incidents of that day
  const manual = [];
  const slow = []; // slowDown's: { id, kind: 'slow', line, at, next, a, b, delay, t0, t1, clearsAt, listed }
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

  // When trip k of svc gets to nominal moment e, in real seconds after its start, with the faults so far.
  const real = (svc, k, e) => realTime(svc.delays?.get(k), e);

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
    const due0 = st0 + real(s0, k0, stops0[a].depart); // when the broken vehicle was due to leave P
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
      forEachTrip(svc, due0 - dep - (svc.maxDelay ?? 0), t1 + INCIDENTS.queueWindow - dep, (k, start) => {
        if (svc === s0 && k === k0) return;
        const due = start + real(svc, k, dep);
        if (due > due0) followers.push({ svc, k, start, b, due });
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
      while (first < stops.length && f.start + real(f.svc, f.k, stops[first].depart) < t0) first++;
      let shift;
      if (first > f.b) {
        // Already past P (only when trains run very close together): stop where it is.
        shift = { from: nominalAt(f.svc.delays?.get(f.k) ?? null, t0 - f.start).e };
      } else {
        const want = f.b - (j - 1) - slot0;
        if (want < 0 && f.start + real(f.svc, f.k, 0) >= t0) shift = { from: 0, depot: true };
        else shift = { from: stops[Math.max(want, first)].depart };
      }
      // (until: when it moves on, whatever it is late by already.)
      out.push({ svc: f.svc, k: f.k, known: t0, incident: inc, ...shift, delay, until: f.start + real(f.svc, f.k, shift.from) + delay });
      release = f.due + delay;
    }
    inc.queue = j;
    inc.clearsAt = release;
    return out;
  }

  // The shifts of slow running: by direction, train after train in order, stop by stop.
  function slowEffects(inc) {
    const out = [];
    const ids = inc.line.stationIds;
    const [lo, hi] = [ids.indexOf(inc.a), ids.indexOf(inc.b)].sort((x, y) => x - y);
    inc.clearsAt = inc.t1;
    for (const svcs of byDirKey.values()) {
      if (svcs[0].line !== inc.line) continue;
      // The longest service's times put the trips of all of them in order.
      const ref = svcs.reduce((x, y) => (y.profile.stops.length > x.profile.stops.length ? y : x));
      const rate = svcs.reduce((sum, svc) => sum + 1 / (currentHeadway(svc, inc.t0) ?? Infinity), 0);
      const gap = Math.min(INCIDENTS.gapMin, rate > 0 ? 0.5 / rate : INCIDENTS.gapMin);
      const runs = [];
      for (const svc of svcs) {
        const { stops, duration } = svc.profile;
        const inside = [];
        stops.forEach((s, i) => {
          const n = ids.indexOf(s.station.id);
          if (i < stops.length - 1 && n >= lo && n <= hi) inside.push(i);
        });
        // (Not at the last station of the stretch: the delay is there by then.)
        const end = ids.indexOf(stops[inside.at(-1)]?.station.id);
        if (inside.length > 1 && (end === lo || end === hi)) inside.pop();
        if (!inside.length) continue;
        const common = stops.findIndex((s) => ref.stopIndex.has(s.station.id));
        const offset = common < 0 ? 0 : stops[common].depart - ref.profile.stops[ref.stopIndex.get(stops[common].station.id)].depart;
        forEachTrip(svc, inc.t0 - duration - (svc.maxDelay ?? 0), inc.t1 + INCIDENTS.queueWindow, (k, start) => runs.push({ svc, k, start, inside, order: start + offset + real(svc, k, 0) }));
      }
      runs.sort((x, y) => x.order - y.order);
      const left = new Map(); // station -> when the train before left it
      for (const { svc, k, start, inside } of runs) {
        const { stops } = svc.profile;
        const each = inc.delay / inside.length;
        let behind = 0;
        for (let i = inside[0]; i < stops.length - 1; i++) {
          const due = start + real(svc, k, stops[i].depart) + behind;
          if (due < inc.t0) continue;
          const want = due < inc.t1 && inside.includes(i) ? each : 0;
          const before = left.get(stops[i].station.id);
          const hold = Math.max(want, before === undefined ? 0 : before + gap - due);
          left.set(stops[i].station.id, due + hold);
          // (Within a second of it on the timetable: nothing to write down.)
          if (hold < 1) continue;
          behind += hold;
          out.push({ svc, k, from: stops[i].depart, delay: hold, known: inc.t0, slow: true, incident: inc });
        }
        if (behind) inc.clearsAt = Math.max(inc.clearsAt, start + real(svc, k, stops.at(-1).arrive) + behind);
        else if (start > inc.t1) break;
      }
    }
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
    const inc = { id: nextId++, line: svc.line, t0, t1: t0 + duration, kind, random: isRandom };
    if (isRandom) inc.drawn = { svc, k, start, e0 };
    stop(inc, { svc, k, start, e0 });
    return inc;
  }
  // The vehicle an incident stops.
  function stop(inc, { svc, k, start, e0 }) {
    Object.assign(inc, { svc, k, start, e0, tripId: `${svc.id}-${k}` });
    describe(inc);
  }

  // A random incident's vehicle, with the delays of the ones before it: the one drawn, where it is by then;
  // if it isn't on its way, another one of the line. false: none is.
  function settle(inc) {
    const { svc, k, start, e0 } = inc.drawn;
    if (!svc.delays?.has(k) && !svc.dropped?.has(k) && !(svc.cancel && cancelledAt(svc, start))) {
      stop(inc, inc.drawn);
      return true;
    }
    const free = (tr) => !tr.held && placeOf(tr.service, tr.elapsed)?.moving;
    const on = activeTrips(services.filter((s) => s.line === inc.line), inc.t0).filter(free);
    if (!on.length) return false;
    const tr = on.find((x) => x.service === svc && x.k === k) ?? on[Math.floor(((e0 % 60) / 60) * on.length)];
    stop(inc, { svc: tr.service, k: tr.k, start: tr.start, e0: tr.elapsed });
    return true;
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

  const drawn = () => (randomOn ? [...days.values()].flat() : []);
  const all = () => [...drawn().filter((i) => !i.void), ...manual];
  const everything = () => [...all(), ...slow];

  function write({ svc, k, ...shift }) {
    svc.delays ??= new Map();
    const list = svc.delays.get(k) ?? [];
    list.push(shift);
    list.sort((x, y) => x.from - y.from);
    svc.delays.set(k, list);
    svc.maxDelay = Math.max(svc.maxDelay, (svc.boarding ? 45 : 0) + list.reduce((sum, x) => sum + x.delay, 0));
  }

  // The delays on the way (not those before setting off) of a trip that sets off at `start`, one by one: behind a
  // fault it waits until the line is clear, less long if it comes later.
  function onTheWay(shifts, start) {
    let late = 0;
    return shifts.map((s) => {
      const delay = s.until === undefined ? s.delay : Math.max(0, s.until - (start + s.from + late));
      late += delay;
      return delay;
    });
  }
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const waitsFirst = (s) => s.depot && !s.carried;

  // What the faults so far do to trip k of svc, for fleet.replan: { hold: it can't set off before, end(start):
  // when it then gets to its last stop }; null: nothing.
  function delaysOf(svc, k) {
    const own = svc.delays?.get(k)?.filter((s) => !s.carried);
    if (!own?.length) return null;
    const way = own.filter((s) => !s.depot);
    return {
      hold: Math.max(-Infinity, ...own.filter(waitsFirst).map((s) => s.until)),
      end: (start) => start + svc.profile.duration + sum(onTheWay(way, start)),
    };
  }

  // After an incident at t with these shifts (the ones before it are done): the trips whose vehicle comes in
  // late set off late too (shifts with `carried`), and those nobody can run in time are dropped.
  function carryOver(inc, shifts, t) {
    const hits = shifts.map(({ svc, k }) => ({ svc, k, start: startOf(svc, k) }));
    for (const { svc, k, plan, start, dropped } of fleet.replan(hits, delaysOf, t)) {
      const list = svc.delays?.get(k) ?? [];
      if (dropped !== Boolean(svc.dropped?.has(k))) {
        if (dropped) {
          (svc.dropped ??= new Map()).set(k, t);
          inc.dropped = (inc.dropped ?? 0) + 1;
          if (list.some((s) => s.incident === inc)) inc.queue--;
        } else svc.dropped.delete(k);
      }
      if (dropped) continue;
      const old = list.filter((s) => s.carried);
      const holds = list.filter(waitsFirst);
      let late = start - plan - sum(holds.map((s) => s.delay));
      if (Math.abs(late - sum(old.map((s) => s.delay))) < 0.5) continue;
      const way = list.filter((s) => !s.depot);
      onTheWay(way, start).forEach((delay, i) => (way[i].delay = delay));
      // (What was known of it before stays known since then.)
      const carried = [];
      for (const s of old) {
        const delay = Math.min(late, s.delay);
        if (delay > 0) carried.push({ ...s, delay });
        late -= Math.max(0, delay);
      }
      if (late >= 0.5) carried.push({ from: 0, delay: late, known: t, depot: true, carried: true, incident: inc });
      const all = [...holds, ...carried, ...way];
      svc.delays ??= new Map();
      if (all.length) svc.delays.set(k, all);
      else svc.delays.delete(k);
      svc.maxDelay = Math.max(svc.maxDelay, (svc.boarding ? 45 : 0) + sum(all.map((s) => s.delay)));
    }
  }

  // Write every incident's shifts onto the services, one after another as they happen.
  function apply() {
    for (const s of services) {
      s.delays = null;
      s.dropped = null;
      s.maxDelay = s.boarding?.size ? 45 : 0;
    }
    fleet?.forget();
    for (const inc of [...drawn(), ...manual, ...slow].sort((a, b) => a.t0 - b.t0 || a.id - b.id)) {
      if (inc.drawn && (inc.void = !settle(inc))) continue;
      inc.dropped = 0;
      const shifts = inc.kind === 'slow' ? slowEffects(inc) : effects(inc);
      shifts.forEach(write);
      if (fleet && shifts.length) carryOver(inc, shifts, inc.t0);
    }
    fleet?.changed();
  }

  // When trip k of svc sets off by the timetable, or undefined: no such trip.
  function startOf(svc, k) {
    const day = Math.floor(k / tripKey(1, 0));
    const start = startsOn(svc, day)[k - tripKey(day, 0)];
    return start === undefined ? undefined : day * DAY + start;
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
    // The weather at sea has called boats off, or no longer does: worked out again.
    again: apply,
    // The days run another timetable (other dates on the calendar): the random faults are drawn again (ensure),
    // and one's own on a trip that is no more go.
    newDays() {
      days.clear();
      for (let i = manual.length - 1; i >= 0; i--) if (startOf(manual[i].svc, manual[i].k) !== manual[i].start) manual.splice(i, 1);
      apply();
    },
    // Incidents in progress at time t (the vehicle still stopped), soonest to clear first.
    activeAt: (t) => all().filter((i) => i.t0 <= t && t < i.t1).sort((a, b) => a.t1 - b.t1),
    // Incidents whose delays are still being felt at t (queue not yet cleared).
    affectingAt: (t) => everything().filter((i) => i.t0 <= t && t < Math.max(i.t1, i.clearsAt ?? i.t1)),
    // Incidents that started in (a, b].
    startedIn: (a, b) => all().filter((i) => i.t0 > a && i.t0 <= b),
    byId: (id) => everything().find((i) => i.id === id) ?? null,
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
    // Trains of a line `delay` seconds late from station a to b, both ways, from t0 to t1. listed: whether
    // it ends by itself with Metro İstanbul's announcement. In place of any already on the line.
    slowDown({ line, a, b, delay, t0, t1, listed = false }) {
      const [x, y] = [a, b].map((id) => line.stationIds.indexOf(id));
      if (x < 0 || y < 0 || !(delay > 0)) return null;
      const stationOf = (id) => services.find((s) => s.line === line && s.stopIndex.has(id))?.profile.stops.find((s) => s.station.id === id)?.station;
      const inc = { id: nextId++, kind: 'slow', line, a, b, at: stationOf(a), next: a === b ? null : stationOf(b), delay, t0, t1, listed };
      if (!inc.at || (a !== b && !inc.next)) return null;
      for (const s of slow.filter((s) => s.line === line)) slow.splice(slow.indexOf(s), 1);
      slow.push(inc);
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
