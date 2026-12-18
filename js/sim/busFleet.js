// İETT buses on the map: every bus of a link (network.buses, data/buses.json) between its
// departure from the link's first rail station (İETT's GTFS timetable, buses.js) and its
// arrival at the last, placed by the timetabled seconds along its bus stops (link.path) and
// drawn on its street route (link.road: its variant's route shape, and link.roadAt: where each
// stop is along it, tools/build_buses.py; without roadAt, each stop goes to the nearest place
// on the road after the stop before's).
// On the real map only buses whose way is known are drawn: a link without a road, or whose
// stops don't lie along it, is left out rather than cut straight across the blocks between
// its stops. On the schematic map they go from station to station in a straight line.
//
// busesAt(network, t, project, box, keep) -> [{ id, bus: true, link, line, x, y, angle, state,
//   at, next, nextIn, dep, arrive }] in map units, shaped like the trains of simulation.js so
//   trainRenderer.js can draw them (at / next: the rail stations it is between, nextIn: seconds
//   to the next, dep: when it left the link's first station, arrive: when it gets to its last);
//   project(lng, lat) -> [x, y] (null: the schematic map, straight between stations); box: only
//   links whose street passes through { x0, y0, x1, y1 } (map units; null: all); keep(link):
//   only the links it is true for (one line's, the bus panel). A bus's id is the same whichever
//   of these are given.

import { busDepartures, busPace, busPaceMax } from './buses.js';

const DAY = 86400;
const dayType = (d) => {
  const wd = ((d % 7) + 7) % 7;
  return wd < 5 ? 0 : wd === 5 ? 1 : 2;
};
// One look for every İETT bus (trainRenderer.js LOOKS.cityBus).
export const IETT = { code: 'İETT', type: 'cityBus', color: '#1E6FD9', name: 'İETT' };

// link -> { x, y, s: Float64Arrays } (map units, seconds from the first station), per projection.
const paths = new WeakMap();
function pathOf(link, project) {
  if (!link.path) return null;
  let p = paths.get(link);
  if (!p || p.project !== project) {
    const n = link.path.length;
    p = { project, x: new Float64Array(n), y: new Float64Array(n), s: new Float64Array(n), x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    let lng = 0;
    let lat = 0;
    let sec = 0;
    link.path.forEach(([a, b, c], i) => {
      lng += a;
      lat += b;
      sec += c;
      [p.x[i], p.y[i]] = project(lng / 1e5, lat / 1e5);
      p.s[i] = sec;
      p.x0 = Math.min(p.x0, p.x[i]);
      p.y0 = Math.min(p.y0, p.y[i]);
      p.x1 = Math.max(p.x1, p.x[i]);
      p.y1 = Math.max(p.y1, p.y[i]);
    });
    paths.set(link, p);
  }
  return p;
}

// ---- A link on its street route ----
// Its road with each of its bus stops' distance along it (metres): { x, y, m (Float64Arrays:
// map units, metres from the start), at (per bus stop) }, or null when the stops don't follow
// it (one further than STOP_OFF from it, or going back).
const STOP_OFF = 90; // m (a stop may stand back from the road the shape follows, across a square)
const BACK_OFF = 40; // m a stop may fall short of the one before (stops across the road)
const M_LNG = 111320 * Math.cos((41 * Math.PI) / 180); // metres per degree, Istanbul
const M_LAT = 110570;
const routes = new WeakMap(); // link -> { project, route }
function routeOf(link, project) {
  const cached = routes.get(link);
  if (cached && cached.project === project) return cached.route;
  const route = buildRoute(link, project);
  routes.set(link, { project, route });
  return route;
}
function buildRoute(link, project) {
  if (!link.road || link.road.length < 2 || !link.path) return null;
  const coords = [];
  let rx = 0;
  let ry = 0;
  for (const [a, b] of link.road) {
    rx += a;
    ry += b;
    coords.push([rx / 1e5, ry / 1e5]);
  }
  // The bus stops, in degrees.
  const stops = [];
  let lng = 0;
  let lat = 0;
  for (const [a, b] of link.path) {
    lng += a;
    lat += b;
    stops.push([lng / 1e5, lat / 1e5]);
  }
  // (the road runs the link's way: its stops must follow it in order)
  for (const pts of [coords]) {
    const n = pts.length;
    const m = new Float64Array(n);
    for (let i = 1; i < n; i++) m[i] = m[i - 1] + Math.hypot((pts[i][0] - pts[i - 1][0]) * M_LNG, (pts[i][1] - pts[i - 1][1]) * M_LAT);
    const placed = () => {
      const x = new Float64Array(n);
      const y = new Float64Array(n);
      pts.forEach(([a, b], i) => ([x[i], y[i]] = project(a, b)));
      return { x, y };
    };
    // Where the stops are along it, found when buses.json was built (link.roadAt).
    if (link.roadAt?.length === stops.length) {
      let a = 0;
      const at = link.roadAt.map((d) => (a += d));
      return { ...placed(), m, at };
    }
    const at = [];
    let ok = true;
    let from = 0; // search on from the segment of the stop before (a route may pass a place twice)
    for (const [sx, sy] of stops) {
      let best = Infinity;
      let bestM = 0;
      let bestI = from;
      for (let i = from; i < n - 1; i++) {
        const ax = (pts[i][0] - sx) * M_LNG;
        const ay = (pts[i][1] - sy) * M_LAT;
        const bx = (pts[i + 1][0] - sx) * M_LNG;
        const by = (pts[i + 1][1] - sy) * M_LAT;
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const f = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
        const d = Math.hypot(ax + dx * f, ay + dy * f);
        if (d < best - 1e-6) {
          best = d;
          bestM = m[i] + f * (m[i + 1] - m[i]);
          bestI = i;
        }
      }
      if (best > STOP_OFF || (at.length && bestM < at.at(-1) - BACK_OFF)) {
        ok = false;
        break;
      }
      at.push(Math.max(bestM, at.at(-1) ?? 0));
      from = Math.max(0, bestI - 1);
    }
    if (!ok) continue;
    return { ...placed(), m, at };
  }
  return null;
}
// The point `metres` along a route, and the heading there: [x, y, angle].
function pointAlong(r, metres) {
  let lo = 0;
  let hi = r.m.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (r.m[mid] <= metres) lo = mid;
    else hi = mid - 1;
  }
  const span = r.m[lo + 1] - r.m[lo];
  const f = span > 0 ? Math.min(1, Math.max(0, (metres - r.m[lo]) / span)) : 0;
  const dx = r.x[lo + 1] - r.x[lo];
  const dy = r.y[lo + 1] - r.y[lo];
  return [r.x[lo] + dx * f, r.y[lo] + dy * f, (Math.atan2(dy, dx) * 180) / Math.PI];
}

