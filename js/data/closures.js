// Closures: a station or a stretch of line taken out of service ("what if this were shut?").
//
// They live in the link (&closed=…) and are applied to lines.json before the network is
// built, after any what-if lines are opened (scenario.js), so trains, passengers, the route
// planner and the travel-time map all work around them:
//   - a closed station: trains run through without stopping (the stations either side
//     become neighbours; the track between them is the two pieces joined). A closed
//     terminus shortens the line.
//   - a closed stretch (between two stations of a line): the line splits there and each
//     side runs as a line of its own, turning back at the closure (M2 Yenikapı – Şişhane
//     and Taksim – Hacıosman). The longer side keeps the line's code, the other gets
//     code + "P2" (shown with the line's name, as label).
// Lines keep the speed they had (an official trip time over the whole line no longer fits
// a part of it), and service patterns are cut to what is left. A station no longer on any
// line drops out; its passengers walk to the nearest open station (substitutes).
//
// Link format: closures separated by ","; a station is its id, a stretch is
// "<line code>:<station id>~<station id>":   closed=taksim,MARMARAY:sirkeci~yenikapi
// and "@HHMM-HHMM" after one shuts it between those times only, every day (hours: ['22:00',
// '06:00'], past midnight):   closed=M2:taksim~osmanbey@2200-0600
// "d67" after them, or alone, is for some days of the week only (days: [5, 6], from Monday 0; in
// the link from 1): taksim@2200-0600d67, taksim@d67. A night belongs to the day it starts on.
// Those don't change the network: js/sim/timedClosures.js.
//
// applyClosures(data, tracks, closures, speeds) -> { data, tracks, applied, skipped, substitutes }
//   speeds: Map(line code -> m/s) of the network before (history.js lineSpeeds)
//   applied: the closures that changed something; skipped: [{ closure, reason }]
//   substitutes: Map(closed station id -> { id, seconds }): where its passengers go instead

const WALK_SPEED = 1.2; // m/s
const WALK_EXTRA = 60; // s: stairs, crossing the street
const MAX_WALK_M = 3000; // further than this from any open station: no substitute

function metres(a, b) {
  const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111320;
  const dy = (b.lat - a.lat) * 110574;
  return Math.hypot(dx, dy);
}

// hours: ['22:00', '06:00'], for a closure of part of the day.
const timesKey = (c) => (c.hours || c.days ? `@${c.hours ? c.hours.join('-').replaceAll(':', '') : ''}${c.days ? `d${c.days.map((d) => d + 1).join('')}` : ''}` : '');
export const closureKey = (c) => (c.station ? c.station : `${c.line}:${c.a}~${c.b}`) + timesKey(c);

// For part of the time only?
export const isTimed = (c) => Boolean(c.hours || c.days);
// A closure with these hours and days: none for all day (from a time to the same one) and every day.
export function closedAt({ hours: _, days: __, ...where }, { hours, days } = {}) {
  const some = [...new Set(days ?? [])].sort((a, b) => a - b);
  return { ...where, ...(hours && hours[0] !== hours[1] ? { hours } : {}), ...(some.length && some.length < 7 ? { days: some } : {}) };
}

export function encodeClosures(list) {
  return list.map(closureKey).join(',');
}

export function decodeClosures(text) {
  const out = [];
  for (const item of (text ?? '').split(',')) {
    const [part, times, more] = item.split('@');
    if (!part || more !== undefined) continue;
    const m = /^([^:~]+):([^:~]+)~([^:~]+)$/.exec(part);
    let c = m ? { line: m[1], a: m[2], b: m[3] } : /^[^:~]+$/.test(part) ? { station: part } : null;
    if (c && times !== undefined) {
      const h = /^(?:([01]\d|2[0-3])([0-5]\d)-([01]\d|2[0-3])([0-5]\d))?(?:d([1-7]+))?$/.exec(times);
      if (!times || !h) continue;
      c = closedAt(c, { hours: h[1] && [`${h[1]}:${h[2]}`, `${h[3]}:${h[4]}`], days: h[5] && [...h[5]].map((x) => x - 1) });
    }
    if (c && !out.some((x) => closureKey(x) === closureKey(c))) out.push(c);
  }
  return out;
}

// Join consecutive track segments into one ([[lng, lat]] each).
const joinSegs = (segs) => segs.flatMap((seg, n) => (n === 0 ? seg : seg.slice(1)));

