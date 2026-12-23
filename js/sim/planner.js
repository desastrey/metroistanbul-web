// Journey planner on the timetable: earliest arrival from a station at a given time, by train and
// boat, by İETT bus and on foot (the search: search.js).
//
// From a station reached at time T we can
//   - board the next train of any service stopping there (after the change time, CHANGE_TIME
//     or the station's own, if we arrived on another line), and get to each of its later
//     stops at its arrival time;
//   - walk to a nearby station (walkingTransfers in lines.json), or to the bus stops around;
//   - from a bus stop take any İETT bus that calls there to any stop further along its way, by
//     its timetable (busnet.js), and go on from there: another bus, a station, the door.
//     Until the bus network is loaded, only the buses between stations (network.buses).
// Trains only count if they actually run then, so after the last metro of the night a
// journey uses the Metrobüs or a night bus, or waits for the first morning train.
// Journeys are compared by arrival time plus TRANSFER_WEIGHT per change, so a route
// with one change less wins over one that is only a minute faster; a bus counts
// BUS.late more: it keeps to its timetable less well.
//
// The start or the end can also be a point off the network ({ lat, lng }, points.js): it is
// walked to and from the stations and bus stops around it, and walking all the way wins when
// it is no slower (counting changes as above). With { bike: true } a point can also be left or
// reached by bicycle (bikeLinks: one's own or a shared one, to or from a station up to 4 km
// away), and cycling all the way wins when it is no slower.
//
// plan(from, to, t, { bike, crowd, avoid }) -> { legs, depart, firstBoard, leaveBy, arrive, duration,
//                        transfers, points } | null
//   from, to: station ids, or points. In legs a point is START or END ('@from', '@to') and a
//   bus stop 'stop:123' (search.js busStopId); points maps those to the points: { '@from':
//   point, 'stop:123': { lat, lng, label, stop: 123 } }.
//   leaveBy: the latest time to set off and still make the first train or bus.
//   legs: { kind: 'ride', line, svc, trip, from, to, stops: [stationIds], wait, board, arrive }
//         { kind: 'walk', from, to, start, end }
//         { kind: 'bike', from, to, start, end } — only from or to a point
//         { kind: 'bus', code, from, to, stops: [the ids it passes], start, wait, board, ride,
//           arrive, every (seconds between buses there), pattern, i, j (busnet.js: from its stop i
//           to its stop j), dep (when it left its first stop), times (when it is at each of stops),
//           head (the name on its front), trip (busFleet.js: the bus on the map) }
//           — or with link (network.buses) instead of the last ones, between stations
//   crowd(svc, i) -> seconds of penalty per second ridden from stop i to i + 1 (0: none; Infinity: no
//   train there, one has to get off before it): a
//   journey through crowded stretches counts as that much longer when choosing (main.js, the
//   route planner's "Less crowded"); the times shown are still the real ones.
//   avoid(stationId, lineCode) -> true where that line isn't to be boarded or left (its lifts are
//   out of order: data/facilities.js liftsToAvoid).
//   shut: { stretch(svc, i), station(id, code) }: where no train is to be counted on (faultsOnWay.js).
//   inside: from is a station one is in already, on its platforms (step-free: no lift to the first train).
// reach(from, t, maxSeconds) -> Map(stationId -> seconds from t to arrival)
// reachAll(from, t, maxSeconds, { avoid }) (not avoided: the station one is at) -> the same to the bus stops too (search.js all), and
//   timesOf(it) -> that map of the stations
//
// Step-free (createPlanner's stepFree: the route planner's "Step-free"): no line whose vehicles
// or stations have steps, or aren't known not to (stepFree: false in lines.json: the heritage
// trams, the private motorboats, the cable cars); İETT's buses are low-floor; walks along
// streets without steps (points.js, walkgraph.js), never by bicycle. A station of none of the
// lines left is a place at its door, walked to and from. Its plans have stepFree: true.
// The lifts take their time (config.js LIFT): in to the first train and out of the last, from and to
// the street, and at a change. A leg's `lift` is how long: before the train (not part of its
// `wait`), or in the walk; the plan's `lift` is the way out after the last one.

