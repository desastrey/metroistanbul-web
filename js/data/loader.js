// Loads data/lines.json and turns it into a network model:
//   lines:    [{ code, name, type, color, stationIds }]
//   stations: Map<id, { id, name, lat, lng, lines: [code], transfers: Set<string>, isTransfer, changes? }>
// A station id that appears on several lines (e.g. "yenikapi") becomes one shared station.

import { smoothSegs } from '../model/path.js';
import { CHANGE_TIME } from '../sim/config.js';
import { readZones } from '../sim/tripPairs.js';
import { AS_PRELOADED, given } from './early.js';

export async function loadNetwork(url = 'data/lines.json') {
  return buildNetwork(await loadLinesData(url));
}

// The raw lines.json (to change before building, e.g. what-if scenarios).
export async function loadLinesData(url = 'data/lines.json') {
  const early = await given(url); // (the first map asked for it)
  if (early) return early;
  const res = await fetch(url, AS_PRELOADED);
  if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
  return res.json();
}

// Where trips start and end, per district (data/demand.json). Optional.
export async function loadDemand(url = 'data/demand.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Real passenger entries per station and hour (data/ridership.json, built by
// tools/build_ridership.py from İBB open data) and, as `zones`, the trips between parts of the
// city (data/trips.bin, tools/build_trips.py; tripPairs.js). Optional: null if missing.
export async function loadRidership(url = 'data/ridership.json', zonesUrl = 'data/trips.bin') {
  const get = async (from, read) => {
    try {
      const res = await fetch(from, AS_PRELOADED);
      return res.ok ? await read(res) : null;
    } catch {
      return null;
    }
  };
  const [numbers, zones] = await Promise.all([get(url, (res) => res.json()), get(zonesUrl, async (res) => readZones(await res.arrayBuffer()))]);
  return numbers && { ...numbers, zones };
}

// Sea polygons for the background (data/coastline.json, built by
// tools/build_coastline.py), with the lakes and reservoirs (data/lakes.json, built by
// tools/build_landcover.py) added as more rings: they lie on land, outside every sea
// ring, so the even-odd fill draws them as water too. Optional: returns null if missing.
export async function loadCoastline(url = 'data/coastline.json', lakesUrl = 'data/lakes.json') {
  const get = async (u) => {
    const early = await given(u);
    if (early) return early;
    try {
      const res = await fetch(u, AS_PRELOADED);
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  };
  const [coast, lakes] = await Promise.all([get(url), get(lakesUrl)]);
  if (!coast) return null;
  if (lakes?.rings) coast.rings = coast.rings.concat(lakes.rings);
  return coast;
}

// Lines under construction, for display only (data/construction.json, built by
// tools/build_construction.py). Optional: returns [] if missing.
export async function loadConstruction(url = 'data/construction.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    if (!res.ok) return [];
    return (await res.json()).projects ?? [];
  } catch {
    return [];
  }
}

// Landmarks drawn on the map (data/landmarks.json). Optional: [] if missing.
export async function loadLandmarks(url = 'data/landmarks.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? ((await res.json()).landmarks ?? []) : [];
  } catch {
    return [];
  }
}

