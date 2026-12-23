// Passenger simulation.
//
// Passengers appear at stations and pick a destination from the trip model
// (trips.js: where real passengers board at that time of day, from data/ridership.json via
// ridership.js; without it homes → jobs in the morning and back in the evening) and follow
// the router's fastest route. They wait in a
// queue per station and direction of travel. Whenever a train leaves a station
// (from the timetable, delays included), passengers for that stop get off — finishing or joining the
// queue for their next leg — and waiting passengers board up to the train's capacity.
//
// advance(t0, t1) processes everything in (t0, t1]; it is cheap enough to call
// every frame, and works with large steps too (e.g. warm-up).

import { BASE_SPAWN_RATE, BUS, CROWD, MAX_WAIT, RIDERSHIP, STATION_DEMAND, TRAIN_CAPACITY } from './config.js';
import { busKey, busPace, busRoom, busWait } from './buses.js';
import { createHeap } from './heap.js';
import { demandFactor } from './demand.js';
import { cancelledAt, forEachTrip, realTime, shiftsOf, tripsFrom, waitAt } from './scheduler.js';
import { createLoadRecorder } from './loads.js';
import { createCrossingRecorder } from './crossings.js';
import { createRidership } from './ridership.js';
import { createTripModel } from './trips.js';
import { createTripPairs } from './tripPairs.js';

// Things that happen between t0 and t1, in order (those at the same moment as they came). They are
// spread over the time fairly evenly, thousands of them: each goes to its place by its time, and those
// around it are put right one by one, which takes a fifth of the time a sort does.
export function byTime(events, t0, t1) {
  const n = events.length;
  if (n < 2) return events;
  const place = new Int32Array(n);
  const first = new Int32Array(n + 1); // (as many places as events)
  const scale = (n - 1) / (t1 - t0);
  for (let i = 0; i < n; i++) {
    const at = Math.max(0, Math.min(n - 1, Math.floor((events[i].time - t0) * scale)));
    place[i] = at;
    first[at + 1]++;
  }
  for (let k = 1; k <= n; k++) first[k] += first[k - 1];
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[first[place[i]]++] = events[i];
  for (let i = 1; i < n; i++) {
    const e = out[i];
    let k = i;
    while (k > 0 && out[k - 1].time > e.time) {
      out[k] = out[k - 1];
      k--;
    }
    out[k] = e;
  }
  return out;
}

export function boardingExtension(waiting, alighting, capacity) {
  return Math.min(20, Math.max(0, Math.ceil(30 * ((waiting + alighting) / capacity - 0.15))));
}

