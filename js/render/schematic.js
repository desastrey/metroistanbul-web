// Schematic map layout: station positions for a diagram in the style of printed metro
// maps (lines at multiples of 45°, stations spread more evenly, the dense centre enlarged),
// computed from the geographic positions so the diagram keeps the city's shape.
//
// 1. Start from the geographic positions, with the centre enlarged (a "fisheye": distances
//    from the centre are raised to a power < 1) so inner-city stations get room.
// 2. Relax, to a rough layout: every station-to-station link is pulled towards the nearest of
//    the eight directions and towards a common length; stations in the middle of a line are pulled
//    into line with their neighbours; stations (and links) too close to others are pushed
//    apart; a weak pull back to the starting position keeps the overall shape; stations
//    joined by a walking transfer stay close.
// 3. From there, lay the lines out on a grid as printed maps do: straight runs at multiples of
//    45°, few bends, short interchanges (gridLayout.js).
// 4. Scale the result to the size of the geographic map, so switching keeps the view.
//
// Pure computation on { x, y } positions: schematicLayout(network) -> { pos, paths }.
// schematicLayoutAsync(input) does the same in a Web Worker (schematic.worker.js), on
// schematicInput(network).

import { gridLayout } from './gridLayout.js';
import { schematicSea } from './schematicSea.js';

const ITERATIONS = 900;
const FISHEYE = 0.4; // distance from the centre ^ this (1 = unchanged)
const COMPLEX_M = 400; // stations this close with a walking transfer are drawn as one interchange
const COMPLEX_SPREAD = 0.2; // how far apart in the rough layout
const DENSE_RADIUS = 300; // world units (~3.3 km), for finding the densest part of the network

const DIRS = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)]);

// Nearest of the eight directions to (dx, dy), as a unit vector.
function snapDir(dx, dy) {
  let best = DIRS[0];
  let bestDot = -Infinity;
  for (const d of DIRS) {
    const dot = d[0] * dx + d[1] * dy;
    if (dot > bestDot) [best, bestDot] = [d, dot];
  }
  return best;
}

