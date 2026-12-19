// "What if" scenarios: run lines under construction (data/construction.json) as if
// they were open.
//
// A project becomes part of lines.json before the network is built, so trains,
// passengers, the route planner and the travel-time map all use it:
//   - project stations within SAME_STATION_M of a station in service become that
//     station (a transfer, e.g. M14's Altunizade = M5's); within WALK_M they get a
//     walking transfer; otherwise they are new stations (id "new-<name>"). A station
//     with "transfer": "<id>" gets a walking transfer to that station whatever the distance
//     (official transfers); lines with an official station list ("ordered") only get those.
//     A drawn line (data/drawn.js: "ordered" and "drawn") keeps its order but gets walks too, to
//     the new stations of the lines drawn before it as well.
//   - stations are put in order along the line (nearest neighbour from one end) and
//     split into pieces where they are more than PIECE_GAP_M apart — unless the project
//     is "ordered" (an official station list), which is kept as listed.
//   - a project with the code of a line in service (M1B, M7…) extends that line at
//     whichever end a piece touches; a piece that meets the line elsewhere (the M4
//     Tavşantepe branch) runs as its own line, shown with the same name (code + "B").
//   - track shapes come from the project's mapped segments where they fit, straight
//     lines otherwise. Running times use the line's speed (or the type's default).
//
// openProjects(data, tracks, projects, codes) -> { data, tracks, opened, skipped }
//   opened: [{ code, name, lines: [line codes], newStations: [ids] }]
//   skipped: [{ code, reason }]

const SAME_STATION_M = 150;
const WALK_M = 500;
const DEDUPE_M = 100; // two project stations closer than this are one (mapping duplicates)
const PIECE_GAP_M = 4000;
const TRACK_FIT_M = 400; // a segment is used for a stretch if both stations are this close to it
const WALK_SPEED = 1.2; // m/s
const WALK_EXTRA = 60; // s: stairs, crossing the street

// Metres between {lat, lng} points (equirectangular; fine at city scale).
function metres(a, b) {
  const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111320;
  const dy = (b.lat - a.lat) * 110574;
  return Math.hypot(dx, dy);
}

const slug = (name) =>
  name
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Position of point p along polyline pts ([[lng, lat]]): { dist, at } where `at` is
// segment index + fraction.
function locate(pts, p) {
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111320;
  const ky = 110574;
  let best = { dist: Infinity, at: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = (pts[i][0] - p.lng) * kx;
    const ay = (pts[i][1] - p.lat) * ky;
    const bx = (pts[i + 1][0] - p.lng) * kx;
    const by = (pts[i + 1][1] - p.lat) * ky;
    const vx = bx - ax;
    const vy = by - ay;
    const len2 = vx * vx + vy * vy;
    const f = len2 ? Math.min(1, Math.max(0, -(ax * vx + ay * vy) / len2)) : 0;
    const d = Math.hypot(ax + f * vx, ay + f * vy);
    if (d < best.dist) best = { dist: d, at: i + f };
  }
  return best;
}

const pointAt = (pts, at) => {
  const i = Math.min(pts.length - 2, Math.floor(at));
  const f = at - i;
  return [pts[i][0] + f * (pts[i + 1][0] - pts[i][0]), pts[i][1] + f * (pts[i + 1][1] - pts[i][1])];
};

// Track from station a to b ([[lng, lat]]), cut from the best-fitting segment.
function trackPiece(segments, a, b) {
  let best = null;
  for (const seg of segments) {
    if (seg.length < 2) continue;
    const la = locate(seg, a);
    const lb = locate(seg, b);
    const fit = Math.max(la.dist, lb.dist);
    if (fit <= TRACK_FIT_M && (!best || fit < best.fit)) best = { seg, fit, from: la.at, to: lb.at };
  }
  const straight = [
    [a.lng, a.lat],
    [b.lng, b.lat],
  ];
  if (!best) return straight;
  const { seg, from, to } = best;
  const pts = [pointAt(seg, from)];
  if (from <= to) for (let i = Math.floor(from) + 1; i <= Math.floor(to); i++) pts.push(seg[i]);
  else for (let i = Math.floor(from); i > Math.floor(to); i--) pts.push(seg[i]);
  pts.push(pointAt(seg, to));
  // Start and end exactly at the stations.
  pts[0] = [a.lng, a.lat];
  pts[pts.length - 1] = [b.lng, b.lat];
  return pts;
}

// Order stations along the line and split where there's a long gap.
function orderPieces(list) {
  if (list.length < 2) return [list];
  const c = { lat: list.reduce((s, x) => s + x.lat, 0) / list.length, lng: list.reduce((s, x) => s + x.lng, 0) / list.length };
  let cur = list.reduce((a, b) => (metres(a, c) >= metres(b, c) ? a : b));
  const left = new Set(list);
  left.delete(cur);
  const pieces = [[cur]];
  while (left.size) {
    let next = null;
    for (const s of left) if (!next || metres(cur, s) < metres(cur, next)) next = s;
    if (metres(cur, next) > PIECE_GAP_M) pieces.push([]);
    pieces.at(-1).push(next);
    left.delete(next);
    cur = next;
  }
  return pieces;
}

