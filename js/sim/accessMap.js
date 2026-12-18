// The access map (overview, in the estimates worker): from every station, the share of the
// area's workplaces within ACCESS_CUT minutes leaving at t (planner.reach, then the cells
// around the stations reached: access.js), and for the people living in each cell the best
// over the stations within a walk of it: the walk there, then what that station reaches in the
// minutes left. Averaged over everyone (those beyond a walk of any station count as reaching
// none: by rail, ferry, Metrobüs and the İETT buses between stations, that is), and over those
// who live within a walk of one.
//
// accessMap({ network, planner, cells, t, points, onProgress }) ->
//   { t, cut, stations: { id: share }, points: { id: share }, average, covered (share of the
//     residents within a walk of a station), averageCovered }
// points: [{ id, lat, lng }] to reckon as a resident there would: the walk to a station of
// this network, then what it reaches in the minutes left (a what-if's new stations on today's
// network: what someone living there reached before).

import { ACCESS_WALK, accessCurve, linkCells } from './access.js';
import { metresBetween, sameSide, walkSeconds } from './points.js';

export const ACCESS_CUT = 45; // minutes

export function accessMap({ network, planner, cells, t, points = [], cut = ACCESS_CUT, onProgress = () => {} }) {
  const links = linkCells(cells, network.stations);
  const curves = new Map(); // station index (links.ids) -> Float64Array(cut + 1)
  const stations = {};
  links.ids.forEach((id, k) => {
    const c = accessCurve(cells, links, planner.reach(id, t, (cut + 1) * 60), { origin: id, minutes: cut }).jobs;
    curves.set(k, c);
    stations[id] = c[cut];
    onProgress((k + 1) / links.ids.length);
  });
  // Everyone: from home, the best station within a walk.
  let all = 0;
  let near = 0;
  let sum = 0; // people × share reached
  const { start, station, seconds } = links;
  for (let i = 0; i < cells.n; i++) {
    const p = cells.people[i];
    all += p;
    if (start[i] === start[i + 1]) continue;
    let best = 0;
    for (let k = start[i]; k < start[i + 1]; k++) {
      const left = cut - Math.ceil(seconds[k] / 60);
      if (left >= 0) best = Math.max(best, curves.get(station[k])[left]);
    }
    near += p;
    sum += p * best;
  }
  const at = {};
  for (const p of points) {
    let best = 0;
    links.ids.forEach((id, k) => {
      const s = network.stations.get(id);
      const m = metresBetween(p, s);
      if (m > ACCESS_WALK || !sameSide(p, s)) return;
      const left = cut - Math.ceil(walkSeconds(m) / 60);
      if (left >= 0) best = Math.max(best, curves.get(k)[left]);
    });
    at[p.id] = best;
  }
  return { t, cut, stations, points: at, average: all ? sum / all : 0, covered: all ? near / all : 0, averageCovered: near ? sum / near : 0 };
}