// options: { places, demand, ridership (trips.js; ridership: data/ridership.json, ridership.js),
//   timed (closures for part of the day, timedClosures.js) }. People whose station is shut when they
// set off start from the nearest open one, and those going to one get off there.
export function createPassengerSim(network, services, router, options = {}) {
  const stationIds = [...network.stations.keys()];
  const timed = options.timed?.applied.length ? options.timed : null;
  // Line by direction key ("M2-0"): queues are per line + direction, not per pattern.
  const lineByDirKey = new Map(services.map((s) => [s.dirKey, s.line]));
  const servicesByDirKey = new Map();
  for (const s of services) {
    if (!servicesByDirKey.has(s.dirKey)) servicesByDirKey.set(s.dirKey, []);
    servicesByDirKey.get(s.dirKey).push(s);
  }
  // Seconds until the next train in direction dirKey leaves stationId (any pattern).
  const waitFor = (dirKey, stationId, t) => waitOf(leaving(dirKey, stationId), t);
  // The services that leave it that way, and at which stop: [{ svc, i, asked, next }].
  const departures = new Map(); // dirKey -> Map(station id -> them)
  function leaving(dirKey, stationId) {
    let known = departures.get(dirKey);
    if (!known) departures.set(dirKey, (known = new Map()));
    let out = known.get(stationId);
    if (out) return out;
    known.set(stationId, (out = []));
    for (const svc of servicesByDirKey.get(dirKey) ?? []) {
      const i = svc.stopIndex.get(stationId);
      if (i !== undefined && i < svc.profile.stops.length - 1) out.push({ svc, i, asked: Infinity, next: -Infinity });
    }
    return out;
  }
  function waitOf(list, t) {
    let best = Infinity;
    for (const x of list) {
      const { svc } = x;
      if (svc.maxDelay || svc.dropped || svc.cancel) {
        best = Math.min(best, waitAt(svc, x.i, t));
        continue;
      }
      // (By its timetable: the next train after `asked` is the next one until it has gone.)
      if (!(t >= x.asked && t <= x.next)) {
        x.next = t + waitAt(svc, x.i, t);
        x.asked = x.next === Infinity ? Infinity : t; // (none soon: look again)
      }
      best = Math.min(best, x.next - t);
    }
    return best;
  }

  // Bigger stations generate and attract more trips; tram stops far fewer than metro stations.
  const lineByCode = new Map(network.lines.map((l) => [l.code, l]));
  const demandOf = (code) => {
    const l = lineByCode.get(code);
    return l.demandWeight ?? STATION_DEMAND[l.type] ?? 1;
  };
  const weights = stationIds.map((id) => {
    const s = network.stations.get(id);
    const typeFactor = Math.max(...s.lines.map(demandOf));
    return typeFactor * (1 + 1.5 * (s.lines.length - 1) + 0.5 * s.transfers.size);
  });
  // How long people wait for a train before they give up (sweep) or don't set off that way
  // (start): MAX_WAIT, or a minute more than the longest gap in the line's timetable (an
  // hourly ferry runs every 84 minutes off peak: that is a wait, not the end of service).
  // Lines with a real timetable get MAX_WAIT: some boats leave only a few times a day, hours
  // apart, and nobody waits half a day at the pier (the other lines' gaps are well under it).
  const patience = new Map();
  for (const svc of services) {
    if (svc.timetabled) continue;
    let gap = 0;
    for (const starts of Object.values(svc.allStarts ?? svc.starts)) for (let k = 1; k < starts.length; k++) gap = Math.max(gap, starts[k] - starts[k - 1]);
    patience.set(svc.dirKey, Math.max(patience.get(svc.dirKey) ?? MAX_WAIT, gap + 60));
  }
  const tooLong = (dirKey, wait) => wait > (patience.get(dirKey) ?? MAX_WAIT);

  // Route choice knows the time: every CLOSED_EVERY seconds, the stops a line leaves in a
  // direction with no train there for longer than that (after the last one of the night,
  // before the first) are taken out of the router (router.without) until the next look,
  // judged at the end of that stretch of time.
  const CLOSED_EVERY = 300;
  const stopsByDirKey = new Map(); // dirKey -> stations a train leaves that way
  for (const svc of services) {
    if (!stopsByDirKey.has(svc.dirKey)) stopsByDirKey.set(svc.dirKey, new Set());
    const ids = stopsByDirKey.get(svc.dirKey);
    svc.profile.stops.slice(0, -1).forEach((stop) => ids.add(stop.station.id));
  }
  let closedSlot = null;
  let closedNow = []; // [[dirKey, stationId]]
  let routes = router; // router.without(closedNow, [], crowd)
  let crowd = null; // { key, factor(svc, i) } (CROWD), or null while nothing is crowded
  let crowdSlot = null;
  let crowded = 0; // stretches (each way) over CROWD.from full lately

  // İETT buses fill up. Each line and direction has room for busRoom(link, t) real people an
  // hour on top of its own riders (buses.js, as in closure estimates); once that many have
  // boarded it in an hour (each simulated passenger counting RIDERSHIP.scale), it is full until
  // the hour is out: people reaching its stop go another way from there. (New trips are still
  // planned with it: a router without each full bus would mean every route worked out again
  // whenever one fills.)
  const busBoarded = new Map(); // "busKey|hour" -> simulated passengers boarded
  let busHour = null;
  let fullBuses = []; // busKeys full this hour
  const turnedAway = new Map(); // busKey -> { code, n } this hour (the overview)
  const roomOf = (link, hour) => busRoom(link, hour * 3600) / RIDERSHIP.scale;

  function updateClosed(t) {
    const hour = Math.floor(t / 3600);
    let changed = false;
    if (hour !== busHour) {
      busHour = hour;
      fullBuses = [];
      turnedAway.clear();
      for (const k of busBoarded.keys()) if (Number(k.slice(k.lastIndexOf('|') + 1)) < hour) busBoarded.delete(k);
      changed = true;
    }
    const slot = Math.floor(t / CLOSED_EVERY);
    if (slot !== closedSlot) {
      closedSlot = slot;
      const at = (slot + 1) * CLOSED_EVERY;
      closedNow = [];
      for (const [dirKey, ids] of stopsByDirKey) for (const id of ids) if (tooLong(dirKey, waitFor(dirKey, id, at))) closedNow.push([dirKey, id]);
      if (timed) closedNow.push(...timed.blockedAt(at).filter(([dirKey]) => dirKey === ''));
      changed = true;
    }
    if (updateCrowd(t)) changed = true;
    if (changed) routes = router.without(closedNow, [], crowd);
  }

  // How full each stretch has been each way lately (loads.js), as a factor on its minutes.
  function updateCrowd(t) {
    const slot = Math.floor(t / CROWD.every);
    if (slot === crowdSlot) return false;
    crowdSlot = slot;
    const factors = new Map(); // line code -> Float32Array(segment × 2 + direction)
    crowded = 0;
    for (const line of network.lines) {
      const x = loads.sum(line.code, t - CROWD.window, t, t);
      if (!x || x.seconds < CROWD.window / 2) continue;
      let f = null;
      for (let k = 0; k < x.vol.length; k++) {
        if (!(x.cap[k] > 0)) continue;
        const over = (x.vol[k] / x.cap[k] - CROWD.from) / (1 - CROWD.from);
        if (over <= 0) continue;
        f ??= new Float32Array(x.vol.length).fill(1);
        f[k] = 1 + CROWD.max * Math.min(1, over);
        crowded++;
      }
      if (f) factors.set(line.code, f);
    }
    const before = crowd;
    crowd = factors.size
      ? {
          key: String(slot),
          factor(svc, i) {
            const f = factors.get(svc.line.code);
            if (!f) return 1;
            const idx = lineIndex.get(svc.line.code);
            const stops = svc.profile.stops;
            const a = idx.get(stops[i].station.id);
            const b = idx.get(stops[i + 1].station.id);
            if (a === undefined || b === undefined) return 1;
            const seg = svc.line.loop ? a : Math.min(a, b);
            return f[seg * 2 + (svc.dir === 1 ? 1 : 0)] ?? 1;
          },
        }
      : null;
    return Boolean(before || crowd);
  }

  // Is there room on bus `link` for someone boarding at `time`? Counts them in if so.
  function boardBus(link, time) {
    const hour = Math.floor(time / 3600);
    const bk = busKey(link);
    const k = `${bk}|${hour}`;
    const n = busBoarded.get(k) ?? 0;
    const room = roomOf(link, hour);
    if (n >= room) return false;
    busBoarded.set(k, n + 1);
    if (n + 1 >= room && hour === busHour && !fullBuses.includes(bk)) fullBuses = [...fullBuses, bk];
    return true;
  }

  const ridership = createRidership(options.ridership, stationIds, weights);
  const pairs = ridership && createTripPairs({ zones: options.ridership.zones, network, stationIds, router, ridership: options.ridership });
  const tripModel = createTripModel(network, stationIds, weights, { ...options, ridership, pairs, costOf: (o, d) => routes.cost(o, d) });

  // Trips started per station and hour of the current simulated day, to compare with the
  // real numbers (station panel).
  const startsByHour = new Map(stationIds.map((id) => [id, new Float32Array(24)]));
  let startsDay = null;
  let startsFrom = 0; // when counting began that day (after a jump in time: mid-day)
  function countStart(stationId, time) {
    const day = Math.floor(time / 86400);
    if (day !== startsDay) {
      startsFrom = startsDay === day - 1 ? day * 86400 : time;
      startsDay = day;
      for (const a of startsByHour.values()) a.fill(0);
    }
    startsByHour.get(stationId)[Math.floor((time - day * 86400) / 3600)]++;
  }

  // Simulated passengers a vehicle holds: its real capacity over the passengers each
  // simulated one stands for (RIDERSHIP.scale: one).
  const lineCapacity = (line) => Math.max(1, Math.round((line.capacity ?? TRAIN_CAPACITY[line.type] ?? TRAIN_CAPACITY.metro) / RIDERSHIP.scale));
  const capacityOf = (svc) => lineCapacity(svc.line);

  // Passengers on board between stations, per line and direction (the line panel's load profile).
  const loads = createLoadRecorder(network);
  // People crossing the Bosphorus, on what and between which districts (counted as loads are).
  const crossings = createCrossingRecorder(network, options.places, () => loads.since());

  const queues = new Map(stationIds.map((id) => [id, new Map()])); // station -> dirKey -> [passenger]
  const waitingCount = new Map(stationIds.map((id) => [id, 0]));
  const trips = new Map(); // trip id -> { load, byStop: Map(stationId -> [passenger]) }
  // spawned = waiting + onBoard + walking + arrived + gaveUp
  // (toWork / toHome: how many of the spawned are commuting; the rest are other trips.)
  // (event / eventArrived: trips added by an event day, events.js, and how many got there.)
  // (onBus: on an İETT bus between two stations, data/buses.json; not counted in walking.)
  // (busFull: people who found their İETT bus full and went another way.)
  // (rerouted: people whose boat or cable car was cancelled by the weather at sea, seaWeather.js,
  // or whose train by a closure for part of the day, timedClosures.js, and who went another way
  // from where they were; the rest of them are in gaveUp.)
  const stats = { spawned: 0, waiting: 0, onBoard: 0, walking: 0, onBus: 0, arrived: 0, gaveUp: 0, travelTimeSum: 0, toWork: 0, toHome: 0, event: 0, eventArrived: 0, busFull: 0, rerouted: 0 };
  let extraTrips = null; // (t0, t1) -> [{ origin, dest, born, event }]: trips on top of the usual ones
  const walkers = createHeap(); // { p, from, start, at, to, bus }: passengers walking to a nearby station (or on a bus)

  // A way walked between two stations, one object for everyone on it: { from, to }. What draws them
  // (render/extras.js) keeps where it is on the screen there.
  const ways = new Map(); // from -> Map(to -> way)
  function wayOf(from, to) {
    let m = ways.get(from);
    if (!m) ways.set(from, (m = new Map()));
    let way = m.get(to);
    if (!way) m.set(to, (way = { from, to }));
    return way;
  }

  // One passenger followed ("follow a passenger", the rider panel): what happens to them is
  // written down as it happens, p.log = [{ t, kind, … }]:
  //   start { at } · wait { at, line, svcId, to } · board { at, trip, line, svcId, to, toward }
  //   alight { at } · walk / bus { from, to, until, code } · arrived · gaveUp · rerouted { at }
  let tracked = null;
  const note = (p, e) => {
    if (p === tracked) p.log.push(e);
  };

  function finish(p, time) {
    if (p === tracked) note(p, { t: time, kind: 'arrived', at: p.dest });
    stats.arrived++;
    if (p.event) stats.eventArrived++;
    stats.travelTimeSum += time - p.born;
  }

  // Start leg p.leg at stationId: queue for the train, or walk to the next station. A bus
  // takes its ride plus the wait at that hour (buses.js); with none for an hour, they give up.
  function proceed(p, stationId, time) {
    const leg = p.route[p.leg];
    if (leg.walk) {
      let seconds = leg.seconds;
      if (leg.bus) {
        const wait = busWait(leg.link, leg.at, time + BUS.access / 2);
        if (wait > MAX_WAIT) {
          stats.gaveUp++;
          note(p, { t: time, kind: 'gaveUp', at: stationId });
          return;
        }
        // Full this hour: another way from here, if there is one that runs (else they squeeze on).
        if (!boardBus(leg.link, time + BUS.access / 2 + wait) && (p.busTries ?? 0) < 3) {
          const bk = busKey(leg.link);
          const other = router.without(closedNow, fullBuses.includes(bk) ? fullBuses : [...fullBuses, bk], crowd).route(stationId, p.dest);
          if (other?.length && !missing(other, time)) {
            const x = turnedAway.get(bk) ?? { code: leg.bus, n: 0 };
            x.n++;
            turnedAway.set(bk, x);
            stats.busFull++;
            p.busTries = (p.busTries ?? 0) + 1;
            note(p, { t: time, kind: 'busFull', at: stationId, code: leg.bus });
            p.route = other;
            p.leg = 0;
            proceed(p, stationId, time);
            return;
          }
        }
        seconds = BUS.access + wait + leg.ride * busPace(leg.link, time + BUS.access / 2 + wait - leg.link.stops[leg.at][1]);
        crossings.bus(leg, stationId, time, wait, p);
      }
      walkers.push(time + seconds, { p, from: stationId, start: time, at: time + seconds, to: leg.to, bus: Boolean(leg.bus), way: wayOf(stationId, leg.to) });
      if (p === tracked) note(p, { t: time, kind: leg.bus ? 'bus' : 'walk', from: stationId, to: leg.to, until: time + seconds, code: leg.bus ?? null });
      if (leg.bus) stats.onBus++;
      else stats.walking++;
    } else {
      enqueue(p, stationId);
      if (p === tracked) note(p, { t: time, kind: 'wait', at: stationId, line: leg.line, svcId: leg.svcId, to: leg.to });
    }
  }

  function releaseWalkers(t) {
    while (walkers.size && walkers.peek() <= t) {
      const w = walkers.pop();
      if (w.bus) stats.onBus--;
      else stats.walking--;
      if (w.to === w.p.dest) finish(w.p, w.at);
      else {
        w.p.leg++;
        proceed(w.p, w.to, w.at);
      }
    }
  }

  function enqueue(p, stationId) {
    const svcId = p.route[p.leg].svcId;
    const byService = queues.get(stationId);
    const queue = byService.get(svcId);
    if (queue) queue.push(p);
    else byService.set(svcId, [p]);
    waitingCount.set(stationId, waitingCount.get(stationId) + 1);
    stats.waiting++;
  }

  function spawn(t0, t1, events) {
    updateClosed(t0);
    const expected = BASE_SPAWN_RATE * demandFactor((t0 + t1) / 2) * (t1 - t0);
    let n = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
    while (n-- > 0) {
      const born = t0 + Math.random() * (t1 - t0);
      const trip = tripModel.pick(born);
      if (trip) events.push({ time: born, trip });
    }
    if (extraTrips) for (const trip of extraTrips(t0, t1)) events.push({ time: trip.born, trip });
  }

  // Seconds on board for a ride leg, by the timetable (0 if no pattern has both stops in order).
  // (Kept with the leg, as are the trains that go there: everyone going the same way has the same leg,
  // routing.js.)
  const rideSeconds = (leg) => (leg.aboard ??= secondsAboard(leg));
  function secondsAboard(leg) {
    for (const svc of servicesByDirKey.get(leg.svcId) ?? []) {
      const i = svc.stopIndex.get(leg.from);
      const j = svc.stopIndex.get(leg.to);
      if (i !== undefined && j !== undefined && j > i) return svc.profile.stops[j].arrive - svc.profile.stops[i].depart;
    }
    return 0;
  }

  // Follows a route from `born` by the timetable (walks and buses as they take): the first
  // ride with no train by the time they get there, [dirKey, stationId]; 'bus' for a bus leg
  // with none; null if every leg runs.
  function missing(route, born) {
    let t = born;
    for (const leg of route) {
      if (leg.walk) {
        if (!leg.bus) {
          t += leg.seconds;
          continue;
        }
        const wait = busWait(leg.link, leg.at, t + BUS.access / 2);
        if (wait > MAX_WAIT) return 'bus';
        t += BUS.access + wait + leg.ride * busPace(leg.link, t + BUS.access / 2 + wait - leg.link.stops[leg.at][1]);
        continue;
      }
      const wait = waitOf((leg.trains ??= leaving(leg.svcId, leg.from)), t);
      if (tooLong(leg.svcId, wait)) return [leg.svcId, leg.from];
      t += wait + rideSeconds(leg);
    }
    return null;
  }

  function start(trip, born) {
    let { origin, dest } = trip;
    if (timed) {
      if (timed.isShut(origin, born)) origin = timed.substitute(origin, born)?.id;
      const there = origin ? born + (router.cost(origin, dest)?.seconds ?? 0) : born;
      if (timed.isShut(dest, there)) dest = timed.substitute(dest, there)?.id;
      if (!origin || !dest || origin === dest) return;
    }
    let route = routes.route(origin, dest);
    // A ride on the way has no train by the time they would reach it (the last one gone): the
    // way round it, twice at most; with none, this trip isn't made by rail.
    let off = closedNow;
    for (let tries = 0; ; tries++) {
      if (!route || route.length === 0) return;
      const miss = missing(route, born);
      if (!miss) break;
      if (miss === 'bus' || tries === 2) return;
      off = [...off, miss];
      route = router.without(off, [], crowd).route(origin, dest);
    }
    stats.spawned++;
    countStart(origin, born);
    if (trip.kind === 'work') stats.toWork++;
    else if (trip.kind === 'home') stats.toHome++;
    if (trip.event) stats.event++;
    proceed({ route, leg: 0, origin, dest, born, event: Boolean(trip.event) }, origin, born);
  }

  // Is stationId on the leg's line between its from and to stops (i.e. still on the way)?
  const lineIndex = new Map(network.lines.map((l) => [l.code, new Map(l.stationIds.map((id, i) => [id, i]))]));
  function isAlongLeg(leg, stationId) {
    const idx = lineIndex.get(leg.line);
    const a = idx?.get(leg.from);
    const b = idx?.get(leg.to);
    const s = idx?.get(stationId);
    if (a === undefined || b === undefined || s === undefined) return false;
    return (s - a) * (b - s) > 0;
  }

  function arrive(p, stationId, time) {
    if (stationId === p.dest) return finish(p, time);
    const leg = p.route[p.leg];
    if (leg.to === stationId && p.leg < p.route.length - 1) {
      p.leg++;
    } else if (timed?.isShut(leg.to, time)) {
      // Where they were going to get off has shut meanwhile: the train goes through it.
      return goRound(p, stationId, time);
    } else if (!leg.walk && isAlongLeg(leg, stationId)) {
      // A short-turn train ended before this leg's stop: keep the leg, wait here for the next train.
    } else {
      // Left on board at the end of a trip (e.g. a loop line passing its start
      // station): continue from here with a fresh route.
      p.route = routes.route(stationId, p.dest);
      p.leg = 0;
      if (!p.route?.length) {
        stats.gaveUp++;
        note(p, { t: time, kind: 'gaveUp', at: stationId });
        return;
      }
    }
    proceed(p, stationId, time);
  }

  // A closure for part of the day is in their way at stationId: on from there another way (from a
  // station that has shut, walking to the nearest open one first), or they give up.
  function goRound(p, stationId, time) {
    updateClosed(time);
    if (timed.isShut(p.dest, time)) p.dest = timed.substitute(p.dest, time)?.id ?? p.dest;
    if (p.dest === stationId) return finish(p, time);
    let route = routes.route(stationId, p.dest);
    const sub = timed.isShut(stationId, time) ? timed.substitute(stationId, time) : null;
    if (sub && (!route?.length || missing(route, time))) {
      const on = sub.id === p.dest ? [] : routes.route(sub.id, p.dest);
      route = on && [{ walk: true, from: stationId, to: sub.id, seconds: sub.seconds }, ...on];
    }
    if (!route?.length || missing(route, time)) {
      stats.gaveUp++;
      note(p, { t: time, kind: 'gaveUp', at: stationId });
      return;
    }
    stats.rerouted++;
    note(p, { t: time, kind: 'rerouted', at: stationId });
    p.route = route;
    p.leg = 0;
    proceed(p, stationId, time);
  }
  // Where someone going to `to` gets off a vehicle of svc they board at stop i: there; at the stop
  // before it where it is passed without stopping (the one after it when that is where they
  // are); at the last stop of one that ends sooner.
  function alightStop(svc, i, to) {
    const { stops } = svc.profile;
    if ((svc.stopIndex.get(to) ?? -1) > i) return to;
    for (let k = i; svc.part && k < stops.length - 1; k++) if (stops[k].via?.includes(to)) return stops[k === i ? k + 1 : k].station.id;
    return stops.at(-1).station.id;
  }

  // A train of `svc` (trip number k) leaves stop i at `time`.
  function onDeparture(svc, k, i, time) {
    const stops = svc.profile.stops;
    const stationId = stops[i].station.id;
    const isLast = i === stops.length - 1;
    const tripId = `${svc.id}-${k}`;

    let trip = trips.get(tripId);
    if (!trip) {
      if (isLast) return;
      trip = { load: 0, byStop: new Map() };
      trips.set(tripId, trip);
    }

    // Alight.
    const leaving = trip.byStop.get(stationId);
    if (leaving) {
      trip.byStop.delete(stationId);
      trip.load -= leaving.length;
      stats.onBoard -= leaving.length;
      for (const p of leaving) {
        if (p === tracked) note(p, { t: time, kind: 'alight', at: stationId });
        arrive(p, stationId, time);
      }
    }

    if (isLast) {
      // Everyone still aboard leaves at the terminus (normally nobody is left).
      for (const rest of trip.byStop.values()) {
        trip.load -= rest.length;
        stats.onBoard -= rest.length;
        for (const p of rest) {
          if (p === tracked) note(p, { t: time, kind: 'alight', at: stationId });
          arrive(p, stationId, time);
        }
      }
      trips.delete(tripId);
      return;
    }

    // Board, first come first served, up to capacity. Everyone heading this way takes
    // the train; if it ends before their stop they get off at its last stop and wait
    // for the next one there.
    const queue = queues.get(stationId).get(svc.dirKey);
    if (queue?.length) {
      const boarding = queue.splice(0, Math.max(0, capacityOf(svc) - trip.load));
      for (const p of boarding) {
        const alightAt = alightStop(svc, i, p.route[p.leg].to);
        const off = trip.byStop.get(alightAt);
        if (off) off.push(p);
        else trip.byStop.set(alightAt, [p]);
        crossings.board(svc, i, alightAt, time, p);
        if (p === tracked) note(p, { t: time, kind: 'board', at: stationId, trip: tripId, line: svc.line.code, svcId: svc.dirKey, to: alightAt, toward: svc.loop ? null : stops[stops.length - 1].station.id });
      }
      trip.load += boarding.length;
      stats.onBoard += boarding.length;
      stats.waiting -= boarding.length;
      waitingCount.set(stationId, waitingCount.get(stationId) - boarding.length);
    }
    // On board to the next station.
    loads.record(svc, i, trip.load, capacityOf(svc), time);
  }

  // After the last train, people still waiting for one give up (checked every few
  // simulated minutes): queues whose next train is further away than their patience are cleared.
  // Where the weather at sea has cancelled the boats (svc.cancel), they go another way from
  // there if one runs (the router has left out the pier by now: updateClosed), and so where a
  // closure for part of the day has stopped the trains.
  const SWEEP_EVERY = 300;
  let lastSweep = -Infinity;
  const weatherHit = new Set(services.filter((s) => s.cancel).map((s) => s.dirKey));
  function sweep(t) {
    if (t - lastSweep < SWEEP_EVERY) return;
    lastSweep = t;
    for (const [stationId, byService] of queues) {
      for (const [dirKey, q] of byService) {
        if (!q.length || !tooLong(dirKey, waitFor(dirKey, stationId, t))) continue;
        const left = q.splice(0);
        stats.waiting -= left.length;
        waitingCount.set(stationId, waitingCount.get(stationId) - left.length);
        if (timed && servicesByDirKey.get(dirKey).some((s) => s.when && !s.part && cancelledAt(s, t))) {
          for (const p of left) goRound(p, stationId, t);
          continue;
        }
        if (!weatherHit.has(dirKey)) {
          stats.gaveUp += left.length;
          for (const p of left) note(p, { t, kind: 'gaveUp', at: stationId });
          continue;
        }
        updateClosed(t);
        for (const p of left) {
          const other = routes.route(stationId, p.dest);
          if (!other?.length || other[0].svcId === dirKey || missing(other, t)) {
            stats.gaveUp++;
            note(p, { t, kind: 'gaveUp', at: stationId });
            continue;
          }
          stats.rerouted++;
          note(p, { t, kind: 'rerouted', at: stationId });
          p.route = other;
          p.leg = 0;
          proceed(p, stationId, t);
        }
      }
    }
  }

  // Sample the queue shortly after arrival. Freeze the resulting extension
  // once per stop so every consumer uses the same departure. Keep a margin
  // to the following train and never apply this during an incident.
  function extend(svc, k, start, i, now) {
    const stop = svc.profile.stops[i];
    const id = stop.station.id;
    const waiting = queues.get(id).get(svc.dirKey)?.length ?? 0;
    const leaving = trips.get(svc.id + '-' + k)?.byStop.get(id)?.length ?? 0;
    const extra = boardingExtension(waiting, leaving, capacityOf(svc));
    if (!extra || svc.delays?.has(k)) return;
    const list = svc.boarding.get(k) ?? [];
    const used = list.reduce((total, s) => total + s.delay, 0);
    const next = tripsFrom(svc, start + 0.01, 1)[0];
    const room = next ? next.start - start - (svc.dispatch?.gap ?? 60) : 45;
    const delay = Math.floor(Math.min(extra, Math.min(45, room) - used));
    if (delay <= 0) return;
    list.push({ from: stop.depart - 3, delay, known: now, boarding: true, index: i });
    svc.boarding.set(k, list);
    svc.maxDelay = Math.max(svc.maxDelay ?? 0, 45);
  }
  const variable = services.filter((s) => s.boarding);
  let pruneAt = -Infinity;
  function advance(t0, t1) {
    if (variable.length && t1 > t0 + 5) {
      for (let t = t0; t < t1; t += 5) advance(t, Math.min(t + 5, t1));
      return;
    }
    if (variable.length && t0 >= pruneAt) {
      pruneAt = t0 + 3600;
      for (const svc of variable) for (const [k, list] of svc.boarding) {
        if (list.at(-1).known < t0 - 86400) svc.boarding.delete(k);
      }
    }
    if (!(t1 > t0)) return;
    // Starts precede departures on a tie. A walk or bus leg can end within this same step.
    const events = [];
    spawn(t0, t1, events);
    for (const svc of services) {
      const { profile } = svc;
      // (Delayed trips leave later: look back by the largest delay.)
      forEachTrip(svc, t0 - profile.duration - (svc.maxDelay ?? 0), t1, (k, start) => {
        const shifts = svc.maxDelay ? shiftsOf(svc, k) : null;
        // Departures stay in order even with delays. Skip stops already passed.
        const { stops } = profile;
        let lo = 0;
        let hi = stops.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (start + realTime(shifts, stops[mid].depart) <= t0) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo; i < stops.length; i++) {
          if (svc.boarding && i < stops.length - 1 && stops[i].depart - stops[i].arrive > 10) {
            const check = start + realTime(shifts, stops[i].arrive) + 2;
            if (check > t0 && check <= t1) events.push({ time: check, svc, k, i, start, check: true });
          }
          const time = start + realTime(shifts, stops[i].depart);
          if (time > t1) break;
          events.push({ time, svc, k, i });
        }
      });
    }
    for (const e of byTime(events, t0, t1)) {
      releaseWalkers(e.time);
      if (e.trip) start(e.trip, e.time);
      else if (e.check) extend(e.svc, e.k, e.start, e.i, e.time);
      else onDeparture(e.svc, e.k, e.i, e.time);
    }
    releaseWalkers(t1);
    sweep(t1);
  }

  // Start over (after jumping to another time of day): empty network, zero totals.
  function reset() {
    for (const svc of variable) svc.boarding.clear();
    pruneAt = -Infinity;
    tracked = null;
    // (The routes keep these lists: emptied of times, not replaced. Another date can have another timetable.)
    for (const known of departures.values()) for (const list of known.values()) for (const x of list) Object.assign(x, { asked: Infinity, next: -Infinity });
    for (const byService of queues.values()) byService.clear();
    for (const id of stationIds) waitingCount.set(id, 0);
    trips.clear();
    walkers.clear();
    for (const k of Object.keys(stats)) stats[k] = 0;
    lastSweep = -Infinity;
    closedSlot = null;
    crowdSlot = null;
    crowd = null;
    crowded = 0;
    busHour = null;
    busBoarded.clear();
    startsDay = null;
    loads.reset();
    crossings.reset();
  }

  // Follow someone waiting at time t: preferably at the start of a journey with a change or
  // more (more to see), picked at random. Returns them, or null when nobody is waiting.
  function track(t) {
    const pools = [[], [], []]; // starting with 2+ rides, starting, anyone waiting
    for (const [stationId, byService] of queues) {
      for (const q of byService.values()) {
        for (const p of q) {
          const starting = p.leg === 0 && stationId === p.origin && t - p.born < 600;
          const rides = p.route.filter((l) => !l.walk).length;
          const entry = { p, stationId };
          if (starting && rides >= 2) pools[0].push(entry);
          else if (starting) pools[1].push(entry);
          else pools[2].push(entry);
        }
      }
    }
    const pool = pools.find((x) => x.length);
    if (!pool) return null;
    const { p, stationId } = pool[Math.floor(Math.random() * pool.length)];
    const leg = p.route[p.leg];
    const fromStart = p.leg === 0 && stationId === p.origin;
    p.log = [
      { t: p.born, kind: 'start', at: p.origin, joined: !fromStart ? t : null },
      { t: fromStart ? p.born : t, kind: 'wait', at: stationId, line: leg.line, svcId: leg.svcId, to: leg.to },
    ];
    tracked = p;
    return p;
  }

  return {
    advance,
    reset,
    track,
    // The passenger followed (track), with .log, .route, .origin, .dest, .born; or null.
    tracked: () => tracked,
    untrack() {
      tracked = null;
    },
    // The weather at sea changed (svc.cancel on the services): look again at once.
    weatherChanged() {
      weatherHit.clear();
      for (const s of services) if (s.cancel) weatherHit.add(s.dirKey);
      closedSlot = null;
      lastSweep = -Infinity;
    },
    // Trips on top of the usual ones (an event day, events.js); null for none.
    setExtraTrips(fn) {
      extraTrips = fn;
    },
    stats,
    // How much of the room an İETT bus link has for rail passengers this hour is taken (0..1+).
    busFill: (link, t) => {
      const hour = Math.floor(t / 3600);
      const room = roomOf(link, hour);
      return room > 0 ? (busBoarded.get(`${busKey(link)}|${hour}`) ?? 0) / room : 0;
    },
    // People walking between stations (not those on a bus): [{ way ({ from, to }: station ids, the same
    // object for all on it), start, at (when they arrive), p: { born: when their trip started } }].
    walkersNow() {
      const out = [];
      walkers.forEach((w) => {
        if (!w.bus && w.at > w.start) out.push(w);
      });
      return out;
    },
    // Stretches of line (each way) that people now choose around for crowding (CROWD).
    crowded: () => crowded,
    // İETT buses full this hour, most people turned away first: [{ code, n }].
    fullBuses: () => [...turnedAway.values()].sort((a, b) => b.n - a.n),
    waitingCount,
    loadOf: (tripId) => trips.get(tripId)?.load ?? 0,
    // Passengers on board between stations over a stretch of time (loads.js).
    loads,
    // People crossing the Bosphorus (crossings.js).
    crossings,
    // Passengers on a trip who will get off at stationId.
    alightingAt: (tripId, stationId) => trips.get(tripId)?.byStop.get(stationId)?.length ?? 0,
    // Busiest direction's queue as a fraction of one train's capacity.
    crowdLevel(stationId) {
      let level = 0;
      for (const [svcId, q] of queues.get(stationId)) {
        if (q.length) level = Math.max(level, q.length / lineCapacity(lineByDirKey.get(svcId)));
      }
      return level;
    },
    capacityOf,
    // District of a station and its homes/jobs (trips.js), or null.
    areaOf: (stationId) => tripModel.areaOf(stationId),
    tripMix: (t) => tripModel.mix(t),
    // One trip as the simulation would start it at time t: { origin, dest } or null.
    sampleTrip: (t) => tripModel.pick(t),
    // Real passenger numbers (ridership.js), or null without data/ridership.json.
    ridership,
    // Trips started at a station in each hour of the simulated day of time t:
    // { hours, from } (counted since time `from`), or null for another day.
    startsOn(stationId, time) {
      return Math.floor(time / 86400) === startsDay ? { hours: startsByHour.get(stationId), from: startsFrom } : null;
    },
    // [{ svcId, count }] for one station, busiest first.
    waitingByService(stationId) {
      return [...queues.get(stationId)]
        .map(([svcId, q]) => ({ svcId, count: q.length }))
        .filter((x) => x.count > 0)
        .sort((a, b) => b.count - a.count);
    },
  };
}
