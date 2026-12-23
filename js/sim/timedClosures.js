// Closures for part of the day or of the week: a station or a stretch of line shut between two times,
// every day or on some days (a night's engineering works, a weekend's, a fault of a few hours;
// &closed=M2:taksim~osmanbey@2200-0600, or @d67 for all of Saturday and Sunday).
//
// Closed all day, a line is split before the network is built (data/closures.js). For some hours
// it stays whole, and its timetable changes instead. Every trip that would be on the closed
// stretch in those hours is taken out of its service, and runs as two: up to the stretch, where it
// turns back, and on from its other end, at the times it would have had. A trip passing a
// closed station then goes through without stopping (or starts and ends a stop short, where that is
// its terminus). The parts are services of the same line and direction (dirKey), as a line's
// patterns are: passengers take whichever goes their way, and the map, the departure lists and the
// route planner show them as they are. A loop line with a stretch shut doesn't run at all then.
//
// On some days only, a service keeps all its departures, and so do the parts: which of them run on a day
// is asked by its date (scheduler.js scheduledStarts). A day closed whole goes from DAY_BREAK to
// DAY_BREAK, not from midnight: the night's last trains are still the day before's.
//
// On a service: starts (its departures without the trips taken out), allStarts (with them), when
// (scheduler.js cancelledAt: the conditions on a trip's start), part: true on the parts; on a
// stop, via: [station ids] passed without stopping before the next one.
//
// applyTimedClosures(network, services, closures) -> {
//   services: those and the parts (the parts last), applied, skipped: [{ closure, reason }],
//   activeAt(t): the closures in force, key(t): a string for that set ('' for none),
//   isShut(id, t): no train stops at the station then (closed, or all its lines are),
//   everShut(id, a, b): at some time between a and b, everActive(a, b): any of them,
//   substitute(id, t): where its passengers go meanwhile, { id, seconds } or null,
//   blockedAt(t): what the router leaves out then (routing.js without): [[dirKey, station id]],
//     and ['', id] for a station nothing stops at }
// closures: [{ station } | { line, a, b }, each with hours: ['22:00', '06:00'], days: [5, 6] or both ].

import { nearestOpen } from '../data/closures.js';
import { DAY, insideWindow, refreshGeometry } from './scheduler.js';

const hm = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 3600 + m * 60;
};
const mod = (x) => ((x % DAY) + DAY) % DAY;
const KINDS = ['weekday', 'friday', 'saturday', 'sunday'];

export const DAY_BREAK = '05:00'; // after the night's last trains, before the morning's first

// A closure's hours and days as { from, len, days? }, in seconds of the day ('22:00' to '06:00': past midnight).
export function windowOf({ hours, days }) {
  const [a, b] = hours ?? [DAY_BREAK, DAY_BREAK];
  const from = hm(a);
  return { from, len: mod(hm(b) - from) || DAY, ...(days ? { days } : {}) };
}
// The window of a trip's start: `earlier` before w, and longer by `more`.
const startsIn = (w, earlier, more) => ({ ...w, from: w.from - earlier, len: w.days ? w.len + more : Math.min(DAY, w.len + more) });
// Whether a departure at x (s of a day of some kind) can be in it.
const mayBeIn = (when, x) => insideWindow({ from: when.from, len: when.len }, x);

const filterStarts = (starts, keep) => Object.fromEntries(KINDS.map((kind) => [kind, starts[kind].filter(keep)]));
const shiftStarts = (starts, by) => Object.fromEntries(KINDS.map((kind) => [kind, starts[kind].map((x) => x + by)]));

