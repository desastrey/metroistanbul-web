// Journey planner on the timetable: earliest arrival from a station at a given time.
//
// A time-dependent Dijkstra over stations. From a station reached at time T we can
//   - board the next train of any service stopping there (after the change time, CHANGE_TIME
//     or the station's own, if we arrived on another line), and get to each of its later
//     stops at its arrival time;
//   - walk to a nearby station (walkingTransfers in lines.json);
//   - take an İETT bus to a station further along its route (network.buses): there is no
//     timetable for those, so the wait is half the time between buses at that hour
//     (buses.js), plus BUS.access to the stop and back into the station.
// Trains only count if they actually run then, so after the last metro of the night a
// journey uses Metrobüs, or waits for the first morning train if nothing else goes.
// Journeys are compared by arrival time plus TRANSFER_WEIGHT per change, so a route
// with one change less wins over one that is only a minute faster; a bus counts
// BUS.penalty more, as in the passengers' route choice (routing.js).
//
// The start or the end can also be a point off the network ({ lat, lng }, points.js): it is
// walked to and from the stations around it (walkLinks), and walking all the way wins when
// it is no slower (counting changes as above). With { bike: true } a point can also be left or
// reached by bicycle (bikeLinks: one's own or a shared one, to or from a station up to 4 km
// away), and cycling all the way wins when it is no slower.
//
// plan(from, to, t, { bike, crowd, avoid }) -> { legs, depart, firstBoard, leaveBy, arrive, duration,
//                        transfers, points } | null
//   from, to: station ids, or points. In legs a point is START or END ('@from', '@to'), and
//   points maps those to the points ({ '@from': point }).
//   leaveBy: the latest time to set off and still make the first train (when that is a
//   timetabled train; otherwise a minute after setting off: plan again then).
//   legs: { kind: 'ride', line, svc, trip, from, to, stops: [stationIds], wait, board, arrive }
//         { kind: 'walk', from, to, start, end }
//         { kind: 'bike', from, to, start, end } — only from or to a point
//         { kind: 'bus', code, link, from, to, stops: [stationIds it passes], start, wait,
//           board, ride, arrive, every (seconds between buses) } — expected, not timetabled
//   crowd(svc, i) -> seconds of penalty per second ridden from stop i to i + 1 (0: none): a
//   journey through crowded stretches counts as that much longer when choosing (main.js, the
//   route planner's "Less crowded"); the times shown are still the real ones.
//   avoid(stationId, lineCode) -> true where that line isn't to be boarded or left (its lifts are
//   out of order: data/facilities.js liftsToAvoid).
// reach(from, t, maxSeconds) -> Map(stationId -> seconds from t to arrival)
//
// Step-free (createPlanner's stepFree: the route planner's "Step-free"): no line whose vehicles
// or stations have steps, or aren't known not to (stepFree: false in lines.json: the heritage
// trams, the private motorboats, the cable cars); walks along streets without steps
// (points.js, walkgraph.js), never by bicycle. A station of none of the lines left is a place
// at its door, walked to and from. Its plans have stepFree: true.

import { BUS, CHANGE_TIME } from './config.js';
import { changeSeconds } from '../data/loader.js';
import { busAt, busBoard, busesInHour } from './buses.js';
import { accessLinks, allTheWay, isPoint, onOwn } from './points.js';
import { nextTripAt, realTime } from './scheduler.js';

export const START = '@from';
export const END = '@to';

const TRANSFER_WEIGHT = 180; // s: how much a change is "worth" when comparing journeys
// s: getting off a vehicle that goes on and onto another of the same line and direction, on the
// same platform (e.g. another Metrobüs route). Without it the search hopped from bus to bus
// at every stop to catch the one ahead while it stood there, for a few seconds' gain.
const SAME_LINE_CHANGE = 60;
const HORIZON = 36 * 3600; // s: never look further ahead than this

