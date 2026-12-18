// Walking along the streets: the graph of the streets and paths around the stations
// (data/walkgraph.bin, tools/build_walkgraph.py: OpenStreetMap, ODbL), loaded once the page is up
// (main.js setWalkGraph). Until then, and for a place no street comes near, walks are straight
// lines (points.js).
//
// A place ({ lat, lng }: a station, a point on the map) joins the graph at the nearest point of
// the nearest street within SNAP_M, across in a straight line; a walk goes from there along the
// streets (the shortest way, Dijkstra) to where the other place joins it.
//
// Step-free (free: true, the route planner's "Step-free"): no steps (escalators included; steps
// with a wheelchair ramp mapped on them aren't steps, the file marks which are), and a place
// joins only a street of a large piece of the graph without them (FREE_PART edges or more), not
// a lane or passage cut off by stairs.
//
// setWalkGraph(buffer) -> whether it could be read
// loadWalkGraph(buffer) -> a promise of the same, read in a Web Worker (walkgraph.worker.js):
//   reading it and indexing its streets took ~0.1 s, and the map stood still meanwhile
// streetsReady() -> whether the graph is loaded
// joinsStreets(place, free) -> whether a street is near enough to join (snap)
// streetsFrom(place, reach, free) -> { to(other) -> { metres, path() } | null } | null: every place
//   within `reach` metres along the streets of `place` (null: no graph, or no street near it).
//   path() -> [[lat, lng]] from `place` to `other`, along the streets. Kept for the last few
//   places asked about, the largest reach asked.
// streetBetween(a, b, reach, free) -> { metres, path: [[lat, lng]] } | null: the way from a to b
//   (A*, no further than `reach`).

const M_LAT = 110574; // m a degree of latitude
const M_LNG = 111320 * Math.cos((41 * Math.PI) / 180); // m a degree of longitude, at Istanbul
const CELL = 120; // m: the grid of streets that finds the nearest one
export const SNAP_M = 350; // m: a place further than this from any street isn't on the graph
const KEEP_TREES = 16;
const KEEP_PAIRS = 64;
const FREE_PART = 60; // edges: a piece of the streets without steps smaller than this isn't joined to in a step-free walk

let G = null;
const trees = new Map(); // place key -> tree (latest last)
const pairs = new Map(); // "a|b|reach" -> result
const snaps = new Map(); // place key -> snap | null

export const streetsReady = () => G !== null;

// ---- Reading the file ----
export function setWalkGraph(buffer) {
  return useGraph(readWalkGraph(buffer));
}

export function loadWalkGraph(buffer) {
  return new Promise((resolve) => {
    let worker = null;
    let done = false;
    const finish = (g) => {
      if (done) return;
      done = true;
      worker?.terminate();
      resolve(g === undefined ? setWalkGraph(buffer) : useGraph(g));
    };
    try {
      worker = new Worker(new URL('./walkgraph.worker.js', import.meta.url), { type: 'module' });
      worker.addEventListener('message', ({ data }) => finish(data));
      worker.addEventListener('error', (e) => {
        e.preventDefault?.();
        finish(undefined); // read here instead
      });
      worker.postMessage(buffer); // (a copy: kept here in case the worker fails)
    } catch {
      finish(undefined);
    }
  });
}

function useGraph(g) {
  if (!g) return false;
  // Scratch for searches (a generation stamp instead of clearing).
  g.dist = new Float64Array(g.n);
  g.prev = new Int32Array(g.n);
  g.stamp = new Uint32Array(g.n);
  g.done = new Uint32Array(g.n);
  g.gen = 0;
  g.seen = new Uint32Array(g.m);
  g.seenGen = 0;
  G = g;
  trees.clear();
  pairs.clear();
  snaps.clear();
  return true;
}

