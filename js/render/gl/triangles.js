// Polygons as triangles, for the graphics card: ear clipping, with the corners near an ear found
// through a grid, so that the coastline's 25,000 points take some milliseconds.

// Is (px, py) inside ring (flat [x, y, …])?
export function insideRing(ring, px, py) {
  let on = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) on = !on;
  }
  return on;
}
export function areaOf(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return a / 2;
}

// Rings filled by the even-odd rule (a ring in a ring is a hole, one in the hole land again…):
// [{ outer, holes }].
export function polygonsOf(rings) {
  const list = rings
    .filter((r) => r.length >= 6)
    .map((ring) => {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < ring.length; i += 2) {
        x0 = Math.min(x0, ring[i]);
        x1 = Math.max(x1, ring[i]);
        y0 = Math.min(y0, ring[i + 1]);
        y1 = Math.max(y1, ring[i + 1]);
      }
      return { ring, x0, y0, x1, y1, size: Math.abs(areaOf(ring)), holes: [] };
    })
    .sort((a, b) => b.size - a.size);
  const out = [];
  list.forEach((r, i) => {
    // The smallest ring around it, and how many there are.
    let around = null;
    let depth = 0;
    for (let j = 0; j < i; j++) {
      const o = list[j];
      if (r.x0 < o.x0 || r.x1 > o.x1 || r.y0 < o.y0 || r.y1 > o.y1 || !insideRing(o.ring, r.ring[0], r.ring[1])) continue;
      depth++;
      around = o;
    }
    if (depth % 2) around.holes.push(r.ring);
    else out.push(r);
  });
  return out.map((r) => ({ outer: r.ring, holes: r.holes }));
}

// The triangles of one polygon: { points: flat [x, y, …], index: [a, b, c, …] }.
export function triangulate(outer, holes = []) {
  const points = [];
  const add = (ring, clockwise) => {
    const from = points.length / 2;
    const n = ring.length / 2;
    const turn = areaOf(ring) > 0 !== clockwise;
    const ids = [];
    for (let i = 0; i < n; i++) {
      const k = (turn ? n - 1 - i : i) * 2;
      const [x, y] = [ring[k], ring[k + 1]];
      const last = ids.length ? ids.at(-1) * 2 : -1;
      if (last >= 0 && points[last] === x && points[last + 1] === y) continue;
      ids.push(points.length / 2);
      points.push(x, y);
    }
    if (ids.length > 1 && points[from * 2] === points[ids.at(-1) * 2] && points[from * 2 + 1] === points[ids.at(-1) * 2 + 1]) ids.pop();
    return ids;
  };
  let loop = add(outer, true);
  // Each hole is joined to the outline by a cut, the rightmost first.
  const inner = holes
    .map((h) => add(h, false))
    .filter((ids) => ids.length > 2)
    .map((ids) => {
      let k = 0;
      ids.forEach((id, i) => {
        if (points[id * 2] > points[ids[k] * 2]) k = i;
      });
      return [...ids.slice(k), ...ids.slice(0, k)];
    })
    .sort((a, b) => points[b[0] * 2] - points[a[0] * 2]);
  for (const hole of inner) loop = joined(points, loop, hole);
  return { points, index: clip(points, loop) };
}

// Two-dimensional cross product of the corner a → b → c (> 0: turns the way the outline does).
const turnOf = (p, a, b, c) => (p[b * 2] - p[a * 2]) * (p[c * 2 + 1] - p[a * 2 + 1]) - (p[c * 2] - p[a * 2]) * (p[b * 2 + 1] - p[a * 2 + 1]);

// The outline with a hole cut open at its rightmost point, joined to a corner seen from there.
function joined(p, loop, hole) {
  const hx = p[hole[0] * 2];
  const hy = p[hole[0] * 2 + 1];
  // The nearest edge straight to the right, then the best corner in the triangle up to it.
  let best = Infinity;
  let at = -1;
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i] * 2;
    const b = loop[(i + 1) % n] * 2;
    if (p[a + 1] > hy || p[b + 1] < hy || p[a + 1] === p[b + 1]) continue; // (the outline's own side of it)
    const x = p[a] + ((hy - p[a + 1]) / (p[b + 1] - p[a + 1])) * (p[b] - p[a]);
    if (x < hx || x >= best) continue;
    best = x;
    at = p[a] > p[b] ? i : (i + 1) % n;
  }
  if (at < 0) return loop;
  const mx = p[loop[at] * 2];
  const my = p[loop[at] * 2 + 1];
  let flattest = Infinity;
  let pick = at;
  for (let i = 0; i < n; i++) {
    const x = p[loop[i] * 2];
    const y = p[loop[i] * 2 + 1];
    if (x < hx || x > mx) continue;
    const s1 = (best - hx) * (y - hy);
    const s2 = (mx - best) * (y - hy) - (my - hy) * (x - best);
    const s3 = (hx - mx) * (y - my) - (hy - my) * (x - mx);
    if (!((s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0))) continue;
    if (x === hx) continue;
    const slope = Math.abs(hy - y) / (x - hx);
    if (slope > flattest) continue;
    // Is the hole inside the outline as seen from this corner? (One that comes up twice, from an
    // earlier cut, opens towards it only once.)
    const a = loop[(i + n - 1) % n];
    const c = loop[(i + 1) % n];
    const open = turnOf(p, a, loop[i], c) > 0
      ? turnOf(p, loop[i], hole[0], c) <= 0 && turnOf(p, loop[i], a, hole[0]) <= 0
      : turnOf(p, loop[i], hole[0], a) > 0 || turnOf(p, loop[i], c, hole[0]) > 0;
    if (!open) continue;
    if (slope === flattest) {
      const was = p[loop[pick] * 2];
      const [q, r] = [loop[(pick + n - 1) % n], loop[(pick + 1) % n]];
      if (x > was || (x === was && !(turnOf(p, q, loop[pick], a) > 0 && turnOf(p, c, loop[pick], r) > 0))) continue;
    }
    flattest = slope;
    pick = i;
  }
  return [...loop.slice(0, pick + 1), ...hole, hole[0], ...loop.slice(pick)];
}

