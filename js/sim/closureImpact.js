// What a closure costs (overview panel, "Closure impact"): a rough estimate from a sample of
// the trips people make on the network as it was (where and when real passengers board,
// ridership.js), each routed before and with the closure (routing.js: fastest route by
// running times, changes, walks and İETT buses; waiting and crowding left out). Passengers
// of a closed station walk to the nearest open one first (closures.js substitutes).
//
// İETT buses have room for only so many (buses.js busRoom: the buses that hour × BUS.vehicle
// × BUS.spare, on top of the riders they had before), and so has every stretch of line:
// its trains, boats or Metrobüs vehicles that hour × their capacity (lineRoom; at least
// the riders it had before, as the sampled trips can run over it already). Where more want
// a bus or a stretch than that, the share that doesn't fit is routed again without the
// buses and stretches full in that hour, until none is over (the next one may fill up too); where
// that takes more than QUEUE longer, or there is no other way, they wait for room instead.
//
// Closures for part of the day (timed, timedClosures.js) are in the way of the trips halfway
// at those hours: routed without what is shut then, from and to the nearest open stations.
//
// estimateClosure({ sampleTrip, rate, scale, router, baseRouter, routerWithout, substitutes,
//                   labelOf, dayStart, samples })
//   sampleTrip(t): { origin, dest } | null on the network before; rate(t): simulated
//   passengers per second; scale: real passengers per simulated one;
//   routerWithout(Set of busKeys, [[dirKey, stationId]]): `router` without those buses and
//   the rides leaving those stops that way (optional: without it nothing has a limit);
//   lineRoom(dirKey, stationId, t): real passengers an hour the vehicles leaving that stop
//   that way can carry in the hour of t (Infinity: no limit; optional); labelOf(code): the
//   line a code belongs to (split lines count as one).
// -> { affected: trips a day that take longer, share: of all trips, extraMinutes: average per
//      affected trip, extraHours: per day, stranded: trips a day with no way left,
//      busier: [{ code, riders: more a day }] (top 5; an İETT bus as "bus:<line>"),
//      fullBuses: [line] (buses that fill up, most turned away first),
//      fullLines: [line] (lines with a stretch that fills up, the same) }

import { busKey, busRoom } from './buses.js';
import { TRAIN_CAPACITY } from './config.js';
import { startsOn } from './scheduler.js';

const DAY = 86400;

// lineRoom for a network's services (scheduler.js): the departures that hour of every
// service leaving that stop that way × the line's capacity (real passengers).
export function lineRoomOf(services) {
  const at = new Map(); // "dirKey|stationId" -> [{ svc, depart }]
  for (const svc of services) {
    const stops = svc.profile.stops;
    for (let i = 0; i + 1 < stops.length; i++) {
      // (Those it passes without stopping too: timedClosures.js.)
      for (const id of [stops[i].station.id, ...(stops[i].via ?? [])]) {
        const k = `${svc.dirKey}|${id}`;
        if (!at.has(k)) at.set(k, []);
        at.get(k).push({ svc, depart: stops[i].depart });
      }
    }
  }
  const count = (starts, a, b) => {
    const lb = (x) => {
      let lo = 0;
      let hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] < x) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    return lb(b) - lb(a);
  };
  return (dirKey, stationId, t) => {
    const list = at.get(`${dirKey}|${stationId}`);
    if (!list) return Infinity;
    const d = Math.floor(t / DAY);
    const h0 = Math.floor(t / 3600) * 3600 - d * DAY; // the hour, from that day's midnight
    let room = 0;
    for (const { svc, depart } of list) {
      const cap = svc.line.capacity ?? TRAIN_CAPACITY[svc.line.type] ?? TRAIN_CAPACITY.metro;
      // Trips of that day, and the day before's that run past midnight.
      const today = startsOn(svc, d);
      const before = startsOn(svc, d - 1);
      const n = count(today, h0 - depart, h0 + 3600 - depart) + count(before, h0 + DAY - depart, h0 + DAY + 3600 - depart);
      room += n * cap;
    }
    return room;
  };
}

const SLOT = 300; // seconds: trips are drawn over the day in 5-minute slots
const NOTICE = 60; // s: a trip this much longer (or more) counts as affected
const MAX_ROUNDS = 6; // times buses are filled and the rest sent another way
const QUEUE = 1800; // s: those who don't fit and wait for room wait this long on average

