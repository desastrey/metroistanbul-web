import { holidayOf, nightAs, runsAs } from './calendar.js';
import { DEFAULT_DWELL, DEFAULT_HEADWAY, HEADWAY_BANDS, MIN_RUN_TIME, NIGHT_SERVICE, SERVICE_HOURS, SPEED_KMH } from './config.js';
import { makePath } from '../model/path.js';
const EARTH_RADIUS_M = 6371000;
export const DAY = 86400;
const TRIPS_PER_DAY = 100000;
export const tripKey = (d, i) => d * TRIPS_PER_DAY + i;
const timeOfDay = (t) => ((t % DAY) + DAY) % DAY;
const parseHM = (s) => {
const [h, m] = s.split(':').map(Number);
return h * 3600 + m * 60;
};
const departuresOn = (way, kind) =>
(way?.[kind] ?? (kind === 'friday' ? way?.weekday : undefined) ?? []).map((x) => (typeof x === 'number' ? x * 60 : parseHM(x)));
const timetablesOf = (line) => [line.timetable, ...(line.services ?? []).map((p) => p.timetable)].filter(Boolean);
export const dayIndex = (t) => Math.floor(t / DAY);
export const weekdayOf = (t) => ((dayIndex(t) % 7) + 7) % 7;
const DAY_KINDS = ['weekday', 'weekday', 'weekday', 'weekday', 'friday', 'saturday', 'sunday'];
const bandsOfKind = (kind) => HEADWAY_BANDS[kind === 'friday' ? 'weekday' : kind];
const nightAfter = (kind) => NIGHT_SERVICE.weekdays.some((w) => DAY_KINDS[w] === kind);
export function headwayFactor(t) {
const h = timeOfDay(t) / 3600;
const bands = bandsOfKind(runsAs(dayIndex(t)));
return bands.find((b) => h >= b.from && h < b.to)?.factor ?? 1;
}
const factorAt = (bands, tod) => {
const h = timeOfDay(tod) / 3600;
return bands.find((b) => h >= b.from && h < b.to)?.factor ?? 1;
};
export function serviceHours(line) {
const [a, b] = line.hours ?? SERVICE_HOURS[line.type] ?? SERVICE_HOURS.metro;
return [parseHM(a), parseHM(b)];
}
export function serviceHoursOn(line, kind) {
const timetables = timetablesOf(line);
if (timetables.length) {
const times = timetables.flatMap((tt) => ['0', '1'].flatMap((d) => departuresOn(tt[d], kind)));
return times.length ? [Math.min(...times), Math.max(...times)] : null;
}
const own = line.days?.[kind] ?? (kind === 'friday' ? line.days?.weekday : undefined);
if (own === false) return null;
return own ? [parseHM(own[0]), parseHM(own[1])] : serviceHours(line);
}
const NIGHT_FROM = DAY + 3600;
export function hasNightService(line) {
const timetables = timetablesOf(line);
if (!timetables.length) return NIGHT_SERVICE.lines.includes(line.code);
return timetables.some((tt) => ['0', '1'].some((d) => departuresOn(tt[d], 'friday').some((x) => x >= NIGHT_FROM)));
}
export function nightMetroAfter(d, line = null) {
if (holidayOf(d)?.night?.some((n) => !n.until && (!line || n.lines.includes(line.code)))) return true;
return nightAfter(nightAs(d)) && (!line || hasNightService(line));
}
function buildStarts(headway, offset, [open, close], kind, night) {
const bands = bandsOfKind(kind);
const allDay = close - open >= DAY;
const end = allDay ? open + DAY : close;
const starts = [];
let t = open + offset;
for (; allDay ? t < end : t <= end; t += headway * factorAt(bands, t)) starts.push(t);
if (night && !allDay) {
const nightHeadway = Math.max(headway, NIGHT_SERVICE.headway);
for (; t < open + DAY; t += nightHeadway) starts.push(t);
}
return Float64Array.from(starts);
}
function lowerBound(starts, x) {
let lo = 0;
let hi = starts.length;
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (starts[mid] < x) lo = mid + 1;
else hi = mid;
}
return lo;
}
const mixes = new WeakMap();
export function startsOn(svc, d) {
const base = scheduledStarts(svc, d);
return svc.dispatch ? svc.dispatch.plan(base, d).starts : base;
}
export function isExtraTrip(svc, k) {
if (!svc.dispatch) return false;
const day = Math.floor(k / TRIPS_PER_DAY);
const plan = svc.dispatch.plan(scheduledStarts(svc, day), day);
return plan.extra.has(plan.starts[k - day * TRIPS_PER_DAY]);
}
const ofDays = new WeakMap();
export function scheduledStarts(svc, d) {
const starts = startsByKind(svc, d);
if (!svc.when?.some((w) => w.days)) return starts;
let kept = ofDays.get(svc.when);
if (!kept) ofDays.set(svc.when, (kept = new Map()));
let week = kept.get(starts);
if (!week) kept.set(starts, (week = []));
const day = ((d % 7) + 7) % 7;
return (week[day] ??= starts.filter((x) => svc.when.every((w) => insideWindow(w, day * DAY + x) === w.inside)));
}
function startsByKind(svc, d) {
const run = runsAs(d);
const night = nightAs(d);
const extra = holidayOf(d)?.night?.find((n) => n.lines.includes(svc.line.code)) ?? null;
if (run === night && !extra) return svc.starts[run];
let kept = mixes.get(svc.starts);
if (!kept) mixes.set(svc.starts, (kept = new Map()));
const key = `${run}|${night}|${extra ? (extra.until ?? runsAs(d + 1)) : ''}`;
let starts = kept.get(key);
if (!starts) {
const midnight = svc.midnight ?? DAY;
const list = [...svc.starts[run].filter((x) => x < midnight), ...svc.starts[night].filter((x) => x >= midnight)];
if (extra && list.length) {
const gap = Math.max(svc.headway, NIGHT_SERVICE.headway);
const end = extra.until ? parseHM(extra.until) + midnight - DAY + 1 : DAY + (svc.starts[runsAs(d + 1)][0] ?? 0);
for (let t = list.at(-1) + gap; t < end; t += gap) list.push(t);
}
kept.set(key, (starts = Float64Array.from(list)));
}
return starts;
}
export function insideWindow({ from, len, days }, t) {
if (!days) return timeOfDay(t - from) < len;
const day = Math.floor((t - from) / DAY);
for (let n = 0; n * DAY < len; n++) if (t - from - (day - n) * DAY < len && days.includes((((day - n) % 7) + 7) % 7)) return true;
return false;
}
export function windowEnd(w, t) {
if (!insideWindow(w, t)) return null;
let end = t - timeOfDay(t - w.from) + w.len;
for (let n = 0; n < 7 && w.days && insideWindow(w, end); n++) end += DAY;
return end;
}
export function cancelledAt(svc, t) {
if (svc.when && !svc.when.every((w) => insideWindow(w, t) === w.inside)) return true;
const c = svc.cancel;
if (!c) return false;
for (const [a, b] of c) if (t >= a && t < b) return true;
return false;
}
const droppedBy = (svc, k, asOf) => (svc.dropped?.get(k) ?? Infinity) <= asOf;
export function forEachTrip(svc, a, b, fn, asOf = Number.MAX_VALUE) {
for (let d = Math.floor(a / DAY) - 1; d * DAY <= b; d++) {
const starts = startsOn(svc, d);
const base = d * DAY;
for (let i = lowerBound(starts, a - base); i < starts.length && starts[i] + base <= b; i++) {
if (svc.cancel && cancelledAt(svc, base + starts[i])) continue;
if (svc.dropped && droppedBy(svc, d * TRIPS_PER_DAY + i, asOf)) continue;
fn(d * TRIPS_PER_DAY + i, base + starts[i]);
}
}
}
export function tripsFrom(svc, t, count = 1, asOf = Number.MAX_VALUE) {
const out = [];
const d0 = Math.floor(t / DAY);
for (let d = d0 - 1; out.length < count && d <= d0 + 2; d++) {
const starts = startsOn(svc, d);
const base = d * DAY;
for (let i = lowerBound(starts, t - base); i < starts.length && out.length < count; i++) {
if (svc.cancel && cancelledAt(svc, base + starts[i])) continue;
if (svc.dropped && droppedBy(svc, d * TRIPS_PER_DAY + i, asOf)) continue;
out.push({ k: d * TRIPS_PER_DAY + i, start: base + starts[i] });
}
}
return out;
}
export function shiftsOf(svc, k, asOf = Infinity) {
const incidents = svc.delays?.get(k);
const dwell = svc.boarding?.get(k);
const list = incidents && dwell ? [...incidents, ...dwell].sort((a, b) => a.from - b.from) : incidents ?? dwell;
if (!list) return null;
if (asOf === Infinity || list.every((s) => s.known <= asOf)) return list;
const known = list.filter((s) => s.known <= asOf);
return known.length ? known : null;
}
export function realTime(shifts, e) {
if (!shifts) return e;
let r = e;
for (const s of shifts) if (e >= s.from) r += s.delay;
return r;
}
export function nominalAt(shifts, r) {
if (!shifts) return { e: r, held: null };
let cum = 0;
for (const s of shifts) {
if (r < s.from + cum) break;
if (r < s.from + cum + s.delay) return { e: s.from, held: s, late: r - s.from };
cum += s.delay;
}
return { e: r - cum, held: null, late: cum };
}
export function nextTripAt(svc, i, ready, asOf = Infinity) {
const dep = svc.profile.stops[i].depart;
const late = svc.maxDelay || 0;
const t = ready - dep - late;
const d0 = Math.floor(t / DAY);
let best = null;
let seen = 0;
for (let d = d0 - 1; d <= d0 + 2; d++) {
const starts = startsOn(svc, d);
const base = d * DAY;
if (!(starts[starts.length - 1] >= t - base)) continue;
for (let n = lowerBound(starts, t - base); n < starts.length; n++) {
const start = base + starts[n];
if (svc.cancel && cancelledAt(svc, start)) continue;
const k = d * TRIPS_PER_DAY + n;
if (svc.dropped && droppedBy(svc, k, asOf)) continue;
if (!late) return { k, start, shifts: null, time: start + dep };
if (best && start + dep >= best.time) return best;
const shifts = shiftsOf(svc, k, asOf);
const time = start + realTime(shifts, dep);
if (time >= ready && (!best || time < best.time)) best = { k, start, shifts, time };
if (++seen === 80) return best;
}
}
return best;
}
export function waitAt(svc, i, t) {
const next = nextTripAt(svc, i, t, t);
return next ? next.time - t : Infinity;
}
const GAP_SPAN = 1200;
function gapAround(starts, x) {
let b = Math.min(Math.max(lowerBound(starts, x), 1), starts.length - 1);
let a = b - 1;
while (a > 0 && x - starts[a - 1] <= GAP_SPAN) a--;
while (b < starts.length - 1 && starts[b + 1] - x <= GAP_SPAN) b++;
return (starts[b] - starts[a]) / (b - a);
}
export function usualGap(svc, kind, from, to) {
const starts = (svc.allStarts ?? svc.starts)[kind];
const gaps = [];
for (let i = Math.max(1, lowerBound(starts, from * 3600)); i < starts.length && starts[i] <= to * 3600; i++) if (starts[i - 1] >= from * 3600) gaps.push(starts[i] - starts[i - 1]);
gaps.sort((a, b) => a - b);
return gaps.length ? gaps[gaps.length >> 1] : null;
}
export function serviceAt(svc, t) {
if (cancelledAt(svc, t)) return null;
const d0 = Math.floor(t / DAY);
for (const d of [d0, d0 - 1]) {
const starts = startsOn(svc, d);
if (!starts.length) continue;
const base = d * DAY;
const last = base + starts[starts.length - 1];
if (svc.timetabled || svc.dispatch) {
if (t < base + starts[0] || t > last) continue;
const night = t - base > DAY + 1800 && nightMetroAfter(d, svc.line);
return { kind: night ? 'night' : 'day', headway: starts.length > 1 ? gapAround(starts, t - base) : svc.headway };
}
const hours = serviceHoursOn(svc.line, runsAs(d)) ?? svc.hours;
const allDay = hours[1] - hours[0] >= DAY;
if (allDay ? t >= base && t < base + DAY : t >= base + starts[0] && t <= last) {
const night = !allDay && t - base > hours[1];
if (night) return { kind: 'night', headway: Math.max(svc.headway, NIGHT_SERVICE.headway) };
return { kind: 'day', headway: svc.headway * factorAt(bandsOfKind(runsAs(d)), t) };
}
}
return null;
}
export const inService = (svc, t) => serviceAt(svc, t) !== null;
export const currentHeadway = (svc, t) => serviceAt(svc, t)?.headway ?? null;
export function nextStart(svc, t) {
const { depart } = svc.profile.stops[0];
const trip = tripsFrom(svc, t - depart, 1)[0];
return trip ? trip.start + depart : null;
}
function distanceMeters(a, b) {
const rad = Math.PI / 180;
const dLat = (b.lat - a.lat) * rad;
const dLng = (b.lng - a.lng) * rad;
const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}
export function runTimes(line, forward, indexOf, dwell, inherited = null) {
const lengths = forward.slice(1).map((s, i) => line.trackMeters?.[i] ?? distanceMeters(forward[i], s));
const runs = (v) => ({ runs: lengths.map((len) => Math.max(MIN_RUN_TIME, Math.round(len / v))), speed: v });
if (inherited) return runs(inherited);
if (line.tripMinutes) {
const [from, to] = line.tripBetween ?? [];
const a = indexOf.get(from) ?? 0;
const b = indexOf.get(to) ?? lengths.length;
const [lo, hi] = a < b ? [a, b] : [b, a];
const target = line.tripMinutes * 60 - dwell * Math.max(0, hi - lo - 1);
const total = (v) => lengths.slice(lo, hi).reduce((sum, len) => sum + Math.max(MIN_RUN_TIME, len / v), 0);
let vLo = 0.5;
let vHi = 200;
for (let i = 0; i < 60; i++) {
const v = (vLo + vHi) / 2;
if (total(v) > target) vLo = v;
else vHi = v;
}
return runs((vLo + vHi) / 2);
}
return runs(((line.speedKmh ?? SPEED_KMH[line.type] ?? SPEED_KMH.metro) * 1000) / 3600);
}
function buildProfile(stationList, runTimes, dwell) {
const stops = [];
let t = 0;
stationList.forEach((station, i) => {
if (i > 0) t += runTimes[i - 1];
stops.push({ station, x: station.x, y: station.y, arrive: t, depart: t + dwell });
t += dwell;
});
return { stops, duration: t };
}
export function buildServices(network) {
const services = [];
const speedOf = new Map();
for (const line of network.lines) {
const dwell = line.dwellTime ?? DEFAULT_DWELL;
const forward = line.stationIds.map((id) => network.stations.get(id));
if (line.loop) forward.push(forward[0]);
const indexOf = new Map(line.stationIds.map((id, i) => [id, i]));
const { runs: runForward, speed } = runTimes(line, forward, indexOf, dwell, speedOf.get(line.speedFrom));
speedOf.set(line.code, speed);
const tracks = line.track ?? null;
const patterns =
!line.loop && line.services?.length
? line.services.map((p) => ({ ...p, a: indexOf.get(p.from), b: indexOf.get(p.to) })).filter((p) => p.a !== undefined && p.b !== undefined && p.a < p.b)
: [{ name: line.name, a: 0, b: forward.length - 1, headway: line.headway, timetable: line.timetable }];
const many = patterns.length > 1;
patterns.forEach((pat, pi) => {
const headway = pat.headway ?? line.headway ?? DEFAULT_HEADWAY;
const sts = forward.slice(pat.a, pat.b + 1);
const runs = runForward.slice(pat.a, pat.b);
const segs = tracks ? tracks.slice(pat.a, pat.b) : null;
const directions = [{ dir: 0, stations: sts, runs, paths: segs?.map(makePath) }];
if (!line.loop) {
directions.push({
dir: 1,
stations: [...sts].reverse(),
runs: [...runs].reverse(),
paths: segs ? [...segs].reverse().map((seg) => makePath([...seg].reverse())) : null,
});
}
for (const { dir, stations, runs: r, paths } of directions) {
const profile = buildProfile(stations, r, dwell);
if (['metro', 'marmaray', 'tram'].includes(line.type)) {
r.forEach((_, i) => {
const index = dir ? pat.b - i - 1 : pat.a + i;
profile.stops[i].meters = line.trackMeters?.[index] ?? distanceMeters(stations[i], stations[i + 1]);
});
}
if (paths) paths.forEach((p, i) => (profile.stops[i].path = p));
services.push({
id: many ? `${line.code}-${pi}-${dir}` : `${line.code}-${dir}`,
dirKey: `${line.code}-${dir}`,
pattern: pat.name,
line,
dir,
loop: line.loop,
headway,
timetable: pat.timetable?.[dir],
offset: 0,
hours: serviceHours(line),
starts: null,
profile,
stopIndex: new Map(profile.stops.map((s, i) => [s.station.id, i])),
terminus: stations[stations.length - 1],
});
}
});
if (many) {
for (const dir of [0, 1]) {
const group = services.filter((s) => s.line === line && s.dir === dir);
const main = group[0];
group.slice(1).forEach((svc, j) => {
const origin = svc.profile.stops[0].station.id;
const at = main.stopIndex.get(origin);
const mainDepart = at === undefined ? 0 : main.profile.stops[at].depart;
const shift = ((j + 1) * main.headway) / group.length;
svc.offset = (((main.offset + mainDepart + shift - svc.profile.stops[0].depart) % svc.headway) + svc.headway) % svc.headway;
});
}
}
}
for (const svc of services) {
const tt = svc.timetable;
if (tt) {
const { stops } = svc.profile;
const at = stops[0].station.id === tt.at ? 0 : (svc.stopIndex.get(tt.at) ?? 0);
const of = (kind) => Float64Array.from(departuresOn(tt, kind), (x) => x - stops[at].depart);
svc.starts = { weekday: of('weekday'), friday: of('friday'), saturday: of('saturday'), sunday: of('sunday') };
svc.timetabled = true;
continue;
}
const night = hasNightService(svc.line);
svc.starts = Object.fromEntries(
['weekday', 'friday', 'saturday', 'sunday'].map((kind) => {
const hours = serviceHoursOn(svc.line, kind);
return [kind, hours ? buildStarts(svc.headway, svc.offset, hours, kind, night && nightAfter(kind)) : new Float64Array(0)];
}),
);
}
return services;
}
export function refreshGeometry(services) {
const trackOf = new Map();
for (const svc of services) {
const { line } = svc;
if (!trackOf.has(line)) {
const m = new Map();
const ids = line.loop ? [...line.stationIds, line.stationIds[0]] : line.stationIds;
(line.track ?? []).forEach((seg, i) => {
m.set(`${ids[i]}>${ids[i + 1]}`, seg);
if (!line.loop) m.set(`${ids[i + 1]}>${ids[i]}`, [...seg].reverse());
});
trackOf.set(line, m);
}
const m = trackOf.get(line);
const { stops } = svc.profile;
stops.forEach((stop, i) => {
stop.x = stop.station.x;
stop.y = stop.station.y;
const on = i < stops.length - 1 ? [stop.station.id, ...(stop.via ?? []), stops[i + 1].station.id] : [];
const segs = on.slice(1).map((id, k) => m.get(`${on[k]}>${id}`));
if (segs.length && segs.every(Boolean)) stop.path = makePath(segs.flatMap((seg, k) => (k ? seg.slice(1) : seg)));
else delete stop.path;
});
}
}
export function nextArrivals(svc, stopIndex, t, n = 3) {
const stop = svc.profile.stops[stopIndex];
const back = svc.maxDelay ?? 0;
const out = [];
for (const { k, start } of tripsFrom(svc, t - stop.depart - back + 1e-6, n + (back ? 60 : 0), t)) {
const shifts = shiftsOf(svc, k, t);
const depart = start + realTime(shifts, stop.depart);
if (depart <= t) continue;
out.push({
tripId: `${svc.id}-${k}`,
extra: isExtraTrip(svc, k),
arriveIn: start + realTime(shifts, stop.arrive) - t,
departIn: depart - t,
late: depart - (start + stop.depart),
running: t >= start + realTime(shifts, 0),
});
}
return out.sort((a, b) => a.departIn - b.departIn).slice(0, n);
}
export function activeTrips(services, t) {
const trips = [];
for (const svc of services) {
const { duration } = svc.profile;
forEachTrip(svc, t - duration - (svc.maxDelay ?? 0), t, (k, start) => {
const r = t - start;
if (r < 0) return;
const shifts = svc.maxDelay ? shiftsOf(svc, k) : null;
if (!shifts) {
if (r < duration) trips.push({ id: `${svc.id}-${k}`, service: svc, k, start, elapsed: r, held: null, late: 0, shifts: null });
return;
}
if (r >= realTime(shifts, duration)) return;
const at = nominalAt(shifts, r);
if (at.held?.depot) return;
trips.push({ id: `${svc.id}-${k}`, service: svc, k, start, elapsed: at.held ? Math.max(0, at.e - 1e-3) : at.e, held: at.held?.boarding ? null : at.held, late: at.late, shifts });
});
}
return trips;
}