// The stations of `before` (Map id -> station) on none of these lines any more, with the nearest
// open one within MAX_WALK_M and the seconds to walk there: Map(id -> { id, seconds }).
export function nearestOpen(before, lines) {
  const open = new Map();
  for (const line of lines) for (const s of line.stations) open.set(s.id, s);
  const out = new Map();
  for (const [id, s] of before) {
    if (open.has(id)) continue;
    let best = null;
    let d = Infinity;
    for (const o of open.values()) {
      const m = metres(s, o);
      if (m < d) [best, d] = [o, m];
    }
    if (best && d <= MAX_WALK_M) out.set(id, { id: best.id, seconds: Math.round(d / WALK_SPEED + WALK_EXTRA) });
  }
  return out;
}

// A piece of a line left with one service pattern runs as that one does, by its timetable too.
function onePattern(piece) {
  if (piece.services.length > 1) return;
  const [only] = piece.services;
  if (only) Object.assign(piece, { headway: only.headway ?? piece.headway, timetable: only.timetable });
  delete piece.services;
}

export function applyClosures(data, tracks, closures, speeds = new Map()) {
  const out = structuredClone(data);
  const outTracks = { ...(tracks ?? {}) };
  const applied = [];
  const skipped = [];
  if (!closures?.length) return { data: out, tracks: outTracks, applied, skipped, substitutes: new Map() };

  const before = new Map(); // every station of the network before, by id
  for (const line of out.lines) for (const s of line.stations) if (!before.has(s.id)) before.set(s.id, s);

  const closedStations = new Set();
  for (const c of closures) {
    if (!c.station) continue;
    if (!before.has(c.station)) skipped.push({ closure: c, reason: 'no such station' });
    else {
      closedStations.add(c.station);
      applied.push(c);
    }
  }
  // Stretches per line: Set of segment indexes (segment k joins station k and k + 1).
  const cutsOf = new Map();
  for (const c of closures) {
    if (c.station) continue;
    const line = out.lines.find((l) => l.code === c.line);
    const ids = line?.stations.map((s) => s.id) ?? [];
    let i = ids.indexOf(c.a);
    let j = ids.indexOf(c.b);
    if (!line || i < 0 || j < 0 || i === j) {
      skipped.push({ closure: c, reason: 'not a stretch of that line' });
      continue;
    }
    if (!cutsOf.has(line.code)) cutsOf.set(line.code, new Set());
    const cuts = cutsOf.get(line.code);
    // A loop line's stretch from the last station back to the first is segment n - 1.
    if (line.loop && Math.abs(i - j) === ids.length - 1) cuts.add(ids.length - 1);
    else {
      if (i > j) [i, j] = [j, i];
      for (let k = i; k < j; k++) cuts.add(k); // stations closed in between are passed anyway
    }
    applied.push(c);
  }

  const lines = [];
  for (const line of out.lines) {
    const cuts = cutsOf.get(line.code) ?? new Set();
    const all = line.stations;
    const removed = all.map((s) => closedStations.has(s.id));
    if (!cuts.size && !removed.some(Boolean)) {
      lines.push(line);
      continue;
    }
    const n = all.length;
    const segs = tracks?.[line.code];
    const hasTrack = segs && segs.length === n - 1 + (line.loop ? 1 : 0);
    const seg = (k) => (hasTrack ? segs[k] : [[all[k].lng, all[k].lat], [all[(k + 1) % n].lng, all[(k + 1) % n].lat]]);

    // The stations in running order as indexes, and the segments between them. A loop is
    // opened at a cut (or run round once and closed again if it has none).
    let order = [...all.keys()];
    let between = order.slice(0, -1); // segment index after each station
    let loop = false;
    if (line.loop) {
      const k = [...cuts][0];
      if (k !== undefined) {
        order = [...Array(n).keys()].map((x) => (k + 1 + x) % n);
        between = order.slice(0, -1);
        cuts.delete(k); // that one is where the loop now starts and ends
      } else {
        const first = all.findIndex((_, x) => !removed[x]);
        order = [...Array(n + 1).keys()].map((x) => (first + x) % n);
        between = order.slice(0, -1);
        loop = true;
      }
    }

    // Walk the stations: closed ones are skipped (their segments joined), a cut ends a piece.
    const pieces = [];
    let cur = { idx: [], segs: [] };
    let pending = [];
    order.forEach((x, pos) => {
      if (pos > 0) {
        const k = between[pos - 1];
        if (cuts.has(k)) {
          pieces.push(cur);
          cur = { idx: [], segs: [] };
          pending = [];
        } else pending.push(seg(k));
      }
      if (removed[x]) return;
      if (cur.idx.length) cur.segs.push(joinSegs(pending));
      pending = [];
      cur.idx.push(x);
    });
    pieces.push(cur);
    if (loop) {
      // Back at the first station: it closes the loop rather than being a stop again.
      const p = pieces[0];
      p.idx.pop();
    }
    const kept = pieces.filter((p) => p.idx.length >= 2).sort((a, b) => b.idx.length - a.idx.length);

    // Today's speed: an official trip time is over the whole line.
    const speed = speeds.get(line.code);
    const base = { ...line };
    if (line.tripMinutes) {
      if (speed) base.speedKmh = speed * 3.6;
      delete base.tripMinutes;
      delete base.tripBetween;
    }
    kept.forEach((p, pi) => {
      const code = pi === 0 ? line.code : `${line.code}P${pi + 1}`;
      const stations = p.idx.map((x) => all[x]);
      const piece = { ...base, code, label: line.label ?? (pi === 0 ? undefined : line.code), stations, loop };
      if (!loop) delete piece.loop;
      if (pi > 0 || cuts.size || kept.length > 1) piece.name = `${stations[0].name} – ${stations.at(-1).name}`;
      // Service patterns cut to this piece (by position on the original line).
      if (line.services?.length && !loop) {
        const at = new Map(all.map((s, x) => [s.id, x]));
        const seen = new Set();
        piece.services = line.services.flatMap((sv) => {
          const [a, b] = [at.get(sv.from), at.get(sv.to)].sort((u, v) => u - v);
          const inside = p.idx.filter((x) => x >= a && x <= b);
          if (inside.length < 2) return [];
          const from = all[inside[0]].id;
          const to = all[inside.at(-1)].id;
          if (seen.has(`${from}|${to}`)) return [];
          seen.add(`${from}|${to}`);
          return [{ ...sv, from, to }];
        });
        onePattern(piece);
      }
      // (Its timetable goes one way round: each way along the line it is now.)
      if (line.loop && !loop && piece.timetable) piece.timetable = { 0: piece.timetable[0], 1: piece.timetable[0] };
      lines.push(piece);
      outTracks[code] = p.segs;
      if (!hasTrack) delete outTracks[code];
    });
    if (!kept.length) delete outTracks[line.code];
  }
  out.lines = lines;

  // Stations no longer on any line: their passengers walk to the nearest open station.
  const substitutes = nearestOpen(before, lines);
  const open = new Set(lines.flatMap((line) => line.stations.map((s) => s.id)));
  out.walkingTransfers = (out.walkingTransfers ?? []).filter((w) => w.between.every((id) => open.has(id)));
  return { data: out, tracks: outTracks, applied, skipped, substitutes };
}

