import { AS_PRELOADED } from './early.js';
const DAYS = ['weekday', 'friday', 'saturday', 'sunday'];
const PEAKS = [[7 * 60, 10 * 60], [16 * 60, 20 * 60]];
export async function loadTimetables(url = 'data/timetables.json') {
try {
const res = await fetch(url, AS_PRELOADED);
return res.ok ? await res.json() : null;
} catch {
return null;
}
}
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
