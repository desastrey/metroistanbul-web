// İETT's buses on the map: every bus between its first stop and its last, by the timetable
// (busnet.js: each trip of each line, in the traffic of the hour it sets off), on the streets its
// route takes. A real map's only: the schematic one has no place for them.
//
// busesAt(net, t, project, { box, code }) -> [{ id, bus: true, code, line, pattern, dep, x, y,
//   angle, state, i (which of its pattern's stops it comes to next), nextIn (s) }] in map units,
//   shaped like the trains of simulation.js so trainRenderer.js can draw them. project(lng, lat) ->
//   [x, y]; box: only those in { x0, y0, x1, y1 } (map units); code: one line's.
//   A bus stands a few seconds at each stop (state: 'dwelling'), then goes on at an even speed.
// busById(net, id, t, project) -> the same for one, or null: not on its way at t
// busPlace(net, pattern, dep, t, project) -> { x, y, angle, i, nextIn, state }: one that left its
//   first stop at dep (before that, or once it is there: at that end)
// busRoad(net, pattern, i, j, project) -> [[x, y]]: its streets from its stop i to its stop j
// linkRoad(net, link, a, b, project) -> the same for a bus between two rail stations ({ lat, lng };
//   link: network.buses, buses.js), from the stop nearest to a to the one nearest to b, or null

import { metresBetween } from './points.js';

const STAND = 14; // s at a stop, at most a third of the time to the next one
// One look for every İETT bus (trainRenderer.js LOOKS.cityBus).
export const IETT = { code: 'İETT', type: 'cityBus', color: '#1E6FD9', name: 'İETT' };

// The hops' streets in map units, each point with how far along its hop it is, and the box each
// pattern stays in (x0, y0, x1, y1).
let made = null;
function streetsOf(net, project) {
  if (made?.net === net && made.project === project) return made;
  const { hops, ptStart, ptLng, ptLat, hopFrom, hopTo, lat, lng, patterns, pStart, seqHop } = net;
  const start = new Uint32Array(hops + 1);
  // (A hop whose street isn't known goes straight.)
  for (let h = 0; h < hops; h++) start[h + 1] = start[h] + Math.max(2, ptStart[h + 1] - ptStart[h]);
  const x = new Float64Array(start[hops]);
  const y = new Float64Array(start[hops]);
  const far = new Float64Array(start[hops]);
  for (let h = 0; h < hops; h++) {
    const n = ptStart[h + 1] - ptStart[h];
    for (let k = 0; k < Math.max(2, n); k++) {
      const o = start[h] + k;
      const end = k ? hopTo[h] : hopFrom[h];
      const at = n < 2 ? project(lng[end], lat[end]) : project(ptLng[ptStart[h] + k] / 1e5, ptLat[ptStart[h] + k] / 1e5);
      x[o] = at[0];
      y[o] = at[1];
      if (k) {
        const dx = x[o] - x[o - 1];
        const dy = y[o] - y[o - 1];
        far[o] = far[o - 1] + Math.sqrt(dx * dx + dy * dy);
      }
    }
  }
  const hopBox = new Float64Array(hops * 4);
  for (let h = 0; h < hops; h++) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let o = start[h]; o < start[h + 1]; o++) grow(b, 0, x[o], y[o], x[o], y[o]);
    hopBox.set(b, h * 4);
  }
  const box = new Float64Array(patterns * 4);
  for (let p = 0; p < patterns; p++) {
    box.set([Infinity, Infinity, -Infinity, -Infinity], p * 4);
    for (let s = pStart[p]; s < pStart[p + 1] - 1; s++) grow(box, p * 4, ...hopBox.subarray(seqHop[s] * 4, seqHop[s] * 4 + 4));
  }
  made = { net, project, start, x, y, far, box };
  return made;
}
function grow(b, o, x0, y0, x1, y1) {
  if (x0 < b[o]) b[o] = x0;
  if (y0 < b[o + 1]) b[o + 1] = y0;
  if (x1 > b[o + 2]) b[o + 2] = x1;
  if (y1 > b[o + 3]) b[o + 3] = y1;
}