// Ridership (data/ridership.json) with each closed station's passengers added to its
// substitute's (then `moved`), so they still travel (from the station they walk to).
export function moveRidership(raw, substitutes) {
  if (!raw?.stations || !substitutes.size) return raw;
  const stations = { ...raw.stations };
  const add = (a, b) => a.map((v, i) => v + (b?.[i] ?? 0));
  // The share of the entries that begin a trip (ridership.js): of both together.
  const startsOfBoth = (a, b) => {
    const [n, m] = [a, b].map((s) => s.origins[0].reduce((x, y) => x + y, 0));
    return n + m > 0 ? ((a.starts ?? 1) * n + (b.starts ?? 1) * m) / (n + m) : 1;
  };
  // Its seasons too (% of the year's), by how many go in at each.
  const monthsOfBoth = (a, b) => a.months?.map((of, d) => of.map((v, m) => {
    const [n, k] = [a.entries[d], b.entries[d]];
    return n + k > 0 ? (v * n + (b.months?.[d][m] ?? 100) * k) / (n + k) : v;
  }));
  for (const [id, sub] of substitutes) {
    const from = stations[id];
    if (!from) continue;
    const to = stations[sub.id];
    stations[sub.id] = to
      ? { ...to, entries: add(to.entries, from.entries), origins: to.origins.map((o, d) => add(o, from.origins[d])), starts: startsOfBoth(to, from), months: monthsOfBoth(to, from), moved: true }
      : { ...from, moved: true };
    delete stations[id];
  }
  return { ...raw, stations };
}