// The graph in the file as numbers and typed arrays (nothing else: a worker can send it), or
// null if it isn't one.
export function readWalkGraph(buffer) {
  const bytes = new Uint8Array(buffer);
  // (WG01: the same without steps marked, a copy cached from before)
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (bytes.length < 16 || (magic !== 'WG01' && magic !== 'WG02')) return null;
  const marked = magic === 'WG02';
  const dv = new DataView(buffer);
  const n = dv.getUint32(4, true);
  const m = dv.getUint32(8, true);
  const k = dv.getUint32(12, true);
  let o = 16;
  const uv = () => {
    let v = 0;
    let mul = 1;
    let b;
    do {
      b = bytes[o++];
      v += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return v;
  };
  const zv = () => {
    const v = uv();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  // Nodes: metres east and north (x = lng × M_LNG, y = lat × M_LAT).
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  let la = 0;
  let lo = 0;
  for (let i = 0; i < n; i++) {
    la += zv();
    lo += zv();
    y[i] = (la / 1e5) * M_LAT;
    x[i] = (lo / 1e5) * M_LNG;
  }
  const ea = new Uint32Array(m);
  const eb = new Uint32Array(m);
  const cost = new Float32Array(m); // metres, steps counted longer
  const steps = new Uint8Array(m); // 1: steps (not in a step-free walk)
  const shapeStart = new Uint32Array(m + 1);
  let a = 0;
  for (let e = 0; e < m; e++) {
    a += uv();
    ea[e] = a;
    eb[e] = a + zv();
    const c = uv();
    if (marked) steps[e] = c % 2;
    cost[e] = (marked ? Math.floor(c / 2) : c) / 10;
    shapeStart[e + 1] = shapeStart[e] + uv();
  }
  const sx = new Float64Array(k);
  const sy = new Float64Array(k);
  for (let e = 0; e < m; e++) {
    let pla = Math.round((y[ea[e]] / M_LAT) * 1e5);
    let plo = Math.round((x[ea[e]] / M_LNG) * 1e5);
    for (let q = shapeStart[e]; q < shapeStart[e + 1]; q++) {
      pla += zv();
      plo += zv();
      sy[q] = (pla / 1e5) * M_LAT;
      sx[q] = (plo / 1e5) * M_LNG;
    }
  }
  // Each edge's length along its shape (cost / len: how much longer it counts).
  const len = new Float32Array(m);
  for (let e = 0; e < m; e++) {
    let px = x[ea[e]];
    let py = y[ea[e]];
    let L = 0;
    for (let q = shapeStart[e]; q <= shapeStart[e + 1]; q++) {
      const qx = q < shapeStart[e + 1] ? sx[q] : x[eb[e]];
      const qy = q < shapeStart[e + 1] ? sy[q] : y[eb[e]];
      L += Math.hypot(qx - px, qy - py);
      px = qx;
      py = qy;
    }
    len[e] = Math.max(L, 0.01);
  }
  // The edges at each node.
  const adjStart = new Uint32Array(n + 1);
  for (let e = 0; e < m; e++) {
    adjStart[ea[e] + 1]++;
    adjStart[eb[e] + 1]++;
  }
  for (let i = 0; i < n; i++) adjStart[i + 1] += adjStart[i];
  const adj = new Uint32Array(2 * m);
  const fill = adjStart.slice(0, n);
  for (let e = 0; e < m; e++) {
    adj[fill[ea[e]]++] = e;
    adj[fill[eb[e]]++] = e;
  }
  // The edges a place may join in a step-free walk: not steps, in a piece of the graph without
  // steps of FREE_PART edges or more (union–find over the edges that aren't steps).
  const root = new Int32Array(n);
  for (let i = 0; i < n; i++) root[i] = i;
  const find = (i) => {
    while (root[i] !== i) {
      root[i] = root[root[i]];
      i = root[i];
    }
    return i;
  };
  for (let e = 0; e < m; e++) {
    if (steps[e]) continue;
    const ra = find(ea[e]);
    const rb = find(eb[e]);
    if (ra !== rb) root[ra] = rb;
  }
  const partEdges = new Uint32Array(n);
  for (let e = 0; e < m; e++) if (!steps[e]) partEdges[find(ea[e])]++;
  const freeJoin = new Uint8Array(m);
  for (let e = 0; e < m; e++) freeJoin[e] = !steps[e] && partEdges[find(ea[e])] >= FREE_PART ? 1 : 0;
  // The grid: the edges passing through each CELL × CELL square.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, x[i]);
    y0 = Math.min(y0, y[i]);
    x1 = Math.max(x1, x[i]);
    y1 = Math.max(y1, y[i]);
  }
  const cols = Math.ceil((x1 - x0) / CELL) + 1;
  const rows = Math.ceil((y1 - y0) / CELL) + 1;
  const g = { n, m, x, y, ea, eb, cost, steps, freeJoin, len, shapeStart, sx, sy, adjStart, adj, x0, y0, cols, rows };
  const cellCount = new Uint32Array(cols * rows + 1);
  const last = new Int32Array(cols * rows).fill(-1);
  const eachCell = (e, fn) =>
    eachSegment(g, e, (ax, ay, bx, by) => {
      const c0 = Math.floor((Math.min(ax, bx) - x0) / CELL);
      const c1 = Math.floor((Math.max(ax, bx) - x0) / CELL);
      const r0 = Math.floor((Math.min(ay, by) - y0) / CELL);
      const r1 = Math.floor((Math.max(ay, by) - y0) / CELL);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const cell = r * cols + c;
          if (last[cell] !== e) {
            last[cell] = e;
            fn(cell);
          }
        }
      }
    });
  for (let e = 0; e < m; e++) eachCell(e, (cell) => cellCount[cell + 1]++);
  for (let i = 0; i < cols * rows; i++) cellCount[i + 1] += cellCount[i];
  const cellEdges = new Uint32Array(cellCount[cols * rows]);
  const at = cellCount.slice(0, cols * rows);
  last.fill(-1);
  for (let e = 0; e < m; e++) eachCell(e, (cell) => (cellEdges[at[cell]++] = e));
  g.cellStart = cellCount;
  g.cellEdges = cellEdges;
  return g;
}