// (Not Math.hypot: browsers round it differently, and the diagram is to be the same in all.)
const hypot = (a, b) => Math.sqrt(a * a + b * b);
const segKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function relax(network) {
  const ferries = new Set(network.lines.filter((l) => l.ferry).map((l) => l.code));
  const ids = [...network.stations.keys()];
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const geo = ids.map((id) => network.stations.get(id));

  // ---- Links between consecutive stations (one per pair, however many lines share it)
  const edgeMap = new Map();
  for (const line of network.lines) {
    const seq = line.loop ? [...line.stationIds, line.stationIds[0]] : line.stationIds;
    for (let i = 1; i < seq.length; i++) {
      const a = index.get(seq[i - 1]);
      const b = index.get(seq[i]);
      if (a === b) continue;
      const k = segKey(seq[i - 1], seq[i]);
      if (!edgeMap.has(k)) edgeMap.set(k, { a, b, lines: new Set(), track: null });
      const edge = edgeMap.get(k);
      edge.lines.add(line.code);
      // The real track shape (projected), oriented from edge.a to edge.b.
      const tr = line.track?.[i - 1];
      if (tr && !edge.track) edge.track = edge.a === a ? tr : [...tr].reverse();
    }
  }
  const edges = [...edgeMap.values()];
  const neighbours = Array.from({ length: n }, () => []);
  for (const e of edges) {
    neighbours[e.a].push(e.b);
    neighbours[e.b].push(e.a);
  }
  const walks = (network.walks ?? [])
    .map((w) => w.between.map((id) => index.get(id)))
    .filter(([a, b]) => a !== undefined && b !== undefined);

  // Interchanges made of separate stations a short walk apart (Eminönü: T1, T5 and the
  // pier; Kadıköy: M4, T3 and the pier) move as one: their stations keep their relative
  // directions at a small fixed spacing, like a single interchange on a printed map.
  const groupOf = Int32Array.from({ length: n }, (_, i) => i);
  const find = (i) => (groupOf[i] === i ? i : (groupOf[i] = find(groupOf[i])));
  const metres = (a, b) => {
    const kx = 111320 * Math.cos((geo[a].lat * Math.PI) / 180);
    return hypot((geo[a].lng - geo[b].lng) * kx, (geo[a].lat - geo[b].lat) * 110540);
  };
  const shortWalks = walks.filter(([a, b]) => metres(a, b) <= COMPLEX_M);
  for (const [a, b] of shortWalks) groupOf[find(a)] = find(b);
  const complexes = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!complexes.has(r)) complexes.set(r, []);
    complexes.get(r).push(i);
  }
  const groups = [...complexes.values()].filter((g) => g.length > 1);
  const complexOf = Int32Array.from({ length: n }, (_, i) => find(i));
  const sameComplex = (i, k) => complexOf[i] === complexOf[k];

  // ---- 1. Fisheye around the centre of the interchanges
  // Centre: where stations are densest (the Bosphorus mouth: Eminönü, Karaköy, Üsküdar,
  // Kadıköy), the mean of the stations with the most others within DENSE_RADIUS.
  const dense = geo
    .map((s) => ({ s, k: geo.reduce((c, o) => c + (hypot(o.x - s.x, o.y - s.y) < DENSE_RADIUS ? 1 : 0), 0) }))
    .sort((p, q) => q.k - p.k)
    .slice(0, 12);
  const cx = dense.reduce((sum, d) => sum + d.s.x, 0) / dense.length;
  const cy = dense.reduce((sum, d) => sum + d.s.y, 0) / dense.length;
  const rMax = Math.max(...geo.map((s) => hypot(s.x - cx, s.y - cy)));
  const fisheye = (px, py) => {
    const dx = px - cx;
    const dy = py - cy;
    const r = hypot(dx, dy);
    if (!r) return [cx, cy];
    const k = (rMax * (r / rMax) ** FISHEYE) / r;
    return [cx + dx * k, cy + dy * k];
  };
  const start = geo.map((s) => fisheye(s.x, s.y));
  const x = Float64Array.from(start, (p) => p[0]);
  const y = Float64Array.from(start, (p) => p[1]);

  // Common link length: the median after the fisheye; long links stay a little longer.
  const startLen = edges.map((e) => hypot(x[e.b] - x[e.a], y[e.b] - y[e.a]));
  const L = [...startLen].sort((p, q) => p - q)[Math.floor(startLen.length / 2)];
  // (Very long links — ferries, airport lines — keep most of their length, so what lies
  // at their far end isn't pulled into the middle of other lines.)
  edges.forEach((e, i) => (e.len = Math.min(startLen[i], L * Math.max(0.8, (startLen[i] / L) ** 0.5), Math.max(4 * L, 0.7 * startLen[i]))));
  const minGap = 0.75 * L; // stations closer than this push apart
  const walkLen = 0.5 * L; // stations joined by a walking transfer are drawn this close
  // Each interchange station's place relative to its group's centre: its real direction,
  // at up to COMPLEX_SPREAD × L (the furthest one) and at least half that.
  const offsets = Array.from({ length: n }, () => [0, 0]);
  for (const g of groups) {
    const mx = g.reduce((sum, i) => sum + geo[i].x, 0) / g.length;
    const my = g.reduce((sum, i) => sum + geo[i].y, 0) / g.length;
    const far = Math.max(...g.map((i) => hypot(geo[i].x - mx, geo[i].y - my))) || 1;
    for (const i of g) {
      const dx = geo[i].x - mx;
      const dy = geo[i].y - my;
      const d = hypot(dx, dy) || 1;
      const r = COMPLEX_SPREAD * L * Math.max(0.5, d / far);
      offsets[i] = [(dx / d) * r, (dy / d) * r];
    }
    // Stations of one interchange that point the same way (Karaköy T1 and F2) are spread
    // apart so they don't sit on top of each other, then re-centred.
    const gap = 1.6 * COMPLEX_SPREAD * L;
    for (let it = 0; it < 30; it++) {
      for (let p = 0; p < g.length; p++) {
        for (let q = p + 1; q < g.length; q++) {
          const [a, b] = [offsets[g[p]], offsets[g[q]]];
          let dx = b[0] - a[0];
          let dy = b[1] - a[1];
          let d = hypot(dx, dy);
          if (d >= gap) continue;
          if (d < 1e-6) [dx, dy, d] = [-a[1] || 1, a[0], hypot(a[1], a[0]) || 1];
          const push = (gap - d) / 2 / d;
          a[0] -= dx * push;
          a[1] -= dy * push;
          b[0] += dx * push;
          b[1] += dy * push;
        }
      }
    }
    const ox = g.reduce((sum, i) => sum + offsets[i][0], 0) / g.length;
    const oy = g.reduce((sum, i) => sum + offsets[i][1], 0) / g.length;
    for (const i of g) offsets[i] = [offsets[i][0] - ox, offsets[i][1] - oy];
  }

  // Stations in the middle of a line (exactly two neighbours) are pulled into line.
  const middles = [];
  for (let i = 0; i < n; i++) if (neighbours[i].length === 2) middles.push(i);

  const fx = new Float64Array(n);
  const fy = new Float64Array(n);
  const cell = minGap;
  // Grid cells are numbered gx * 65536 + gy (numbers, not strings: this runs ~10 million
  // times); a cell's list is emptied, not dropped, between steps.
  const grid = new Map(); // cell -> stations (0..n-1) and points along links (n + sample)
  const sampleLink = []; // points along links: link (index in edges) ...
  const sampleF = []; // ... and the fraction f of the way from its a to its b

  // Links that don't cross on the real map must not cross on the diagram. Whether two links
  // really cross is judged on their track shapes (a ferry's straight link may cut across a
  // headland its route goes round). Links that do cross (Metrobüs over a rail line) may.
  // A station only moves if none of its links would then newly cross a link it may not;
  // links that start out crossing one they may not are pushed apart until they don't.
  const m = edges.length;
  const linksOf = Array.from({ length: n }, () => []);
  edges.forEach((e, j) => {
    linksOf[e.a].push(j);
    linksOf[e.b].push(j);
  });
  const ccw = (ax, ay, bx, by, cx2, cy2) => (bx - ax) * (cy2 - ay) - (by - ay) * (cx2 - ax);
  const segCross = (ax, ay, bx, by, cx2, cy2, dx, dy) =>
    ccw(cx2, cy2, dx, dy, ax, ay) * ccw(cx2, cy2, dx, dy, bx, by) < 0 && ccw(ax, ay, bx, by, cx2, cy2) * ccw(ax, ay, bx, by, dx, dy) < 0;
  const shares = (e, f) => e.a === f.a || e.a === f.b || e.b === f.a || e.b === f.b;
  // Each link's real shape after the fisheye, with its bounding box.
  const shapes = edges.map((e) => {
    const pts = e.track ? e.track.map(([px, py]) => fisheye(px, py)) : [start[e.a], start[e.b]];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return { pts, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  function shapesCross(i, j) {
    const p = shapes[i];
    const q = shapes[j];
    if (p.x1 < q.x0 || q.x1 < p.x0 || p.y1 < q.y0 || q.y1 < p.y0) return false;
    for (let s1 = 1; s1 < p.pts.length; s1++) {
      for (let s2 = 1; s2 < q.pts.length; s2++) {
        const [a, b, c, d] = [p.pts[s1 - 1], p.pts[s1], q.pts[s2 - 1], q.pts[s2]];
        if (segCross(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1])) return true;
      }
    }
    return false;
  }
  // (Links meeting at the same interchange never cross there on the diagram, even where one
  // runs under the other: Marmaray beneath T6 at Sirkeci.)
  const nearSame = (e, f) => [e.a, e.b].some((p) => [f.a, f.b].some((q) => sameComplex(p, q)));
  const mayCrossPair = new Uint8Array(m * m);
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) if (!shares(edges[i], edges[j]) && !nearSame(edges[i], edges[j]) && shapesCross(i, j)) mayCrossPair[i * m + j] = 1;
  const mayCross = (i, j) => mayCrossPair[i < j ? i * m + j : j * m + i] === 1;
  const linksCross = (e, f) => segCross(x[e.a], y[e.a], x[e.b], y[e.b], x[f.a], y[f.a], x[f.b], y[f.b]);
  // Which side of link j's real shape a point is on (+1 / -1): the side of its nearest piece.
  function sideOfShape(j, px, py) {
    const { pts } = shapes[j];
    let best = Infinity;
    let side = 0;
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1];
      const [bx, by] = pts[k];
      const vx = bx - ax;
      const vy = by - ay;
      const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
      const d = hypot(px - ax - vx * t, py - ay - vy * t);
      if (d < best) [best, side] = [d, Math.sign(ccw(ax, ay, bx, by, px, py))];
    }
    return side;
  }
  // Push the endpoints of link f that are on the wrong side of link e back over it.
  function uncross(ej, fj) {
    const e = edges[ej];
    const f = edges[fj];
    const dx = x[e.b] - x[e.a];
    const dy = y[e.b] - y[e.a];
    const len = hypot(dx, dy) || 1e-6;
    const nx = -dy / len;
    const ny = dx / len;
    for (const k of [f.a, f.b]) {
      // (Only stations near link e: far away, which side of a short link it is means little.)
      const near = hypot(start[k][0] - (start[e.a][0] + start[e.b][0]) / 2, start[k][1] - (start[e.a][1] + start[e.b][1]) / 2) < 3 * L + len / 2;
      const want = near ? sideOfShape(ej, start[k][0], start[k][1]) : 0;
      const dist = (x[k] - x[e.a]) * nx + (y[k] - y[e.a]) * ny;
      if (!want || Math.sign(dist) === want) continue;
      const move = (want * 0.15 * L - dist) * 0.5;
      x[k] += nx * move;
      y[k] += ny * move;
    }
  }

  // Links by grid cell (rebuilt every step; cells are big enough to cover a step's moves).
  const linkCell = 2 * L;
  const linkGrid = new Map(); // cell (gx * 65536 + gy) -> links
  const seenAt = new Int32Array(m); // links already looked at in this search: seenAt[k] === stamp
  let stamp = 0;
  // Would station i at (px, py) make one of its links cross another link?
  function wouldCross(i, px, py) {
    for (const j of linksOf[i]) {
      const e = edges[j];
      const o = e.a === i ? e.b : e.a;
      const ox = x[o];
      const oy = y[o];
      stamp++;
      const gx1 = Math.floor(Math.max(px, ox) / linkCell);
      const gy0 = Math.floor(Math.min(py, oy) / linkCell);
      const gy1 = Math.floor(Math.max(py, oy) / linkCell);
      for (let gx = Math.floor(Math.min(px, ox) / linkCell); gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const near = linkGrid.get(gx * 65536 + gy);
          if (near === undefined) continue;
          for (let q = 0; q < near.length; q++) {
            const k = near[q];
            if (k === j || seenAt[k] === stamp) continue;
            seenAt[k] = stamp;
            const f = edges[k];
            if (shares(e, f) || mayCross(j, k)) continue;
            // A new crossing (one that already exists is being sorted out by uncross).
            if (segCross(px, py, ox, oy, x[f.a], y[f.a], x[f.b], y[f.b]) && !linksCross(e, f)) return true;
          }
        }
      }
    }
    return false;
  }

  for (let it = 0; it < ITERATIONS; it++) {
    const phase = it / ITERATIONS;
    const snap = phase > 0.15; // first untangle with lengths only, then turn to 8 directions
    const firm = phase > 0.7 ? 0.45 : 0.25; // and settle on them firmly at the end
    const cool = 1 - 0.6 * phase;
    fx.fill(0);
    fy.fill(0);

    // Links: length and direction.
    for (const e of edges) {
      const dx = x[e.b] - x[e.a];
      const dy = y[e.b] - y[e.a];
      const len = hypot(dx, dy) || 1e-6;
      const [ux, uy] = snap ? snapDir(dx, dy) : [dx / len, dy / len];
      const ex = (ux * e.len - dx) * firm;
      const ey = (uy * e.len - dy) * firm;
      fx[e.a] -= ex;
      fy[e.a] -= ey;
      fx[e.b] += ex;
      fy[e.b] += ey;
    }

    // Straight lines through middle stations.
    for (const i of middles) {
      const [p, q] = neighbours[i];
      fx[i] += ((x[p] + x[q]) / 2 - x[i]) * 0.08;
      fy[i] += ((y[p] + y[q]) / 2 - y[i]) * 0.08;
    }

    // Walking transfers stay close (no direction).
    for (const [a, b] of walks) {
      if (sameComplex(a, b)) continue; // held together below
      const dx = x[b] - x[a];
      const dy = y[b] - y[a];
      const len = hypot(dx, dy) || 1e-6;
      if (len <= walkLen) continue;
      const k = ((len - walkLen) / len) * 0.3;
      fx[a] += dx * k;
      fy[a] += dy * k;
      fx[b] -= dx * k;
      fy[b] -= dy * k;
    }

    // Keep the city's shape.
    for (let i = 0; i < n; i++) {
      fx[i] += (start[i][0] - x[i]) * 0.003;
      fy[i] += (start[i][1] - y[i]) * 0.003;
    }

    // Crowding: stations, and points along links, too close to a station push it away.
    for (const list of grid.values()) list.length = 0;
    let samples = 0;
    const put = (k, px, py) => {
      const g = Math.floor(px / cell) * 65536 + Math.floor(py / cell);
      const list = grid.get(g);
      if (list === undefined) grid.set(g, [k]);
      else list.push(k);
    };
    for (let i = 0; i < n; i++) put(i, x[i], y[i]);
    edges.forEach((e, j) => {
      const len = hypot(x[e.b] - x[e.a], y[e.b] - y[e.a]);
      const count = Math.max(1, Math.round(len / (0.4 * minGap)) - 1);
      for (let m = 1; m <= count; m++) {
        const f = m / (count + 1);
        sampleLink[samples] = j;
        sampleF[samples] = f;
        samples++;
        put(n + samples - 1, x[e.a] + (x[e.b] - x[e.a]) * f, y[e.a] + (y[e.b] - y[e.a]) * f);
      }
    });
    for (let i = 0; i < n; i++) {
      const gx = Math.floor(x[i] / cell);
      const gy = Math.floor(y[i] / cell);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const near = grid.get((gx + ox) * 65536 + (gy + oy));
          if (near === undefined) continue;
          for (let q = 0; q < near.length; q++) {
            const k = near[q];
            let px;
            let py;
            let gap = minGap;
            if (k < n) {
              if (k <= i || sameComplex(i, k)) continue; // each pair once; interchanges hold together
              px = x[k];
              py = y[k];
            } else {
              const e = edges[sampleLink[k - n]];
              const f = sampleF[k - n];
              if (e.a === i || e.b === i) continue;
              px = x[e.a] + (x[e.b] - x[e.a]) * f;
              py = y[e.a] + (y[e.b] - y[e.a]) * f;
              gap = 0.5 * minGap;
            }
            const dx = x[i] - px;
            const dy = y[i] - py;
            const d = hypot(dx, dy);
            if (d >= gap) continue;
            const push = ((gap - d) / (d || 1e-6)) * 0.25;
            const vx = d ? dx : 1e-3 * ((i % 7) - 3);
            const vy = d ? dy : 1e-3 * ((i % 5) - 2);
            fx[i] += vx * push;
            fy[i] += vy * push;
            if (k < n) {
              fx[k] -= vx * push;
              fy[k] -= vy * push;
            } else {
              const e = edges[sampleLink[k - n]];
              const f = sampleF[k - n];
              fx[e.a] -= vx * push * (1 - f);
              fy[e.a] -= vy * push * (1 - f);
              fx[e.b] -= vx * push * f;
              fy[e.b] -= vy * push * f;
            }
          }
        }
      }
    }

    // Sort out crossings the real map doesn't have. (Links whose boxes are apart can't
    // cross: that quick test first. Boxes are read afresh, uncross moves stations.)
    if (it % 4 === 0) {
      for (let i = 0; i < m; i++) {
        const e = edges[i];
        for (let j = i + 1; j < m; j++) {
          const f = edges[j];
          const exa = x[e.a];
          const exb = x[e.b];
          const fxa = x[f.a];
          const fxb = x[f.b];
          if ((exa < exb ? exb : exa) < (fxa < fxb ? fxa : fxb) || (fxa < fxb ? fxb : fxa) < (exa < exb ? exa : exb)) continue;
          const eya = y[e.a];
          const eyb = y[e.b];
          const fya = y[f.a];
          const fyb = y[f.b];
          if ((eya < eyb ? eyb : eya) < (fya < fyb ? fya : fyb) || (fya < fyb ? fyb : fya) < (eya < eyb ? eya : eyb)) continue;
          if (shares(e, f) || mayCross(i, j) || !linksCross(e, f)) continue;
          uncross(i, j);
          uncross(j, i);
        }
      }
    }

    // Move one station at a time, at most half a link, and not into a new crossing
    // (then try half the move, then stay).
    const maxStep = 0.5 * L * cool;
    for (const list of linkGrid.values()) list.length = 0;
    edges.forEach((e, j) => {
      const gx1 = Math.floor((Math.max(x[e.a], x[e.b]) + maxStep) / linkCell);
      const gy0 = Math.floor((Math.min(y[e.a], y[e.b]) - maxStep) / linkCell);
      const gy1 = Math.floor((Math.max(y[e.a], y[e.b]) + maxStep) / linkCell);
      for (let gx = Math.floor((Math.min(x[e.a], x[e.b]) - maxStep) / linkCell); gx <= gx1; gx++) {
        for (let gy = gy0; gy <= gy1; gy++) {
          const g = gx * 65536 + gy;
          const list = linkGrid.get(g);
          if (list === undefined) linkGrid.set(g, [j]);
          else list.push(j);
        }
      }
    });
    for (let i = 0; i < n; i++) {
      let mx = fx[i] * cool;
      let my = fy[i] * cool;
      const len = hypot(mx, my);
      if (len > maxStep) {
        mx *= maxStep / len;
        my *= maxStep / len;
      }
      for (const f of [1, 0.5, 0.2]) {
        if (wouldCross(i, x[i] + mx * f, y[i] + my * f)) continue;
        x[i] += mx * f;
        y[i] += my * f;
        break;
      }
    }

    // Interchanges: each station towards its place around the group's centre.
    for (const g of groups) {
      const gx = g.reduce((sum, i) => sum + x[i], 0) / g.length;
      const gy = g.reduce((sum, i) => sum + y[i], 0) / g.length;
      for (const i of g) {
        const tx = x[i] + (gx + offsets[i][0] - x[i]) * 0.5;
        const ty = y[i] + (gy + offsets[i][1] - y[i]) * 0.5;
        if (wouldCross(i, tx, ty)) continue;
        x[i] = tx;
        y[i] = ty;
      }
    }
  }

  return { ids, x, y, geo, edges, walks, metres, mayCross, nearWalk: COMPLEX_M, isFerry: (code) => ferries.has(code) };
}

