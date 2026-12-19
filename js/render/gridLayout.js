// The schematic map's second step (schematic.js): from stations roughly in place to a diagram
// as printed metro maps are drawn. Only the places that matter are laid out — interchanges,
// ends of lines and the few bends a line needs to keep its course — on the points of a grid;
// the line between two of them runs at multiples of 45° with at most two bends, its stations
// evenly along it. Each place in turn moves to the grid point where the diagram around it is
// best (cost()): few bends, lines going straight through stations, room for the stations,
// nothing crossing that doesn't in the city, near where it was. A little chance, less and less,
// keeps it from settling too early (seeded: the same network always gives the same diagram).
//
// Stations of one interchange (a short walk apart, on different lines) share a point: each is
// put a little way along its own line from where the lines meet, so no line bends to reach it.
// Ferries are straight from pier to pier, the piers fitted in around the rail lines.
//
// Pure computation: gridLayout(rough) -> { pos: Map(id -> { x, y }), paths: Map("a|b", a < b ->
// [[x, y], ...] from a to b) }, in cells of the grid.

const SWEEPS = 120;
const HEAT = 40; // of the chance at the start (cost units)
const SEED = 20; // of 15 tried, the one with the fewest bends (77; the others 79 to 92)
const COST = {
  bend: 4, // a bend of 45° along a line between two places
  through: [0, 2.6, 8, 20, 40], // a line turning at a station, by steps of 45°
  cross: 1.2, // lines crossing as they do in the city
  wrongCross: 18, // and as they don't
  overlap: 30, // along each other
  onPlace: 40, // a line over a station it doesn't call at
  short: 5, // × (cells missing for the stations)²
  long: 0.35, // a cell more than needed
  away: 0.07, // × (cells from its rough place)²
  turned: 7, // × (1 − cos) of a line's course against its rough course
  leaving: 2.5, // likewise of the way it leaves a place
  walk: 1.2, // a cell more than two between stations with a longer walk between them
};
const BESIDE = 0.42; // cells between stations of one interchange
const ROUND = 0.38; // cells cut off a corner
const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const SIZE = 256; // grid points a side
const HALF = SIZE / 2;
const key = (x, y) => (x + HALF) * SIZE + y + HALF;
// (Not Math.hypot: browsers round it differently, and the diagram is to be the same in all.)
const hypot = (a, b) => Math.sqrt(a * a + b * b);
const DIR_AT = [5, 4, 3, 6, -1, 2, 7, 0, 1]; // by (sign dx + 1) * 3 + sign dy + 1
const dirOf = (dx, dy) => DIR_AT[(Math.sign(dx) + 1) * 3 + Math.sign(dy) + 1];
const turnOf = (a, b) => {
  const d = Math.abs(a - b);
  return Math.min(d, 8 - d);
};

