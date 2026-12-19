// The sea on the schematic map: the Bosphorus, the Golden Horn and the Sea of Marmara in the
// diagram's own straight lines, so it shows which side of the water a station is on.
//
// The diagram moves every station, so the coast has to follow. Points along the rail lines are
// known on both maps; any other point of the diagram is taken back to the real map as those
// around it were moved (the nearest count most), and is sea if it is there. Each pier then
// goes to the point of that shore nearest its real place, the boats' ways are opened, and the
// outline is drawn with few corners, its sides at multiples of 45°.
//
// Pure computation (in schematic.worker.js): schematicSea({ stations, lines, sea }, { pos, paths })
// -> { rings: [[[x, y], ...], ...] (even-odd), piers: Map(station id -> { x, y }),
//   names: seaNames ([{ name, x, y, angle }], on the real map) at their places here }.

const STEP = 0.25; // of the diagram's usual distance between stations: the points tested
const KEEP = 0.02; // how firmly a place keeps the real map's size and bearing
const PER_LINK = 3; // known points along each stretch, besides its stations
const CORNERS = 0.45; // in the same unit: how far the outline may be from those points
const ROUND = 0.8; // cut off a corner
const LANE = 0.36; // open water each side of a ferry's way
const CORE = 0.18; // of it, what stays open whatever stands by the shore
const ISLET = 0.55; // an island around its pier
const CLEAR = 0.3; // land around a rail line's station
const ROUNDS = 6; // at most, of growing it
const REAL = 12; // the real map's points, units (~130 m)
const INSHORE = 3; // of those: no further from the real sea may a boat's way be opened
const ISLAND = 1500; // of those: land smaller than this is an island
const APART = 0.55; // between a pier and other stations

const hypot = (a, b) => Math.sqrt(a * a + b * b);

// The point a fraction f along a line.
function along(pts, f) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let left = total * f;
  for (let i = 1; i < pts.length; i++) {
    const d = hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (left <= d && d) return [0, 1].map((k) => pts[i - 1][k] + ((pts[i][k] - pts[i - 1][k]) * left) / d);
    left -= d;
  }
  return pts.at(-1);
}

