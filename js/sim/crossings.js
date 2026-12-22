// Bosphorus crossings: how many people go between Europe and Asia, on what, and between which
// districts.
//
// A station's side is east or west of a line down the middle of the strait (STRAIT; south of
// it, into the Sea of Marmara, so the islands and Kocaeli are on the Asian side). A passenger
// crosses when a vehicle or an İETT bus takes them from a station on one side to a station on
// the other (passengers.js calls board() and bus()); it counts at the time the vehicle leaves
// the last stop before the water (by the timetable), in 5-minute slots over the last 24 hours,
// like loads.js (the same ring, and counting from the same moment: `since`). Each crossing
// also counts for the districts the trip started and ends in: the nearest district centre
// (places.json) on the station's own side, so that a station on the shore never lands in the
// district across the water.
//
// createCrossingRecorder(network, places, since) ->
//   board(svc, i, alightAt, time, p), bus(leg, from, time, p): passengers.js hooks
//   sum(a, b, now, withFlows) -> { counts: Float64Array(MODES.length × 2) (mode × 2 + 1 if to
//                       Asia), flows: Map(from area × 64 + to area -> crossings; empty without
//                       withFlows), seconds }
//   areas: [{ name, lat, lng, side }], reset()

import { BUS } from './config.js';

export const MODES = ['ferry', 'marmaray', 'metrobus', 'bus', 'rail']; // rail: any other line (one drawn across, say)
export const EUROPE = 0;
export const ASIA = 1;
const SLOT = 300;
const SLOTS = 288;
const ringOf = (s) => ((s % SLOTS) + SLOTS) % SLOTS;

// The middle of the strait, north to south ([lat, lng]); checked against every shore station
// (Kanlıca and Anadolu Kavağı east, Aşiyan and Rumeli Kavağı west, the nearest 400 m off it).
const STRAIT = [
  [41.4, 29.12], [41.25, 29.12], [41.2, 29.095], [41.175, 29.08], [41.145, 29.07], [41.12, 29.083], [41.1, 29.06],
  [41.083, 29.061], [41.06, 29.048], [41.045, 29.035], [41.03, 29.007], [41.015, 28.995], [41.0, 28.99], [40.95, 28.98], [40.6, 28.98],
];
export function sideOf(lat, lng) {
  for (let k = 0; k < STRAIT.length - 1; k++) {
    const [a1, b1] = STRAIT[k];
    const [a2, b2] = STRAIT[k + 1];
    if (lat <= a1 && lat >= a2) return lng > b1 + ((lat - a1) / (a2 - a1)) * (b2 - b1) ? ASIA : EUROPE;
  }
  return lng > 28.98 ? ASIA : EUROPE;
}

// The middle of the Golden Horn, from the strait to its head: a straight walk between two places
// near it can't cross it ([lat, lng]; from data/coastline.json).
const HORN = [
  [41.0185, 28.9978], [41.02, 28.976], [41.021, 28.9735], [41.0245, 28.965], [41.028, 28.9619], [41.031, 28.9586], [41.034, 28.9522],
  [41.037, 28.9493], [41.04, 28.9474], [41.043, 28.9432], [41.046, 28.9399], [41.049, 28.9377], [41.052, 28.9391], [41.055, 28.943],
  [41.058, 28.9476], [41.061, 28.9467], [41.064, 28.9449],
];
export function acrossHorn(a, b) {
  if (Math.max(a.lat, b.lat) < 41.0185 || Math.min(a.lat, b.lat) > 41.064 || Math.max(a.lng, b.lng) < 28.9377 || Math.min(a.lng, b.lng) > 28.9978) return false;
  const side = (p, q, r) => Math.sign((q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]));
  const p = [a.lat, a.lng];
  const q = [b.lat, b.lng];
  for (let k = 0; k < HORN.length - 1; k++) {
    const [r, s] = [HORN[k], HORN[k + 1]];
    if (side(p, q, r) !== side(p, q, s) && side(r, s, p) !== side(r, s, q)) return true;
  }
  return false;
}

const km = (a, b) => Math.hypot((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180) * 111.32, (b.lat - a.lat) * 110.57);

