// Metro İstanbul's own timetable (data/timetables.json, built by tools/build_timetables.py): when
// its trains, trams, funiculars and cable cars leave the ends of their lines. It goes onto the
// lines of lines.json before any what-if line, service change or closure, so every network made
// from them runs it (sim/scheduler.js) instead of an estimated headway:
//   line.timetable              a line run end to end: { "0" | "1": { at, weekday, friday?,
//                               saturday, sunday } }, as the ferries' in lines.json but with
//                               the departures in minutes after midnight (past 1440 at night)
//   line.services[k].timetable  the same for each pattern of a line with several (T1)
//   line.parts                  [{ from, to, timetable, headway }]: stretches run on their own
//                               for now (M7), taken by a service change (data/closures.js)
//   line.headway, .headway of a pattern or part: its usual gap in the weekday peaks (s)
//   line.timetableFrom          the day the timetable was fetched, "YYYY-MM-DD"
// A line or a stretch not in the file keeps its estimated headway.

import { AS_PRELOADED } from './early.js';

const DAYS = ['weekday', 'friday', 'saturday', 'sunday'];
const PEAKS = [[7 * 60, 10 * 60], [16 * 60, 20 * 60]];

// The file, or null without it (every line then runs its estimated headway).
export async function loadTimetables(url = 'data/timetables.json') {
  try {
    const res = await fetch(url, AS_PRELOADED);
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// One way's days: the first departure and the gaps after it added up; a day that is another
// one's name runs that one's.
function readWay(entry) {
  const way = { at: entry.from };
  for (const day of DAYS) {
    const list = entry[day];
    if (typeof list === 'string') way[day] = way[list];
    else if (list) {
      let m = 0;
      way[day] = list.map((x) => (m += x));
    }
  }
  return way;
}

// The usual gap (s) between departures in the weekday peaks, both ways; null without two.
function peakGap(timetable) {
  const gaps = [];
  for (const way of Object.values(timetable)) {
    const times = way.weekday ?? [];
    for (let i = 1; i < times.length; i++) if (PEAKS.some(([a, b]) => times[i - 1] >= a && times[i] <= b)) gaps.push(times[i] - times[i - 1]);
  }
  gaps.sort((a, b) => a - b);
  return gaps.length ? gaps[gaps.length >> 1] * 60 : null;
}

export function withTimetables(data, timetables) {
  if (!timetables?.lines) return data;
  const lines = data.lines.map((line) => {
    const entries = timetables.lines[line.code];
    if (!entries) return line;
    const ids = line.stations.map((s) => s.id);
    const index = (id) => ids.indexOf(id);
    // The entries by the stretch they run over, each way in its place: "a|b" in line order.
    const found = new Map();
    for (const e of entries) {
      const [i, j] = [index(e.from), index(e.to)];
      if (i < 0 || j < 0) continue;
      const key = line.loop || i <= j ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
      if (!found.has(key)) found.set(key, {});
      found.get(key)[line.loop || i <= j ? 0 : 1] = readWay(e);
    }
    const both = (tt) => tt && tt[0] && (line.loop || tt[1]);
    const out = { ...line, timetableFrom: timetables.built };
    const take = (from, to) => {
      const tt = found.get(`${from}|${to}`);
      if (!both(tt)) return null;
      found.delete(`${from}|${to}`);
      return { timetable: tt, headway: peakGap(tt) ?? line.headway };
    };
    if (line.services?.length) out.services = line.services.map((p) => ({ ...p, ...take(p.from, p.to) }));
    else Object.assign(out, take(ids[0], line.loop ? ids[0] : ids.at(-1)));
    out.parts = [...found].filter(([, tt]) => both(tt)).map(([key, tt]) => {
      const [from, to] = key.split('|');
      return { from, to, timetable: tt, headway: peakGap(tt) ?? line.headway };
    });
    return out;
  });
  return { ...data, lines };
}