// Each straight piece of edge e: fn(ax, ay, bx, by, along at a, piece length).
function eachSegment(g, e, fn) {
  let px = g.x[g.ea[e]];
  let py = g.y[g.ea[e]];
  let along = 0;
  const s0 = g.shapeStart[e];
  const s1 = g.shapeStart[e + 1];
  for (let q = s0; q <= s1; q++) {
    const qx = q < s1 ? g.sx[q] : g.x[g.eb[e]];
    const qy = q < s1 ? g.sy[q] : g.y[g.eb[e]];
    const L = Math.hypot(qx - px, qy - py);
    if (fn(px, py, qx, qy, along, L) === false) return;
    along += L;
    px = qx;
    py = qy;
  }
}

// ---- Joining a place to the streets ----
const keyOf = (p, free = false) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}${free ? '|free' : ''}`;

// The nearest point of a street to the place: { e, t (metres along e from its node a), d
// (metres across to it), x, y, px, py (the place) } or null beyond SNAP_M. free: of a street a
// step-free walk may join (freeJoin).
function snap(place, free = false) {
  const key = keyOf(place, free);
  if (snaps.has(key)) return snaps.get(key);
  const g = G;
  const px = place.lng * M_LNG;
  const py = place.lat * M_LAT;
  const c = Math.floor((px - g.x0) / CELL);
  const r = Math.floor((py - g.y0) / CELL);
  const R = Math.ceil(SNAP_M / CELL);
  let best = null;
  g.seenGen++;
  for (let rr = Math.max(0, r - R); rr <= Math.min(g.rows - 1, r + R); rr++) {
    for (let cc = Math.max(0, c - R); cc <= Math.min(g.cols - 1, c + R); cc++) {
      const cell = rr * g.cols + cc;
      for (let i = g.cellStart[cell]; i < g.cellStart[cell + 1]; i++) {
        const e = g.cellEdges[i];
        if (g.seen[e] === g.seenGen) continue;
        g.seen[e] = g.seenGen;
        if (free && !g.freeJoin[e]) continue;
        eachSegment(g, e, (ax, ay, bx, by, along, L) => {
          const dx = bx - ax;
          const dy = by - ay;
          const f = L > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (L * L))) : 0;
          const qx = ax + dx * f;
          const qy = ay + dy * f;
          const d = Math.hypot(px - qx, py - qy);
          if (!best || d < best.d) best = { e, t: along + f * L, d, x: qx, y: qy, px, py };
        });
      }
    }
  }
  const out = best && best.d <= SNAP_M ? best : null;
  if (snaps.size > 4000) snaps.delete(snaps.keys().next().value);
  snaps.set(key, out);
  return out;
}

// ---- Searches ----
// A binary heap of (key, node), keys in a Float64Array.
function heap() {
  let keys = new Float64Array(1024);
  let vals = new Int32Array(1024);
  let size = 0;
  return {
    get size() {
      return size;
    },
    push(k, v) {
      if (size === keys.length) {
        const nk = new Float64Array(size * 2);
        nk.set(keys);
        keys = nk;
        const nv = new Int32Array(size * 2);
        nv.set(vals);
        vals = nv;
      }
      let i = size++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (keys[p] <= k) break;
        keys[i] = keys[p];
        vals[i] = vals[p];
        i = p;
      }
      keys[i] = k;
      vals[i] = v;
    },
    peek: () => keys[0],
    pop() {
      const top = vals[0];
      const k = keys[--size];
      const v = vals[size];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= size) break;
        if (c + 1 < size && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= k) break;
        keys[i] = keys[c];
        vals[i] = vals[c];
        i = c;
      }
      keys[i] = k;
      vals[i] = v;
      return top;
    },
  };
}

// The cost of edge e from its start up to `t` metres along its shape, and from there to its end.
const partCost = (g, e, t) => (g.cost[e] * t) / g.len[e];

// Dijkstra (A* with a target) from a snapped place: costs to every node within `reach`, or until
// `target` (a snap) is reached; free: not along steps. -> { nodes: Map(node -> [cost, edge it
// came by (-1: from the start's own edge)]), done (the target's cost, or null) }
function search(s, reach, target = null, free = false) {
  const g = G;
  const gen = ++g.gen;
  const h = heap();
  const tx = target?.x ?? 0;
  const ty = target?.y ?? 0;
  const est = (i) => (target ? Math.hypot(g.x[i] - tx, g.y[i] - ty) : 0);
  const seed = (i, c) => {
    if (g.stamp[i] === gen && g.dist[i] <= c) return;
    g.stamp[i] = gen;
    g.dist[i] = c;
    g.prev[i] = -1;
    h.push(c + est(i), i);
  };
  seed(g.ea[s.e], s.d + partCost(g, s.e, s.t));
  seed(g.eb[s.e], s.d + g.cost[s.e] - partCost(g, s.e, s.t));
  // The target on the same edge: straight along it.
  let best = target && target.e === s.e ? s.d + target.d + Math.abs(partCost(g, s.e, s.t) - partCost(g, s.e, target.t)) : Infinity;
  const nodes = new Map();
  while (h.size) {
    if (h.peek() > reach || h.peek() >= best) break;
    const i = h.pop();
    if (g.done[i] === gen) continue;
    g.done[i] = gen;
    const di = g.dist[i];
    nodes.set(i, [di, g.prev[i]]);
    if (target) {
      if (i === g.ea[target.e]) best = Math.min(best, di + partCost(g, target.e, target.t) + target.d);
      if (i === g.eb[target.e]) best = Math.min(best, di + g.cost[target.e] - partCost(g, target.e, target.t) + target.d);
    }
    for (let q = g.adjStart[i]; q < g.adjStart[i + 1]; q++) {
      const e = g.adj[q];
      if (free && g.steps[e]) continue;
      const j = g.ea[e] === i ? g.eb[e] : g.ea[e];
      const dj = di + g.cost[e];
      if (dj > reach || g.done[j] === gen) continue;
      if (g.stamp[j] !== gen || dj < g.dist[j]) {
        g.stamp[j] = gen;
        g.dist[j] = dj;
        g.prev[j] = e;
        h.push(dj + est(j), j);
      }
    }
  }
  return { nodes, done: best < Infinity ? best : null };
}

// The cost from a search's start to a snapped place, and how it gets there: { cost, via: node
// (the end of the place's edge it comes in at) or -1 (along the start's own edge) } or null.
function costTo(tree, s, t) {
  const g = G;
  let best = null;
  const a = tree.nodes.get(g.ea[t.e]);
  const b = tree.nodes.get(g.eb[t.e]);
  if (a) best = { cost: a[0] + partCost(g, t.e, t.t) + t.d, via: g.ea[t.e] };
  if (b) {
    const c = b[0] + g.cost[t.e] - partCost(g, t.e, t.t) + t.d;
    if (!best || c < best.cost) best = { cost: c, via: g.eb[t.e] };
  }
  if (t.e === s.e) {
    const c = s.d + t.d + Math.abs(partCost(g, s.e, s.t) - partCost(g, s.e, t.t));
    if (!best || c <= best.cost) best = { cost: c, via: -1 };
  }
  return best;
}

// Points of edge e from `t0` metres along it to `t1` (either way), [x, y].
function slice(g, e, t0, t1) {
  const out = [];
  const fwd = t1 >= t0;
  const lo = Math.min(t0, t1);
  const hi = Math.max(t0, t1);
  eachSegment(g, e, (ax, ay, bx, by, along, L) => {
    const end = along + L;
    if (end < lo) return;
    if (along > hi) return false;
    const f0 = L > 0 ? Math.max(0, (lo - along) / L) : 0;
    const f1 = L > 0 ? Math.min(1, (hi - along) / L) : 1;
    if (!out.length) out.push([ax + (bx - ax) * f0, ay + (by - ay) * f0]);
    out.push([ax + (bx - ax) * f1, ay + (by - ay) * f1]);
  });
  return fwd ? out : out.reverse();
}

// The way from the search's start (snap s) to snap t: [x, y] from the start place to t's place.
function pathTo(tree, s, t, how) {
  const g = G;
  const pts = [[s.px, s.py], [s.x, s.y]];
  if (how.via === -1) {
    pts.push(...slice(g, s.e, s.t, t.t));
  } else {
    // Edges back from the node t is reached at to the start's edge.
    const chain = [];
    let i = how.via;
    for (let guard = 0; guard < 100000; guard++) {
      const e = tree.nodes.get(i)[1];
      if (e === -1) break;
      chain.push([e, i]);
      i = g.ea[e] === i ? g.eb[e] : g.ea[e];
    }
    // From the start along its edge to node i, then the chain forwards.
    pts.push(...slice(g, s.e, s.t, i === g.ea[s.e] ? 0 : g.len[s.e]));
    for (let k = chain.length - 1; k >= 0; k--) {
      const [e, to] = chain[k];
      pts.push(...(to === g.eb[e] ? slice(g, e, 0, g.len[e]) : slice(g, e, g.len[e], 0)));
    }
    pts.push(...slice(g, t.e, how.via === g.ea[t.e] ? 0 : g.len[t.e], t.t));
  }
  pts.push([t.x, t.y], [t.px, t.py]);
  // [lat, lng], without points on top of each other.
  const out = [];
  for (const [px, py] of pts) {
    const prev = out.at(-1);
    const lat = py / M_LAT;
    const lng = px / M_LNG;
    if (!prev || Math.abs(prev[0] - lat) > 1e-7 || Math.abs(prev[1] - lng) > 1e-7) out.push([lat, lng]);
  }
  return out;
}

// Whether a place joins the streets (free: a street of a step-free walk).
export const joinsStreets = (place, free = false) => Boolean(G && place && snap(place, free));

export function streetsFrom(place, reach, free = false) {
  if (!G || !place) return null;
  const s = snap(place, free);
  if (!s) return null;
  const key = keyOf(place, free);
  let tree = trees.get(key);
  if (!tree || tree.reach < reach) {
    tree = { reach, ...search(s, reach, null, free) };
  }
  trees.delete(key);
  trees.set(key, tree);
  if (trees.size > KEEP_TREES) trees.delete(trees.keys().next().value);
  return {
    to(other) {
      const t = snap(other, free);
      if (!t) return null;
      const how = costTo(tree, s, t);
      if (!how || how.cost > reach + t.d + SNAP_M) return null;
      return { metres: how.cost, path: () => pathTo(tree, s, t, how) };
    },
  };
}

export function streetBetween(a, b, reach, free = false) {
  if (!G || !a || !b) return null;
  const key = `${keyOf(a, free)}|${keyOf(b)}|${reach}`;
  if (pairs.has(key)) return pairs.get(key);
  const s = snap(a, free);
  const t = snap(b, free);
  let out = null;
  if (s && t) {
    const tree = search(s, reach, t, free);
    const how = tree.done !== null ? costTo(tree, s, t) : null;
    if (how) out = { metres: how.cost, path: pathTo(tree, s, t, how) };
  }
  if (pairs.size >= KEEP_PAIRS) pairs.delete(pairs.keys().next().value);
  pairs.set(key, out);
  return out;
}
