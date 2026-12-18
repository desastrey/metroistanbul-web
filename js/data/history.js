// Timeline: the network as it was in a given year.
//
// lines.json gives each line the year it (or its first section) opened (`opened`), and a
// station on a line that came later its own `opened` (an extension, or a station added
// between two others). networkInYear() keeps only what was open by the end of that year,
// before the network is built, so trains, passengers, the route planner and the
// travel-time map all run on the network of that year:
//   - stations not yet open are left out; the track between the stations that remain
//     is joined from the segments in between (tracks.json);
//   - service patterns are cut to the stations open (two patterns that end up the same
//     become one);
//   - a line that is shorter than today keeps today's running speed (its official trip
//     time is for today's route).
// Ferries count from 1851, the Tünel from 1875; the years are approximate.
//
// historyYears(data) -> [years at which something opened], ascending
// networkInYear(data, tracks, year, speeds) -> { data, tracks, opened: [{ code, stations }] }
//   speeds: Map(line code -> m/s) on today's network (lineSpeeds), for shortened lines.
//   opened: what opened that year (whole lines, or the stations of an extension).

import { runTimes } from '../sim/scheduler.js';
import { DEFAULT_DWELL } from '../sim/config.js';

export const yearOfStation = (line, s) => Math.max(line.opened ?? 0, s.opened ?? 0);

export function historyYears(data) {
  const years = new Set();
  for (const line of data.lines) {
    if (line.opened) years.add(line.opened);
    for (const s of line.stations) if (s.opened) years.add(s.opened);
  }
  return [...years].sort((a, b) => a - b);
}

// Running speed (m/s) of every line of a built network with tracks attached.
export function lineSpeeds(network) {
  const speeds = new Map();
  for (const line of network.lines) {
    const forward = line.stationIds.map((id) => network.stations.get(id));
    if (line.loop) forward.push(forward[0]);
    const indexOf = new Map(line.stationIds.map((id, i) => [id, i]));
    speeds.set(line.code, runTimes(line, forward, indexOf, line.dwellTime ?? DEFAULT_DWELL, speeds.get(line.speedFrom)).speed);
  }
  return speeds;
}

export function networkInYear(data, tracks, year, speeds = new Map()) {
  const out = structuredClone(data);
  const outTracks = {};
  const opened = [];
  const lines = [];
  for (const line of out.lines) {
    if (!line.opened || line.opened > year) continue;
    const all = line.stations;
    const keep = all.map((s, i) => (yearOfStation(line, s) <= year ? i : -1)).filter((i) => i >= 0);
    if (keep.length < 2) continue;
    const newHere = keep.filter((i) => yearOfStation(line, all[i]) === year).map((i) => all[i].id);
    if (newHere.length) opened.push({ code: line.code, whole: line.opened === year, stations: newHere });
    lines.push(line);
    const trimmed = keep.length < all.length;

    // Track: segment k joins station k and k + 1 (a loop also the last and the first).
    const segs = tracks?.[line.code];
    const expected = all.length - 1 + (line.loop ? 1 : 0);
    if (segs && segs.length === expected) {
      if (!trimmed) outTracks[line.code] = segs;
      else if (!line.loop) {
        outTracks[line.code] = keep.slice(1).map((b, j) => {
          const a = keep[j];
          return segs.slice(a, b).flatMap((seg, n) => (n === 0 ? seg : seg.slice(1)));
        });
      }
    }
    if (!trimmed) continue;

    line.stations = keep.map((i) => all[i]);
    // Today's speed: tripMinutes is the time over today's route.
    if (line.tripMinutes) {
      const v = speeds.get(line.code);
      if (v) line.speedKmh = v * 3.6;
      delete line.tripMinutes;
      delete line.tripBetween;
    }
    // Service patterns over the stations open.
    if (line.services?.length) {
      const index = new Map(all.map((s, i) => [s.id, i]));
      const seen = new Set();
      line.services = line.services.flatMap((p) => {
        const [a, b] = [index.get(p.from), index.get(p.to)].sort((x, y) => x - y);
        const inside = keep.filter((i) => i >= a && i <= b);
        if (inside.length < 2) return [];
        const from = all[inside[0]].id;
        const to = all[inside.at(-1)].id;
        const key = `${from}|${to}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ ...p, from, to }];
      });
      if (line.services.length < 2) delete line.services; // one pattern: the whole line
    }
  }
  out.lines = lines;

  // Interchanges with lines that weren't there yet are left out.
  const codes = new Set(lines.map((l) => l.code));
  for (const line of lines) for (const s of line.stations) if (s.transfers) s.transfers = s.transfers.filter((c) => codes.has(c));
  return { data: out, tracks: outTracks, opened };
}