const at = { x: 0, y: 0, angle: 0, i: 0, nextIn: 0, state: 'moving' };
function place(net, g, p, dep, t) {
  const { pStart, seqHop, offset } = net;
  const s0 = pStart[p];
  // The last stop it was at by t (the one before its last, at most).
  let lo = 0;
  let hi = pStart[p + 1] - s0 - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (dep + offset(s0 + mid, dep) <= t) lo = mid;
    else hi = mid - 1;
  }
  const t0 = dep + offset(s0 + lo, dep);
  const t1 = dep + offset(s0 + lo + 1, dep);
  const stand = lo ? Math.min(STAND, (t1 - t0) / 3) : 0;
  const h = seqHop[s0 + lo];
  const end = g.start[h + 1] - 1;
  const f = t1 > t0 + stand ? Math.min(1, Math.max(0, (t - t0 - stand) / (t1 - t0 - stand))) : 1;
  const far = g.far[end] * f;
  let o = g.start[h] + 1;
  while (o < end && g.far[o] < far) o++;
  // (Two points in one place have no heading: the next piece's.)
  let a = o;
  while (a < end && g.far[a] === g.far[a - 1]) a++;
  const dx = g.x[a] - g.x[a - 1];
  const dy = g.y[a] - g.y[a - 1];
  const long = g.far[o] - g.far[o - 1];
  const k = long > 0 ? (far - g.far[o - 1]) / long : 0;
  at.x = g.x[o - 1] + (g.x[o] - g.x[o - 1]) * k;
  at.y = g.y[o - 1] + (g.y[o] - g.y[o - 1]) * k;
  at.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  at.i = lo + 1;
  at.nextIn = Math.max(0, t1 - t);
  at.state = t < t0 + stand ? 'dwelling' : 'moving';
  return at;
}
const vehicle = (net, p, dep, id) => ({ id, bus: true, code: net.lines[net.pLine[p]].code, line: IETT, pattern: p, dep, ...at });

export function busesAt(net, t, project, { box = null, code = null } = {}) {
  const out = [];
  if (!net) return out;
  const only = code === null ? null : net.lines[net.lineOf(code)];
  if (code !== null && !only) return out;
  const g = streetsOf(net, project);
  net.prepare(t);
  for (let p = only?.first ?? 0; p < (only?.end ?? net.patterns); p++) {
    if (box && (g.box[p * 4] > box.x1 || g.box[p * 4 + 1] > box.y1 || g.box[p * 4 + 2] < box.x0 || g.box[p * 4 + 3] < box.y0)) continue;
    net.eachOnWay(p, t, (dep, day, k) => {
      place(net, g, p, dep, t);
      if (box && (at.x < box.x0 || at.x > box.x1 || at.y < box.y0 || at.y > box.y1)) return;
      out.push(vehicle(net, p, dep, `bus-${p}-${day}-${k}`));
    });
  }
  return out;
}

export function busById(net, id, t, project) {
  const m = /^bus-(\d+)-(-?\d+)-(\d+)$/.exec(id ?? '');
  const p = Number(m?.[1]);
  if (!net || !m || p >= net.patterns) return null;
  net.prepare(t);
  let found = null;
  net.eachOnWay(p, t, (dep, day, k) => {
    if (day !== Number(m[2]) || k !== Number(m[3])) return;
    place(net, streetsOf(net, project), p, dep, t);
    found = vehicle(net, p, dep, id);
  });
  return found;
}

export function busPlace(net, p, dep, t, project) {
  net.prepare(t);
  return { ...place(net, streetsOf(net, project), p, dep, t) };
}

export function busRoad(net, p, i, j, project) {
  const g = streetsOf(net, project);
  const out = [];
  for (let s = net.pStart[p] + i; s < net.pStart[p] + j; s++) {
    const h = net.seqHop[s];
    for (let o = g.start[h]; o < g.start[h + 1]; o++) {
      const last = out.at(-1);
      if (!last || last[0] !== g.x[o] || last[1] !== g.y[o]) out.push([g.x[o], g.y[o]]);
    }
  }
  return out;
}

const LINK_NEAR = 650; // m: from a station to its stop (at the airports' terminals the furthest)
export function linkRoad(net, link, a, b, project) {
  const line = net.lines[net.lineOf(link.code)];
  for (let p = line?.first ?? 0; p < (line?.end ?? 0); p++) {
    if (net.pWay[p] !== (link.dir === 'G' ? 0 : 1)) continue;
    let best = null;
    let from = null; // the nearest so far
    for (let s = net.pStart[p]; s < net.pStart[p + 1]; s++) {
      const here = { lat: net.lat[net.seqStop[s]], lng: net.lng[net.seqStop[s]] };
      const da = metresBetween(a, here);
      const db = metresBetween(b, here);
      if (from && db <= LINK_NEAR && !(best?.metres <= from.metres + db)) best = { i: from.i, j: s - net.pStart[p], metres: from.metres + db };
      if (da <= LINK_NEAR && !(from?.metres <= da)) from = { i: s - net.pStart[p], metres: da };
    }
    if (best) return busRoad(net, p, best.i, best.j, project);
  }
  return null;
}