export function schematicSea({ stations, lines, sea, seaNames = [] }, { pos, paths }) {
  if (!sea?.length) return null;
  // ---- The real sea on a grid (even-odd, row by row)
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of sea) for (const [x, y] of r) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const W = Math.ceil((x1 - x0) / REAL);
  const H = Math.ceil((y1 - y0) / REAL);
  const rows = Array.from({ length: H }, () => []);
  for (const r of sea) {
    for (let i = 0; i < r.length; i++) {
      const [ax, ay] = r[i];
      const [bx, by] = r[(i + 1) % r.length];
      if (ay === by) continue;
      const from = Math.max(0, Math.ceil((Math.min(ay, by) - y0) / REAL - 0.5));
      const to = Math.min(H - 1, Math.ceil((Math.max(ay, by) - y0) / REAL - 0.5) - 1);
      for (let j = from; j <= to; j++) rows[j].push(ax + ((y0 + (j + 0.5) * REAL - ay) / (by - ay)) * (bx - ax));
    }
  }
  const wet = new Uint8Array(W * H);
  rows.forEach((cross, j) => {
    cross.sort((a, b) => a - b);
    for (let k = 1; k < cross.length; k += 2) {
      const to = Math.min(W - 1, Math.floor((cross[k] - x0) / REAL - 0.5));
      for (let i = Math.max(0, Math.ceil((cross[k - 1] - x0) / REAL - 0.5)); i <= to; i++) wet[j * W + i] = 1;
    }
  });
  const isSea = (x, y) => {
    const i = Math.min(W - 1, Math.max(0, Math.floor((x - x0) / REAL)));
    const j = Math.min(H - 1, Math.max(0, Math.floor((y - y0) / REAL)));
    return wet[j * W + i];
  };

  // ---- Points known on both maps: [on the diagram x, y, on the real map x, y]
  const known = [];
  const add = ([x, y], [rx, ry]) => known.push([x, y, rx, ry]);
  const onRail = new Set(lines.filter((l) => !l.ferry).flatMap((l) => l.stationIds));
  for (const id of onRail) add([pos.get(id).x, pos.get(id).y], [stations.get(id).x, stations.get(id).y]);
  const done = new Set();
  const lengths = [];
  for (const line of lines) {
    if (line.ferry) continue;
    const ids = line.loop ? [...line.stationIds, line.stationIds[0]] : line.stationIds;
    for (let i = 1; i < ids.length; i++) {
      const [a, b] = [ids[i - 1], ids[i]];
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (done.has(key)) continue;
      done.add(key);
      const path = a < b ? paths.get(key) : [...paths.get(key)].reverse();
      const real = line.track?.[i - 1] ?? [[stations.get(a).x, stations.get(a).y], [stations.get(b).x, stations.get(b).y]];
      for (let k = 1; k <= PER_LINK; k++) add(along(path, k / (PER_LINK + 1)), along(real, k / (PER_LINK + 1)));
      lengths.push(hypot(path.at(-1)[0] - path[0][0], path.at(-1)[1] - path[0][1]));
    }
  }
  const unit = lengths.sort((a, b) => a - b)[lengths.length >> 1];
  const K = known.length;
  const flat = Float64Array.from(known.flat());
  // The real place of a point of the diagram: moved, turned and scaled as the known points
  // around it are (a similarity fitted to them, the nearest counting most; moving least
  // squares). By their shift alone the water between them kept its real width where the
  // diagram is far larger, and the Golden Horn closed.
  const real = [0, 0];
  const realOf = (x, y) => {
    let [sum, px, py, qx, qy, pp, pq, cross] = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k < K * 4; k += 4) {
      const dx = flat[k] - x;
      const dy = flat[k + 1] - y;
      const d = dx * dx + dy * dy;
      const w = 1 / ((d + 1) * (d + 1));
      const rx = flat[k + 2];
      const ry = flat[k + 3];
      sum += w;
      px += w * dx;
      py += w * dy;
      qx += w * rx;
      qy += w * ry;
      pp += w * d;
      pq += w * (dx * rx + dy * ry);
      cross += w * (dx * ry - dy * rx);
    }
    px /= sum;
    py /= sum;
    qx /= sum;
    qy /= sum;
    const hold = KEEP * unit * unit; // (towards neither turning nor scaling, where little is known)
    const size = pp / sum - px * px - py * py + hold;
    const a = (pq / sum - px * qx - py * qy + hold) / size;
    const b = (cross / sum - px * qy + py * qx) / size;
    real[0] = qx - a * px + b * py;
    real[1] = qy - b * px - a * py;
    return real;
  };

  // ---- The diagram's points that are sea: over all the map can show (the coast's own box)
  const step = unit * STEP;
  const each = (x, y, r, fn) => { // the points within r of one
    const [ci, cj, cr] = [(x - x0) / step - 0.5, (y - y0) / step - 0.5, (r * unit) / step];
    for (let j = Math.max(0, Math.ceil(cj - cr)); j <= Math.min(h - 1, cj + cr); j++) {
      for (let i = Math.max(0, Math.ceil(ci - cr)); i <= Math.min(w - 1, ci + cr); i++) if (hypot(i - ci, j - cj) <= cr) fn(j * w + i);
    }
  };
  const w = Math.ceil((x1 - x0) / step);
  const h = Math.ceil((y1 - y0) / step);
  const cell = new Uint8Array(w * h);
  const realX = new Float32Array(w * h);
  const realY = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) * step;
      const y = y0 + (j + 0.5) * step;
      realOf(x, y);
      const s = j * w + i;
      realX[s] = real[0];
      realY[s] = real[1];
      cell[s] = isSea(realX[s], realY[s]);
    }
  }
  // ---- The piers
  // Whether the land nearest a real place is an island.
  const onIsland = ({ x, y }) => {
    const [ci, cj] = [Math.floor((x - x0) / REAL), Math.floor((y - y0) / REAL)];
    let from = -1;
    for (let r = 0; r < 8 && from < 0; r++) {
      for (let j = cj - r; j <= cj + r && from < 0; j++) for (let i = ci - r; i <= ci + r; i++) if (i >= 0 && j >= 0 && i < W && j < H && !wet[j * W + i]) from = j * W + i;
    }
    if (from < 0) return false;
    const seen = new Set([from]);
    for (const c of seen) {
      if (seen.size > ISLAND) return false;
      for (const n of [c % W ? c - 1 : c, c % W < W - 1 ? c + 1 : c, c - W, c + W]) if (n >= 0 && n < W * H && !wet[n]) seen.add(n);
    }
    return true;
  };
  const shore = (s) => !cell[s] && (cell[s - 1] || cell[s + 1] || cell[s - w] || cell[s + w]);
  const piers = new Map();
  const islands = new Set();
  const taken = [...onRail].map((id) => pos.get(id));
  for (const id of new Set(lines.filter((l) => l.ferry).flatMap((l) => l.stationIds))) {
    if (onRail.has(id)) continue;
    const place = stations.get(id);
    const island = onIsland(place);
    if (island) islands.add(id);
    let low = Infinity;
    let best = pos.get(id);
    for (let s = 0; s < w * h; s++) {
      const off = hypot(realX[s] - place.x, realY[s] - place.y) / unit;
      if (off >= low || off > 4) continue;
      let cost = off + (island || shore(s) ? 0 : 0.6);
      const x = x0 + ((s % w) + 0.5) * step;
      const y = y0 + (Math.floor(s / w) + 0.5) * step;
      for (const p of taken) {
        if (cost >= low) break;
        cost += 2 * Math.max(0, (island ? 1.6 : 1) * APART - hypot(p.x - x, p.y - y) / unit);
      }
      if (cost < low) [low, best] = [cost, { x, y }];
    }
    piers.set(id, best);
    taken.push(best);
  }
  const at = (id) => piers.get(id) ?? pos.get(id);

  // A ferry's way is open water, a rail line's station on land.
  const inshore = (s) => {
    const r = INSHORE * REAL;
    return isSea(realX[s], realY[s]) || [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]].some(([dx, dy]) => isSea(realX[s] + dx, realY[s] + dy));
  };
  const way = new Uint8Array(w * h); // the middle of the boats' ways: never land again
  for (const line of lines) {
    if (!line.ferry) continue;
    for (let i = 1; i < line.stationIds.length; i++) {
      const [a, b] = [at(line.stationIds[i - 1]), at(line.stationIds[i])];
      const n = Math.ceil(hypot(b.x - a.x, b.y - a.y) / step);
      for (let k = 0; k <= n; k++) each(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, LANE, (s) => (cell[s] ||= inshore(s) ? 1 : 0));
      for (let k = 0; k <= n; k++) each(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n, CORE, (s) => (way[s] = 1));
    }
  }
  const place = ([i, j]) => [x0 + i * step, y0 + j * step];
  const part = new Int32Array(w * h);
  let main = -1; // the sea's part
  const seas = new Set(); // that, and any water cut off from it that boats use
  const outline = () => {
    // Parts: lakes and puddles go (all sea but the largest part), and all land but the two shores.
    part.fill(-1);
    const sizes = [];
    const stack = [];
    for (let s = 0; s < w * h; s++) {
      if (part[s] >= 0) continue;
      const id = sizes.length;
      sizes.push(0);
      part[s] = id;
      stack.push(s);
      while (stack.length) {
        const c = stack.pop();
        sizes[id]++;
        const i = c % w;
        for (const n of [i ? c - 1 : -1, i < w - 1 ? c + 1 : -1, c - w, c + w]) {
          if (n < 0 || n >= w * h || part[n] >= 0 || cell[n] !== cell[s]) continue;
          part[n] = id;
          stack.push(n);
        }
      }
    }
    main = -1;
    seas.clear();
    for (let s = 0; s < w * h; s++) if (cell[s] && (main < 0 || sizes[part[s]] > sizes[main])) main = part[s];
    for (let s = 0; s < w * h; s++) if (cell[s] && way[s]) seas.add(part[s]);
    seas.add(main);
    // The two largest pieces of land: Europe and Asia.
    const land = new Set();
    for (let s = 0; s < w * h; s++) if (!cell[s]) land.add(part[s]);
    const shores = [...land].sort((a, b) => sizes[b] - sizes[a]).slice(0, 2);
    // (and any other with a rail line's station)
    for (const id of onRail) shores.push(part[Math.floor((pos.get(id).y - y0) / step) * w + Math.floor((pos.get(id).x - x0) / step)]);
    const water = (i, j) => {
      if (i < 0 || j < 0 || i >= w || j >= h) return 0;
      const s = j * w + i;
      return cell[s] ? seas.has(part[s]) : !shores.includes(part[s]) && beside.has(part[s]);
    };
    const beside = new Set(); // specks of land in that sea
    for (let s = 0; s < w * h; s++) if (seas.has(part[s])) for (const n of [s - 1, s + 1, s - w, s + w]) if (n >= 0 && n < w * h && !cell[n]) beside.add(part[n]);

    // ---- Its outline: the sides between sea and land, joined into rings (sea on the left)
    const next = new Map(); // corner -> [corner, ...]
    const corner = (i, j) => j * (w + 1) + i;
    const side = (a, b) => (next.has(a) ? next.get(a).push(b) : next.set(a, [b]));
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        if (!water(i, j)) continue;
        if (!water(i, j - 1)) side(corner(i, j), corner(i + 1, j));
        if (!water(i + 1, j)) side(corner(i + 1, j), corner(i + 1, j + 1));
        if (!water(i, j + 1)) side(corner(i + 1, j + 1), corner(i, j + 1));
        if (!water(i - 1, j)) side(corner(i, j + 1), corner(i, j));
      }
    }
    const rings = [];
    for (const start of next.keys()) {
      while (next.get(start)?.length) {
        const ring = [];
        let c = start;
        do {
          ring.push([c % (w + 1), Math.floor(c / (w + 1))]);
          c = next.get(c).pop();
        } while (c !== start && next.get(c)?.length);
        if (ring.length > 8) rings.push(ring);
      }
    }
    return rings.map((r) => rounded(octilinear(simple(r, CORNERS / STEP)), ROUND / STEP).map(place));
  };
  // With few corners the outline may pass a station by the shore on its wrong side: there the
  // land grows until it doesn't.
  const clear = new Map([...onRail].map((id) => [id, CLEAR]));
  let coast;
  for (let round = 0; round < ROUNDS; round++) {
    for (const [id, r] of clear) each(pos.get(id).x, pos.get(id).y, r, (s) => { if (!way[s] || r === CLEAR) cell[s] = 0; });
    coast = outline();
    const wetOnes = [...onRail].filter((id) => inside(coast, pos.get(id).x, pos.get(id).y));
    if (!wetOnes.length) break;
    for (const id of wetOnes) clear.set(id, clear.get(id) + STEP);
  }
  // Their names: the open water nearest their real places.
  const names = seaNames.map((n) => {
    let low = Infinity;
    let best = null;
    for (let s = 0; s < w * h; s++) {
      if (!cell[s] || part[s] !== main) continue;
      const off = hypot(realX[s] - n.x, realY[s] - n.y);
      if (off < low) [low, best] = [off, { ...n, x: x0 + ((s % w) + 0.5) * step, y: y0 + (Math.floor(s / w) + 0.5) * step }];
    }
    return best;
  }).filter(Boolean);
  // Islands: round their piers.
  const islets = [...islands].map((id) => Array.from({ length: 24 }, (_, k) => [at(id).x + ISLET * unit * Math.cos((k * Math.PI) / 12), at(id).y + ISLET * unit * Math.sin((k * Math.PI) / 12)]));
  return { rings: [...coast, ...islets], piers, names };
}