// rough (schematic.js relax()): { ids, x, y, geo, edges: [{ a, b, lines: Set }], isFerry(code),
// walks: [[a, b]], metres(a, b), mayCross(i, j) }, stations and links by index.
export function gridLayout({ ids, x, y, geo, edges, isFerry, walks, metres, mayCross, nearWalk }) {
  const n = ids.length;
  const railOf = edges.map((e) => [...e.lines].filter((c) => !isFerry(c)));
  const rail = edges.map((_, j) => j).filter((j) => railOf[j].length);
  const linesAt = Array.from({ length: n }, () => new Set());
  for (const j of rail) for (const c of railOf[j]) for (const i of [edges[j].a, edges[j].b]) linesAt[i].add(c);

  // ---- Interchanges: stations a short walk apart, on different lines
  const group = Int32Array.from({ length: n }, (_, i) => i);
  const members = ids.map((_, i) => [i]);
  for (const [a, b] of walks.filter(([p, q]) => metres(p, q) <= nearWalk).sort((p, q) => metres(...p) - metres(...q))) {
    const [ga, gb] = [group[a], group[b]];
    if (ga === gb) continue;
    const here = new Set(members[ga].flatMap((i) => [...linesAt[i]]));
    if (members[gb].some((i) => [...linesAt[i]].some((c) => here.has(c)))) continue;
    for (const i of members[gb]) group[i] = ga;
    members[ga].push(...members[gb]);
    members[gb] = [];
  }
  const railIn = (g) => members[g].filter((i) => linesAt[i].size);

  // ---- Rough places, in cells: a link of the middle length is one
  const lengths = rail.map((j) => hypot(x[edges[j].a] - x[edges[j].b], y[edges[j].a] - y[edges[j].b])).sort((p, q) => p - q);
  const unit = (lengths[Math.floor(lengths.length / 2)] || 1) * 0.95;
  const midX = x.reduce((s, v) => s + v, 0) / n;
  const midY = y.reduce((s, v) => s + v, 0) / n;
  const rough = ids.map((_, g) => {
    const of = railIn(g).length ? railIn(g) : members[g];
    // (Rounded: what browsers work out a little differently is the same from here on.)
    const mean = (v, mid) => Math.round((of.reduce((s, i) => s + (v[i] - mid) / unit, 0) / of.length) * 64) / 64;
    return of.length ? [mean(x, midX), mean(y, midY)] : null;
  });

  // ---- Places: interchanges, ends, branches; the rest are stations along the way
  const linksAt = Array.from({ length: n }, () => []);
  for (const j of rail) {
    const [a, b] = [group[edges[j].a], group[edges[j].b]];
    if (a === b) continue;
    linksAt[a].push(j);
    linksAt[b].push(j);
  }
  const sameLines = (p, q) => railOf[p].length === railOf[q].length && railOf[p].every((c) => railOf[q].includes(c));
  const isPlace = new Uint8Array(n);
  for (let g = 0; g < n; g++) if (linksAt[g].length && (linksAt[g].length !== 2 || railIn(g).length > 1 || !sameLines(...linksAt[g]))) isPlace[g] = 1;
  const other = (j, g) => (group[edges[j].a] === g ? group[edges[j].b] : group[edges[j].a]);
  const seen = new Set();
  const walkFrom = (g, j) => {
    const run = { nodes: [g], links: [] };
    let at = g;
    for (;;) {
      seen.add(j);
      run.links.push(j);
      at = other(j, at);
      run.nodes.push(at);
      if (isPlace[at] || at === g) return run;
      j = linksAt[at].find((k) => k !== j);
    }
  };
  const runs = [];
  for (let g = 0; g < n; g++) if (isPlace[g]) for (const j of linksAt[g]) if (!seen.has(j)) runs.push(walkFrom(g, j));
  for (const j of rail) {
    const g = group[edges[j].a];
    if (seen.has(j) || g === group[edges[j].b]) continue;
    isPlace[g] = 1; // (a ring with no interchange)
    runs.push(walkFrom(g, j));
  }
  // A long way round keeps its course: the stations furthest off the straight way are places too.
  const split = (run) => {
    const { nodes } = run;
    const [a, b] = [rough[nodes[0]], rough[nodes.at(-1)]];
    const len = hypot(b[0] - a[0], b[1] - a[1]);
    let far = 0;
    let at = -1;
    for (let k = 1; k < nodes.length - 1; k++) {
      const p = rough[nodes[k]];
      const d = len > 1 ? Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len : hypot(p[0] - a[0], p[1] - a[1]);
      if (d > far) [far, at] = [d, k];
    }
    if (at < 0 || far < Math.max(1.6, 0.22 * len)) return [run];
    return [...split({ nodes: nodes.slice(0, at + 1), links: run.links.slice(0, at) }), ...split({ nodes: nodes.slice(at), links: run.links.slice(at) })];
  };
  const chains = runs.flatMap(split).map((run, id) => {
    const [u, v] = [run.nodes[0], run.nodes.at(-1)];
    const k = run.links.length;
    let way = 0;
    for (let i = 1; i < run.nodes.length; i++) way += hypot(rough[run.nodes[i]][0] - rough[run.nodes[i - 1]][0], rough[run.nodes[i]][1] - rough[run.nodes[i - 1]][1]);
    return { id, u, v, ...run, k, want: Math.max(k, Math.min(way, 1.5 * k + 1)), lines: new Set(railOf[run.links[0]]), path: null };
  });
  const places = [...new Set(chains.flatMap((c) => [c.u, c.v]))];
  const chainsAt = new Map(places.map((g) => [g, chains.filter((c) => c.u === g || c.v === g)]));
  const crossOk = chains.map((c) => chains.map((d) => c !== d && c.links.some((i) => d.links.some((j) => mayCross(i, j)))));
  // The rough way a line leaves a place and its rough course.
  const unitVec = (p, q) => {
    const len = hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
  };
  for (const c of chains) {
    const early = (nodes) => rough[nodes[Math.min(2, nodes.length - 1)]];
    c.leaveU = unitVec(rough[c.u], early(c.nodes));
    c.leaveV = unitVec(rough[c.v], early([...c.nodes].reverse()));
    c.course = unitVec(rough[c.u], rough[c.v]);
  }
  // Pairs of lines' ways that go on through a place: straight on, if it can be.
  const onward = new Map(places.map((g) => [g, []]));
  for (const g of places) {
    const at = chainsAt.get(g);
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        const common = [...at[i].lines].filter((l) => at[j].lines.has(l)).length;
        if (common) onward.get(g).push([at[i], at[j]]);
      }
    }
  }
  const farWalks = new Map(places.map((g) => [g, []]));
  for (const [a, b] of walks) {
    const [p, q] = [group[a], group[b]];
    if (p === q || !farWalks.has(p) || !farWalks.has(q)) continue;
    farWalks.get(p).push(q);
    farWalks.get(q).push(p);
  }

  // ---- What lies on the grid
  const placeAt = new Map(); // point -> place
  const onPoint = new Array(SIZE * SIZE); // point -> [chain ids passing]
  const onStep = new Array(SIZE * SIZE * 4); // step between two points (point * 4 + direction 0..3) -> [chain ids]
  const at = new Map(); // place -> [x, y]
  const stepKey = (px, py, d) => (d < 4 ? key(px, py) * 4 + d : key(px + DIRS[d][0], py + DIRS[d][1]) * 4 + d - 4);
  // Every step of a path: fn(x, y of its start, direction, whether it is the first).
  const steps = (path, fn) => {
    let first = true;
    for (let i = 1; i < path.length; i++) {
      let [px, py] = path[i - 1];
      const [qx, qy] = path[i];
      const d = dirOf(qx - px, qy - py);
      while (px !== qx || py !== qy) {
        fn(px, py, d, first);
        first = false;
        px += DIRS[d][0];
        py += DIRS[d][1];
      }
    }
  };
  const add = (map, k, id) => {
    if (map[k]) map[k].push(id);
    else map[k] = [id];
  };
  const drop = (map, k, id) => {
    const list = map[k];
    list.splice(list.indexOf(id), 1);
  };
  const mark = (c, how) =>
    steps(c.path, (px, py, d, first) => {
      if (!first) how(onPoint, key(px, py), c.id);
      how(onStep, stepKey(px, py, d), c.id);
    });

  // The ways from p to q with at most two bends of 45°.
  function ways(p, q) {
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const [ax, ay] = [Math.abs(dx), Math.abs(dy)];
    const diag = Math.min(ax, ay);
    const rest = Math.max(ax, ay) - diag;
    if (!diag || !rest) return [[p, q]];
    const s = ax > ay ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
    const g = [Math.sign(dx), Math.sign(dy)];
    const from = (o, v, k) => [o[0] + v[0] * k, o[1] + v[1] * k];
    const out = [[p, from(p, s, rest), q], [p, from(p, g, diag), q]];
    if (rest > 1) {
      const half = rest >> 1;
      const m = from(p, s, half);
      out.push([p, m, from(m, g, diag), q]);
    }
    if (diag > 1) {
      const half = diag >> 1;
      const m = from(p, g, half);
      out.push([p, m, from(m, s, rest), q]);
    }
    return out;
  }
  const lengthOf = (path) => {
    let len = 0;
    for (let i = 1; i < path.length; i++) len += hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    return len;
  };
  const dot = (d, v) => {
    const [a, b] = DIRS[d];
    return (a * v[0] + b * v[1]) / hypot(a, b);
  };
  const leaves = (path, end) => (end ? dirOf(path.at(-2)[0] - path.at(-1)[0], path.at(-2)[1] - path.at(-1)[1]) : dirOf(path[1][0] - path[0][0], path[1][1] - path[0][1]));

  // Cost of chain c along a path, as the others lie (c itself isn't on the grid). limit: no
  // need to go on past it.
  function pathCost(c, path, limit) {
    const len = lengthOf(path);
    const missing = Math.max(0, c.k - len);
    let cost = COST.bend * (path.length - 2) + COST.short * missing * missing + COST.long * Math.max(0, len - c.want);
    const go = unitVec(path[0], path.at(-1));
    cost += COST.turned * (1 - go[0] * c.course[0] - go[1] * c.course[1]);
    c.du = leaves(path, 0);
    c.dv = leaves(path, 1);
    cost += COST.leaving * (2 - dot(c.du, c.leaveU) - dot(c.dv, c.leaveV));
    for (const [g, mine] of [[c.u, c.du], [c.v, c.dv]]) {
      for (const [p, q] of onward.get(g)) {
        if (p !== c && q !== c) continue;
        const o = p === c ? q : p;
        if (o === c || !o.path) continue;
        cost += COST.through[4 - turnOf(mine, o.u === g ? o.du : o.dv)] ?? 0;
      }
    }
    if (cost >= limit) return cost;
    steps(path, (px, py, d, first) => {
      if (cost >= limit) return;
      const k = key(px, py);
      if (!first) {
        if (placeAt.has(k)) cost += COST.onPlace;
        const here = onPoint[k];
        if (here) for (const o of here) cost += crossOk[c.id][o] ? COST.cross : COST.wrongCross;
      }
      const along = onStep[stepKey(px, py, d)];
      if (along) cost += COST.overlap * along.length;
      // (Two diagonals cross between the points.)
      if (d % 2) {
        const [ex, ey] = DIRS[d];
        const over = onStep[stepKey(px + ex, py, dirOf(-ex, ey))];
        if (over) for (const o of over) cost += crossOk[c.id][o] ? COST.cross : COST.wrongCross;
      }
    });
    return cost;
  }
  function best(c, limit = Infinity) {
    let out = null;
    let low = limit;
    for (const path of ways(at.get(c.u), at.get(c.v))) {
      if (path[0][0] === path.at(-1)[0] && path[0][1] === path.at(-1)[1]) continue;
      const cost = pathCost(c, path, low);
      if (cost < low) [out, low] = [path, cost];
    }
    return out && { path: out, cost: low };
  }
  const lay = (c, path) => {
    c.path = path;
    c.du = leaves(path, 0);
    c.dv = leaves(path, 1);
    mark(c, add);
  };
  const lift = (c) => {
    if (c.path) mark(c, drop);
    c.path = null;
  };

  // ---- Start: each place at the free point nearest its rough one, the busiest first
  const weight = (g) => chainsAt.get(g).length;
  for (const g of [...places].sort((p, q) => weight(q) - weight(p))) {
    const [rx, ry] = rough[g];
    let low = Infinity;
    let point = null;
    for (let r = 0; r < 12 && (!point || r < Math.sqrt(low) + 1); r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const [px, py] = [Math.round(rx) + dx, Math.round(ry) + dy];
          const d = (px - rx) ** 2 + (py - ry) ** 2;
          if (d < low && !placeAt.has(key(px, py))) [low, point] = [d, [px, py]];
        }
      }
    }
    at.set(g, point);
    placeAt.set(key(...point), g);
  }
  for (const c of chains) {
    const b = best(c);
    if (b) lay(c, b.path);
  }

  // ---- Sweeps
  let seed = SEED;
  const random = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
  const awayCost = (g, [px, py]) => {
    const [dx, dy] = [px - rough[g][0], py - rough[g][1]];
    return COST.away * (dx * dx + dy * dy);
  };
  // All of a place's lines laid anew from a point (one after the other, each seeing those before).
  function tryAt(g, point, limit) {
    const mine = chainsAt.get(g);
    at.set(g, point);
    placeAt.set(key(...point), g);
    let cost = awayCost(g, point);
    const over = onPoint[key(...point)];
    if (over) cost += COST.onPlace * over.length;
    for (const o of farWalks.get(g)) cost += COST.walk * Math.max(0, hypot(at.get(o)[0] - point[0], at.get(o)[1] - point[1]) - 2);
    const laid = [];
    let ok = true;
    for (const c of mine) {
      const b = cost < limit ? best(c, limit - cost) : null;
      if (!b) {
        ok = false;
        break;
      }
      cost += b.cost;
      lay(c, b.path);
      laid.push(c);
    }
    const paths = laid.map((c) => c.path);
    for (const c of laid) lift(c);
    placeAt.delete(key(...point));
    return ok ? { cost, point, paths } : null;
  }
  // The points up to r away, the nearest first (where it is now is often the best, and the
  // rest are then soon given up).
  const rings = [];
  const around = (r) => {
    if (rings[r]) return rings[r];
    const out = [];
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) out.push([dx, dy]);
    return (rings[r] = out.sort((p, q) => p[0] * p[0] + p[1] * p[1] - q[0] * q[0] - q[1] * q[1]));
  };
  // Places in a row (joined by straight stretches one way) move together, which none of them
  // would alone: a step sideways in a long straight line goes this way.
  function rowOf(g, d) {
    const row = new Set([g]);
    for (const p of row) {
      for (const c of chainsAt.get(p)) {
        if (c.path?.length === 2 && c.du % 4 === d) row.add(c.u === p ? c.v : c.u);
      }
    }
    return [...row];
  }
  function layAll(row, mine) {
    let cost = 0;
    for (const g of row) {
      const p = at.get(g);
      cost += awayCost(g, p) + COST.onPlace * (onPoint[key(...p)]?.length ?? 0);
      for (const o of farWalks.get(g)) cost += COST.walk * Math.max(0, hypot(at.get(o)[0] - p[0], at.get(o)[1] - p[1]) - 2);
    }
    for (const c of mine) {
      const b = best(c);
      if (!b) return Infinity;
      cost += b.cost;
      lay(c, b.path);
    }
    return cost;
  }
  function shiftRow(g, d, heat) {
    const row = rowOf(g, d);
    if (row.length < 2 || row.length > 14) return false;
    const mine = [...new Set(row.flatMap((p) => chainsAt.get(p)))];
    const from = row.map((p) => at.get(p));
    const was = mine.map((c) => c.path);
    const clear = () => {
      for (const c of mine) lift(c);
      for (const p of row) placeAt.delete(key(...at.get(p)));
    };
    const put = (points) => row.forEach((p, i) => {
      at.set(p, points[i]);
      placeAt.set(key(...points[i]), p);
    });
    clear();
    put(from);
    let low = layAll(row, mine);
    let points = from;
    let paths = mine.map((c) => c.path);
    if (low === Infinity) paths = was;
    for (let k = 0; k < 8; k++) {
      const to = from.map(([px, py]) => [px + DIRS[k][0], py + DIRS[k][1]]);
      clear();
      if (to.some((p) => placeAt.has(key(...p)))) {
        put(points);
        continue;
      }
      put(to);
      const cost = layAll(row, mine) + heat * random() * 0.5;
      if (cost < low - 1e-6) [low, points, paths] = [cost, to, mine.map((c) => c.path)];
    }
    clear();
    put(points);
    mine.forEach((c, i) => paths[i] && lay(c, paths[i]));
    return points !== from;
  }
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const heat = HEAT * Math.max(0, 1 - sweep / (SWEEPS * 0.75)) ** 2;
    const reach = sweep < SWEEPS * 0.4 ? 3 : sweep < SWEEPS * 0.75 ? 2 : 1 + (sweep % 4 === 0 ? 4 : 0);
    let moved = false;
    for (const g of places) {
      const mine = chainsAt.get(g);
      const from = at.get(g);
      const was = mine.map((c) => c.path);
      for (const c of mine) lift(c);
      placeAt.delete(key(...from));
      let low = Infinity;
      let pick = null;
      for (const [dx, dy] of around(reach)) {
        const point = [from[0] + dx, from[1] + dy];
        if (placeAt.has(key(...point))) continue;
        const noise = heat * random();
        const t = tryAt(g, point, low - noise);
        if (t && t.cost + noise < low) [low, pick] = [t.cost + noise, t];
      }
      const to = pick?.point ?? from;
      at.set(g, to);
      placeAt.set(key(...to), g);
      mine.forEach((c, i) => {
        const path = pick ? pick.paths[i] : was[i];
        if (path) lay(c, path);
      });
      if (to !== from && (to[0] !== from[0] || to[1] !== from[1])) moved = true;
    }
    if (sweep % 3 === 2) for (const g of places) for (let d = 0; d < 4; d++) if (shiftRow(g, d, heat)) moved = true;
    if (!moved && heat === 0 && reach > 1) break;
  }

  return finish();

  // ---- From places to stations
  function finish() {
    const pos = new Map(); // station index -> [x, y]
    const paths = new Map();
    const put = (j, pts) => {
      const [a, b] = [ids[edges[j].a], ids[edges[j].b]];
      paths.set(a < b ? `${a}|${b}` : `${b}|${a}`, a < b ? pts : [...pts].reverse());
    };
    // Each station of an interchange a step along one of its lines from where they meet (or
    // just there), the stations far enough from each other.
    const arms = new Map(); // station index -> [{ chain, d (direction away from the place) }]
    for (const c of chains) {
      for (const [g, j, d] of [[c.u, c.links[0], c.du], [c.v, c.links.at(-1), c.dv]]) {
        const i = [edges[j].a, edges[j].b].find((k) => group[k] === g);
        if (!arms.has(i)) arms.set(i, []);
        arms.get(i).push({ chain: c, d });
      }
    }
    const unitDir = (d) => unitVec([0, 0], DIRS[d]);
    const set = new Map(); // station index -> { d, r }: where it is from its place
    for (const g of places) {
      const of = railIn(g).sort((p, q) => linesAt[q].size - linesAt[p].size);
      if (of.length === 1) {
        set.set(of[0], null);
        continue;
      }
      const options = of.map((i) => [null, ...(arms.get(i) ?? []).map((a) => a.d).filter((d, k, all) => d !== undefined && all.indexOf(d) === k).flatMap((d) => [{ d, r: BESIDE }, { d, r: 2 * BESIDE }])]);
      let low = Infinity;
      let pick = null;
      const chosen = [];
      const spot = (o) => (o ? unitDir(o.d).map((v) => v * o.r) : [0, 0]);
      const search = (k, cost) => {
        if (cost >= low) return;
        if (k === of.length) {
          [low, pick] = [cost, [...chosen]];
          return;
        }
        for (const o of options[k]) {
          let more = o ? o.r : 0;
          const [px, py] = spot(o);
          for (let q = 0; q < k; q++) {
            const [qx, qy] = spot(chosen[q]);
            more += 20 * Math.max(0, BESIDE - hypot(px - qx, py - qy));
          }
          chosen.push(o);
          search(k + 1, cost + more);
          chosen.pop();
        }
      };
      search(0, 0);
      of.forEach((i, k) => set.set(i, pick[k]));
    }
    for (const [i, o] of set) {
      const [px, py] = at.get(group[i]);
      const v = o ? unitDir(o.d) : [0, 0];
      pos.set(i, [px + v[0] * (o?.r ?? 0), py + v[1] * (o?.r ?? 0)]);
    }
    // A chain's path from station to station, its corners rounded, the stations evenly along it.
    for (const c of chains) {
      const ends = [[c.u, c.links[0], c.du], [c.v, c.links.at(-1), c.dv]].map(([g, j, d]) => {
        const i = [edges[j].a, edges[j].b].find((k) => group[k] === g);
        return { i, o: set.get(i), d, p: pos.get(i) };
      });
      let path = (c.path ?? [at.get(c.u), at.get(c.v)]).map((p) => [...p]);
      // (A station out along this very way starts it there; along another, the way passes the middle.)
      path = ends[0].o ? (ends[0].o.d === ends[0].d ? [ends[0].p, ...path.slice(1)] : [ends[0].p, ...path]) : path;
      path = ends[1].o ? (ends[1].o.d === ends[1].d ? [...path.slice(0, -1), ends[1].p] : [...path, ends[1].p]) : path;
      const curve = rounded(path);
      const cum = [0];
      for (let i = 1; i < curve.length; i++) cum.push(cum[i - 1] + hypot(curve[i][0] - curve[i - 1][0], curve[i][1] - curve[i - 1][1]));
      const total = cum.at(-1);
      const point = (d) => {
        let i = 1;
        while (i < cum.length - 1 && cum[i] < d) i++;
        const f = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
        return [curve[i - 1][0] + (curve[i][0] - curve[i - 1][0]) * f, curve[i - 1][1] + (curve[i][1] - curve[i - 1][1]) * f];
      };
      // (A little off where another line's station is.)
      const stops = c.links.map((_, k) => {
        const even = (total * k) / c.k;
        if (!k) return 0;
        const tight = (d) => [...pos.values()].reduce((s, q) => s + Math.max(0, 0.45 - hypot(q[0] - point(d)[0], q[1] - point(d)[1])), 0) * 4 + Math.abs(d - even);
        const d = [0, 0.12, -0.12, 0.24, -0.24, 0.36, -0.36].map((f) => even + (f * total) / c.k).reduce((p, q) => (tight(q) < tight(p) - 1e-9 ? q : p));
        pos.set(railIn(c.nodes[k])[0], point(d));
        return d;
      });
      stops.push(total);
      c.links.forEach((j, k) => {
        const [d0, d1] = [stops[k], stops[k + 1]];
        const pts = [point(d0), ...curve.filter((_, i) => cum[i] > d0 + 1e-6 && cum[i] < d1 - 1e-6), point(d1)];
        const first = [edges[j].a, edges[j].b].find((i) => group[i] === c.nodes[k]);
        put(j, first === edges[j].a ? pts : [...pts].reverse());
      });
    }
    // A line that only turns at a station: its corner rounded there too, the station on the curve.
    const keyOf = (j) => (ids[edges[j].a] < ids[edges[j].b] ? `${ids[edges[j].a]}|${ids[edges[j].b]}` : `${ids[edges[j].b]}|${ids[edges[j].a]}`);
    for (const g of places) {
      if (linksAt[g].length !== 2 || railIn(g).length > 1) continue;
      const i = railIn(g)[0];
      const ways2 = linksAt[g].map((j) => {
        const pts = paths.get(keyOf(j));
        const k = edges[j].a === i ? edges[j].b : edges[j].a;
        return { j, flip: ids[i] > ids[k], pts: ids[i] > ids[k] ? [...pts].reverse() : pts };
      });
      const b = pos.get(i);
      const [p, q] = ways2.map(({ pts }) => {
        const len = hypot(pts[1][0] - b[0], pts[1][1] - b[1]) || 1;
        const cut = Math.min(ROUND, len / 2) / len;
        return [b[0] + (pts[1][0] - b[0]) * cut, b[1] + (pts[1][1] - b[1]) * cut];
      });
      const on = (t) => [0, 1].map((k) => (1 - t) * (1 - t) * p[k] + 2 * t * (1 - t) * b[k] + t * t * q[k]);
      pos.set(i, on(0.5));
      ways2.forEach(({ j, flip, pts }, w) => {
        const out = [on(0.5), on(w ? 0.75 : 0.25), w ? q : p, ...pts.slice(1)];
        paths.set(keyOf(j), flip ? out.reverse() : out);
      });
    }
    fitPiers(pos);
    for (let j = 0; j < edges.length; j++) {
      if (!paths.has(keyOf(j))) put(j, [pos.get(edges[j].a), pos.get(edges[j].b)]);
    }
    const out = { pos: new Map(), paths };
    for (const [i, [px, py]] of pos) out.pos.set(ids[i], { x: px, y: py });
    return out;
  }

  function rounded(path) {
    const out = [path[0]];
    for (let i = 1; i < path.length - 1; i++) {
      const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
      const [la, lc] = [hypot(a[0] - b[0], a[1] - b[1]), hypot(c[0] - b[0], c[1] - b[1])];
      if (la < 1e-6 || lc < 1e-6) continue;
      const cut = Math.min(ROUND, la / 2, lc / 2);
      const p = [b[0] + ((a[0] - b[0]) / la) * cut, b[1] + ((a[1] - b[1]) / la) * cut];
      const q = [b[0] + ((c[0] - b[0]) / lc) * cut, b[1] + ((c[1] - b[1]) / lc) * cut];
      for (let t = 0; t <= 1.001; t += 0.25) out.push([0, 1].map((k) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * b[k] + t * t * q[k]));
    }
    out.push(path.at(-1));
    return out;
  }

  // Stations with boats only: beside the rail station they belong to, else where the places
  // around them have gone; on the side they really are, clear of lines and stations.
  function fitPiers(pos) {
    const solid = []; // points along the rail lines
    for (const c of chains) if (c.path) steps(c.path, (px, py, d) => [0, 0.5].forEach((f) => solid.push([px + DIRS[d][0] * f, py + DIRS[d][1] * f])));
    const shift = places.map((g) => ({ from: rough[g], by: [at.get(g)[0] - rough[g][0], at.get(g)[1] - rough[g][1]] }));
    const clear = (p, q) => hypot(p[0] - q[0], p[1] - q[1]);
    const taken = [...pos.values()];
    for (let i = 0; i < n; i++) {
      if (pos.has(i)) continue;
      // (Or the rail station it is walked to, the nearest: Kartal's is 600 m from its own.)
      const host = railIn(group[i])[0] ?? walks.filter((w) => w.includes(i)).sort((p, q) => metres(...p) - metres(...q)).map(([a, b]) => (a === i ? b : a)).find((k) => linesAt[k].size);
      let want;
      let spots;
      let room;
      if (host !== undefined) {
        const base = pos.get(host);
        const v = unitVec([geo[host].x, geo[host].y], [geo[i].x, geo[i].y]);
        want = [base[0] + v[0] * 0.55, base[1] + v[1] * 0.55];
        spots = [0.45, 0.6, 0.8].flatMap((r) => Array.from({ length: 16 }, (_, k) => [base[0] + r * Math.cos((k * Math.PI) / 8), base[1] + r * Math.sin((k * Math.PI) / 8)]));
        room = [0.42, 0.3];
      } else {
        const here = [(x[i] - midX) / unit, (y[i] - midY) / unit];
        let sum = 0;
        let sx = 0;
        let sy = 0;
        for (const s of shift) {
          const w = 1 / (0.5 + clear(s.from, here) ** 3);
          sum += w;
          sx += w * s.by[0];
          sy += w * s.by[1];
        }
        want = [here[0] + sx / (sum || 1), here[1] + sy / (sum || 1)];
        spots = [want, ...Array.from({ length: 12 }, (_, r) => Array.from({ length: 16 }, (__, k) => [want[0] + (r + 1) * 0.3 * Math.cos((k * Math.PI) / 8), want[1] + (r + 1) * 0.3 * Math.sin((k * Math.PI) / 8)])).flat()];
        room = [0.9, 0.7];
      }
      let low = Infinity;
      let pick = want;
      for (const p of spots) {
        let cost = clear(p, want);
        for (const q of taken) cost += 12 * Math.max(0, room[0] - clear(p, q));
        for (const q of solid) cost += 5 * Math.max(0, room[1] - clear(p, q));
        if (cost < low) [low, pick] = [cost, p];
      }
      pos.set(i, pick);
      taken.push(pick);
    }
  }
}