// Minimal binary heap of [key, item].
function createHeap() {
  const a = [];
  return {
    get size() {
      return a.length;
    },
    push(key, item) {
      a.push([key, item]);
      for (let i = a.length - 1; i > 0; ) {
        const p = (i - 1) >> 1;
        if (a[p][0] <= a[i][0]) break;
        [a[p], a[i]] = [a[i], a[p]];
        i = p;
      }
    },
    peek: () => a[0][0],
    pop() {
      const top = a[0];
      const last = a.pop();
      if (a.length) {
        a[0] = last;
        for (let i = 0; ; ) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < a.length && a[l][0] < a[m][0]) m = l;
          if (r < a.length && a[r][0] < a[m][0]) m = r;
          if (m === i) break;
          [a[m], a[i]] = [a[i], a[m]];
          i = m;
        }
      }
      return top[1];
    },
  };
}

// options.changeTime / options.transferWeight override the defaults (tests); buses: false
// leaves İETT buses out; stepFree: step-free journeys (above); closed: closures for part of the
// day (timedClosures.js): a station shut then is a place, walked from or to from open ones.
export function createPlanner(network, services, { changeTime = CHANGE_TIME, transferWeight = TRANSFER_WEIGHT, buses = true, stepFree = false, closed = null } = {}) {
  if (stepFree) services = services.filter((svc) => svc.line.stepFree !== false);
  // Stations a step-free journey can board or leave something at (the others: a place).
  const servedFree = stepFree ? new Set(services.flatMap((svc) => svc.profile.stops.map((st) => st.station.id))) : null;
  // Station -> services stopping there with a later stop: [{ svc, i }].
  const departures = new Map([...network.stations.keys()].map((id) => [id, []]));
  for (const svc of services) {
    svc.profile.stops.forEach((s, i) => {
      if (i < svc.profile.stops.length - 1) departures.get(s.station.id).push({ svc, i });
    });
  }
  const walks = new Map([...network.stations.keys()].map((id) => [id, []]));
  for (const { between: [a, b], seconds } of network.walks ?? []) {
    walks.get(a).push({ to: b, seconds });
    walks.get(b).push({ to: a, seconds });
  }
  // Station -> buses stopping near it with a later stop: [{ link, i }].
  const busStops = new Map([...network.stations.keys()].map((id) => [id, []]));
  for (const link of buses ? network.buses ?? [] : []) {
    link.stops.forEach(([id], i) => {
      if (i < link.stops.length - 1) busStops.get(id).push({ link, i });
    });
  }

  // Labels: { station, time, key, rides, pen, via, prev }. pen: bus penalties so far.
  // via: null at the origin, { kind: 'ride', svc, start, i, j }, { kind: 'walk', seconds }
  // or { kind: 'bus', link, i, j, board }.
  // origin: a station id, or a point (its walks to stations start the search).
  // egress: Map(station id -> { seconds, bike } to a point at the end, on foot or by bicycle);
  // the label reaching the point (END) is then best.get(END). bike: the start point may be left
  // by bicycle too.
  function search(origin, t0, { dest = null, egress = null, maxSeconds = HORIZON, bike = false, crowd = null, avoid = null } = {}) {
    const best = new Map();
    const heap = createHeap();
    const relax = (label) => {
      const cur = best.get(label.station);
      if (cur && cur.key <= label.key) return;
      best.set(label.station, label);
      heap.push(label.key, label);
    };
    if (isPoint(origin)) {
      const root = { station: START, time: t0, key: t0, rides: 0, pen: 0, via: null, prev: null };
      for (const w of accessLinks(network.stations, origin, bike, stepFree)) {
        if (stepFree && !servedFree.has(w.id)) continue;
        relax({ station: w.id, time: t0 + w.seconds, key: t0 + w.seconds, rides: 0, pen: 0, via: { kind: w.bike ? 'bike' : 'walk', seconds: w.seconds }, prev: root });
      }
    } else relax({ station: origin, time: t0, key: t0, rides: 0, pen: 0, via: null, prev: null });
    const done = new Set();
    let end = null; // reaching the point at the end, the best so far

    while (heap.size) {
      // Nothing left can reach the point sooner (walking from a station takes no less than 0).
      if (end && heap.peek() >= end.key) break;
      const lab = heap.pop();
      if (best.get(lab.station) !== lab || done.has(lab.station)) continue;
      done.add(lab.station);
      if (lab.station === dest) break;
      const out = egress?.get(lab.station);
      if (out !== undefined && (!end || lab.key + out.seconds < end.key)) {
        end = { station: END, time: lab.time + out.seconds, key: lab.key + out.seconds, rides: lab.rides, pen: lab.pen, via: { kind: out.bike ? 'bike' : 'walk', seconds: out.seconds }, prev: lab };
      }

      const lastRide = lab.via?.kind === 'ride' ? lab.via.svc : null;
      // Does the vehicle just ridden go on from here? (Riding on is its own labels already.)
      const goesOn = lastRide !== null && lab.via.j < lastRide.profile.stops.length - 1;
      for (const { svc, i } of departures.get(lab.station)) {
        if (avoid?.(lab.station, svc.line.code)) continue;
        // Staying with the same line and direction where a short-turn or loop train ended
        // and the next one continues is not a change. Leaving one that goes on for another
        // of the line is, on the same platform.
        const sameLine = lastRide !== null && lastRide.dirKey === svc.dirKey;
        const same = sameLine && !goesOn;
        const ready = lab.time + (!lastRide || same ? 0 : sameLine ? SAME_LINE_CHANGE : changeSeconds(network.stations.get(lab.station), lastRide.line.code, svc.line.code, changeTime));
        const stops = svc.profile.stops;
        // Delays known when the search starts count (a breakdown not yet happened doesn't).
        const trip = nextTripAt(svc, i, ready, t0);
        if (!trip) continue;
        if (trip.time - t0 > maxSeconds) continue;
        const rides = lab.rides + (same ? 0 : 1);
        const extra = transferWeight * Math.max(0, rides - 1);
        let crowded = 0; // (crowd penalties along the ride so far)
        for (let j = i + 1; j < stops.length; j++) {
          const time = trip.start + realTime(trip.shifts, stops[j].arrive);
          if (time - t0 > maxSeconds) break;
          if (crowd) crowded += Math.max(0, stops[j].arrive - stops[j - 1].depart) * crowd(svc, j - 1);
          if (avoid?.(stops[j].station.id, svc.line.code)) continue;
          const pen = lab.pen + crowded;
          relax({ station: stops[j].station.id, time, key: time + extra + pen, rides, pen, via: { kind: 'ride', svc, start: trip.start, shifts: trip.shifts, k: trip.k, i, j }, prev: lab });
        }
      }
      for (const w of walks.get(lab.station)) {
        const time = lab.time + w.seconds;
        if (time - t0 > maxSeconds) continue;
        relax({ station: w.to, time, key: lab.key + w.seconds, rides: lab.rides, pen: lab.pen, via: { kind: 'walk', seconds: w.seconds }, prev: lab });
      }
      for (const { link, i } of busStops.get(lab.station)) {
        // (Not back onto the bus just left: riding on is the same bus.)
        if (lab.via?.kind === 'bus' && lab.via.link === link) continue;
        const atStop = lab.time + BUS.access / 2;
        const bus = busBoard(link, i, atStop);
        if (!bus || !(bus.time - t0 <= maxSeconds)) continue;
        const board = bus.time;
        const rides = lab.rides + 1;
        const pen = lab.pen + BUS.penalty;
        const extra = transferWeight * Math.max(0, rides - 1);
        for (let j = i + 1; j < link.stops.length; j++) {
          // (by the hour this bus left the first station: dep)
          const time = board + busAt(link, j, bus.dep) - busAt(link, i, bus.dep) + BUS.access / 2;
          if (time - t0 > maxSeconds) break;
          if (link.stops[j][0] === lab.station) continue;
          relax({ station: link.stops[j][0], time, key: time + extra + pen, rides, pen, via: { kind: 'bus', link, i, j, board }, prev: lab });
        }
      }
    }
    if (end) best.set(END, end);
    return best;
  }

  function toPlan(end, t0) {
    const chain = [];
    for (let l = end; l.prev; l = l.prev) chain.unshift(l);
    const legs = chain.map((l) => {
      if (l.via.kind === 'walk' || l.via.kind === 'bike') return { kind: l.via.kind, from: l.prev.station, to: l.station, start: l.prev.time, end: l.time };
      if (l.via.kind === 'bus') {
        const { link, i, j, board } = l.via;
        const stops = link.stops.slice(i, j + 1).map(([id]) => id);
        const every = 3600 / Math.max(1, busesInHour(link, board - link.stops[i][1]));
        const ride = l.time - BUS.access / 2 - board; // (in that hour's traffic)
        return { kind: 'bus', code: link.code, link, from: l.prev.station, to: l.station, stops, start: l.prev.time, wait: board - l.prev.time - BUS.access / 2, board, ride, arrive: l.time, every };
      }
      const { svc, start, shifts, k, i, j } = l.via;
      const stops = svc.profile.stops.slice(i, j + 1).map((s) => s.station.id);
      const board = start + realTime(shifts, svc.profile.stops[i].depart);
      // late: how many seconds behind the timetable it arrives (a breakdown on the way).
      const late = l.time - (start + svc.profile.stops[j].arrive);
      // trip: the vehicle's id in the simulation (scheduler.js), to find it on the map.
      // (k, start: the trip itself, for its delays known later: ui/guide.js)
      return { kind: 'ride', line: svc.line, svc, trip: `${svc.id}-${k}`, k, start, from: l.prev.station, to: l.station, stops, wait: board - l.prev.time, board, arrive: l.time, late };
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
    // Walking to the first train, the wait at its platform is time to spare.
    const leaveBy = rides[0]?.kind === 'ride' ? t0 + rides[0].wait : t0 + 60;
    return { legs, depart: t0, firstBoard, leaveBy, arrive: end.time, duration: end.time - t0, transfers: Math.max(0, rides.length - 1) };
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
    planBetween(from, to, t, { bike = false, crowd = null, avoid = null } = {}) {
      if (stepFree) {
        bike = false;
        from = doorOf(from);
        to = doorOf(to);
      }
      const egress = isPoint(to) ? new Map(accessLinks(network.stations, to, bike, stepFree).filter((w) => !stepFree || servedFree.has(w.id)).map((w) => [w.id, { seconds: w.seconds, bike: Boolean(w.bike) }])) : null;
      const key = isPoint(to) ? END : to;
      const end = search(from, t, egress ? { egress, bike, crowd, avoid } : { dest: to, bike, crowd, avoid }).get(key);
      let plan = end ? toPlan(end, t) : null;
      // From a point near the station to it (or the other way), or between two points: on foot
      // all the way (up to WALK_FAR in a straight line), or by bicycle (up to BIKE_ALL_FAR, with
      // bike), along the streets once they're loaded (points.js allTheWay), when that is no
      // slower than the best way by train. Never across the Bosphorus.
      if (isPoint(from) || isPoint(to)) {
        const a = isPoint(from) ? from : network.stations.get(from);
        const b = isPoint(to) ? to : network.stations.get(to);
        const walk = allTheWay(a, b, 'walk', undefined, stepFree)?.seconds ?? Infinity;
        const cycle = bike ? (allTheWay(a, b, 'bike')?.seconds ?? Infinity) : Infinity;
        const [kind, secs] = cycle < walk ? ['bike', cycle] : ['walk', walk];
        if (secs < Infinity && (!end || t + secs <= end.key)) {
          // (all: the whole way, points.js legStreetPath)
          const leg = { kind, from: isPoint(from) ? START : from, to: isPoint(to) ? END : to, start: t, end: t + secs, all: true };
          plan = { legs: [leg], depart: t, firstBoard: t, leaveBy: t + 60, arrive: t + secs, duration: secs, transfers: 0 };
        }
      }
      if (plan) {
        plan.points = { [START]: isPoint(from) ? from : null, [END]: isPoint(to) ? to : null };
        if (stepFree) plan.stepFree = true;
      }
      return plan;
    },
    reach(fromId, t, maxSeconds = 2 * 3600) {
      if (shutAt(fromId, t)) fromId = placeOf(fromId);
      const times = new Map();
      // (fromId may be a point: then times are from there, walking to the first station)
      for (const [id, l] of search(fromId, t, { maxSeconds })) if (id !== START) times.set(id, l.time - t);
      return times;
    },
  };
  return api;
}