// Service changes in force today (lines.json "serviceChanges"): a stretch of a line out of
// service for works or repairs, as Metro İstanbul runs the line meanwhile. Applied to
// today's network only (not to past years), after any what-if lines are opened and before
// the closures of the link:
//   { line, closed: [a, b]: the stretch out of service between stations a and b (each side
//       runs as a line of its own, turning back there, as a closure),
//     shuttle?: { from, to, headway }: a part of one side run as a shuttle of its own, every
//       `headway` seconds (M7 Çağlayan – Nurtepe while Mecidiyeköy – Çağlayan is shut) or by its
//       own timetable (timetables.js); the rest of that side starts or ends where it does, and
//       passengers change there,
//     bus?: { code, stops: [ids], minutes, headway }: a replacement bus between stations
//       (İETT's free ring buses), both ways, taken like an İETT bus (busLinks, routing.js),
//     since: "YYYY-MM-DD", why, note }
//   or { line, passed: [ids], why, note }: stations of the line not open yet (M12 Atakent and
//     SBÜ Hastanesi until 2027): trains pass them without stopping (as a closed station; not
//     its first or last), and they are drawn with a ✕ and their name;
//     with replaced: true, since and vehicle: other vehicles run the line instead of its own,
//     without stopping there (T3: İETT's, while its track is renewed). vehicle is what they are
//     called in the panels (labels.js). Those stations' passengers walk to the nearest open one
//     (substitutes), and walking transfers to them end there.
// The longest part keeps the line's code; the others get code + "W2", "W3"… shown with the
// line's name (label).
//
// applyServiceChanges(data, tracks, changes, speeds) -> { data, tracks, applied, substitutes }
//   applied: [{ change, line: code, pieces: [codes], stretch: [[lng, lat]] (the closed track), from, to }
//     or, for passed stations, [{ change, line, pieces: [code], passed: [stations] }]
export function applyServiceChanges(data, tracks, changes, speeds = new Map()) {
  const applied = [];
  if (!changes?.length) return { data, tracks, applied, substitutes: new Map() };
  const out = { ...data, lines: [...data.lines], busLinks: [...(data.busLinks ?? [])] };
  const outTracks = { ...(tracks ?? {}) };
  for (const change of changes) {
    const at = out.lines.findIndex((l) => l.code === change.line);
    const line = out.lines[at];
    if (!line || (line.loop && !change.passed)) continue;
    const ids = line.stations.map((s) => s.id);
    const n = ids.length;
    if (change.passed) {
      // Stations passed: the track either side of each joined, as for a closed station (a
      // loop's last stretch goes back to its first station).
      const end = line.loop ? n : n - 1;
      const skip = new Set(change.passed.filter((id) => ids.indexOf(id) > 0 && ids.indexOf(id) < end));
      if (!skip.size) continue;
      const keep = [...ids.keys()].filter((x) => !skip.has(ids[x]));
      const segs = tracks?.[line.code];
      const to = line.loop ? [...keep.slice(1), n] : keep.slice(1);
      if (segs && segs.length === end) outTracks[line.code] = to.map((b, x) => joinSegs(segs.slice(keep[x], b)));
      out.lines[at] = { ...line, stations: keep.map((x) => line.stations[x]) };
      if (change.vehicle) out.lines[at].vehicle = change.vehicle;
      applied.push({ change, line: line.code, pieces: [line.code], passed: line.stations.filter((st) => skip.has(st.id)) });
      continue;
    }
    let [i, j] = (change.closed ?? []).map((id) => ids.indexOf(id));
    if (i === undefined || i < 0 || j < 0 || i === j) continue;
    if (i > j) [i, j] = [j, i];
    const segs = tracks?.[line.code];
    const hasTrack = segs && segs.length === n - 1;
    const seg = (k) => (hasTrack ? segs[k] : [[line.stations[k].lng, line.stations[k].lat], [line.stations[k + 1].lng, line.stations[k + 1].lat]]);

    // The parts that run, as ranges of station indexes [from, to] (inclusive).
    let parts = [
      { a: 0, b: i },
      { a: j, b: n - 1 },
    ];
    const sh = change.shuttle;
    if (sh) {
      let [p, q] = [ids.indexOf(sh.from), ids.indexOf(sh.to)];
      if (p > q) [p, q] = [q, p];
      const k = parts.findIndex((r) => p >= 0 && p >= r.a && q <= r.b && (p === r.a || q === r.b) && q - p < r.b - r.a);
      if (k >= 0) {
        const r = parts[k];
        const rest = p === r.a ? { a: q, b: r.b } : { a: r.a, b: p };
        parts.splice(k, 1, rest, { a: p, b: q, headway: sh.headway, shuttle: true });
      }
    }
    parts = parts.filter((r) => r.b > r.a).sort((x, y) => y.b - y.a - (x.b - x.a));

    const base = { ...line };
    const speed = speeds.get(line.code);
    if (line.tripMinutes) {
      if (speed) base.speedKmh = speed * 3.6;
      delete base.tripMinutes;
      delete base.tripBetween;
    }
    const pieces = parts.map((r, pi) => {
      const code = pi === 0 ? line.code : `${line.code}W${pi + 1}`;
      const stations = line.stations.slice(r.a, r.b + 1);
      const piece = { ...base, code, label: line.label ?? (pi === 0 ? undefined : line.code), name: `${stations[0].name} – ${stations.at(-1).name}`, stations };
      if (r.headway) piece.headway = r.headway;
      if (r.shuttle) piece.shuttle = true;
      // Its own timetable, where Metro İstanbul has one for the part (timetables.js), also when a
      // what-if has made it longer; the whole line's isn't the one it runs then.
      if (line.parts?.length) {
        const span = (x) => Math.abs(ids.indexOf(x.to) - ids.indexOf(x.from));
        const inside = (id) => stations.some((s) => s.id === id);
        const [own] = line.parts.filter((x) => inside(x.from) && inside(x.to)).sort((x, y) => span(y) - span(x));
        delete piece.timetable;
        if (own) Object.assign(piece, { timetable: own.timetable, headway: own.headway });
      }
      delete piece.parts;
      // Service patterns cut to this part (as closures do).
      if (line.services?.length) {
        const seen = new Set();
        piece.services = line.services.flatMap((sv) => {
          const [u, v] = [ids.indexOf(sv.from), ids.indexOf(sv.to)].sort((x, y) => x - y);
          const lo = Math.max(u, r.a);
          const hi = Math.min(v, r.b);
          if (hi <= lo || seen.has(`${lo}|${hi}`)) return [];
          seen.add(`${lo}|${hi}`);
          return [{ ...sv, from: ids[lo], to: ids[hi] }];
        });
        onePattern(piece);
      }
      if (hasTrack) outTracks[code] = segs.slice(r.a, r.b);
      return piece;
    });
    out.lines.splice(at, 1, ...pieces);
    if (!hasTrack) for (const p of pieces) delete outTracks[p.code];

    // The replacement bus, each way (an İETT bus link: stops with seconds from the first).
    const bus = change.bus;
    if (bus?.stops?.length >= 2) {
      const secs = Math.round((bus.minutes ?? 15) * 60);
      for (const [dir, stops] of [['G', bus.stops], ['D', [...bus.stops].reverse()]]) {
        out.busLinks.push({ code: bus.code, dir, headway: bus.headway ?? 600, replacement: true, stops: stops.map((id, x) => [id, Math.round((secs * x) / (stops.length - 1))]) });
      }
    }
    const stretch = [...Array(j - i).keys()].map((x) => seg(i + x)).flatMap((part, m) => (m ? part.slice(1) : part));
    applied.push({ change, line: line.code, pieces: pieces.map((p) => p.code), stretch, from: line.stations[i], to: line.stations[j] });
  }
  // Stations on no line for now: their passengers, and the walks to them, go to the nearest open one.
  const before = new Map(data.lines.flatMap((line) => line.stations.map((s) => [s.id, s])));
  const substitutes = nearestOpen(before, out.lines);
  if (substitutes.size) {
    out.walkingTransfers = (data.walkingTransfers ?? []).flatMap((w) => {
      const subs = w.between.map((id) => substitutes.get(id));
      if (!subs.some(Boolean)) return [w];
      const between = w.between.map((id, x) => subs[x]?.id ?? id);
      const seconds = subs.reduce((sum, s) => sum + (s ? s.seconds - WALK_EXTRA : 0), w.seconds);
      return between[0] === between[1] || seconds > MAX_WALK_M / WALK_SPEED ? [] : [{ ...w, between, seconds }];
    });
  }
  return { data: out, tracks: outTracks, applied, substitutes };
}
