// The same journey by car, by taxi, by bicycle and on foot, to compare with the route planner's
// (rough estimates, sidePanel.js "Other ways").
//
// By car: along the main roads (roadgraph.js: OpenStreetMap's roads, each at its speed slowed by
// İBB's traffic for that hour, the quickest way with a lira of tolls counting as two seconds),
// from door to door; before the roads are loaded, or for a place far from them, the straight
// line × ROAD_FACTOR over a Bosphorus crossing when the ends are on different sides (CROSSINGS:
// the 15 Temmuz and Fatih Sultan Mehmet bridges, the Eurasia Tunnel; the fastest at that hour),
// at the traffic speed of each ~5 km cell it passes through at the hour it gets there
// (data/traffic.json, tools/build_traffic.py: İBB's hourly traffic density, April 2024,
// weekday / Saturday / Sunday). PARK_MINUTES are added for parking and walking from the car.
// Fuel: a petrol car using more per km the slower it goes (litresPer100), at FUEL_PRICE; tolls by
// KGM's tariffs (tolls.js); CO₂ from the petrol burnt. No car goes to the Princes' Islands.
// Parking at the destination (parkingAt): İSPARK's 2026 prices for its open and closed car
// parks, by the district's zone (A the historic peninsula's core and Kadıköy's waterfront, B the
// centre, C the next ring, D the rest of Istanbul) and the hours parked; not at the airports
// (their own car parks) nor outside Istanbul.
// By taxi (taxiTrip): the same way, by the meter (TAXI: İBB's tariff from 20 July 2026, a
// distance fare, or a time fare in slow traffic, whichever is more on each road; at least
// TAXI.min), the tolls on top, and TAXI.wait for one to come; no parking.
//
// By bicycle and on foot: along the streets (points.js allTheWay; before they're loaded the
// straight line × ROAD_FACTOR) at BIKE_KMH (plus BIKE_LOCK to unlock and lock), or at the
// planner's walking pace; only on one side of the Bosphorus (no bike or person may cross a
// bridge), and not too far (BIKE_FAR, WALK_ALL_FAR here, in a straight line).
//
// carTrip(traffic, a, b, t) -> { seconds, drive, park, metres, litres, fuel, tolls: [{ name, fare,
//   sgs? }], toll, co2, via (the crossings' names), path ([[lat, lng]] along the roads, or null),
//   steps ([[metres, seconds]]) } | { none: 'islands' } — a, b: { lat, lng }; t: simulation time
//   (s). The last few are kept.
// taxiTrip(car) -> { seconds, drive, wait, fare, toll, total } | null
// parkingAt(place, hours) -> { zone, district, fee, hours } | { airport: true } | { outside:
//   district } | null (the roads not loaded)
// bikeTrip(a, b) / walkTrip(a, b, free) -> { seconds, metres } | null (free: without steps, points.js)
// transitCO2(plan, stations) -> kg of CO₂ per passenger for a planner journey (rough)

import { EUROPE, sideOf } from './crossings.js';
import { ROAD_FACTOR, allTheWay, metresBetween, onOwn } from './points.js';
import { dayType, districtAt, driveBetween, geohash5, hourOf, roadsReady } from './roadgraph.js';
import { CROSSING_NAMES, TOLLS, pieceFares } from './tolls.js';

export { TOLLS };
export const PARK_MINUTES = 6;
// TL a litre of petrol (95 octane), İstanbul's European side on 9 December 2026.
export const FUEL_PRICE = 72.8;
const CO2_PER_LITRE = 2.31; // kg, petrol
const STEP = 400; // m: sampling the traffic along the straight way
// litres / 100 km at a traffic speed (km/h): ~6.4 on a free motorway, ~9 at 25 km/h, ~13 crawling.
export const litresPer100 = (kmh) => 5.5 + 85 / Math.max(8, kmh);

// İstanbul's yellow taxis (İBB, from 20 July 2026): TL to start, a km, an hour of waiting or slow
// traffic (the meter counts time below 12.5 km/h), the least a ride costs; s for one to come.
export const TAXI = { start: 71.94, km: 47.92, hour: 598.9, min: 230, wait: 5 * 60 };