// District and water names for the map background (data/places.json). Optional.
export async function loadPlaces(url = 'data/places.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Car speeds by place and hour (data/traffic.json, built by tools/build_traffic.py from İBB's
// hourly traffic density), for the route planner's "by car". Optional: null if missing.
export async function loadTraffic(url = 'data/traffic.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Places to meet besides stations (data/meetspots.json, built by tools/build_meetspots.py from
// OpenStreetMap): squares, landmarks, shopping centres, parks. Optional: null if missing.
export async function loadMeetSpots(url = 'data/meetspots.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Depots, the tracks between them and the lines, and how many trains the lines have (tools/build_depots.py);
// null when it can't be read: vehicles then stay at their termini (sim/fleet.js).
export async function loadDepots(url = 'data/depots.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// İETT bus lines (data/buses.json, built by tools/build_buses.py): { lines (map layer),
// links (between rail stations, for the simulation) }. Optional: null if missing.
export async function loadBuses(url = 'data/buses.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Real track shapes between consecutive stations (data/tracks.json, built by
// tools/build_tracks.py). Optional: returns null if missing.
export async function loadTracks(url = 'data/tracks.json') {
  const early = await given(url);
  if (early) return early.lines ?? null;
  try {
    const res = await fetch(url, AS_PRELOADED);
    if (!res.ok) return null;
    return (await res.json()).lines ?? null;
  } catch {
    return null;
  }
}

// Length in metres of a [[lng, lat], ...] polyline.
function polylineMeters(pts) {
  const rad = Math.PI / 180;
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    const [lng1, lat1] = pts[i - 1];
    const [lng2, lat2] = pts[i];
    const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
    sum += 2 * 6371000 * Math.asin(Math.sqrt(h));
  }
  return sum;
}

// Attach track segments to each line: line.trackMeters = [metres per segment] (used for
// running times, see scheduler.js) and, with a projection, line.track = [[[x, y], ...], ...]
// for drawing, its corners rounded (line.rawTrack: as in the data). A line whose segment count doesn't match its stations (e.g. tracks.json is
// out of date) keeps straight segments.
export function attachTracks(network, tracks, project = null) {
  if (!tracks) return;
  // Lines on the same track are drawn side by side along one shape: the first one's.
  const shared = new Map(); // "a|b" (ids in order) and the number of points -> curve from a to b
  for (const line of network.lines) {
    const segs = tracks[line.code];
    const expected = line.stationIds.length - 1 + (line.loop ? 1 : 0);
    if (!segs || segs.length !== expected) continue;
    line.trackMeters = segs.map(polylineMeters);
    if (!project) continue;
    line.rawTrack = segs.map((seg) => seg.map(([lng, lat]) => project(lng, lat)));
    // (A ferry's way is kept: rounded, it could cut across a headland.)
    if (line.type === 'ferry') {
      line.track = line.rawTrack;
      continue;
    }
    const ids = line.stationIds;
    line.track = smoothSegs(line.rawTrack, line.loop).map((seg, i) => {
      const [a, b] = [ids[i], ids[(i + 1) % ids.length]];
      const key = `${a < b ? `${a}|${b}` : `${b}|${a}`}|${line.rawTrack[i].length}`;
      if (!shared.has(key)) shared.set(key, a < b ? seg : [...seg].reverse());
      const pts = shared.get(key);
      return a < b ? pts : [...pts].reverse();
    });
  }
}

// Seconds to walk from line a's platform to line b's at station st: its own from lines.json
// "changeTimes" when a and b are on different sides of one of them, else `fallback`
// (config.js CHANGE_TIME).
export function changeSeconds(st, a, b, fallback = CHANGE_TIME) {
  for (const { between: [x, y], seconds } of st.changes ?? []) {
    if ((x.includes(a) && y.includes(b)) || (y.includes(a) && x.includes(b))) return seconds;
  }
  return fallback;
}

// The median gap (s) between a timetable's weekday departures, both ways; null without two.
function timetableGap(tt) {
  const gaps = [];
  for (const dir of ['0', '1']) {
    const times = (tt[dir]?.weekday ?? []).map((s) => s.split(':').reduce((h, m) => h * 60 + Number(m), 0) * 60);
    for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1]);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

export function buildNetwork(data) {
  const stations = new Map();

  const lines = data.lines.map((line) => {
    const stationIds = line.stations.map((s) => {
      let st = stations.get(s.id);
      if (!st) {
        st = { id: s.id, name: s.name, lat: s.lat, lng: s.lng, lines: [], transfers: new Set() };
        stations.set(s.id, st);
      }
      if (!st.lines.includes(line.code)) st.lines.push(line.code);
      for (const t of s.transfers ?? []) st.transfers.add(t);
      return s.id;
    });
    return {
      code: line.code,
      label: line.label, // shown instead of the code (e.g. a what-if branch "M4B" shows as M4)
      whatIf: Boolean(line.whatIf), // opened by a what-if scenario (js/data/scenario.js)
      name: line.name,
      type: line.type,
      vehicle: line.vehicle, // what its vehicles are called for now, if not by the type (data/closures.js)
      color: line.color,
      stationIds,
      // A loop line runs one way round and back to its first station.
      loop: Boolean(line.loop),
      // Service patterns: [{ name, from, to, headway }] — trains that run only part of the
      // line (e.g. Marmaray Ataköy–Pendik). Absent: one pattern over the whole line.
      services: line.services,
      // Optional service overrides (see js/sim/config.js for defaults).
      // peak-hour headway (s); quieter hours scale it (config.js). With a ferry's timetable,
      // the usual gap between its boats on a weekday (for route choice and the panels).
      headway: line.timetable && !line.timetableFrom ? timetableGap(line.timetable) ?? line.headway : line.headway,
      // Real departures (Şehir Hatları): { "0" | "1": { at: stationId, weekday, saturday,
      // sunday: ["HH:MM", …] } } — when they leave `at` going that way (past midnight as
      // 24:30); the scheduler runs these instead of a headway (scheduler.js). Metro İstanbul's
      // lines have theirs from data/timetables.json (timetables.js: friday too, and minutes
      // after midnight), fetched on the day timetableFrom.
      timetable: line.timetable,
      timetableFrom: line.timetableFrom,
      hours: line.hours, // [first, last] departure "HH:MM" (default by type, config.js)
      days: line.days, // { weekday, saturday, sunday }: own hours that day, or false (scheduler.js serviceHoursOn)
      dwellTime: line.dwellTime,
      speedKmh: line.speedKmh,
      tripMinutes: line.tripMinutes, // official one-way trip time (sets the speed, scheduler.js)
      tripBetween: line.tripBetween, // [fromId, toId] that tripMinutes is measured between
      speedFrom: line.speedFrom, // run at the speed of this line (what-if branches)
      capacity: line.capacity, // real passengers per train / vehicle (overrides the line type's default)
      freeUntil: line.freeUntil, // "YYYY-MM-DD", the last day it is free to ride (sim/fares.js)
      demandWeight: line.demandWeight, // trips per station relative to a metro station
      opened: line.opened, // year it (or its first section) opened, for its history (ui/intro.js, history.js)
      // false: its vehicles or stops have steps, or aren't known not to (left out of step-free
      // journeys, sim/planner.js), stepFreeNote saying why.
      stepFree: line.stepFree !== false,
      stepFreeNote: line.stepFreeNote,
    };
  });

  for (const st of stations.values()) {
    // Transfers to lines already drawn through this station are redundant.
    for (const code of st.lines) st.transfers.delete(code);
    st.isTransfer = st.lines.length > 1 || st.transfers.size > 0;
  }

  // Stations where changing lines takes longer than usual (deep or far-apart platforms):
  // "changeTimes" [{ station, between: [[codes], [codes]], seconds }]: the walk from a
  // platform of one side's lines to one of the other's (changeSeconds).
  for (const c of data.changeTimes ?? []) {
    const st = stations.get(c.station);
    if (st) (st.changes ??= []).push({ between: c.between, seconds: c.seconds });
  }

  // Walking connections between different stations: [{ between: [idA, idB], seconds }].
  const walks = (data.walkingTransfers ?? []).filter((w) => w.between.every((id) => stations.has(id)));
  for (const w of walks) {
    const [a, b] = w.between.map((id) => stations.get(id));
    a.isTransfer = b.isTransfer = true;
  }

  // Bus links (data/buses.json "links", tools/build_buses.py): the rail stations an İETT
  // bus passes, in order, with seconds from the first and the headway. Only stations in
  // this network count (a closed one is passed by).
  const buses = (data.busLinks ?? [])
    .map((l) => ({ ...l, stops: l.stops.filter(([id]) => stations.has(id)) }))
    .filter((l) => l.stops.length >= 2);

  return { lines, stations, walks, buses };
}
