// Workplaces and people within reach. data/access.bin (tools/build_access.py) holds cells of
// ~280 m over the map: the people living in each (GHSL's population grid, each district scaled
// to TÜİK's figure) and its share of the area's workplaces (an estimate: each district's share
// of data/demand.json's jobs, spread inside it by the volume of non-residential buildings and
// by the places of work mapped in OpenStreetMap).
//
// A cell is reached on foot from the stations around it: up to ACCESS_WALK in a straight line
// at WALK_M_PER_MIN (as points.js), never across the Bosphorus. The time to a cell is the best,
// over those stations, of the journey to the station and the walk on.
//
// readAccess(buffer) -> cells { n, lat, lng, people, jobs (shares, summing to 1), totalPeople }
//   or null when the file isn't one
// linkCells(cells, stations) -> links { ids, start, station, seconds }: each cell's stations
//   within walking distance (stations: Map(id -> { lat, lng })); cached per stations map
// accessCurve(cells, links, times, { origin, from, minutes }) -> { jobs, people }:
//   Float64Arrays of minutes + 1, jobs[m] the share of the workplaces and people[m] the residents
//   within m minutes; times: Map(stationId -> seconds) (planner.reach), origin: the station set
//   off from (time 0, if times leaves it out), or from: a place ({ lat, lng }) set off from, the
//   cells around it walked to

import { metresBetween, sameSide, WALK_M_PER_MIN } from './points.js';

export const ACCESS_WALK = 15 * WALK_M_PER_MIN; // m in a straight line: a 15-minute walk
export const ACCESS_MINUTES = 90; // the curves go this far
const BUCKET = 0.01; // ° of the grid used to find the stations around a cell (~1 km)

export function readAccess(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 60 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'AC01') return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const west = dv.getFloat64(4, true);
  const north = dv.getFloat64(12, true);
  const cw = dv.getFloat64(20, true);
  const ch = dv.getFloat64(28, true);
  const cols = dv.getUint32(36, true);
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
  let idx = 0;
  for (let i = 0; i < n; i++) {
    idx += uv();
    const row = Math.floor(idx / cols);
    lat[i] = north - (row + 0.5) * ch;
    lng[i] = west + ((idx % cols) + 0.5) * cw;
    people[i] = uv();
    jobs[i] = uv() / totalJobs;
  }
  return { n, lat, lng, people, jobs, totalPeople };
}

const linked = new WeakMap(); // stations map -> links (for the cells they were made for)

export function linkCells(cells, stations) {
  const had = linked.get(stations);
  if (had?.cells === cells) return had.links;
  const ids = [];
  const buckets = new Map(); // "bx|by" -> [station index]
  for (const s of stations.values()) {
    const k = `${Math.floor(s.lng / BUCKET)}|${Math.floor(s.lat / BUCKET)}`;
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(ids.length);
    ids.push(s.id);
  }
  const list = ids.map((id) => stations.get(id));
  const start = new Uint32Array(cells.n + 1);
  const station = [];
  const seconds = [];
  const reachY = ACCESS_WALK / 110574 / BUCKET;
  for (let i = 0; i < cells.n; i++) {
    start[i] = station.length;
    const lat = cells.lat[i];
    const lng = cells.lng[i];
    const kx = Math.cos((lat * Math.PI) / 180) * 111320;
    const bx = Math.floor(lng / BUCKET);
    const by = Math.floor(lat / BUCKET);
    const rx = Math.ceil(ACCESS_WALK / kx / BUCKET);
    const ry = Math.ceil(reachY);
    const cell = { lat, lng };
    for (let dy = -ry; dy <= ry; dy++) {
      for (let dx = -rx; dx <= rx; dx++) {
        const b = buckets.get(`${bx + dx}|${by + dy}`);
        if (!b) continue;
        for (const k of b) {
          const s = list[k];
          const m = Math.hypot((s.lng - lng) * kx, (s.lat - lat) * 110574);
          if (m > ACCESS_WALK || !sameSide(cell, s)) continue;
          station.push(k);
          seconds.push((m / WALK_M_PER_MIN) * 60);
        }
      }
    }
  }
  start[cells.n] = station.length;
  const links = { ids, start, station: Int32Array.from(station), seconds: Float32Array.from(seconds) };
  linked.set(stations, { cells, links });
  return links;
}

export function accessCurve(cells, links, times, { origin = null, from = null, minutes = ACCESS_MINUTES } = {}) {
  const at = new Float64Array(links.ids.length).fill(Infinity);
  links.ids.forEach((id, k) => {
    const s = id === origin ? 0 : times.get(id);
    if (s !== undefined) at[k] = s;
  });
  const jobs = new Float64Array(minutes + 1);
  const people = new Float64Array(minutes + 1);
  const limit = minutes * 60;
  const { start, station, seconds } = links;
  for (let i = 0; i < cells.n; i++) {
    let best = Infinity;
    for (let k = start[i]; k < start[i + 1]; k++) {
      const s = at[station[k]] + seconds[k];
      if (s < best) best = s;
    }
    if (from) {
      const m = metresBetween(from, { lat: cells.lat[i], lng: cells.lng[i] });
      if (m <= ACCESS_WALK && sameSide(from, { lat: cells.lat[i], lng: cells.lng[i] })) best = Math.min(best, (m / WALK_M_PER_MIN) * 60);
    }
    if (best > limit) continue;
    const m = Math.ceil(best / 60);
    jobs[m] += cells.jobs[i];
    people[m] += cells.people[i];
  }
  for (let m = 1; m <= minutes; m++) {
    jobs[m] += jobs[m - 1];
    people[m] += people[m - 1];
  }
  return { jobs, people };
}