// İSPARK's open and closed car parks from 1 January 2026, TL for up to 1, 2, 4, 8, 12 and 24 hours.
export const PARK_HOURS = [1, 2, 4, 8, 12, 24];
const ISPARK = {
  A: [200, 240, 300, 380, 450, 550],
  B: [140, 180, 230, 280, 370, 450],
  C: [110, 140, 170, 220, 260, 370],
  D: [80, 90, 110, 140, 210, 260],
};
const ZONE_B = new Set(['Beşiktaş', 'Beyoğlu', 'Fatih', 'Kadıköy', 'Şişli', 'Üsküdar']);
const ZONE_C = new Set(['Ataşehir', 'Bakırköy', 'Beykoz', 'Bayrampaşa', 'Bahçelievler', 'Eyüpsultan', 'Güngören', 'Kartal', 'Kâğıthane', 'Maltepe', 'Pendik', 'Sarıyer', 'Zeytinburnu', 'Tuzla', 'Ümraniye']);
const ZONE_D = new Set(['Adalar', 'Arnavutköy', 'Avcılar', 'Bağcılar', 'Başakşehir', 'Beylikdüzü', 'Büyükçekmece', 'Çatalca', 'Çekmeköy', 'Esenler', 'Esenyurt', 'Gaziosmanpaşa', 'Küçükçekmece', 'Sancaktepe', 'Silivri', 'Sultangazi', 'Sultanbeyli', 'Şile']);
// Zone A: Sultanahmet and Eminönü, Kadıköy's waterfront ([lat, lng, m]).
const ZONE_A = [[41.0105, 28.975, 1300], [40.9915, 29.024, 500]];
const AIRPORTS = [[41.262, 28.742, 2500], [40.905, 29.309, 2000]]; // İstanbul, Sabiha Gökçen

// [lat, lng] of where each crossing leaves Europe and reaches Asia, and its length on the road
// (m): the straight way, before the roads are loaded.
const CROSSINGS = [
  { name: CROSSING_NAMES[1], kind: 'bridge', eu: [41.0485, 29.0175], as: [41.0425, 29.0495], metres: 3600 },
  { name: CROSSING_NAMES[2], kind: 'bridge', eu: [41.0945, 29.0445], as: [41.0895, 29.0805], metres: 4300 },
  { name: CROSSING_NAMES[4], kind: 'tunnel', eu: [41.0005, 28.9555], as: [40.9875, 29.0465], metres: 9800 },
];

const ISLANDS = [40.84, 40.915, 29.02, 29.15]; // lat, lat, lng, lng: Kınalıada to Büyükada
const onIslands = (p) => p.lat > ISLANDS[0] && p.lat < ISLANDS[1] && p.lng > ISLANDS[2] && p.lng < ISLANDS[3];

// km/h in traffic at a place and time.
function speedAt(traffic, lat, lng, t) {
  const cell = traffic.cells[geohash5(lat, lng)] ?? traffic.city;
  return Math.max(6, cell[dayType(t)][hourOf(t)]);
}

// Driving a straight stretch from p to q (each { lat, lng }) setting off at t, the road `factor`
// times as long: { seconds, metres, steps }.
function driveStraight(traffic, p, q, t, factor = ROAD_FACTOR, metres = null) {
  const straight = metresBetween(p, q);
  const road = metres ?? straight * factor;
  const n = Math.max(1, Math.ceil(straight / STEP));
  let seconds = 0;
  const steps = [];
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n;
    const kmh = speedAt(traffic, p.lat + (q.lat - p.lat) * f, p.lng + (q.lng - p.lng) * f, t + seconds);
    const s = (road / n / 1000 / kmh) * 3600;
    steps.push([road / n, s]);
    seconds += s;
  }
  return { seconds, metres: road, steps };
}

const at = ([lat, lng]) => ({ lat, lng });

// The straight way (before the roads are loaded): { seconds, metres, steps, tolls, via }.
function straightWay(traffic, a, b, t) {
  const sa = sideOf(a.lat, a.lng);
  const sb = sideOf(b.lat, b.lng);
  const ways = [];
  if (sa === sb) {
    const p = driveStraight(traffic, a, b, t);
    ways.push({ ...p, tolls: [], via: null });
  } else {
    for (const c of CROSSINGS) {
      const [from, to] = sa === EUROPE ? [at(c.eu), at(c.as)] : [at(c.as), at(c.eu)];
      const p1 = driveStraight(traffic, a, from, t);
      const p2 = driveStraight(traffic, from, to, t + p1.seconds, 1, c.metres);
      const p3 = driveStraight(traffic, to, b, t + p1.seconds + p2.seconds);
      const when = t + p1.seconds;
      const fare = c.kind === 'tunnel' ? (hourOf(when) < 5 ? TOLLS.tunnelNight : TOLLS.tunnel) : TOLLS.bridge;
      ways.push({ seconds: p1.seconds + p2.seconds + p3.seconds, metres: p1.metres + p2.metres + p3.metres, steps: [...p1.steps, ...p2.steps, ...p3.steps], tolls: [{ name: c.name, fare }], via: c.name });
    }
  }
  // The quickest, a lira of tolls counting as two seconds (as along the roads).
  const cost = (w) => w.seconds + 2 * w.tolls.reduce((s, x) => s + x.fare, 0);
  return ways.reduce((x, y) => (cost(y) < cost(x) ? y : x));
}

