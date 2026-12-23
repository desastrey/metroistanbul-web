// Workplaces and people within reach. data/access.bin (tools/build_access.py) holds cells of
// ~280 m over the map: the people living in each (GHSL's population grid, each district scaled
// to TÜİK's figure) and its share of the area's workplaces (an estimate: each district's share
// of data/demand.json's jobs, spread inside it by the volume of non-residential buildings and
// by the places of work mapped in OpenStreetMap).
//
// A cell is reached on foot from the stations and bus stops around it: up to ACCESS_WALK in a
// straight line at WALK_M_PER_MIN (as points.js), never across the Bosphorus. The time to a cell
// is the best, over those, of the journey there and the walk on.
//
// readAccess(buffer) -> cells { n, lat, lng, people, jobs (shares, summing to 1), side (of the
//   Bosphorus: crossings.js sideOf), row, col, rows, cols, west, north, w, h (a cell's size, °),
//   at (the cell at row * cols + col, or -1), totalPeople } or null when the file isn't one
// linkCells(cells, stations, net) -> links { of: Map(station id -> place), stops (the first bus
//   stop's place), start, cell, seconds }: the cells within a walk of each place, a station
//   (stations: Map(id -> { lat, lng })) or a bus stop (net: busnet.js, or null); cached
// cellTimes(cells, links, reached, from, limit) -> seconds to each cell (Infinity: not within limit, s);
//   reached and from as for accessCurve
// accessCurve(cells, links, reached, from, minutes) -> { jobs, people }: Float64Arrays of
//   minutes + 1, jobs[m] the share of the workplaces and people[m] the residents within m
//   minutes; reached: planner.reachAll's, from: the place set off from ({ lat, lng }), the cells
//   around it walked to

import { sideOf } from './crossings.js';
import { WALK_M_PER_MIN } from './points.js';

export const ACCESS_WALK = 15 * WALK_M_PER_MIN; // m in a straight line: a 15-minute walk
export const ACCESS_MINUTES = 90; // the curves go this far
const KY = 110574; // m a degree of latitude

export function readAccess(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 60 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'AC01') return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const west = dv.getFloat64(4, true);
  const north = dv.getFloat64(12, true);
  const w = dv.getFloat64(20, true);
  const h = dv.getFloat64(28, true);
  const cols = dv.getUint32(36, true);
  const rows = dv.getUint32(40, true);
  const n = dv.getUint32(44, true);
  const totalPeople = dv.getFloat64(48, true);
  const totalJobs = dv.getFloat64(56, true);
  let o = 64;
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
  const lat = new Float64Array(n);
  const lng = new Float64Array(n);
  const people = new Float32Array(n);
  const jobs = new Float32Array(n);
  const side = new Uint8Array(n);
  const row = new Uint16Array(n);
  const col = new Uint16Array(n);
  const at = new Int32Array(rows * cols).fill(-1);
  let idx = 0;
  for (let i = 0; i < n; i++) {
    idx += uv();
    at[idx] = i;
    row[i] = Math.floor(idx / cols);
    col[i] = idx % cols;
    lat[i] = north - (row[i] + 0.5) * h;
    lng[i] = west + (col[i] + 0.5) * w;
    side[i] = sideOf(lat[i], lng[i]);
    people[i] = uv();
    jobs[i] = uv() / totalJobs;
  }
  return { n, lat, lng, people, jobs, side, row, col, rows, cols, west, north, w, h, at, totalPeople };
}

// The cells within a walk of a place: each(cell, seconds on foot).
function cellsAround(cells, lat, lng, each) {
  const { west, north, w, h, rows, cols, at } = cells;
  const kx = Math.cos((lat * Math.PI) / 180) * 111320;
  const side = sideOf(lat, lng);
  const ry = ACCESS_WALK / KY / h;
  const rx = ACCESS_WALK / kx / w;
  const y = (north - lat) / h - 0.5; // in cells, a cell's middle at a whole number
  const x = (lng - west) / w - 0.5;
  const c0 = Math.max(0, Math.ceil(x - rx));
  const c1 = Math.min(cols - 1, Math.floor(x + rx));
  const r1 = Math.min(rows - 1, Math.floor(y + ry));
  for (let r = Math.max(0, Math.ceil(y - ry)); r <= r1; r++) {
    const dy = (r - y) * h * KY;
    for (let c = c0; c <= c1; c++) {
      const cell = at[r * cols + c];
      if (cell < 0 || cells.side[cell] !== side) continue;
      const dx = (c - x) * w * kx;
      const m = Math.sqrt(dx * dx + dy * dy);
      if (m <= ACCESS_WALK) each(cell, (m / WALK_M_PER_MIN) * 60);
    }
  }
}

const linked = new WeakMap(); // stations map -> { cells, net, links }

export function linkCells(cells, stations, net = null) {
  const had = linked.get(stations);
  if (had?.cells === cells && had.net === net) return had.links;
  const of = new Map();
  const start = [0];
  const cell = [];
  const seconds = [];
  const add = (lat, lng) => {
    cellsAround(cells, lat, lng, (c, s) => {
      cell.push(c);
      seconds.push(s);
    });
    start.push(cell.length);
  };
  for (const s of stations.values()) {
    of.set(s.id, of.size);
    add(s.lat, s.lng);
  }
  if (net) for (let i = 0; i < net.stops; i++) add(net.lat[i], net.lng[i]);
  const links = { of, stops: of.size, start: Uint32Array.from(start), cell: Int32Array.from(cell), seconds: Float32Array.from(seconds) };
  linked.set(stations, { cells, net, links });
  return links;
}

export function cellTimes(cells, links, { ids, seconds, stops = null }, from, limit) {
  const best = new Float32Array(cells.n).fill(Infinity);
  const walkOn = (place, s) => {
    for (let k = links.start[place], end = links.start[place + 1]; k < end; k++) {
      const c = links.cell[k];
      const x = s + links.seconds[k];
      if (x < best[c]) best[c] = x;
    }
  };
  ids.forEach((id, k) => seconds[k] <= limit && links.of.has(id) && walkOn(links.of.get(id), seconds[k]));
  if (stops) for (let i = 0; i < stops.length; i++) if (stops[i] <= limit) walkOn(links.stops + i, stops[i]);
  if (from) {
    cellsAround(cells, from.lat, from.lng, (c, s) => {
      if (s < best[c]) best[c] = s;
    });
  }
  return best;
}

export function accessCurve(cells, links, reached, from, minutes = ACCESS_MINUTES) {
  const limit = minutes * 60;
  const best = cellTimes(cells, links, reached, from, limit);
  const jobs = new Float64Array(minutes + 1);
  const people = new Float64Array(minutes + 1);
  for (let i = 0; i < cells.n; i++) {
    if (best[i] > limit) continue;
    const m = Math.ceil(best[i] / 60);
    jobs[m] += cells.jobs[i];
    people[m] += cells.people[i];
  }
  for (let m = 1; m <= minutes; m++) {
    jobs[m] += jobs[m - 1];
    people[m] += people[m - 1];
  }
  return { jobs, people };
}