// A bus leg's way on the street (planner.js: link, from and to among link.stops): [x, y] points
// in map units from the bus stop at its first station to the one at its last, along its road;
// null when the road isn't known (or the stops don't follow it). project(lng, lat) -> [x, y].
// The bus stops of its path at its stations fromId and toId: [qi, qj], or null.
function legStops(link, path, fromId, toId) {
  const i = link.stops.findIndex(([id]) => id === fromId);
  const j = link.stops.findIndex(([id], k) => k > i && id === toId);
  if (i < 0 || j < 0) return null;
  // Each station's bus stop: the one its seconds are (path and stops count from the same one).
  const stopOf = (sec, from) => {
    let best = from;
    for (let q = from; q < path.s.length; q++) {
      if (Math.abs(path.s[q] - sec) < Math.abs(path.s[best] - sec)) best = q;
      if (path.s[q] > sec) break;
    }
    return best;
  };
  const qi = stopOf(link.stops[i][1], 0);
  return [qi, stopOf(link.stops[j][1], qi)];
}

// Its bus stops from the one at station fromId to the one at toId, on its street: [x, y] each
// (map units), or null when the road isn't known.
export function busLegStops(link, fromId, toId, project) {
  const route = routeOf(link, project);
  const path = route && pathOf(link, project);
  const q = path && legStops(link, path, fromId, toId);
  if (!q) return null;
  const out = [];
  for (let k = q[0]; k <= q[1]; k++) out.push(pointAlong(route, route.at[k]).slice(0, 2));
  return out;
}

export function busLegRoad(link, fromId, toId, project) {
  const route = routeOf(link, project);
  const path = route && pathOf(link, project);
  const q = path && legStops(link, path, fromId, toId);
  if (!q) return null;
  const [qi, qj] = q;
  const m0 = route.at[qi];
  const m1 = route.at[qj];
  if (!(m1 > m0)) return null;
  const [x0, y0] = pointAlong(route, m0);
  const pts = [[x0, y0]];
  for (let k = 0; k < route.m.length; k++) if (route.m[k] > m0 && route.m[k] < m1) pts.push([route.x[k], route.y[k]]);
  const [x1, y1] = pointAlong(route, m1);
  pts.push([x1, y1]);
  return pts;
}