import { BUS, CHANGE_TIME, liftSeconds } from './config.js';
import { busesInHour } from './buses.js';
import { busNet } from './busnet.js';
import { accessLinks, allTheWay, isPoint, onOwn, walkLinks } from './points.js';
import { realTime } from './scheduler.js';
import { busStopId, createSearch } from './search.js';

export const START = '@from';
export const END = '@to';

const TRANSFER_WEIGHT = 180; // s: how much a change is "worth" when comparing journeys
// s: getting off a vehicle that goes on and onto another of the same line and direction, on the
// same platform (e.g. another Metrobüs route). Without it the search hopped from bus to bus
// at every stop to catch the one ahead while it stood there, for a few seconds' gain.
const SAME_LINE_CHANGE = 60;
const STOP_REACH = 900; // m in a straight line: the bus stops walked to from a place
const STOP_FAR = [2500, 4]; // m, and how many: where none is that near
const EVERY_SPAN = 2700; // s before and after: how often a bus goes then

export function timesOf({ ids, seconds }) {
  const times = new Map();
  ids.forEach((id, k) => seconds[k] < Infinity && times.set(id, seconds[k]));
  return times;
}

// options.changeTime / options.transferWeight override the defaults (tests); buses: false
// leaves İETT buses out; stepFree: step-free journeys (above); closed: closures for part of the
// day (timedClosures.js): a station shut then is a place, walked from or to from open ones;
// place(point) -> the same with where it is on the map (a bus stop's).
export function createPlanner(network, services, { changeTime = CHANGE_TIME, transferWeight = TRANSFER_WEIGHT, buses = true, stepFree = false, closed = null, place = (p) => p } = {}) {
  if (stepFree) services = services.filter((svc) => svc.line.stepFree !== false);
  // Stations a step-free journey can board or leave something at (the others: a place).
  const servedFree = stepFree ? new Set(services.flatMap((svc) => svc.profile.stops.map((st) => st.station.id))) : null;
  const search = createSearch(network, services, { changeTime, transferWeight, sameLineChange: SAME_LINE_CHANGE, buses, lifts: stepFree ? liftSeconds : null });

  // What is walked (or cycled) to around a point: stations and bus stops (search.js start).
  function around(point, bike) {
    const out = accessLinks(network.stations, point, bike, stepFree).filter((w) => !stepFree || servedFree.has(w.id)).map((w) => ({ id: w.id, seconds: w.seconds, bike: Boolean(w.bike) }));
    const net = buses ? busNet() : null;
    if (!net) return out;
    let near = net.near(point.lat, point.lng, STOP_REACH);
    if (!near.length) near = net.near(point.lat, point.lng, STOP_FAR[0]).slice(0, STOP_FAR[1]);
    const stops = near.map(({ stop }) => ({ id: stop, lat: net.lat[stop], lng: net.lng[stop] }));
    for (const w of walkLinks({ values: () => stops }, point, stepFree)) out.push({ stop: w.id, seconds: w.seconds });
    return out;
  }

  // How often a bus of the line goes from the stop to the other around then (s), whatever its
  // variant.
  function everyBus(net, p, from, to, t) {
    const line = net.lines[net.pLine[p]];
    let n = 0;
    for (let q = line.first; q < line.end; q++) {
      if (net.pWay[q] !== net.pWay[p]) continue;
      let i = -1;
      for (let s = net.pStart[q]; s < net.pStart[q + 1]; s++) {
        if (net.seqStop[s] === from) i = s - net.pStart[q];
        else if (i >= 0 && net.seqStop[s] === to) {
          n += net.laterAt(q, i, t - EVERY_SPAN, 200, t + EVERY_SPAN).length;
          break;
        }
      }
    }
    return (2 * EVERY_SPAN) / Math.max(1, n);
  }

  function toPlan(way, t0) {
    const points = {};
    const legs = way.steps.map((x) => {
      const from = x.from ?? START;
      const to = x.to ?? END;
      if (x.kind === 'walk' || x.kind === 'bike') return { kind: x.kind, from, to, start: x.start, end: x.end, ...(x.lift ? { lift: x.lift } : {}) };
      if (x.kind === 'link') {
        const { link, i, j, board } = x;
        const stops = link.stops.slice(i, j + 1).map(([id]) => id);
        const every = 3600 / Math.max(1, busesInHour(link, board - link.stops[i][1]));
        const ride = x.end - BUS.access / 2 - board; // (in that hour's traffic)
        return { kind: 'bus', code: link.code, link, from, to, stops, start: x.start, wait: board - x.start - BUS.access / 2, board, ride, arrive: x.end, every };
      }
      if (x.kind === 'bus') {
        const { net, pattern: p, i, j, dep } = x;
        const s0 = net.pStart[p];
        const board = dep + net.offset(s0 + i, dep);
        const stops = [];
        const times = [];
        for (let k = i; k <= j; k++) {
          const stop = net.seqStop[s0 + k];
          const id = busStopId(stop);
          stops.push(id);
          times.push(dep + net.offset(s0 + k, dep));
          points[id] ??= place({ lat: net.lat[stop], lng: net.lng[stop], label: net.title(net.name[stop]), stop });
        }
        return {
          kind: 'bus', code: net.lines[net.pLine[p]].code, pattern: p, i, j, head: net.title(net.pHead[p]), trip: `bus-${p}-${x.day}-${x.k}`, dep, from, to, stops, times,
          start: x.start, wait: board - x.start, board, ride: x.end - board, arrive: x.end, every: everyBus(net, p, net.seqStop[s0 + i], net.seqStop[s0 + j], board),
        };
      }
      const { svc, i, j } = x;
      const { start, shifts, k } = x.trip;
      const stops = svc.profile.stops.slice(i, j + 1).map((s) => s.station.id);
      const board = start + realTime(shifts, svc.profile.stops[i].depart);
      // late: how many seconds behind the timetable it arrives (a breakdown on the way).
      const late = x.end - (start + svc.profile.stops[j].arrive);
      // trip: the vehicle's id in the simulation (scheduler.js), to find it on the map.
      // (k, start: the trip itself, for its delays known later: ui/guide.js)
      return { kind: 'ride', line: svc.line, svc, trip: `${svc.id}-${k}`, k, start, from, to, stops, wait: board - x.start - (x.lift ?? 0), board, arrive: x.end, late, ...(x.lift ? { lift: x.lift } : {}) };
    });

    // A loop line's trip ends back at its first station, but in reality you stay on
    // the tram: merge consecutive rides on the same loop line into one.
    for (let k = legs.length - 1; k > 0; k--) {
      const a = legs[k - 1];
      const b = legs[k];
      if (a.kind === 'ride' && b.kind === 'ride' && a.line === b.line && a.line.loop && a.to === b.from) {
        // (then: the loop's next trip, which carries on from b.board)
        legs.splice(k - 1, 2, { ...a, to: b.to, stops: [...a.stops, ...b.stops.slice(1)], arrive: b.arrive, late: b.late, svc: b.svc, then: { trip: b.trip, at: b.board } });
      }
    }

    const rides = legs.filter((l) => !onOwn(l));
    const firstBoard = onOwn(legs[0]) ? legs[0].start : legs[0].board;
    // Walking to the first train or bus, the wait for it is time to spare.
    const first = rides[0];
    const leaveBy = first?.kind === 'ride' ? t0 + first.wait : first && !first.link ? Math.max(t0, t0 + first.wait - BUS.early) : t0 + 60;
    return { legs, depart: t0, firstBoard, leaveBy, arrive: way.time, duration: way.time - t0, transfers: Math.max(0, rides.length - 1), points, ...(way.lift ? { lift: way.lift } : {}) };
  }

  // A station no step-free line stops at, as a place at its door ({ lat, lng, label, station }).
  const doorOf = (end) => {
    if (!stepFree || isPoint(end) || servedFree.has(end)) return end;
    const st = network.stations.get(end);
    return st ? { lat: st.lat, lng: st.lng, label: st.name, station: end } : end;
  };

  // A station as a place at its door, while it is shut.
  const placeOf = (id) => {
    const st = network.stations.get(id);
    return { lat: st.lat, lng: st.lng, label: st.name, station: id };
  };
  const shutAt = (end, t) => Boolean(closed?.applied.length) && !isPoint(end) && closed.isShut(end, t);

  const api = {
    plan(from, to, t, opts = {}) {
      if (!from || !to || from === to) return null;
      const start = shutAt(from, t) ? placeOf(from) : from;
      const plan = api.planBetween(start, to, t, opts);
      // (Shut at some time before its trains get one there: walking from another may be sooner.)
      if (!closed?.applied.length || isPoint(to) || !closed.everShut(to, t, plan?.arrive ?? t + 3600)) return plan;
      const near = api.planBetween(start, placeOf(to), t, opts);
      return near && (!plan || near.arrive < plan.arrive) ? near : plan;
    },
    planBetween(from, to, t, { bike = false, crowd = null, avoid = null, inside = false, shut = null } = {}) {
      if (shut) {
        const [full, not] = [crowd, avoid];
        crowd = (svc, i) => (shut.stretch(svc, i) ? Infinity : (full?.(svc, i) ?? 0));
        avoid = (id, code) => shut.station(id, code) || Boolean(not?.(id, code));
      }
      if (stepFree) {
        bike = false;
        from = doorOf(from);
        to = doorOf(to);
      }
      // From a point near the station to it (or the other way), or between two points: on foot
      // all the way (up to WALK_FAR in a straight line), or by bicycle (up to BIKE_ALL_FAR, with
      // bike), along the streets once they're loaded (points.js allTheWay), when that is no
      // slower than the best way by train. Never across the Bosphorus.
      let own = null;
      if (isPoint(from) || isPoint(to)) {
        const a = isPoint(from) ? from : network.stations.get(from);
        const b = isPoint(to) ? to : network.stations.get(to);
        const walk = allTheWay(a, b, 'walk', undefined, stepFree)?.seconds ?? Infinity;
        const cycle = bike ? (allTheWay(a, b, 'bike')?.seconds ?? Infinity) : Infinity;
        const [kind, secs] = cycle < walk ? ['bike', cycle] : ['walk', walk];
        if (secs < Infinity) own = { kind, secs };
      }
      const start = isPoint(from) ? around(from, bike) : from;
      const way = search.run(start, t, { ...(isPoint(to) ? { egress: around(to, bike), goal: to } : { to }), bound: own ? t + own.secs : Infinity, crowd, avoid, inside });
      let plan = way ? toPlan(way, t) : null;
      if (own && !way) {
        // (all: the whole way, points.js legStreetPath)
        const leg = { kind: own.kind, from: isPoint(from) ? START : from, to: isPoint(to) ? END : to, start: t, end: t + own.secs, all: true };
        plan = { legs: [leg], depart: t, firstBoard: t, leaveBy: t + 60, arrive: t + own.secs, duration: own.secs, transfers: 0 };
      }
      if (plan) {
        plan.points = { ...plan.points, [START]: isPoint(from) ? from : null, [END]: isPoint(to) ? to : null };
        if (stepFree) plan.stepFree = true;
      }
      return plan;
    },
    reach: (from, t, maxSeconds, opts) => timesOf(api.reachAll(from, t, maxSeconds, opts)),
    // (from may be a point: then times are from there, walking to the first station)
    reachAll(from, t, maxSeconds = 2 * 3600, { avoid = null } = {}) {
      const start = doorOf(shutAt(from, t) ? placeOf(from) : from);
      return search.all(isPoint(start) ? around(start, false) : start, t, { maxSeconds, avoid: avoid && ((id, code) => id !== from && avoid(id, code)) });
    },
  };
  return api;
}
