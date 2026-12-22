// What the panels ask of the bus network (busnet.js): a line's ways, the next buses at a stop or
// around a station, how often one comes. t: simulation time (s).
//
// lineWays(net, line, t) -> [{ way, patterns }]: each way of a line (its number in net.lines), its
//   patterns with the most buses that day first
// shownWay(net, view, t) -> { line, ways, way, p } | null: what the panel of a line shows, and the
//   map: of view { code, busId, way, pattern } the way asked for, or the one of the bus clicked (busId:
//   busFleet.js), or the first; p the variant asked for, or the busiest one today. null: no such line
// busesOn(net, p, t) -> how many buses of a pattern set off that day; departures(net, p, t) -> when
//   (s after that midnight)
// metresOf(net, p) -> its length along the streets
// lineCalls(net, patterns) -> Map(stop -> [[pattern, i]]): where they can be boarded, i which of
//   the pattern's stops that is (not its last)
// nextCalls(net, calls, t, n, within) -> [{ time, dep, day, k, pattern, i }]: the next n buses of
//   those calls, soonest first
// boardAt(net, stops, t, { n, within }) -> [{ line, way, stop, next: [as above] }]: every way of
//   every line boarded at one of the stops, with its next n buses, the soonest first (one with none
//   within `within` s last). A line that calls at several of them: at the first
// callsGap(net, calls, t) -> seconds between those buses around t, or null: fewer than two
// stationsAt(net, stops, stations) -> Map(i -> [station]): the rail stations within RAIL_NEAR m of a
//   way's stops, each at the one nearest to it

import { dayNumber } from './calendar.js';
import { acrossHorn } from './crossings.js';
import { metresBetween, sameSide } from './points.js';

const DAY = 86400;
export const RAIL_NEAR = 300; // m in a straight line

const kindAt = (p, t) => p * 3 + dayNumber(Math.floor(t / DAY));
export const busesOn = (net, p, t) => net.depStart[kindAt(p, t) + 1] - net.depStart[kindAt(p, t)];
export const departures = (net, p, t) => Array.from(net.deps.subarray(net.depStart[kindAt(p, t)], net.depStart[kindAt(p, t) + 1]), (m) => m * 60);

export function metresOf(net, p) {
  let sum = 0;
  let last = null;
  for (const [lng, lat] of net.road(p, 0, net.pStart[p + 1] - net.pStart[p] - 1)) {
    if (last) sum += metresBetween(last, { lat, lng });
    last = { lat, lng };
  }
  return sum;
}

export function lineWays(net, line, t) {
  const { first, end } = net.lines[line];
  const ways = [];
  for (let p = first; p < end; p++) {
    let w = ways.find((x) => x.way === net.pWay[p]);
    if (!w) ways.push((w = { way: net.pWay[p], patterns: [] }));
    w.patterns.push(p);
  }
  for (const w of ways) w.patterns.sort((a, b) => busesOn(net, b, t) - busesOn(net, a, t) || a - b);
  return ways.sort((a, b) => a.way - b.way);
}

export function shownWay(net, { code, busId, way, pattern }, t) {
  const line = net?.lineOf(code);
  if (line === undefined) return null;
  const mine = /^bus-(\d+)-/.exec(busId ?? '');
  const asked = pattern ?? (way === undefined && mine ? Number(mine[1]) : null);
  const ways = lineWays(net, line, t);
  const on = ways.find((w) => (asked !== null ? w.patterns.includes(asked) : w.way === way)) ?? ways[0];
  return { line, ways, way: on, p: on.patterns.includes(asked) ? asked : on.patterns[0] };
}

export function lineCalls(net, patterns) {
  const out = new Map();
  for (const p of patterns) {
    for (let s = net.pStart[p]; s < net.pStart[p + 1] - 1; s++) {
      const stop = net.seqStop[s];
      if (!out.has(stop)) out.set(stop, []);
      out.get(stop).push([p, s - net.pStart[p]]);
    }
  }
  return out;
}

export function nextCalls(net, calls, t, n, within = 2 * DAY) {
  net.prepare(t);
  const all = [];
  for (const [pattern, i] of calls) for (const x of net.laterAt(pattern, i, t, n, t + within)) all.push({ ...x, pattern, i });
  return all.sort((a, b) => a.time - b.time).slice(0, n);
}

export function boardAt(net, stops, t, { n = 2, within = 3 * 3600 } = {}) {
  const ways = new Map(); // "line|way" -> { line, way, stop, calls }
  for (const stop of stops) {
    for (let k = net.atStart[stop]; k < net.atStart[stop + 1]; k++) {
      const p = net.atPattern[k];
      const i = net.atPos[k];
      if (net.pStart[p] + i === net.pStart[p + 1] - 1) continue;
      const key = `${net.pLine[p]}|${net.pWay[p]}`;
      if (!ways.has(key)) ways.set(key, { line: net.pLine[p], way: net.pWay[p], stop, calls: [] });
      const w = ways.get(key);
      if (w.stop === stop) w.calls.push([p, i]);
    }
  }
  return [...ways.values()]
    .map(({ calls, ...w }) => ({ ...w, calls, next: nextCalls(net, calls, t, n, within) }))
    .sort((a, b) => (a.next[0]?.time ?? Infinity) - (b.next[0]?.time ?? Infinity) || net.lines[a.line].code.localeCompare(net.lines[b.line].code, 'tr', { numeric: true }));
}

export function callsGap(net, calls, t) {
  const times = nextCalls(net, calls, t - 1800, 60, 3600).map((x) => x.time);
  return times.length > 1 ? (times.at(-1) - times[0]) / (times.length - 1) : null;
}

export function stationsAt(net, stops, stations) {
  const best = new Map(); // station -> [i, metres]
  stops.forEach((stop, i) => {
    const here = { lat: net.lat[stop], lng: net.lng[stop] };
    for (const s of stations.values()) {
      if (Math.abs(s.lat - here.lat) > 0.003) continue;
      const m = metresBetween(here, s);
      if (m <= RAIL_NEAR && !(best.get(s)?.[1] <= m) && sameSide(here, s) && !acrossHorn(here, s)) best.set(s, [i, m]);
    }
  });
  const out = new Map();
  for (const [s, [i]] of [...best].sort((a, b) => a[1][1] - b[1][1])) {
    if (!out.has(i)) out.set(i, []);
    out.get(i).push(s);
  }
  return out;
}