// { pos: Map(station id -> { x, y }), paths: Map("a|b", a < b -> [[x, y], ...] from a to b),
// sea: schematicSea.js's, or null without the coast }.
export function schematicLayout(network) {
  const { pos, paths } = gridLayout(relax(network));
  // ---- 4. Same centre and size as the geographic map
  const box = (xs, ys) => [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const geo = [...network.stations.values()];
  const laid = [...pos.values()];
  const [gx0, gx1, gy0, gy1] = box(geo.map((s) => s.x), geo.map((s) => s.y));
  const [sx0, sx1, sy0, sy1] = box(laid.map((p) => p.x), laid.map((p) => p.y));
  const scale = Math.min((gx1 - gx0) / (sx1 - sx0 || 1), (gy1 - gy0) / (sy1 - sy0 || 1));
  const place = (x, y) => [(gx0 + gx1) / 2 + (x - (sx0 + sx1) / 2) * scale, (gy0 + gy1) / 2 + (y - (sy0 + sy1) / 2) * scale];
  const out = {
    pos: new Map([...network.stations.keys()].map((id) => {
      const [x, y] = place(pos.get(id).x, pos.get(id).y);
      return [id, { x, y }];
    })),
    paths: new Map([...paths].map(([k, pts]) => [k, pts.map(([x, y]) => place(x, y))])),
  };
  // With the sea known, the piers go to its shore.
  const sea = schematicSea(network, out);
  for (const [id, p] of sea?.piers ?? []) out.pos.set(id, p);
  if (sea) {
    for (const l of network.lines) {
      if (!l.ferry) continue;
      const seq = l.loop ? [...l.stationIds, l.stationIds[0]] : l.stationIds;
      for (let i = 1; i < seq.length; i++) {
        const [a, b] = [seq[i - 1], seq[i]].sort((p, q) => (p < q ? -1 : 1));
        out.paths.set(`${a}|${b}`, [a, b].map((id) => [out.pos.get(id).x, out.pos.get(id).y]));
      }
    }
  }
  return { ...out, sea };
}

// What schematicLayout reads of a network, and nothing else (so little is copied to the
// worker). positions / tracks: Map station id -> { x, y } / Map line -> track, to lay out
// from instead of where the network's stations and tracks are now (mid-morph, or on the
// travel-time map, they are elsewhere).
// sea: the coast's rings, projected ([[x, y], ...]); seaNames: [{ name, x, y, angle }].
export function schematicInput(network, positions = null, tracks = null, sea = null, seaNames = []) {
  return {
    sea,
    seaNames,
    stations: new Map(
      [...network.stations].map(([id, s]) => {
        const p = positions?.get(id) ?? s;
        return [id, { x: p.x, y: p.y, lat: s.lat, lng: s.lng }];
      }),
    ),
    lines: network.lines.map((l) => ({ code: l.code, stationIds: l.stationIds, loop: l.loop, ferry: l.ferry ?? l.type === 'ferry', track: (tracks ? tracks.get(l) : l.track) ?? null })),
    walks: (network.walks ?? []).map((w) => ({ between: w.between })),
  };
}

// schematicLayout(input) in a Web Worker (input: from schematicInput): a promise of the same. Where workers can't run (or the worker fails) it is laid out on the page instead.
export function schematicLayoutAsync(input) {
  return new Promise((resolve) => {
    let worker = null;
    let done = false;
    const finish = (laid) => {
      if (done) return;
      done = true;
      worker?.terminate();
      resolve(laid ?? schematicLayout(input));
    };
    try {
      worker = new Worker(new URL('./schematic.worker.js', import.meta.url), { type: 'module' });
      worker.addEventListener('message', ({ data }) => finish(data.laid ?? null));
      worker.addEventListener('error', (e) => {
        e.preventDefault?.();
        finish(null);
      });
      worker.postMessage(input);
    } catch {
      finish(null);
    }
  });
}
