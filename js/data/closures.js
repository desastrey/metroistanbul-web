const WALK_SPEED = 1.2;
const WALK_EXTRA = 60;
const MAX_WALK_M = 3000;
function metres(a, b) {
const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111320;
const dy = (b.lat - a.lat) * 110574;
return Math.hypot(dx, dy);
}
const timesKey = (c) => (c.hours || c.days ? `@${c.hours ? c.hours.join('-').replaceAll(':', '') : ''}${c.days ? `d${c.days.map((d) => d + 1).join('')}` : ''}` : '');
export const closureKey = (c) => (c.station ? c.station : `${c.line}:${c.a}~${c.b}`) + timesKey(c);
export const isTimed = (c) => Boolean(c.hours || c.days);
export function closedAt({ hours: _, days: __, ...where }, { hours, days } = {}) {
const some = [...new Set(days ?? [])].sort((a, b) => a - b);
return { ...where, ...(hours && hours[0] !== hours[1] ? { hours } : {}), ...(some.length && some.length < 7 ? { days: some } : {}) };
}
export function encodeClosures(list) {
return list.map(closureKey).join(',');
}
export function decodeClosures(text) {
const out = [];
for (const item of (text ?? '').split(',')) {
const [part, times, more] = item.split('@');
if (!part || more !== undefined) continue;
const m = /^([^:~]+):([^:~]+)~([^:~]+)$/.exec(part);
let c = m ? { line: m[1], a: m[2], b: m[3] } : /^[^:~]+$/.test(part) ? { station: part } : null;
if (c && times !== undefined) {
const h = /^(?:([01]\d|2[0-3])([0-5]\d)-([01]\d|2[0-3])([0-5]\d))?(?:d([1-7]+))?$/.exec(times);
if (!times || !h) continue;
c = closedAt(c, { hours: h[1] && [`${h[1]}:${h[2]}`, `${h[3]}:${h[4]}`], days: h[5] && [...h[5]].map((x) => x - 1) });
}
if (c && !out.some((x) => closureKey(x) === closureKey(c))) out.push(c);
}
return out;
}
const joinSegs = (segs) => segs.flatMap((seg, n) => (n === 0 ? seg : seg.slice(1)));
export function nearestOpen(before, lines) {
const open = new Map();
for (const line of lines) for (const s of line.stations) open.set(s.id, s);
const out = new Map();
for (const [id, s] of before) {
if (open.has(id)) continue;
let best = null;
let d = Infinity;
for (const o of open.values()) {
const m = metres(s, o);
if (m < d) [best, d] = [o, m];
}
if (best && d <= MAX_WALK_M) out.set(id, { id: best.id, seconds: Math.round(d / WALK_SPEED + WALK_EXTRA) });
}
return out;
}
function onePattern(piece) {
if (piece.services.length > 1) return;
const [only] = piece.services;
if (only) Object.assign(piece, { headway: only.headway ?? piece.headway, timetable: only.timetable });
delete piece.services;
}
export function applyClosures(data, tracks, closures, speeds = new Map()) {
const out = structuredClone(data);
const outTracks = { ...(tracks ?? {}) };
const applied = [];
const skipped = [];
if (!closures?.length) return { data: out, tracks: outTracks, applied, skipped, substitutes: new Map() };
const before = new Map();
for (const line of out.lines) for (const s of line.stations) if (!before.has(s.id)) before.set(s.id, s);
const closedStations = new Set();
for (const c of closures) {
if (!c.station) continue;
if (!before.has(c.station)) skipped.push({ closure: c, reason: 'no such station' });
else {
closedStations.add(c.station);
applied.push(c);
}
}
const cutsOf = new Map();
for (const c of closures) {
if (c.station) continue;
const line = out.lines.find((l) => l.code === c.line);
const ids = line?.stations.map((s) => s.id) ?? [];
let i = ids.indexOf(c.a);
let j = ids.indexOf(c.b);
if (!line || i < 0 || j < 0 || i === j) {
skipped.push({ closure: c, reason: 'not a stretch of that line' });
continue;
}
if (!cutsOf.has(line.code)) cutsOf.set(line.code, new Set());
const cuts = cutsOf.get(line.code);
if (line.loop && Math.abs(i - j) === ids.length - 1) cuts.add(ids.length - 1);
else {
if (i > j) [i, j] = [j, i];
for (let k = i; k < j; k++) cuts.add(k);
}
applied.push(c);
}
const lines = [];
for (const line of out.lines) {
const cuts = cutsOf.get(line.code) ?? new Set();
const all = line.stations;
const removed = all.map((s) => closedStations.has(s.id));
if (!cuts.size && !removed.some(Boolean)) {
lines.push(line);
continue;
}
const n = all.length;
const segs = tracks?.[line.code];
const hasTrack = segs && segs.length === n - 1 + (line.loop ? 1 : 0);
const seg = (k) => (hasTrack ? segs[k] : [[all[k].lng, all[k].lat], [all[(k + 1) % n].lng, all[(k + 1) % n].lat]]);
let order = [...all.keys()];
let between = order.slice(0, -1);
let loop = false;
if (line.loop) {
const k = [...cuts][0];
if (k !== undefined) {
order = [...Array(n).keys()].map((x) => (k + 1 + x) % n);
between = order.slice(0, -1);
cuts.delete(k);
} else {
const first = all.findIndex((_, x) => !removed[x]);
order = [...Array(n + 1).keys()].map((x) => (first + x) % n);
between = order.slice(0, -1);
loop = true;
}
}
const pieces = [];
let cur = { idx: [], segs: [] };
let pending = [];
order.forEach((x, pos) => {
if (pos > 0) {
const k = between[pos - 1];
if (cuts.has(k)) {
pieces.push(cur);
cur = { idx: [], segs: [] };
pending = [];
} else pending.push(seg(k));
}
if (removed[x]) return;
if (cur.idx.length) cur.segs.push(joinSegs(pending));
pending = [];
cur.idx.push(x);
});
pieces.push(cur);
if (loop) {
const p = pieces[0];
p.idx.pop();
}
const kept = pieces.filter((p) => p.idx.length >= 2).sort((a, b) => b.idx.length - a.idx.length);
const speed = speeds.get(line.code);
const base = { ...line };
if (line.tripMinutes) {
if (speed) base.speedKmh = speed * 3.6;
delete base.tripMinutes;
delete base.tripBetween;
}
kept.forEach((p, pi) => {
const code = pi === 0 ? line.code : `${line.code}P${pi + 1}`;
const stations = p.idx.map((x) => all[x]);
const piece = { ...base, code, label: line.label ?? (pi === 0 ? undefined : line.code), stations, loop };
if (!loop) delete piece.loop;
if (pi > 0 || cuts.size || kept.length > 1) piece.name = `${stations[0].name} – ${stations.at(-1).name}`;
if (line.services?.length && !loop) {
const at = new Map(all.map((s, x) => [s.id, x]));
const seen = new Set();
piece.services = line.services.flatMap((sv) => {
const [a, b] = [at.get(sv.from), at.get(sv.to)].sort((u, v) => u - v);
const inside = p.idx.filter((x) => x >= a && x <= b);
if (inside.length < 2) return [];
const from = all[inside[0]].id;
const to = all[inside.at(-1)].id;
if (seen.has(`${from}|${to}`)) return [];
seen.add(`${from}|${to}`);
return [{ ...sv, from, to }];
});
onePattern(piece);
}
if (line.loop && !loop && piece.timetable) piece.timetable = { 0: piece.timetable[0], 1: piece.timetable[0] };
lines.push(piece);
outTracks[code] = p.segs;
if (!hasTrack) delete outTracks[code];
});
if (!kept.length) delete outTracks[line.code];
}
out.lines = lines;
const substitutes = nearestOpen(before, lines);
const open = new Set(lines.flatMap((line) => line.stations.map((s) => s.id)));
out.walkingTransfers = (out.walkingTransfers ?? []).filter((w) => w.between.every((id) => open.has(id)));
return { data: out, tracks: outTracks, applied, skipped, substitutes };
}
export function moveRidership(raw, substitutes) {
if (!raw?.stations || !substitutes.size) return raw;
const stations = { ...raw.stations };
const add = (a, b) => a.map((v, i) => v + (b?.[i] ?? 0));
const startsOfBoth = (a, b) => {
const [n, m] = [a, b].map((s) => s.origins[0].reduce((x, y) => x + y, 0));
return n + m > 0 ? ((a.starts ?? 1) * n + (b.starts ?? 1) * m) / (n + m) : 1;
};
const monthsOfBoth = (a, b) => a.months?.map((of, d) => of.map((v, m) => {
const [n, k] = [a.entries[d], b.entries[d]];
return n + k > 0 ? (v * n + (b.months?.[d][m] ?? 100) * k) / (n + k) : v;
}));
for (const [id, sub] of substitutes) {
const from = stations[id];
if (!from) continue;
const to = stations[sub.id];
stations[sub.id] = to
? { ...to, entries: add(to.entries, from.entries), origins: to.origins.map((o, d) => add(o, from.origins[d])), starts: startsOfBoth(to, from), months: monthsOfBoth(to, from), moved: true }
: { ...from, moved: true };
delete stations[id];
}
return { ...raw, stations };
}
export function applyServiceChanges(data, tracks, changes, speeds = new Map()) {
const applied = [];
if (!changes?.length) return { data, tracks, applied, substitutes: new Map() };
const out = { ...data, lines: [...data.lines], busLinks: [...(data.busLinks ?? [])] };
const outTracks = { ...(tracks ?? {}) };
for (const change of changes) {
const at = out.lines.findIndex((l) => l.code === change.line);
const line = out.lines[at];
if (!line || (line.loop && !change.passed)) continue;
const ids = line.stations.map((s) => s.id);
const n = ids.length;
if (change.passed) {
const end = line.loop ? n : n - 1;
const skip = new Set(change.passed.filter((id) => ids.indexOf(id) > 0 && ids.indexOf(id) < end));
if (!skip.size) continue;
const keep = [...ids.keys()].filter((x) => !skip.has(ids[x]));
const segs = tracks?.[line.code];
const to = line.loop ? [...keep.slice(1), n] : keep.slice(1);
if (segs && segs.length === end) outTracks[line.code] = to.map((b, x) => joinSegs(segs.slice(keep[x], b)));
out.lines[at] = { ...line, stations: keep.map((x) => line.stations[x]) };
if (change.vehicle) out.lines[at].vehicle = change.vehicle;
applied.push({ change, line: line.code, pieces: [line.code], passed: line.stations.filter((st) => skip.has(st.id)) });
continue;
}
let [i, j] = (change.closed ?? []).map((id) => ids.indexOf(id));
if (i === undefined || i < 0 || j < 0 || i === j) continue;
if (i > j) [i, j] = [j, i];
const segs = tracks?.[line.code];
const hasTrack = segs && segs.length === n - 1;
const seg = (k) => (hasTrack ? segs[k] : [[line.stations[k].lng, line.stations[k].lat], [line.stations[k + 1].lng, line.stations[k + 1].lat]]);
let parts = [
{ a: 0, b: i },
{ a: j, b: n - 1 },
];
const sh = change.shuttle;
if (sh) {
let [p, q] = [ids.indexOf(sh.from), ids.indexOf(sh.to)];
if (p > q) [p, q] = [q, p];
const k = parts.findIndex((r) => p >= 0 && p >= r.a && q <= r.b && (p === r.a || q === r.b) && q - p < r.b - r.a);
if (k >= 0) {
const r = parts[k];
const rest = p === r.a ? { a: q, b: r.b } : { a: r.a, b: p };
parts.splice(k, 1, rest, { a: p, b: q, headway: sh.headway, shuttle: true });
}
}
parts = parts.filter((r) => r.b > r.a).sort((x, y) => y.b - y.a - (x.b - x.a));
const base = { ...line };
const speed = speeds.get(line.code);
if (line.tripMinutes) {
if (speed) base.speedKmh = speed * 3.6;
delete base.tripMinutes;
delete base.tripBetween;
}
const pieces = parts.map((r, pi) => {
const code = pi === 0 ? line.code : `${line.code}W${pi + 1}`;
const stations = line.stations.slice(r.a, r.b + 1);
const piece = { ...base, code, label: line.label ?? (pi === 0 ? undefined : line.code), name: `${stations[0].name} – ${stations.at(-1).name}`, stations };
if (r.headway) piece.headway = r.headway;
if (r.shuttle) piece.shuttle = true;
if (line.parts?.length) {
const span = (x) => Math.abs(ids.indexOf(x.to) - ids.indexOf(x.from));
const inside = (id) => stations.some((s) => s.id === id);
const [own] = line.parts.filter((x) => inside(x.from) && inside(x.to)).sort((x, y) => span(y) - span(x));
delete piece.timetable;
if (own) Object.assign(piece, { timetable: own.timetable, headway: own.headway });
}
delete piece.parts;
if (line.services?.length) {
const seen = new Set();
piece.services = line.services.flatMap((sv) => {
const [u, v] = [ids.indexOf(sv.from), ids.indexOf(sv.to)].sort((x, y) => x - y);
const lo = Math.max(u, r.a);
const hi = Math.min(v, r.b);
if (hi <= lo || seen.has(`${lo}|${hi}`)) return [];
seen.add(`${lo}|${hi}`);
return [{ ...sv, from: ids[lo], to: ids[hi] }];
});
onePattern(piece);
}
if (hasTrack) outTracks[code] = segs.slice(r.a, r.b);
return piece;
});
out.lines.splice(at, 1, ...pieces);
if (!hasTrack) for (const p of pieces) delete outTracks[p.code];
const bus = change.bus;
if (bus?.stops?.length >= 2) {
const secs = Math.round((bus.minutes ?? 15) * 60);
for (const [dir, stops] of [['G', bus.stops], ['D', [...bus.stops].reverse()]]) {
out.busLinks.push({ code: bus.code, dir, headway: bus.headway ?? 600, replacement: true, stops: stops.map((id, x) => [id, Math.round((secs * x) / (stops.length - 1))]) });
}
}
const stretch = [...Array(j - i).keys()].map((x) => seg(i + x)).flatMap((part, m) => (m ? part.slice(1) : part));
applied.push({ change, line: line.code, pieces: pieces.map((p) => p.code), stretch, from: line.stations[i], to: line.stations[j] });
}
const before = new Map(data.lines.flatMap((line) => line.stations.map((s) => [s.id, s])));
const substitutes = nearestOpen(before, out.lines);
if (substitutes.size) {
out.walkingTransfers = (data.walkingTransfers ?? []).flatMap((w) => {
const subs = w.between.map((id) => substitutes.get(id));
if (!subs.some(Boolean)) return [w];
const between = w.between.map((id, x) => subs[x]?.id ?? id);
const seconds = subs.reduce((sum, s) => sum + (s ? s.seconds - WALK_EXTRA : 0), w.seconds);
return between[0] === between[1] || seconds > MAX_WALK_M / WALK_SPEED ? [] : [{ ...w, between, seconds }];
});
}
return { data: out, tracks: outTracks, applied, substitutes };
}