export function applyTimedClosures(network, services, closures) {
  const applied = [];
  const skipped = [];
  const out = [...services];
  const parts = [];
  const numbers = new Map(); // dirKey -> parts made so far (for their ids)

  // The stops a to b of svc (those in `skip` passed) as a service of its own, for the trips
  // setting off within `when`.
  function part(svc, a, b, when, skip = null) {
    const old = svc.profile.stops;
    const shift = old[a].arrive;
    const stops = [];
    for (let i = a; i <= b; i++) {
      if (skip === i) {
        const last = stops.at(-1);
        last.via = [...(last.via ?? []), old[i].station.id, ...(old[i].via ?? [])];
        continue;
      }
      const { station, via } = old[i];
      stops.push({ station, x: station.x, y: station.y, arrive: old[i].arrive - shift, depart: old[i].depart - shift, ...(via && i < b ? { via: [...via] } : {}) });
    }
    if (stops.length < 2) return;
    const starts = shiftStarts(filterStarts(svc.starts, (x) => mayBeIn(when, x)), shift);
    if (!KINDS.some((kind) => starts[kind].length)) return;
    const n = (numbers.get(svc.dirKey) ?? 0) + 1;
    numbers.set(svc.dirKey, n);
    const made = {
      ...svc,
      id: `${svc.dirKey}~${n}`,
      part: true,
      starts,
      allStarts: shiftStarts(svc.allStarts ?? svc.starts, shift),
      midnight: (svc.midnight ?? DAY) + shift,
      when: [...(svc.when ?? []), { ...when, inside: true }].map((w) => ({ ...w, from: w.from + shift })),
      profile: { stops, duration: stops.at(-1).depart },
      stopIndex: new Map(stops.map((s, i) => [s.station.id, i])),
      terminus: stops.at(-1).station,
    };
    out.push(made);
    parts.push(made);
  }
  // Takes the trips setting off within `when` out of svc.
  function without(svc, when) {
    const trimmed = {
      ...svc,
      starts: when.days ? { ...svc.starts } : filterStarts(svc.starts, (x) => !insideWindow(when, x)),
      allStarts: svc.allStarts ?? svc.starts,
      when: [...(svc.when ?? []), { ...when, inside: false }],
    };
    out[out.indexOf(svc)] = trimmed;
    const i = parts.indexOf(svc);
    if (i >= 0) parts[i] = trimmed;
  }

  function closeStation(id, w) {
    for (const svc of [...out]) {
      const { stops } = svc.profile;
      const s = stops.findIndex((x) => x.station.id === id);
      if (s < 0) continue;
      const end = stops.length - 1;
      const when = startsIn(w, stops[s].depart, stops[s].depart - stops[s].arrive);
      without(svc, when);
      // (A loop's first stop is its last one too.)
      const ends = stops[end].station.id === id;
      if (s === 0 || ends) part(svc, s === 0 ? 1 : 0, ends ? end - 1 : end, when);
      else part(svc, 0, end, when, s);
    }
  }

  function closeStretch(line, i, j, w) {
    const shut = new Set(line.stationIds.slice(i, j + 1));
    for (const svc of [...out]) {
      if (svc.line !== line) continue;
      const { stops } = svc.profile;
      const end = stops.length - 1;
      if (line.loop) {
        const when = startsIn(w, stops[end].arrive, stops[end].arrive);
        without(svc, when);
        continue;
      }
      // The part of the stretch this service runs over, from the stop before it to the one after (the
      // stations at either end of it may be passed, closed by another closure).
      const at = (x) => line.stationIds.indexOf(x.station.id);
      const [lo, hi] = [Math.min(i, j), Math.max(i, j)];
      let p = -1;
      let q = -1;
      for (let k = 0; k < end; k++) {
        const [a, b] = [at(stops[k]), at(stops[k + 1])].sort((x, y) => x - y);
        if (b <= lo || a >= hi) continue;
        if (p < 0) p = k;
        q = k + 1;
      }
      if (p < 0 || !shut.size) continue;
      const when = startsIn(w, stops[q].arrive, stops[q].arrive - stops[p].depart);
      without(svc, when);
      if (p > 0) part(svc, 0, p, when);
      if (q < end) part(svc, q, end, when);
    }
  }

  for (const c of closures ?? []) {
    const window = windowOf(c);
    if (c.station) {
      if (!network.stations.has(c.station)) {
        skipped.push({ closure: c, reason: 'no such station' });
        continue;
      }
      closeStation(c.station, window);
      applied.push({ ...c, window });
      continue;
    }
    // (A line split by an all-day closure: the part with the whole stretch.)
    const line = network.lines.find((l) => l.code.replace(/P\d+$/, '') === c.line.replace(/P\d+$/, '') && l.stationIds.includes(c.a) && l.stationIds.includes(c.b));
    let i = line?.stationIds.indexOf(c.a) ?? -1;
    let j = line?.stationIds.indexOf(c.b) ?? -1;
    if (!line || i === j) {
      skipped.push({ closure: c, reason: 'not a stretch of that line' });
      continue;
    }
    if (i > j) [i, j] = [j, i];
    closeStretch(line, i, j, window);
    applied.push({ ...c, window, on: line, i, j });
  }
  refreshGeometry(parts);

  // ---- What is shut at a time ----
  const states = new Map(); // key -> { blocked, shut: Map(id -> substitute | null) }
  const inForce = (c, t) => insideWindow(c.window, t);
  const keyAt = (t) => applied.map((c, n) => (inForce(c, t) ? n : '')).filter((x) => x !== '').join(',');
  function state(key) {
    let s = states.get(key);
    if (s) return s;
    const on = key === '' ? [] : key.split(',').map((n) => applied[Number(n)]);
    const closed = new Set(on.filter((c) => c.station).map((c) => c.station));
    const blocked = [];
    const served = new Map(); // line code -> the stations its trains stop at (lines closures touch)
    for (const line of network.lines) {
      const cuts = new Set();
      for (const c of on) if (c.on === line) for (let k = c.i; k < c.j; k++) cuts.add(k);
      const ids = line.stationIds;
      if (!cuts.size && !ids.some((id) => closed.has(id))) continue;
      const pieces = [[]];
      if (!(line.loop && cuts.size)) {
        ids.forEach((id, k) => {
          if (!closed.has(id)) pieces.at(-1).push(id);
          if (cuts.has(k)) pieces.push([]);
        });
      }
      const runs = pieces.filter((p) => p.length > 1);
      served.set(line.code, new Set(runs.flat()));
      const down = new Set(runs.flatMap((p) => (line.loop ? p : p.slice(0, -1))));
      const up = new Set(runs.flatMap((p) => p.slice(1)));
      for (const id of ids) {
        if (!down.has(id)) blocked.push([`${line.code}-0`, id]);
        if (!line.loop && !up.has(id)) blocked.push([`${line.code}-1`, id]);
      }
    }
    const shut = new Map();
    for (const st of network.stations.values()) {
      if (closed.has(st.id) || (st.lines.length && st.lines.every((code) => served.has(code) && !served.get(code).has(st.id)))) shut.set(st.id, st);
    }
    const open = [...network.stations.values()].filter((st) => !shut.has(st.id));
    const near = nearestOpen(shut, [{ stations: open }]);
    for (const id of shut.keys()) {
      blocked.push(['', id]);
      shut.set(id, near.get(id) ?? null);
    }
    states.set(key, (s = { blocked, shut }));
    return s;
  }
  const at = (t) => state(keyAt(t));

  return {
    services: out,
    applied,
    skipped,
    activeAt: (t) => applied.filter((c) => inForce(c, t)),
    key: keyAt,
    isShut: (id, t) => applied.length > 0 && at(t).shut.has(id),
    everShut(id, a, b) {
      for (let t = a; t < b; t += 600) if (at(t).shut.has(id)) return true;
      return applied.length > 0 && at(b).shut.has(id);
    },
    substitute: (id, t) => at(t).shut.get(id) ?? null,
    blockedAt: (t) => at(t).blocked,
    // Anything shut at some time between a and b? (Each closure's windows start once a day.)
    everActive(a, b) {
      for (let t = a; t < b; t += 600) if (keyAt(t) !== '') return true;
      return false;
    },
  };
}