const modeOf = (line) =>
  MODES.indexOf(line.type === 'ferry' ? 'ferry' : line.type === 'marmaray' ? 'marmaray' : line.type === 'bus' ? 'metrobus' : 'rail');

export function createCrossingRecorder(network, places, since) {
  const side = new Map([...network.stations.values()].map((s) => [s.id, sideOf(s.lat, s.lng)]));
  const areas = (places?.districts ?? []).slice(0, 64).map((d) => ({ name: d.name, lat: d.lat, lng: d.lng, side: sideOf(d.lat, d.lng) }));
  const areaOf = new Map();
  for (const s of network.stations.values()) {
    let best = -1;
    let bestKm = Infinity;
    areas.forEach((a, i) => {
      if (a.side !== side.get(s.id)) return;
      const d = km(s, a);
      if (d < bestKm) [best, bestKm] = [i, d];
    });
    areaOf.set(s.id, best);
  }

  const W = MODES.length * 2;
  const counts = new Float32Array(SLOTS * W);
  const flows = Array.from({ length: SLOTS }, () => new Map());
  const stamp = new Float64Array(SLOTS).fill(NaN);
  function slot(s) {
    const r = ringOf(s);
    if (stamp[r] !== s) {
      counts.fill(0, r * W, (r + 1) * W);
      flows[r].clear();
      stamp[r] = s;
    }
    return r;
  }

  function record(mode, toAsia, time, p) {
    if (time < since()) return;
    const r = slot(Math.floor(time / SLOT));
    counts[r * W + mode * 2 + (toAsia ? 1 : 0)]++;
    const a = areaOf.get(p.origin) ?? -1;
    const b = areaOf.get(p.dest) ?? -1;
    if (a >= 0 && b >= 0 && areas[a].side !== areas[b].side) {
      const key = a * 64 + b;
      flows[r].set(key, (flows[r].get(key) ?? 0) + 1);
    }
  }

  // Per service: each stop's side, and for each stop the first later stop it leaves for the
  // other side from (-1: none).
  const bySvc = new Map();
  function sidesOf(svc) {
    let s = bySvc.get(svc);
    if (!s) {
      const stops = svc.profile.stops;
      const sides = Int8Array.from(stops, (x) => side.get(x.station.id) ?? 0);
      const next = new Int16Array(stops.length).fill(-1);
      for (let k = stops.length - 2; k >= 0; k--) next[k] = sides[k] !== sides[k + 1] ? k : next[k + 1];
      s = { sides, next, mode: modeOf(svc.line) };
      bySvc.set(svc, s);
    }
    return s;
  }

  return {
    areas,
    // p boards service svc at stop i at `time` and will get off at station alightAt.
    board(svc, i, alightAt, time, p) {
      const s = sidesOf(svc);
      const j = svc.stopIndex.get(alightAt);
      if (j === undefined || s.sides[i] === s.sides[j]) return;
      const k = s.next[i];
      if (k < 0 || k >= j) return;
      const stops = svc.profile.stops;
      record(s.mode, s.sides[j] === ASIA, time + stops[k].depart - stops[i].depart, p);
    },
    // p takes an İETT bus (a route leg) from station `from` at `time`, waiting `wait` for it.
    bus(leg, from, time, wait, p) {
      const a = side.get(from);
      const b = side.get(leg.to);
      if (a === undefined || b === undefined || a === b) return;
      record(MODES.indexOf('bus'), b === ASIA, time + BUS.access / 2 + wait + leg.ride / 2, p);
    },
    sum(a, b, now, withFlows = false) {
      const out = new Float64Array(W);
      const flow = new Map();
      const from = Math.max(a, since());
      const to = Math.min(b, now);
      const seconds = Math.max(0, to - from);
      if (seconds > 0) {
        for (let s = Math.floor(from / SLOT); s * SLOT < to; s++) {
          const r = ringOf(s);
          if (stamp[r] !== s) continue;
          for (let k = 0; k < W; k++) out[k] += counts[r * W + k];
          if (withFlows) for (const [key, n] of flows[r]) flow.set(key, (flow.get(key) ?? 0) + n);
        }
      }
      return { counts: out, flows: flow, seconds };
    },
    reset() {
      counts.fill(0);
      for (const m of flows) m.clear();
      stamp.fill(NaN);
    },
  };
}
