// The search behind the route planner (planner.js): from a place at a time, the best way to
// another or to everywhere, by train and boat (scheduler.js, delays included), by any İETT bus
// from stop to stop (busnet.js) and on foot between them.
//
// It goes in rounds (RAPTOR): the first finds every place one ride away, the next every place one
// ride from those, and so on until nothing gets better. A round runs down each line that calls
// at a place just reached, once, from the first such stop on, getting on the next vehicle where
// that is worth it. Then the walks from where people got off: to stations (walkingTransfers in
// lines.json) and between bus stops and stations nearby.
//
// Ways are compared by arrival plus transferWeight a change, plus their penalties: BUS.late for
// each bus, crowding. At each place both the best by that and the earliest there go on, so a
// quicker way with one change more isn't lost where it makes a connection the other misses.
//
// Before the bus network is loaded, buses go between rail stations only (network.buses,
// buses.js); a closure's replacement buses always do.
//
// createSearch(network, services, options) -> {
//   run(start, t, options) -> way (or null), the best way to the end asked for:
//     start: a station's id, or [{ id | stop, seconds, bike }]: what is reached on foot or by
//       bicycle from a point (stop: a bus stop's number)
//     to: a station's id; or egress: the same as start, from there to a point, and goal: where
//       that is ({ lat, lng })
//     bound: no way as late as this counted time is worth finding
//     crowd(svc, i), avoid(stationId, lineCode): planner.js; crowd Infinity: no train runs there
//     inside: start is a station one is in already, on its platforms (no lift down to the first train)
//   way: { time, key, steps: [{ kind: 'walk' | 'bike' | 'ride' | 'link' | 'bus', from, to (station
//     ids, busStopId()s, or null: the point), start, end, lift (s of it in lifts, or before the
//     train), … }], lift (s in lifts after the last one, to the street) }
//   all(start, t, { maxSeconds, avoid }) -> { ids: the stations', seconds, net, stops: seconds }: from
//     t to each station and each bus stop (Infinity: not within maxSeconds) by the best way
// }
// options.lifts(stationId, line) -> seconds by lift between that line's platform there and the street
//   (config.js liftSeconds): counted on the way in and out, and half of each at a change (null: none).
// busStopId(stop) -> 'stop:123', stopOfId(id) -> 123 or null: a bus stop as the end of a leg.

import { changeSeconds } from '../data/loader.js';
import { busAt, busBoard } from './buses.js';
import { busNet } from './busnet.js';
import { BUS } from './config.js';
import { acrossHorn } from './crossings.js';
import { sameSide, WALK_M_PER_MIN } from './points.js';
import { nextTripAt, realTime } from './scheduler.js';

export const busStopId = (stop) => `stop:${stop}`;
export const stopOfId = (id) => (typeof id === 'string' && id.startsWith('stop:') ? Number(id.slice(5)) : null);

const HORIZON = 36 * 3600; // s: never look further ahead than this
const ROUNDS = 14; // vehicles in a journey, at most
const STOP_WALK = 250; // m in a straight line, from one bus stop to another
const STATION_WALK = 600; // … and from a station to a bus stop (the airports' stands are 550 m away)
const PER_METRE = 60 / WALK_M_PER_MIN; // s
const EPS = 1e-6;
// No way is found through a place too far from the goal to get there by the best time known: the
// rest of the way takes at least its straight line at QUICKEST (the M11 between two stations
// does 22 m/s) less SLACK (a bus at night does more, from one stop to the next).
const QUICKEST = 25; // m/s
const SLACK = 60; // s
// How a place was reached.
const [ORIGIN, RAIL, LINK, BUSES, WALK, BIKE] = [0, 1, 2, 3, 4, 5];

