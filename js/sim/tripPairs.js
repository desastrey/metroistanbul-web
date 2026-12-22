// Which stations people travel between: the trips of a weekday from each station to every other.
//
// Where trips start is counted (ridership.js); where they end isn't, as İstanbulkart is tapped only
// going in. Two things say something about it:
//   - İBB's transport model: the trips by public transport between 519 zones of the city
//     (data/trips.bin, tools/build_trips.py);
//   - what the gates of each line count at each station, changes of line included (ridership.json
//     `gates`).
// So a zone's trips are shared among the stations around it, the nearer the more (TRIP_PAIRS.walk),
// which turns trips between zones into trips between stations. As many of them go by rail as it does
// well against a bus along the same way (TRIP_PAIRS.bus), and few change lines (TRIP_PAIRS.change).
// Then every gate has a factor on the trips that go through it, there or back, such that a weekday's
// boardings at each of them come out as counted: of all the ways to do that, the one that departs least
// from the zones' trips (tools/fit_ridership.py, calibration.js fitGates).
//
// readZones(buffer) -> zones { n, lat, lng, spread (km), most, span, pairs }, or null when the file
//   isn't one
// createTripPairs({ zones, network, stationIds, router, ridership }) -> null without zones, or {
//   from(i): Float32Array, the trips a weekday from station i to each other (indexes into stationIds;
//     as it is one origin's work, only done when it is asked for),
//   total(i): the sum of them,
//   stays(i, j, now): how likely someone going from i to j still does by rail when the way takes
//     `now` ({ seconds, changes }, or null: there is none) instead of what it usually does,
//   groupOf: Map(line code -> number of its gates' group), gateCount, counted: Float64Array of the
//     boardings counted a weekday, by gate (router.fan; 0: not known), gateNames: [[group, station id]] }

import { TRIP_PAIRS } from './config.js';
import { sideOf } from './crossings.js';

const PIECE = /[PW]\d+$/; // of a line closed for a stretch (data/closures.js): its gates are the line's
const FERRIES = 'ferry'; // a pier's gates count whoever boards any boat there

export function readZones(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 16 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'TP01') return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(4, true);
  if (bytes.length !== 16 + 12 * n + (n * (n + 1)) / 2) return null;
  const column = (c) => Float64Array.from({ length: n }, (_, z) => dv.getFloat32(16 + 12 * z + 4 * c, true));
  return { n, lat: column(0), lng: column(1), spread: column(2), most: dv.getFloat32(8, true), span: dv.getFloat32(12, true), pairs: bytes.slice(16 + 12 * n) };
}

const matrices = new WeakMap(); // zones -> trips between them, [from × n + to]
function matrixOf(zones) {
  let trips = matrices.get(zones);
  if (!trips) {
    const { n, most, span, pairs } = zones;
    const value = Float32Array.from({ length: 256 }, (_, v) => (v ? most * Math.exp(((v - 1) / 254 - 1) * span) : 0));
    trips = new Float32Array(n * n);
    let k = 0;
    for (let a = 0; a < n; a++) for (let b = a; b < n; b++) trips[a * n + b] = trips[b * n + a] = value[pairs[k++]];
    matrices.set(zones, trips);
  }
  return trips;
}

// Istanbul on a plane, in km. (Math.hypot is slow; these are worked out for every pair of stations.)
const eastOf = (lng) => lng * Math.cos((41.03 * Math.PI) / 180) * 111.32;
const northOf = (lat) => lat * 110.57;
const length = (x, y) => Math.sqrt(x * x + y * y);

// The share of each zone's people who use each station: [{ zone: [z], share: [0..1] }] by station
// (east, north: the stations' places in km).
function catchments(zones, east, north, sides) {
  const { near, none, reach } = TRIP_PAIRS.walk;
  const out = Array.from(east, () => ({ zone: [], share: [] }));
  for (let z = 0; z < zones.n; z++) {
    const side = sideOf(zones.lat[z], zones.lng[z]);
    const x = eastOf(zones.lng[z]);
    const y = northOf(zones.lat[z]);
    const found = [];
    let sum = none;
    for (let i = 0; i < east.length; i++) {
      if (sides[i] !== side) continue;
      const d = length(east[i] - x, north[i] - y);
      if (d >= reach) continue;
      const w = Math.exp(-length(d, zones.spread[z]) / near);
      found.push(i, w);
      sum += w;
    }
    for (let k = 0; k < found.length; k += 2) {
      out[found[k]].zone.push(z);
      out[found[k]].share.push(found[k + 1] / sum);
    }
  }
  return out;
}