export function busesAt(network, t, project = null, box = null, keep = null) {
  const out = [];
  for (const [n, link] of network.buses.entries()) {
    if (keep && !keep(link)) continue;
    // On the real map, only the buses whose streets are known.
    const route = project ? routeOf(link, project) : null;
    if (project && !route) continue;
    if (box && project) {
      const p = pathOf(link, project);
      if (p && (p.x1 < box.x0 || p.x0 > box.x1 || p.y1 < box.y0 || p.y0 > box.y1)) continue; // off the screen
    }
    const stops = link.stops;
    const length = stops[stops.length - 1][1] * busPaceMax(link); // (the slowest it goes)
    if (!(length > 0)) continue;
    const d0 = Math.floor(t / DAY);
    for (let d = d0 - 1; d <= d0; d++) {
      const deps = busDepartures(link, dayType(d));
      if (!deps) break;
      const base = d * DAY;
      // Buses on the way: left the first station in [t − length, t].
      let lo = 0;
      let hi = deps.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (base + deps[mid] < t - length) lo = mid + 1;
        else hi = mid;
      }
      for (let k = lo; k < deps.length && base + deps[k] <= t; k++) {
        // Where it would be at a weekday noon (traffic stretches the way: busPace).
        const pace = busPace(link, base + deps[k]);
        const e = (t - base - deps[k]) / pace;
        if (e > stops[stops.length - 1][1]) continue; // there already
        // The last station at or before e (binary search; at most the one before the last).
        let j = 0;
        for (let lo2 = 0, hi2 = stops.length - 2; lo2 <= hi2; ) {
          const mid = (lo2 + hi2) >> 1;
          if (stops[mid][1] <= e) {
            j = mid;
            lo2 = mid + 1;
          } else hi2 = mid - 1;
        }
        const a = network.stations.get(stops[j][0]);
        const b = network.stations.get(stops[j + 1][0]);
        const timing = { nextIn: (stops[j + 1][1] - e) * pace, dep: base + deps[k], arrive: base + deps[k] + stops[stops.length - 1][1] * pace };
        let x0 = a.x;
        let y0 = a.y;
        let x1 = b.x;
        let y1 = b.y;
        let f;
        const path = project ? pathOf(link, project) : null;
        if (path && route) {
          // Between the bus stops it is passing (the last one at or before e), on the street.
          let i = 0;
          for (let lo2 = 0, hi2 = path.s.length - 2; lo2 <= hi2; ) {
            const mid = (lo2 + hi2) >> 1;
            if (path.s[mid] <= e) {
              i = mid;
              lo2 = mid + 1;
            } else hi2 = mid - 1;
          }
          const span = path.s[i + 1] - path.s[i];
          const g = span > 0 ? Math.min(1, Math.max(0, (e - path.s[i]) / span)) : 1;
          const [x, y, angle] = pointAlong(route, route.at[i] + (route.at[i + 1] - route.at[i]) * g);
          out.push({ id: `bus-${n}-${d}-${k}`, bus: true, link, line: IETT, x, y, angle, state: 'moving', at: a, next: b, ...timing });
          continue;
        }
        if (path) {
          // Between the bus stops it is passing (the last one at or before e).
          let i = 0;
          for (let lo2 = 0, hi2 = path.s.length - 2; lo2 <= hi2; ) {
            const mid = (lo2 + hi2) >> 1;
            if (path.s[mid] <= e) {
              i = mid;
              lo2 = mid + 1;
            } else hi2 = mid - 1;
          }
          [x0, y0, x1, y1] = [path.x[i], path.y[i], path.x[i + 1], path.y[i + 1]];
          const span = path.s[i + 1] - path.s[i];
          f = span > 0 ? Math.min(1, Math.max(0, (e - path.s[i]) / span)) : 1;
        } else {
          const span = stops[j + 1][1] - stops[j][1];
          f = span > 0 ? Math.min(1, Math.max(0, (e - stops[j][1]) / span)) : 1;
        }
        out.push({
          id: `bus-${n}-${d}-${k}`,
          bus: true,
          link,
          line: IETT,
          x: x0 + (x1 - x0) * f,
          y: y0 + (y1 - y0) * f,
          angle: (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI,
          state: 'moving',
          at: a,
          next: b,
          ...timing,
        });
      }
    }
  }
  return out;
}