// ---- Walks between bus stops, and between them and the stations ----
const packed = (n, each) => {
  const start = new Uint32Array(n + 1);
  const to = [];
  const seconds = [];
  for (let i = 0; i < n; i++) {
    each(i, (j, s) => {
      to.push(j);
      seconds.push(s);
    });
    start[i + 1] = to.length;
  }
  return { start, to: Int32Array.from(to), seconds: Float32Array.from(seconds) };
};
const placeOf = (net, i) => ({ lat: net.lat[i], lng: net.lng[i] });
const stopWalks = new WeakMap(); // net -> walks from stop to stop
function walksOf(net) {
  let w = stopWalks.get(net);
  if (!w) {
    w = packed(net.stops, (i, add) => {
      const here = placeOf(net, i);
      net.eachNear(here.lat, here.lng, STOP_WALK, (j, m) => {
        if (j !== i && !acrossHorn(here, placeOf(net, j))) add(j, m * PER_METRE);
      });
    });
    stopWalks.set(net, w);
  }
  return w;
}
const stationWalks = new WeakMap(); // stations -> { net, down, up }: from station to stop, and back
function stationWalksOf(net, stations) {
  let w = stationWalks.get(stations);
  if (w?.net !== net) {
    const list = [...stations.values()];
    const back = Array.from({ length: net.stops }, () => null);
    const down = packed(list.length, (k, add) => {
      const s = list[k];
      net.eachNear(s.lat, s.lng, STATION_WALK, (i, m) => {
        const p = placeOf(net, i);
        if (!sameSide(s, p) || acrossHorn(s, p)) return;
        const seconds = BUS.access / 2 + m * PER_METRE;
        add(i, seconds);
        (back[i] ??= []).push([k, seconds]);
      });
    });
    const up = packed(net.stops, (i, add) => back[i]?.forEach(([k, seconds]) => add(k, seconds)));
    w = { net, down, up };
    stationWalks.set(stations, w);
  }
  return w;
}