// Whether a point is inside the rings (even-odd).
function inside(rings, x, y) {
  let odd = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd;
    }
  }
  return odd;
}

// Fewer corners: those left out are within `off` of the line (Douglas–Peucker, from the two
// corners furthest apart).
function simple(ring, off) {
  let far = 0;
  ring.forEach((p, i) => {
    if (hypot(p[0] - ring[0][0], p[1] - ring[0][1]) > hypot(ring[far][0] - ring[0][0], ring[far][1] - ring[0][1])) far = i;
  });
  const cut = (pts) => {
    const [a, b] = [pts[0], pts.at(-1)];
    const len = hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let at = 0;
    let most = off;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs((b[0] - a[0]) * (pts[i][1] - a[1]) - (b[1] - a[1]) * (pts[i][0] - a[0])) / len;
      if (d > most) [most, at] = [d, i];
    }
    return at ? [...cut(pts.slice(0, at + 1)).slice(0, -1), ...cut(pts.slice(at))] : [a, b];
  };
  return [...cut(ring.slice(0, far + 1)).slice(0, -1), ...cut([...ring.slice(far), ring[0]]).slice(0, -1)];
}

// Each side as a straight and a 45° part.
function octilinear(ring) {
  const out = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    out.push(a);
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const diag = Math.min(Math.abs(dx), Math.abs(dy));
    if (!diag || Math.abs(dx) === Math.abs(dy)) return;
    const along = Math.abs(dx) > Math.abs(dy) ? [dx - Math.sign(dx) * diag, 0] : [0, dy - Math.sign(dy) * diag];
    out.push([a[0] + along[0], a[1] + along[1]]);
  });
  // (Points in the middle of a straight side go.)
  return out.filter((b, i) => {
    const a = out[(i + out.length - 1) % out.length];
    const c = out[(i + 1) % out.length];
    return Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9;
  });
}

function rounded(ring, cut) {
  return ring.flatMap((b, i) => {
    const a = ring[(i + ring.length - 1) % ring.length];
    const c = ring[(i + 1) % ring.length];
    const ends = [a, c].map((p) => {
      const len = hypot(p[0] - b[0], p[1] - b[1]) || 1;
      const k = Math.min(cut, len / 2) / len;
      return [b[0] + (p[0] - b[0]) * k, b[1] + (p[1] - b[1]) * k];
    });
    return [0, 0.25, 0.5, 0.75, 1].map((t) => [0, 1].map((k) => (1 - t) * (1 - t) * ends[0][k] + 2 * t * (1 - t) * b[k] + t * t * ends[1][k]));
  });
}