function clip(p, loop) {
  const n = loop.length;
  const index = [];
  if (n < 3) return index;
  const prev = new Int32Array(n);
  const next = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    prev[i] = (i + n - 1) % n;
    next[i] = (i + 1) % n;
  }
  const X = (i) => p[loop[i] * 2];
  const Y = (i) => p[loop[i] * 2 + 1];
  const turn = (a, b, c) => (X(b) - X(a)) * (Y(c) - Y(a)) - (X(c) - X(a)) * (Y(b) - Y(a));
  // Only a corner turning inwards can lie in an ear: those, by a cell of a grid.
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, X(i));
    x1 = Math.max(x1, X(i));
    y0 = Math.min(y0, Y(i));
    y1 = Math.max(y1, Y(i));
  }
  const side = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(n / 2))));
  const kx = side / (x1 - x0 || 1);
  const ky = side / (y1 - y0 || 1);
  const cellX = (x) => Math.min(side - 1, Math.max(0, Math.floor((x - x0) * kx)));
  const cellY = (y) => Math.min(side - 1, Math.max(0, Math.floor((y - y0) * ky)));
  const cells = new Map();
  const gone = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (turn(prev[i], i, next[i]) > 0) continue;
    const k = cellY(Y(i)) * side + cellX(X(i));
    const c = cells.get(k);
    if (c) c.push(i);
    else cells.set(k, [i]);
  }
  const isEar = (b) => {
    const a = prev[b];
    const c = next[b];
    if (turn(a, b, c) <= 0) return false;
    const [ax, ay, bx, by, cx, cy] = [X(a), Y(a), X(b), Y(b), X(c), Y(c)];
    const i0 = cellX(Math.min(ax, bx, cx));
    const i1 = cellX(Math.max(ax, bx, cx));
    const j0 = cellY(Math.min(ay, by, cy));
    const j1 = cellY(Math.max(ay, by, cy));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cell = cells.get(j * side + i);
        if (!cell) continue;
        for (const q of cell) {
          if (gone[q] || q === a || q === b || q === c) continue;
          const [x, y] = [X(q), Y(q)];
          if ((x === ax && y === ay) || (x === bx && y === by) || (x === cx && y === cy)) continue;
          if ((bx - ax) * (y - ay) - (x - ax) * (by - ay) >= 0 && (cx - bx) * (y - by) - (x - bx) * (cy - by) >= 0 && (ax - cx) * (y - cy) - (x - cx) * (ay - cy) >= 0) return false;
        }
      }
    }
    return true;
  };
  let left = n;
  let b = 0;
  let stuck = 0;
  while (left > 3) {
    const flat = turn(prev[b], b, next[b]) === 0;
    // (nothing cut in a whole round: outlines that cross themselves; any corner then)
    if (flat || stuck > left || isEar(b)) {
      if (!flat) index.push(loop[prev[b]], loop[b], loop[next[b]]);
      next[prev[b]] = next[b];
      prev[next[b]] = prev[b];
      gone[b] = 1;
      left--;
      stuck = 0;
      b = next[next[b]]; // (skipping one makes better shaped triangles)
    } else {
      stuck++;
      b = next[b];
    }
  }
  index.push(loop[prev[b]], loop[b], loop[next[b]]);
  return index;
}

// Rings (even-odd) as one mesh: { points: Float32Array, index: Uint32Array }.
export function meshOf(rings) {
  const points = [];
  const index = [];
  for (const { outer, holes } of polygonsOf(rings)) {
    const t = triangulate(outer, holes);
    const from = points.length / 2;
    for (const v of t.points) points.push(v);
    for (const i of t.index) index.push(from + i);
  }
  return { points: Float32Array.from(points), index: Uint32Array.from(index) };
}