export function openProjects(data, tracks, projects, codes) {
  const out = structuredClone(data);
  const outTracks = { ...(tracks ?? {}) };
  out.walkingTransfers = out.walkingTransfers ?? [];
  const opened = [];
  const skipped = [];
  if (!codes?.length) return { data: out, tracks: outTracks, opened, skipped };

  // Stations in service (first occurrence) and stations added by earlier projects.
  const known = new Map();
  for (const line of out.lines) for (const s of line.stations) if (!known.has(s.id)) known.set(s.id, { id: s.id, name: s.name, lat: s.lat, lng: s.lng });
  const inService = new Set(known.keys());
  const nearest = (p, pool) => {
    let best = null;
    let d = Infinity;
    for (const s of pool) {
      const m = metres(p, s);
      if (m < d) [best, d] = [s, m];
    }
    return { s: best, d };
  };

  for (const code of codes) {
    const project = projects.find((p) => p.code === code);
    if (!project) {
      skipped.push({ code, reason: 'not in construction.json' });
      continue;
    }

    // Resolve stations: existing (same place), or new; drop mapping duplicates.
    const list = [];
    const newStations = [];
    const walks = [];
    for (const raw of project.stations) {
      if (list.some((s) => metres(s, raw) < DEDUPE_M)) continue;
      const { s: near, d } = nearest(raw, known.values());
      if (near && d <= SAME_STATION_M) {
        if (!list.includes(near)) list.push(near);
        continue;
      }
      let id = `new-${slug(raw.name)}`;
      for (let k = 2; known.has(id); k++) id = `new-${slug(raw.name)}-${k}`;
      const st = { id, name: raw.name.replace(/\s*\((M|T)\d+\)\s*$/, ''), lat: raw.lat, lng: raw.lng };
      known.set(id, st);
      list.push(st);
      newStations.push(id);
      // Official transfer (raw.transfer: a station in service), or the nearest one within
      // WALK_M — except on lines with an official station list, which name their transfers.
      const official = raw.transfer && inService.has(raw.transfer) ? known.get(raw.transfer) : null;
      const w = official
        ? { s: official, d: metres(raw, official) }
        : project.ordered && !project.drawn
          ? { s: null }
          : nearest(raw, [...known.values()].filter((s) => s.id !== id && (inService.has(s.id) || (project.drawn && !newStations.includes(s.id)))));
      if (w.s && (official || w.d <= WALK_M)) walks.push({ between: [w.s.id, id], seconds: Math.round(w.d / WALK_SPEED + WALK_EXTRA), note: `What-if: ${project.code}` });
    }
    if (list.length < 2) {
      skipped.push({ code, reason: 'too little of it is mapped yet' });
      for (const id of newStations) known.delete(id);
      continue;
    }

    // An official station list (project.ordered) is already in order.
    const pieces = project.ordered ? [list] : orderPieces(list);
    const line = out.lines.find((l) => l.code === code && !l.loop);
    const lineCodes = [];
    const entry = (s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng });
    const piecesTrack = (sts) => sts.slice(1).map((b, i) => trackPiece(project.segments, sts[i], b));

    pieces.forEach((piece, pi) => {
      if (piece.length < 2) return;
      if (line) {
        const ids = line.stations.map((s) => s.id);
        const oldTrack = outTracks[code]?.length === ids.length - 1 ? outTracks[code] : ids.slice(1).map((id, i) => [[line.stations[i].lng, line.stations[i].lat], [line.stations[i + 1].lng, line.stations[i + 1].lat]]);
        const ends = [piece[0].id, piece.at(-1).id];
        if (ends.includes(ids[0])) {
          // Ends at the line's first station: prepend.
          const p = piece[0].id === ids[0] ? [...piece].reverse() : piece;
          line.stations = [...p.slice(0, -1).map(entry), ...line.stations];
          outTracks[code] = [...piecesTrack(p), ...oldTrack];
          if (!lineCodes.includes(code)) lineCodes.push(code);
          return;
        }
        if (ends.includes(ids.at(-1))) {
          const p = piece.at(-1).id === ids.at(-1) ? [...piece].reverse() : piece;
          line.stations = [...line.stations, ...p.slice(1).map(entry)];
          outTracks[code] = [...oldTrack, ...piecesTrack(p)];
          if (!lineCodes.includes(code)) lineCodes.push(code);
          return;
        }
      }
      // A new line (or a branch of a line in service).
      const newCode = `${code}${line ? 'B' : ''}${pi > 0 && !line ? pi + 1 : ''}`;
      out.lines.push({
        code: newCode,
        label: code,
        name: project.name.replace(/\s*\((M|T)\d+[A-Z]?( extension)?\)$/, ''),
        type: project.kind === 'tram' ? 'tram' : 'metro',
        color: project.color,
        speedKmh: line?.speedKmh,
        speedFrom: line ? code : undefined, // a branch runs as fast as its line (scheduler.js)
        headway: line?.headway,
        whatIf: true,
        stations: piece.map(entry),
      });
      outTracks[newCode] = piecesTrack(piece);
      lineCodes.push(newCode);
    });

    if (!lineCodes.length) {
      skipped.push({ code, reason: 'its stations could not be joined into a line' });
      continue;
    }
    for (const l of out.lines) {
      if (!lineCodes.includes(l.code)) continue;
      l.whatIf = true;
      // An extended line is named after its new ends.
      if (l.code === code && line) l.name = `${l.stations[0].name} – ${l.stations.at(-1).name}`;
    }
    out.walkingTransfers.push(...walks.filter((w) => w.between.every((id) => known.has(id))));
    opened.push({ code, name: project.name, lines: lineCodes, newStations });
  }
  return { data: out, tracks: outTracks, opened, skipped };
}
