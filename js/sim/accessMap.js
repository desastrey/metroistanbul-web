// The access map (overview, in the estimates worker): the share of the area's workplaces within
// ACCESS_CUT minutes leaving at t, on foot, by rail, ferry and Metrobüs and by İETT's buses,
// from every station and from where people live. That is reckoned from the middle of every block
// of BLOCK × BLOCK cells (~840 m) anyone lives in (planner.reachAll, then the cells around the
// stations and stops reached: access.js), and for a cell between the middles around it, on its
// side of the Bosphorus. Averaged over everyone.
//
// accessMap({ network, planner, cells, t, points, onProgress }) ->
//   { t, cut, stations: { id: share }, points: { id: share }, homes: Float32Array (each cell's
//     share, NaN where nobody lives), average, covered (share of the residents within a walk of a
//     station) }
// points: [{ id, lat, lng }] to reckon as a resident there would (a what-if's new stations on
// today's network: what someone living there reached before).

import { accessCurve, linkCells } from './access.js';

export const ACCESS_CUT = 45; // minutes
const BLOCK = 3; // cells
const SPREAD = 5; // cells²: how far a middle counts

export function accessMap({ network, planner, cells, t, points = [], cut = ACCESS_CUT, onProgress = () => {} }) {
  const { n, people, row, col, side } = cells;
  // Where the people of a block live: its cell nearest to their middle, on the side of the
  // Bosphorus where more of them do.
  const across = Math.ceil(cells.cols / BLOCK);
  const blocks = new Map(); // number * 2 + side -> { p, y, x (sums), cells }
  for (let i = 0; i < n; i++) {
    if (!(people[i] > 0)) continue;
    const key = (Math.floor(row[i] / BLOCK) * across + Math.floor(col[i] / BLOCK)) * 2 + side[i];
    let b = blocks.get(key);
    if (!b) blocks.set(key, (b = { p: 0, y: 0, x: 0, cells: [] }));
    b.p += people[i];
    b.y += people[i] * row[i];
    b.x += people[i] * col[i];
    b.cells.push(i);
  }
  let left = network.stations.size + points.length + blocks.size;
  const total = left;
  let links = null;
  const share = (from, place) => {
    const reached = planner.reachAll(from, t, cut * 60);
    links = linkCells(cells, network.stations, reached.net);
    const { jobs } = accessCurve(cells, links, reached, place, cut);
    left--;
    onProgress(1 - left / total);
    return jobs[cut];
  };
  const stations = {};
  for (const s of network.stations.values()) stations[s.id] = share(s.id, s);
  const at = {};
  for (const p of points) at[p.id] = share({ lat: p.lat, lng: p.lng }, p);
  const middles = new Map(); // block key -> { row, col, share }
  for (const [key, b] of blocks) {
    const y = b.y / b.p;
    const x = b.x / b.p;
    const c = b.cells.reduce((a, i) => ((row[i] - y) ** 2 + (col[i] - x) ** 2 < (row[a] - y) ** 2 + (col[a] - x) ** 2 ? i : a));
    const home = { lat: cells.lat[c], lng: cells.lng[c] };
    middles.set(key, { row: row[c], col: col[c], share: share(home, home) });
  }
  // Each cell: the middles of its block and those around, the nearer the more they count.
  const homes = new Float32Array(n).fill(NaN);
  let all = 0;
  let sum = 0; // people × share reached
  for (let i = 0; i < n; i++) {
    if (!(people[i] > 0)) continue;
    const by = Math.floor(row[i] / BLOCK);
    const bx = Math.floor(col[i] / BLOCK);
    let weights = 0;
    let reached = 0;
    for (let y = by - 1; y <= by + 1; y++) {
      for (let x = Math.max(0, bx - 1); x <= Math.min(across - 1, bx + 1); x++) {
        const m = middles.get((y * across + x) * 2 + side[i]);
        if (!m) continue;
        const w = Math.exp(-((m.row - row[i]) ** 2 + (m.col - col[i]) ** 2) / SPREAD);
        weights += w;
        reached += w * m.share;
      }
    }
    homes[i] = reached / weights;
    all += people[i];
    sum += people[i] * homes[i];
  }
  // Living within a walk of a station (not of a bus stop).
  const near = new Uint8Array(n);
  for (let k = 0; k < links.start[links.stops]; k++) near[links.cell[k]] = 1;
  let walk = 0;
  for (let i = 0; i < n; i++) if (near[i]) walk += people[i];
  return { t, cut, stations, points: at, homes, average: all ? sum / all : 0, covered: all ? walk / all : 0 };
}