export function estimateClosure({ sampleTrip, rate, scale, router, baseRouter, routerWithout = null, lineRoom = null, substitutes, timed = null, labelOf = (c) => c, dayStart, samples = 4000 }) {
  const slots = 86400 / SLOT;
  const cum = new Float64Array(slots);
  let total = 0;
  for (let i = 0; i < slots; i++) cum[i] = total += rate(dayStart + (i + 0.5) * SLOT) * SLOT;
  const drawTime = () => {
    const r = Math.random() * total;
    let lo = 0;
    let hi = slots - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= r) lo = mid + 1;
      else hi = mid;
    }
    return dayStart + (lo + Math.random()) * SLOT;
  };
  // A station of the network before -> [station now, seconds walked to it].
  const now = (id, t) => {
    const [st, walked] = router.has(id) ? [id, 0] : substitutes.has(id) ? [substitutes.get(id).id, substitutes.get(id).seconds] : [null, 0];
    if (!st || !timed?.isShut(st, t)) return [st, walked];
    const sub = timed.substitute(st, t);
    return sub ? [sub.id, walked + sub.seconds] : [null, 0];
  };
  // The router at time t: without what a closure for part of the day shuts then.
  const shutAt = (t) => timed?.blockedAt(t) ?? [];
  const routerAt = (t) => (shutAt(t).length ? router.without(shutAt(t)) : router);
  // Lines ridden (an İETT bus as "bus:<code>").
  const linesOf = (route) => new Set((route ?? []).filter((l) => !l.walk || l.bus).map((l) => (l.bus ? `bus:${l.bus}` : labelOf(l.line))));
  const busLegs = (route) => (route ?? []).filter((l) => l.bus);
  const hourOf = (t) => Math.floor((t - dayStart) / 3600);
  // The stops a route's rides leave, each as "dirKey|stationId" (one per stretch ridden).
  const lineIndex = new Map();
  const stretchesOf = (route, net) => {
    const out = [];
    for (const l of route ?? []) {
      if (l.walk) continue;
      const line = net.lineOf(l.line);
      if (!line) continue;
      let idx = lineIndex.get(line);
      if (!idx) lineIndex.set(line, (idx = new Map(line.stationIds.map((id, i) => [id, i]))));
      const a = idx.get(l.from);
      const b = idx.get(l.to);
      if (a === undefined || b === undefined) continue;
      const n = line.stationIds.length;
      const step = line.loop || b > a ? 1 : -1;
      for (let i = a; i !== b; i = line.loop ? (i + 1) % n : i + step) out.push({ key: `${l.svcId}|${line.stationIds[i]}`, code: l.line, dirKey: l.svcId, station: line.stationIds[i] });
    }
    return out;
  };

  // 1. The trips, and how long each takes before and with the closures.
  const trips = [];
  for (let k = 0; k < samples; k++) {
    const t = drawTime();
    const trip = sampleTrip(t);
    if (!trip) continue;
    const before = baseRouter.seconds(trip.origin, trip.dest);
    if (before === null) continue;
    const mid = t + before / 2;
    const [o, wo] = now(trip.origin, mid);
    const [d, wd] = now(trip.dest, mid);
    const ride = o && d ? routerAt(mid).seconds(o, d) : null;
    trips.push({ trip, t, mid, before, o, wo, d, wd, ride, route: ride && o !== d ? routerAt(mid).route(o, d) : null });
  }
  const made = trips.length;
  if (!made) return null;
  const perDay = (total * scale) / made; // real trips per sampled trip

  // 2. Buses fill up: riders per bus and hour with the closures against what fits (its room
  //    plus the riders it had before); the share of a trip that doesn't fit goes another
  //    way, without the full buses. Again, until no bus is over (another may fill up).
  for (const x of trips) x.ways = [{ w: 1, ride: x.ride, route: x.route }];
  const turnedAway = new Map(); // line -> riders a day that don't fit
  const lineAway = new Map(); // line (labelOf) -> riders a day that don't fit on a stretch
  if (routerWithout) {
    const add = (m, key, n) => m.set(key, (m.get(key) ?? 0) + n);
    const had = new Map(); // "12A/G|8" -> riders a day in that hour before
    const hadLine = new Map(); // "V8-0|uskudar-iskele|8" -> riders a day on that stretch, that hour, before
    for (const x of trips) {
      const r = baseRouter.route(x.trip.origin, x.trip.dest);
      for (const l of busLegs(r)) add(had, `${busKey(l.link)}|${hourOf(x.t)}`, perDay);
      if (lineRoom) for (const st of stretchesOf(r, baseRouter)) add(hadLine, `${st.key}|${hourOf(x.t)}`, perDay);
    }
    // What is full, hour by hour: those turned away that hour go round it, other hours not.
    const fullAt = new Map(); // hour -> { buses: Set of busKeys, stops: Map "dirKey|stationId" -> [dirKey, stationId] }
    const at = (h) => {
      if (!fullAt.has(h)) fullAt.set(h, { buses: new Set(), stops: new Map() });
      return fullAt.get(h);
    };
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const want = new Map(); // the same with the closures
      const wantLine = new Map();
      const linkOf = new Map();
      const stretchOf = new Map();
      for (const x of trips) {
        for (const way of x.ways) {
          if (way.queued) continue; // rides an hour later
          for (const l of busLegs(way.route)) {
            linkOf.set(busKey(l.link), l.link);
            add(want, `${busKey(l.link)}|${hourOf(x.t)}`, way.w * perDay);
          }
          if (lineRoom) {
            for (const st of stretchesOf(way.route, router)) {
              stretchOf.set(st.key, st);
              add(wantLine, `${st.key}|${hourOf(x.t)}`, way.w * perDay);
            }
          }
        }
      }
      const fits = new Map(); // "12A/G|8" or "V8-0|uskudar-iskele|8" -> share of its riders that fit (< 1 only)
      for (const [key, n] of want) {
        const [bk, h] = key.split('|');
        const room = busRoom(linkOf.get(bk), dayStart + (Number(h) + 0.5) * 3600) + (had.get(key) ?? 0);
        if (n <= room * 1.001) continue;
        fits.set(key, room / n);
        at(Number(h)).buses.add(bk);
        add(turnedAway, linkOf.get(bk).code, n - room);
      }
      for (const [key, n] of wantLine) {
        const cut = key.lastIndexOf('|');
        const st = stretchOf.get(key.slice(0, cut));
        const h = Number(key.slice(cut + 1));
        const room = Math.max(lineRoom(st.dirKey, st.station, dayStart + (h + 0.5) * 3600), hadLine.get(key) ?? 0);
        if (n <= room * 1.001) continue;
        fits.set(key, room / n);
        at(h).stops.set(st.key, [st.dirKey, st.station]);
        add(lineAway, labelOf(st.code), n - room);
      }
      if (!fits.size) break;
      const routers = new Map(); // hour (and closures then) -> router without what is full then
      const otherAt = (h, mid) => {
        const key = `${h}|${timed?.key(mid) ?? ''}`;
        if (!routers.has(key)) routers.set(key, routerWithout(new Set(at(h).buses), [...at(h).stops.values(), ...shutAt(mid)]));
        return routers.get(key);
      };
      for (const x of trips) {
        const next = [];
        for (const way of x.ways) {
          if (way.queued) {
            next.push(way);
            continue;
          }
          const keys = busLegs(way.route).map((l) => `${busKey(l.link)}|${hourOf(x.t)}`);
          if (lineRoom) for (const st of stretchesOf(way.route, router)) keys.push(`${st.key}|${hourOf(x.t)}`);
          const share = Math.min(1, ...keys.map((k) => fits.get(k) ?? 1));
          if (share >= 1) {
            next.push(way);
            continue;
          }
          // Those who don't fit go another way, or wait for room (QUEUE) where that is quicker
          // or there is no other way.
          const other = otherAt(hourOf(x.t), x.mid);
          const ride = other.seconds(x.o, x.d);
          next.push({ ...way, w: way.w * share });
          if (ride === null || ride > way.ride + QUEUE) next.push({ ...way, w: way.w * (1 - share), ride: way.ride + QUEUE, queued: true });
          else next.push({ w: way.w * (1 - share), ride, route: other.route(x.o, x.d) });
        }
        x.ways = next;
      }
    }
  }

  // 3. Tally: each trip as the ways it is split between.
  let affected = 0;
  let extraSum = 0;
  let stranded = 0;
  const gain = new Map(); // line -> riders after − before
  const shift = (lines, w) => {
    for (const l of lines) gain.set(l, (gain.get(l) ?? 0) + w);
  };
  for (const x of trips) {
    const was = linesOf(baseRouter.route(x.trip.origin, x.trip.dest));
    for (const { w, ride, route } of x.ways) {
      if (ride === null) {
        stranded += w;
        shift(was, -w);
        continue;
      }
      const extra = ride + x.wo + x.wd - x.before;
      if (extra < NOTICE) continue;
      affected += w;
      extraSum += w * extra;
      const is = x.o === x.d ? new Set() : linesOf(route);
      shift([...is].filter((l) => !was.has(l)), w);
      shift([...was].filter((l) => !is.has(l)), -w);
    }
  }
  const ranked = [...gain].map(([code, n]) => ({ code, riders: n * perDay }));
  return {
    affected: affected * perDay,
    share: affected / made,
    extraMinutes: affected ? extraSum / affected / 60 : 0,
    extraHours: (extraSum / 3600) * perDay,
    stranded: stranded * perDay,
    busier: ranked.filter((x) => x.riders > 0).sort((a, b) => b.riders - a.riders).slice(0, 5),
    fullBuses: [...turnedAway].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([code]) => code),
    fullLines: [...lineAway].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([code]) => code),
  };
}