export function createSearch(network, services, { changeTime, transferWeight, sameLineChange, buses = true, lifts = null } = {}) {
  const { stations } = network;
  const ids = [...stations.keys()];
  const list = [...stations.values()];
  const S = ids.length;
  const nodeOf = new Map(ids.map((id, k) => [id, k]));
  const xy = (lat, lng) => [lng * 111320 * Math.cos((41.03 * Math.PI) / 180), lat * 110574]; // m
  const rail = services.map((svc) => Int32Array.from(svc.profile.stops, (s) => nodeOf.get(s.station.id)));
  const liftAt = lifts && services.map((svc) => Float32Array.from(svc.profile.stops, (s) => lifts(s.station.id, svc.line)));
  // Walks from station to station (walkingTransfers), one after another too.
  const between = (() => {
    const next = ids.map(() => []);
    for (const { between: [a, b], seconds } of network.walks ?? []) {
      next[nodeOf.get(a)].push([nodeOf.get(b), seconds]);
      next[nodeOf.get(b)].push([nodeOf.get(a), seconds]);
    }
    return packed(S, (i, add) => {
      const best = new Map([[i, 0]]);
      const queue = [i];
      while (queue.length) {
        const a = queue.shift();
        for (const [b, s] of next[a]) {
          if (best.has(b) && best.get(b) <= best.get(a) + s) continue;
          best.set(b, best.get(a) + s);
          queue.push(b);
        }
      }
      for (const [b, s] of best) if (b !== i) add(b, s);
    });
  })();

  // What calls at each station, as [route, stop]: services, then the links between stations (all
  // of them until the bus network is there, then a closure's own buses only).
  let made = null;
  function routesFor(net) {
    if (made && made.net === net) return made;
    const links = buses ? (network.buses ?? []).filter((l) => !net || l.replacement) : [];
    const linkNodes = links.map((l) => Int32Array.from(l.stops, ([id]) => nodeOf.get(id)));
    const calls = ids.map(() => []);
    rail.forEach((nodes, r) => nodes.forEach((n, i) => i < nodes.length - 1 && calls[n].push([r, i])));
    linkNodes.forEach((nodes, q) => nodes.forEach((n, i) => i < nodes.length - 1 && calls[n].push([rail.length + q, i])));
    const N = S + (net?.stops ?? 0);
    made = {
      net, links, linkNodes, N,
      calls: packed(S, (i, add) => calls[i].forEach(([r, k]) => add(r, k))), // (seconds: which stop)
      walks: net && walksOf(net),
      doors: net && stationWalksOf(net, stations),
      routes: rail.length + links.length,
    };
    const numbers = (n, fill = -1) => new Int32Array(n).fill(fill);
    work = {
      ride: [numbers(N), numbers(N)], walk: [numbers(N), numbers(N)], marks: [numbers(N), numbers(N)],
      bestKey: new Float64Array(N), bestTime: new Float64Array(N), best: numbers(N),
      out: new Float64Array(N).fill(Infinity), outBike: new Uint8Array(N),
      at: Float64Array.from({ length: 2 * N }, (_, k) => {
        const n = k >> 1;
        return (n < S ? xy(list[n].lat, list[n].lng) : xy(net.lat[n - S], net.lng[n - S]))[k & 1];
      }),
      rest: new Float64Array(N), // (at least so long still to go: 0 without a goal)
      first: numbers(made.routes), routes: numbers(made.routes),
      firstBus: numbers(net?.patterns ?? 0), buses: numbers(net?.patterns ?? 0),
    };
    return made;
  }

  // ---- What a search finds: labels (a way to a place) and the boardings on them ----
  let work = null;
  let room = 0;
  let L = null;
  let labels = 0;
  let trips = []; // (a train's trip: scheduler.js nextTripAt; a link's bus)
  let busRoom = 0;
  let B = null; // (a bus's: when it left, its day and number that day)
  let boardings = 0;
  function growLabels() {
    const n = Math.max(1 << 14, room * 2);
    const old = L;
    L = {
      time: new Float64Array(n), key: new Float64Array(n), pen: new Float64Array(n), node: new Int32Array(n), prev: new Int32Array(n), route: new Int32Array(n),
      trip: new Int32Array(n), i: new Int16Array(n), j: new Int16Array(n), rides: new Uint8Array(n), kind: new Uint8Array(n),
    };
    if (old) for (const k of Object.keys(L)) L[k].set(old[k]);
    room = n;
  }
  function growBoardings() {
    const n = Math.max(1 << 13, busRoom * 2);
    const old = B;
    B = { dep: new Float64Array(n), day: new Int32Array(n), k: new Int32Array(n) };
    if (old) for (const k of Object.keys(B)) B[k].set(old[k]);
    busRoom = n;
  }
  growLabels();
  growBoardings();
  function label(node, time, key, pen, rides, kind, prev, route, i, j, trip) {
    if (labels === room) growLabels();
    const l = labels++;
    L.time[l] = time;
    L.key[l] = key;
    L.pen[l] = pen;
    L.node[l] = node;
    L.prev[l] = prev;
    L.route[l] = route;
    L.trip[l] = trip;
    L.i[l] = i;
    L.j[l] = j;
    L.rides[l] = rides;
    L.kind[l] = kind;
    return l;
  }

  function explore(start, t0, { to = null, egress = null, goal = null, maxSeconds = HORIZON, bound = Infinity, crowd = null, avoid = null, inside = false } = {}) {
    const net = buses ? busNet() : null;
    const { links, linkNodes, N, calls, walks, doors } = routesFor(net);
    const { bestKey, bestTime, best, out, outBike, at, rest, first, routes, firstBus, buses: patterns } = work;
    net?.prepare(t0);
    const until = t0 + maxSeconds;
    const dest = to === null ? -1 : nodeOf.get(to);
    bestKey.fill(Infinity);
    bestTime.fill(Infinity);
    best.fill(-1);
    const target = to === null ? goal : list[dest];
    if (target) {
      const [x, y] = xy(target.lat, target.lng);
      for (let n = 0; n < N; n++) {
        const dx = at[2 * n] - x;
        const dy = at[2 * n + 1] - y;
        rest[n] = Math.max(0, Math.sqrt(dx * dx + dy * dy) / QUICKEST - SLACK);
      }
    } else rest.fill(0);
    labels = 0;
    boardings = 0;
    trips = [];
    let endKey = bound;
    let end = -1; // the label at the end, or the last before the way out to it (egress)
    // Reached in the round before (0) and in this one (1), by a ride and on foot.
    let [ride0, ride1] = work.ride;
    let [walk0, walk1] = work.walk;
    let [marks0, marks1] = work.marks;
    let n0 = 0;
    let n1 = 0;
    const egressNodes = [];
    for (const x of egress ?? []) {
      const n = x.stop === undefined ? nodeOf.get(x.id) : S + x.stop;
      if (x.seconds >= out[n]) continue;
      out[n] = x.seconds;
      outBike[n] = x.bike ? 1 : 0;
      egressNodes.push(n);
    }

    function keep(node, time, key, l, slot, other) {
      if (key < bestKey[node]) {
        bestKey[node] = key;
        best[node] = l;
      }
      if (time < bestTime[node]) bestTime[node] = time;
      if (slot[node] < 0 && other[node] < 0) marks1[n1++] = node;
      slot[node] = l;
      if (node === dest) {
        endKey = key;
        end = l;
      }
    }
    // By lift from where a label ends up to the street (off a train), and the soonest in the street at
    // each station (for all).
    const upFrom = (l) => (liftAt && L.kind[l] === RAIL ? liftAt[L.route[l]][L.j[l]] : 0);
    const street = liftAt && { key: new Float64Array(S).fill(Infinity), time: new Float64Array(S).fill(Infinity) };
    const inStreet = (node, time, key) => {
      if (node < S && key < street.key[node]) [street.key[node], street.time[node]] = [key, time];
    };
    const better = (node, time, key) => key + rest[node] < endKey - EPS && (key < bestKey[node] - EPS || time < bestTime[node] - EPS);
    function arrive(node, time, rides, pen, kind, prev, route, i, j, trip) {
      const key = time + (rides > 1 ? transferWeight * (rides - 1) : 0) + pen;
      const up = liftAt && kind === RAIL ? liftAt[route][j] : 0;
      if (liftAt) {
        inStreet(node, time + up, key + up);
        // (the end: whichever line has one out of the station first)
        if (node === dest) {
          if (key + up >= endKey - EPS) return;
          end = label(node, time, key, pen, rides, kind, prev, route, i, j, trip);
          endKey = key + up;
          return;
        }
      }
      if (!better(node, time, key)) return;
      const had = ride1[node];
      if (had >= 0 && L.key[had] <= key) return;
      const l = label(node, time, key, pen, rides, kind, prev, route, i, j, trip);
      keep(node, time, key, l, ride1, walk1);
      if (key + up + out[node] < endKey) {
        endKey = key + up + out[node];
        end = l;
      }
    }
    function stroll(node, prev, seconds, kind = WALK) {
      const time = L.time[prev] + seconds;
      const key = L.key[prev] + seconds;
      if (street) inStreet(node, time, key);
      if (time > until || !better(node, time, key)) return;
      const had = walk1[node];
      if (had >= 0 && L.key[had] <= key) return;
      keep(node, time, key, label(node, time, key, L.pen[prev], L.rides[prev], kind, prev, -1, 0, 0, -1), walk1, ride1);
    }

    // A train or boat from its stop i0 on.
    function runService(r, i0) {
      const svc = services[r];
      const nodes = rail[r];
      const { stops } = svc.profile;
      const { code } = svc.line;
      const n = nodes.length;
      let trip = null;
      let tripAt = -1;
      let prev = -1;
      let boarded = 0;
      let rides = 0;
      let pen = 0; // (its penalties, crowding on the way included)
      let base = 0; // (what is counted on top of its times)
      for (let i = i0; i < n; i++) {
        const node = nodes[i];
        if (trip) {
          const time = trip.start + realTime(trip.shifts, stops[i].arrive);
          const full = crowd ? crowd(svc, i - 1) : 0;
          if (full && full < Infinity) {
            const more = Math.max(0, stops[i].arrive - stops[i - 1].depart) * full;
            pen += more;
            base += more;
          }
          if (time > until || full === Infinity) trip = null;
          else if (!avoid || !avoid(ids[node], code)) arrive(node, time, rides, pen, RAIL, prev, r, boarded, i, tripAt);
        }
        if (i === n - 1) break;
        if ((ride0[node] < 0 && walk0[node] < 0) || avoid?.(ids[node], code)) continue;
        for (let w = 0; w < 2; w++) {
          const l = w ? walk0[node] : ride0[node];
          if (l < 0) continue;
          let ready = L.time[l];
          let more = 1;
          if (L.kind[l] === RAIL) {
            // Going on round a loop line where its trip ends is not a change (you stay on the
            // tram). Where a short-turn train or bus ends and the next one of the line continues it
            // is one, as it is counted in the journey shown, but needs no time to walk. Leaving one
            // that goes on for another of the line is, on the same platform.
            const last = services[L.route[l]];
            const sameLine = last.dirKey === svc.dirKey;
            if (sameLine && L.j[l] === last.profile.stops.length - 1) more = svc.line.loop ? 0 : 1;
            else ready += sameLine ? sameLineChange : changeSeconds(list[node], last.line.code, code, changeTime) + (liftAt ? (upFrom(l) + liftAt[r][i]) / 2 : 0);
          } else if (liftAt && !(inside && L.kind[l] === ORIGIN)) ready += liftAt[r][i];
          const r2 = L.rides[l] + more;
          const base2 = L.pen[l] + (r2 > 1 ? transferWeight * (r2 - 1) : 0);
          const leaves = trip ? trip.start + realTime(trip.shifts, stops[i].depart) : Infinity;
          if (ready >= leaves && base2 >= base - EPS) continue; // (none sooner than the one it is on)
          // Delays known when the search starts count (a breakdown not yet happened doesn't).
          const next = nextTripAt(svc, i, ready, t0);
          if (!next || next.time > until) continue;
          if (trip && next.time + base2 >= leaves + base - EPS) continue;
          trip = next;
          tripAt = trips.push(next) - 1;
          prev = l;
          boarded = i;
          rides = r2;
          pen = L.pen[l];
          base = base2;
        }
      }
    }

    // A bus between stations (network.buses): boarded where a round reached it, each on its own.
    function runLink(q, i0) {
      const link = links[q];
      const nodes = linkNodes[q];
      for (let i = i0; i < nodes.length - 1; i++) {
        for (const l of [ride0[nodes[i]], walk0[nodes[i]]]) {
          if (l < 0) continue;
          const bus = busBoard(link, i, L.time[l] + BUS.access / 2);
          if (!bus || !(bus.time <= until)) continue;
          const trip = trips.push(bus) - 1;
          for (let j = i + 1; j < nodes.length; j++) {
            // (by the hour this bus left the first station: dep)
            const time = bus.time + busAt(link, j, bus.dep) - busAt(link, i, bus.dep) + BUS.access / 2;
            if (time > until) break;
            if (nodes[j] !== nodes[i]) arrive(nodes[j], time, L.rides[l] + 1, L.pen[l] + BUS.penalty, LINK, l, q, i, j, trip);
          }
        }
      }
    }

    // An İETT bus from its stop i0 on.
    function runBus(p, i0) {
      const s0 = net.pStart[p];
      const n = net.pStart[p + 1] - s0;
      const { seqStop, offset } = net;
      let on = -1; // the boarding
      let dep = 0;
      let prev = -1;
      let boarded = 0;
      let rides = 0;
      let pen = 0;
      let base = 0;
      for (let i = i0; i < n; i++) {
        const node = S + seqStop[s0 + i];
        let time = Infinity;
        if (on >= 0) {
          time = dep + offset(s0 + i, dep);
          if (time > until) on = -1;
          else if ((time < bestTime[node] || time + base < bestKey[node]) && time + base + rest[node] < endKey) arrive(node, time, rides, pen, BUSES, prev, p, boarded, i, on);
        }
        if (i === n - 1) break;
        const a = ride0[node];
        const b = walk0[node];
        if (a < 0 && b < 0) continue;
        for (let w = 0; w < 2; w++) {
          const l = w ? b : a;
          if (l < 0) continue;
          const ready = L.time[l] + BUS.early;
          const r2 = L.rides[l] + 1;
          const pen2 = L.pen[l] + BUS.late;
          const base2 = pen2 + (r2 > 1 ? transferWeight * (r2 - 1) : 0);
          if (ready + base2 + rest[node] >= endKey || (on >= 0 && ready >= time && base2 >= base - EPS)) continue;
          const next = net.nextAt(p, i, ready, until);
          if (!next || (on >= 0 && next.time + base2 >= time + base - EPS)) continue;
          if (boardings === busRoom) growBoardings();
          on = boardings++;
          B.dep[on] = dep = next.dep;
          B.day[on] = next.day;
          B.k[on] = next.k;
          time = next.time;
          prev = l;
          boarded = i;
          rides = r2;
          pen = pen2;
          base = base2;
        }
      }
    }

    // ---- The start ----
    if (typeof start === 'string') {
      const node = nodeOf.get(start);
      if (street) inStreet(node, t0, t0);
      keep(node, t0, t0, label(node, t0, t0, 0, 0, ORIGIN, -1, -1, 0, 0, -1), ride1, walk1);
    } else {
      const root = label(-1, t0, t0, 0, 0, ORIGIN, -1, -1, 0, 0, -1);
      for (const x of start) stroll(x.stop === undefined ? nodeOf.get(x.id) : S + x.stop, root, x.seconds, x.bike ? BIKE : WALK);
    }
    for (let round = 0; round <= ROUNDS && n1; round++) {
      // Walks from where people got off.
      const rode = n1;
      for (let m = 0; m < rode; m++) {
        const node = marks1[m];
        const l = ride1[node];
        if (l < 0) continue;
        if (node < S) {
          for (let x = between.start[node]; x < between.start[node + 1]; x++) stroll(between.to[x], l, between.seconds[x]);
          if (doors) for (let x = doors.down.start[node]; x < doors.down.start[node + 1]; x++) stroll(S + doors.down.to[x], l, doors.down.seconds[x] + upFrom(l));
        } else {
          const i = node - S;
          for (let x = doors.up.start[i]; x < doors.up.start[i + 1]; x++) stroll(doors.up.to[x], l, doors.up.seconds[x]);
          for (let x = walks.start[i]; x < walks.start[i + 1]; x++) stroll(S + walks.to[x], l, walks.seconds[x]);
        }
      }
      if (round === ROUNDS) break;
      // The next round: what calls at the places reached.
      for (let m = 0; m < n0; m++) ride0[marks0[m]] = walk0[marks0[m]] = -1;
      [ride0, ride1, walk0, walk1, marks0, marks1] = [ride1, ride0, walk1, walk0, marks1, marks0];
      n0 = n1;
      n1 = 0;
      let nr = 0;
      let nb = 0;
      for (let m = 0; m < n0; m++) {
        const node = marks0[m];
        if (node === dest) continue;
        if (node < S) {
          for (let x = calls.start[node]; x < calls.start[node + 1]; x++) {
            const r = calls.to[x];
            if (first[r] < 0) routes[nr++] = r;
            if (first[r] < 0 || calls.seconds[x] < first[r]) first[r] = calls.seconds[x];
          }
        } else {
          for (let x = net.atStart[node - S]; x < net.atStart[node - S + 1]; x++) {
            const p = net.atPattern[x];
            if (firstBus[p] < 0) patterns[nb++] = p;
            if (firstBus[p] < 0 || net.atPos[x] < firstBus[p]) firstBus[p] = net.atPos[x];
          }
        }
      }
      for (let m = 0; m < nr; m++) {
        const r = routes[m];
        if (r < rail.length) runService(r, first[r]);
        else runLink(r - rail.length, first[r]);
        first[r] = -1;
      }
      for (let m = 0; m < nb; m++) {
        runBus(patterns[m], firstBus[patterns[m]]);
        firstBus[patterns[m]] = -1;
      }
    }
    // (left clean for the next search)
    for (let m = 0; m < n0; m++) ride0[marks0[m]] = walk0[marks0[m]] = -1;
    for (let m = 0; m < n1; m++) ride1[marks1[m]] = walk1[marks1[m]] = -1;
    const way = end < 0 ? null : trace(end, net, out, outBike, dest, endKey, inside);
    for (const n of egressNodes) out[n] = Infinity;
    return { way, net, best, N, street };
  }

  // The way to a label, step by step.
  function trace(end, net, out, outBike, dest, key, inside) {
    const idOf = (node) => (node < 0 ? null : node < S ? ids[node] : busStopId(node - S));
    const steps = [];
    let time = L.time[end];
    let lift = liftAt && L.kind[end] === RAIL ? liftAt[L.route[end]][L.j[end]] : 0;
    time += lift;
    if (L.node[end] !== dest) {
      const node = L.node[end];
      time += out[node];
      steps.push({ kind: outBike[node] ? 'bike' : 'walk', from: idOf(node), to: null, start: L.time[end], end: time, lift });
      lift = 0; // (in that walk)
    }
    for (let l = end; L.prev[l] >= 0; l = L.prev[l]) {
      const p = L.prev[l];
      const step = { from: idOf(L.node[p]), to: idOf(L.node[l]), start: L.time[p], end: L.time[l], i: L.i[l], j: L.j[l] };
      const kind = L.kind[l];
      const x = L.trip[l];
      if (liftAt && kind === RAIL) {
        const down = liftAt[L.route[l]][L.i[l]];
        const last = L.kind[p] === RAIL ? L.route[p] : -1;
        step.lift = last < 0 ? (inside && L.kind[p] === ORIGIN ? 0 : down) : services[last].dirKey === services[L.route[l]].dirKey ? 0 : (liftAt[last][L.j[p]] + down) / 2;
      } else if (liftAt && kind === WALK && L.kind[p] === RAIL && L.node[l] >= S) step.lift = liftAt[L.route[p]][L.j[p]];
      if (kind === WALK) steps.push({ kind: 'walk', ...step });
      else if (kind === BIKE) steps.push({ kind: 'bike', ...step });
      else if (kind === RAIL) steps.push({ kind: 'ride', ...step, svc: services[L.route[l]], trip: trips[x] });
      else if (kind === LINK) steps.push({ kind: 'link', ...step, link: made.links[L.route[l]], board: trips[x].time });
      else steps.push({ kind: 'bus', ...step, net, pattern: L.route[l], dep: B.dep[x], day: B.day[x], k: B.k[x] });
    }
    return { time, key, lift, steps: steps.reverse() };
  }

  return {
    run: (start, t, options) => explore(start, t, options).way,
    all(start, t, { maxSeconds = HORIZON, avoid = null } = {}) {
      const { net, best, N, street } = explore(start, t, { maxSeconds, avoid });
      const seconds = new Float64Array(N);
      for (let n = 0; n < N; n++) seconds[n] = best[n] < 0 ? Infinity : (street && street.time[n] < Infinity ? street.time[n] : L.time[best[n]]) - t;
      return { ids, seconds: seconds.subarray(0, S), net, stops: seconds.subarray(S) };
    },
  };
}