const kept = new Map(); // key -> carTrip (the last few)
export function carTrip(traffic, a, b, t) {
  if (!traffic) return null;
  if (onIslands(a) || onIslands(b)) return { none: 'islands' };
  const key = `${a.lat.toFixed(5)},${a.lng.toFixed(5)}|${b.lat.toFixed(5)},${b.lng.toFixed(5)}|${Math.floor(t / 60)}|${roadsReady()}`;
  if (kept.has(key)) return kept.get(key);
  const road = driveBetween(traffic, a, b, t);
  const way = road
    ? { seconds: road.seconds, metres: road.metres, steps: road.steps, tolls: pieceFares(road.pieces), via: road.crossings.map((c) => CROSSING_NAMES[c]).join(', ') || null, path: road.path }
    : { ...straightWay(traffic, a, b, t), path: null };
  let litres = 0;
  for (const [m, s] of way.steps) litres += (m / 1000) * (litresPer100(s > 0 ? (m / s) * 3.6 : 50) / 100);
  const toll = way.tolls.reduce((s, x) => s + x.fare, 0);
  const out = {
    seconds: way.seconds + PARK_MINUTES * 60,
    drive: way.seconds,
    park: PARK_MINUTES * 60,
    metres: way.metres,
    litres,
    fuel: litres * FUEL_PRICE,
    tolls: way.tolls,
    toll,
    co2: litres * CO2_PER_LITRE,
    via: way.via,
    path: way.path,
    steps: way.steps,
  };
  if (kept.size >= 24) kept.delete(kept.keys().next().value);
  kept.set(key, out);
  return out;
}

export function taxiTrip(car) {
  if (!car || car.none) return null;
  let meter = TAXI.start;
  for (const [m, s] of car.steps) meter += Math.max((m / 1000) * TAXI.km, (s / 3600) * TAXI.hour);
  const fare = Math.max(TAXI.min, meter);
  return { seconds: car.drive + TAXI.wait, drive: car.drive, wait: TAXI.wait, fare, toll: car.toll, total: fare + car.toll };
}

export function parkingAt(place, hours) {
  if (!place || !roadsReady()) return null;
  const near = ([lat, lng, r]) => metresBetween(place, { lat, lng }) <= r;
  if (AIRPORTS.some(near)) return { airport: true };
  const district = districtAt(place);
  if (!district) return null;
  const zone = ZONE_A.some(near) ? 'A' : ZONE_B.has(district) ? 'B' : ZONE_C.has(district) ? 'C' : ZONE_D.has(district) ? 'D' : null;
  if (!zone) return { outside: district };
  const band = PARK_HOURS.findIndex((h) => hours <= h);
  return { zone, district, hours, fee: ISPARK[zone][band < 0 ? PARK_HOURS.length - 1 : band] };
}

// ---- By bicycle and on foot ----

export const BIKE_FAR = 15000; // m in a straight line
const WALK_ALL_FAR = 8000; // m in a straight line: further than that is not a walk to compare

// (along the streets once they're loaded: points.js allTheWay)
export function bikeTrip(a, b) {
  if (onIslands(a) !== onIslands(b)) return null;
  const way = allTheWay(a, b, 'bike', BIKE_FAR);
  return way && { seconds: way.seconds, metres: way.metres };
}
export function walkTrip(a, b, free = false) {
  if (onIslands(a) !== onIslands(b)) return null;
  const way = allTheWay(a, b, 'walk', WALK_ALL_FAR, free);
  return way && { seconds: way.seconds, metres: way.metres };
}

// ---- CO₂ of a journey on public transport ----

// Rough kg of CO₂ per passenger-km at a usual load: electric rail on Turkey's grid (~0.45 kg a
// kWh), diesel buses and the Metrobüs's articulated buses, and the ferries (diesel, heavy for
// their riders).
const CO2_PER_KM = { metro: 0.035, marmaray: 0.035, tram: 0.035, funicular: 0.035, cablecar: 0.035, bus: 0.06, ferry: 0.12, iett: 0.075 };
export function transitCO2(plan, stations) {
  let kg = 0;
  for (const leg of plan.legs) {
    if (leg.kind === 'car') kg += leg.co2; // (to the car park: parkRide.js)
    if (onOwn(leg)) continue;
    let metres = 0;
    const at = (id) => plan.points?.[id] ?? stations.get(id);
    for (let k = 1; k < leg.stops.length; k++) metres += metresBetween(at(leg.stops[k - 1]), at(leg.stops[k]));
    const type = leg.kind === 'bus' ? 'iett' : leg.line.type;
    // (link: a bus from station to station, planner.js; the others stop every few hundred metres)
    kg += ((metres * (leg.link ? ROAD_FACTOR : 1.1)) / 1000) * (CO2_PER_KM[type] ?? 0.05);
  }
  return kg;
}