export function createTripPairs({ zones, network, stationIds, router, ridership }) {
  if (!zones || !ridership?.gates) return null;
  const n = stationIds.length;
  const stations = stationIds.map((id) => network.stations.get(id));
  const sides = stations.map((s) => sideOf(s.lat, s.lng));
  const east = Float64Array.from(stations, (s) => eastOf(s.lng));
  const north = Float64Array.from(stations, (s) => northOf(s.lat));
  const trips = matrixOf(zones);
  const near = catchments(zones, east, north, sides);

  // ---- The gates and their factors ----
  const names = Object.keys(ridership.gates);
  const byCode = new Map(names.flatMap((name) => name.split('+').map((code) => [code, name])));
  const number = new Map();
  const groupOf = new Map();
  for (const line of network.lines) {
    const own = line.code.replace(PIECE, '');
    const name = line.type === 'ferry' ? FERRIES : (byCode.get(own) ?? own);
    if (!number.has(name)) number.set(name, number.size);
    groupOf.set(line.code, number.get(name));
  }
  const gateCount = number.size * n;
  const factor = new Float64Array(gateCount).fill(1);
  const counted = new Float64Array(gateCount);
  const gateNames = [];
  for (const [name, g] of number) {
    stationIds.forEach((id, i) => {
      gateNames.push([name, id]);
      const [entries, f] = ridership.gates[name]?.[id] ?? [];
      counted[g * n + i] = entries ?? 0;
      factor[g * n + i] = f ?? 1;
    });
  }

  // ---- By rail or by bus ----
  const { bus, change, strait, evenly } = TRIP_PAIRS;
  function byRail(i, j, seconds, changes) {
    const across = sides[i] !== sides[j];
    const road = bus.start + (length(east[i] - east[j], north[i] - north[j]) / bus.kmh) * 3600 + (across ? bus.strait : 0);
    return ((across ? strait : 1) * change ** changes) / (1 + Math.exp((seconds + changes * bus.change - road) / bus.spread));
  }

  // Some go between any two stations: this much of the average pair.
  const users = new Float64Array(zones.n);
  for (const { zone, share } of near) zone.forEach((z, k) => (users[z] += share[k]));
  let all = 0;
  for (let a = 0; a < zones.n; a++) if (users[a]) for (let b = 0; b < zones.n; b++) all += users[a] * users[b] * trips[a * zones.n + b];
  const anywhere = (evenly * all) / (n * n);

  const rows = new Array(n); // station -> { weight, rail (byRail as usual), total }
  function row(i) {
    if (rows[i]) return rows[i];
    const to = new Float64Array(zones.n); // from the station's people to each zone
    near[i].zone.forEach((z, k) => {
      const share = near[i].share[k];
      for (let b = 0, at = z * zones.n; b < zones.n; b++) to[b] += share * trips[at + b];
    });
    const weight = new Float32Array(n);
    const rail = new Float32Array(n);
    let total = 0;
    router.fan(stationIds[i], groupOf, (j, seconds, changes, gates, count) => {
      const { zone, share } = near[j];
      let w = anywhere;
      for (let k = 0; k < zone.length; k++) w += share[k] * to[zone[k]];
      rail[j] = byRail(i, j, seconds, changes);
      w *= rail[j] * (ridership.level ?? 1);
      for (let k = 0; k < count; k++) w *= factor[gates[k]];
      weight[j] = w;
      total += w;
    });
    return (rows[i] = { weight, rail, total });
  }

  return {
    from: (i) => row(i).weight,
    total: (i) => row(i).total,
    stays(i, j, now) {
      if (!now) return 0;
      const usual = row(i).rail[j];
      return usual > 0 ? Math.min(1, byRail(i, j, now.seconds, now.changes) / usual) : 0;
    },
    groupOf,
    gateCount,
    counted,
    gateNames,
  };
}
