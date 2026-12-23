// Builds a timetable for every line and direction, and lists which trips are
// running at a given simulation time.
//
// Simulation time t counts seconds from Monday 00:00 (see WEEKDAYS in config.js), so
// day d = floor(t / DAY) and its weekday is d mod 7. Each service has departure times
// from its first stop for each kind of day (`starts[kind]`, seconds after that day's
// midnight, sorted): weekdays, Fridays (weekday plus the night metro), Saturdays (plus
// the night metro) and Sundays; a public holiday runs one of these (startsOn, calendar.js). From the line's first to its last departure a train
// leaves every `headway` × the factor for that hour and day type (HEADWAY_BANDS); a
// night service continues after midnight, so a day's departures can run past 24:00.
// A line with a timetable (the ferries Şehir Hatları publishes departures for, in lines.json;
// Metro İstanbul's lines, data/timetables.js) runs those instead: the times its vehicles leave
// a given station each way, for weekdays, Fridays (the weekday's unless it has its own, for
// the night metro after it), Saturdays and Sundays. A line with several patterns (T1) has one
// for each of them.
// A trip is identified by k = d × TRIPS_PER_DAY + index.
// Because a train's position is a pure function of time, the simulation can run at
// any speed (or jump) without trains drifting.

import { holidayOf, nightAs, runsAs } from './calendar.js';
import { DEFAULT_DWELL, DEFAULT_HEADWAY, HEADWAY_BANDS, MIN_RUN_TIME, NIGHT_SERVICE, SERVICE_HOURS, SPEED_KMH } from './config.js';
import { makePath } from '../model/path.js';

const EARTH_RADIUS_M = 6371000;
export const DAY = 86400;
const TRIPS_PER_DAY = 100000; // more than any service runs in one day
export const tripKey = (d, i) => d * TRIPS_PER_DAY + i;

const timeOfDay = (t) => ((t % DAY) + DAY) % DAY;
const parseHM = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 3600 + m * 60;
};
// A timetable's departures of one way on a kind of day, in seconds after that day's midnight:
// "HH:MM" (lines.json, past midnight as 24:30) or minutes (data/timetables.js).
const departuresOn = (way, kind) =>
  (way?.[kind] ?? (kind === 'friday' ? way?.weekday : undefined) ?? []).map((x) => (typeof x === 'number' ? x * 60 : parseHM(x)));
// The timetables of a line: its own, or its patterns'.
const timetablesOf = (line) => [line.timetable, ...(line.services ?? []).map((p) => p.timetable)].filter(Boolean);

export const dayIndex = (t) => Math.floor(t / DAY);
export const weekdayOf = (t) => ((dayIndex(t) % 7) + 7) % 7;
const DAY_KINDS = ['weekday', 'weekday', 'weekday', 'weekday', 'friday', 'saturday', 'sunday'];
const bandsOfKind = (kind) => HEADWAY_BANDS[kind === 'friday' ? 'weekday' : kind];
const nightAfter = (kind) => NIGHT_SERVICE.weekdays.some((w) => DAY_KINDS[w] === kind);

// Headway multiplier at time t (see HEADWAY_BANDS), by the hour and the day type.
export function headwayFactor(t) {
  const h = timeOfDay(t) / 3600;
  const bands = bandsOfKind(runsAs(dayIndex(t)));
  return bands.find((b) => h >= b.from && h < b.to)?.factor ?? 1;
}
const factorAt = (bands, tod) => {
  const h = timeOfDay(tod) / 3600;
  return bands.find((b) => h >= b.from && h < b.to)?.factor ?? 1;
};

// [open, close] in seconds: the line's first and last regular departure from a terminus.
export function serviceHours(line) {
  const [a, b] = line.hours ?? SERVICE_HOURS[line.type] ?? SERVICE_HOURS.metro;
  return [parseHM(a), parseHM(b)];
}

// [open, close] on a day of the given kind ('weekday' | 'friday' | 'saturday' | 'sunday'):
// the line's own for that day (lines.json "days": { weekday, friday, saturday, sunday }:
// ["HH:MM", "HH:MM"] — past midnight as 25:20 — or false for no service; Friday takes the
// weekday's unless it has its own), else serviceHours; null: no service.
export function serviceHoursOn(line, kind) {
  const timetables = timetablesOf(line);
  if (timetables.length) {
    // First and last departure that day, either way.
    const times = timetables.flatMap((tt) => ['0', '1'].flatMap((d) => departuresOn(tt[d], kind)));
    return times.length ? [Math.min(...times), Math.max(...times)] : null;
  }
  const own = line.days?.[kind] ?? (kind === 'friday' ? line.days?.weekday : undefined);
  if (own === false) return null;
  return own ? [parseHM(own[0]), parseHM(own[1])] : serviceHours(line);
}

// Does it run all night after Friday and Saturday? By its timetable (trains after one in the
// morning), or as config.js has it.
const NIGHT_FROM = DAY + 3600;
export function hasNightService(line) {
  const timetables = timetablesOf(line);
  if (!timetables.length) return NIGHT_SERVICE.lines.includes(line.code);
  return timetables.some((tt) => ['0', '1'].some((d) => departuresOn(tt[d], 'friday').some((x) => x >= NIGHT_FROM)));
}

// Does the night metro run after day d (on a line; on any, without one)? After Friday and Saturday,
// and after a day whose trains run on all night (New Year's Eve, data/holidays.js).
export function nightMetroAfter(d, line = null) {
  if (holidayOf(d)?.night?.some((n) => !n.until && (!line || n.lines.includes(line.code)))) return true;
  return nightAfter(nightAs(d)) && (!line || hasNightService(line));
}

// Departure times over one day of the given kind, sorted (seconds after that day's
// midnight; a night service runs on past 24:00 until the next morning's first train).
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

// First index i with starts[i] >= x.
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

// The departures of day d: of its day of the week, or on a public holiday (calendar.js) the
// timetable it runs up to midnight, and after it the night its day of the week has: a Friday that runs
// as a Sunday still has the night metro, a Monday that runs as a Saturday hasn't. (svc.midnight: where
// that is for a part of a trip, timedClosures.js.) Kept per service for each such mix.
const mixes = new WeakMap(); // svc.starts -> Map(key -> departures)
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

// Where a closure is for some days of the week only (svc.when with days), those of them that run on day d.
const ofDays = new WeakMap(); // svc.when -> Map(departures -> [by day of the week])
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
      // On past its usual hours, until a time or the next morning's first train.
      const gap = Math.max(svc.headway, NIGHT_SERVICE.headway);
      const end = extra.until ? parseHM(extra.until) + midnight - DAY + 1 : DAY + (svc.starts[runsAs(d + 1)][0] ?? 0);
      for (let t = list.at(-1) + gap; t < end; t += gap) list.push(t);
    }
    kept.set(key, (starts = Float64Array.from(list)));
  }
  return starts;
}

// Weather at sea (seaWeather.js): svc.cancel = [[t0, t1], …] in simulation time; the trips of
// svc setting off from their first stop within one of them don't run (the ones already under
// way finish). Every search below leaves them out; their trip numbers k stay as they are.
// A closure for part of the day (timedClosures.js): svc.when = [{ from, len, inside }], the
// times of day its trips set off at (inside: true) or don't (false), in seconds; all must hold.
// days: only the windows that start on these days of the week (0: Monday), counted from their own
// midnight, so `from` can be before or past it, and one can be longer than a day.
export function insideWindow({ from, len, days }, t) {
  if (!days) return timeOfDay(t - from) < len;
  const day = Math.floor((t - from) / DAY);
  for (let n = 0; n * DAY < len; n++) if (t - from - (day - n) * DAY < len && days.includes((((day - n) % 7) + 7) % 7)) return true;
  return false;
}
// When the window t is in is over, those following it at once included (null: t is in none).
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

// Trips that don't run for want of a vehicle after a breakdown (incidents.js): svc.dropped = Map k -> since
// when that is known; both searches below leave out those known by asOf.
const droppedBy = (svc, k, asOf) => (svc.dropped?.get(k) ?? Infinity) <= asOf;

// Calls fn(k, start) for every trip of svc whose start time lies in [a, b], in order.
// (A day's departures can run past its midnight, so the day before a counts too.)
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

// The first `count` trips of svc starting at or after t: [{ k, start }] (within two days).
export function tripsFrom(svc, t, count = 1, asOf = Number.MAX_VALUE) {
  const out = [];
  const d0 = Math.floor(t / DAY);
  for (let d = d0 - 1; out.length < count && d <= d0 + 2; d++) {
    const starts = startsOn(svc, d);
    const base = d * DAY;
    // (Departures of day d that run past midnight all come before day d + 1's first.)
    for (let i = lowerBound(starts, t - base); i < starts.length && out.length < count; i++) {
      if (svc.cancel && cancelledAt(svc, base + starts[i])) continue;
      if (svc.dropped && droppedBy(svc, d * TRIPS_PER_DAY + i, asOf)) continue;
      out.push({ k: d * TRIPS_PER_DAY + i, start: base + starts[i] });
    }
  }
  return out;
}

// ---- Delays (see incidents.js) ----
// A delayed trip carries shifts in svc.delays (Map k -> [{ from, delay, known, ... }],
// sorted by `from`): everything the trip does at or after `from` seconds into its
// nominal profile happens `delay` seconds later, and in between it stands still where
// it was at `from`. svc.maxDelay bounds the total delay of any of its trips, so the
// searches below know how far back a delayed trip can have started.

// Shifts of trip k that were known by time asOf (an incident is known once it happened).
export function shiftsOf(svc, k, asOf = Infinity) {
  const incidents = svc.delays?.get(k);
  const dwell = svc.boarding?.get(k);
  const list = incidents && dwell ? [...incidents, ...dwell].sort((a, b) => a.from - b.from) : incidents ?? dwell;
  if (!list) return null;
  if (asOf === Infinity || list.every((s) => s.known <= asOf)) return list;
  const known = list.filter((s) => s.known <= asOf);
  return known.length ? known : null;
}

// Real seconds after its start at which a trip does what its profile has at nominal e.
export function realTime(shifts, e) {
  if (!shifts) return e;
  let r = e;
  for (const s of shifts) if (e >= s.from) r += s.delay;
  return r;
}

// Where in its nominal profile a trip is r real seconds after its start:
// { e, held } — held is the shift it is standing still for (null when running).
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

// The first trip of svc leaving stop i at or after `ready`, delays included (known by
// asOf): { k, start, shifts, time } (time: when it leaves), or null.
// (As tripsFrom goes through them, without making a list: a trip through the network asks this
// for each of its rides, thousands of times a simulated minute.)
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
    if (!(starts[starts.length - 1] >= t - base)) continue; // (all of them gone by then)
    for (let n = lowerBound(starts, t - base); n < starts.length; n++) {
      const start = base + starts[n];
      if (svc.cancel && cancelledAt(svc, start)) continue;
      const k = d * TRIPS_PER_DAY + n;
      if (svc.dropped && droppedBy(svc, k, asOf)) continue;
      if (!late) return { k, start, shifts: null, time: start + dep };
      if (best && start + dep >= best.time) return best; // leaves later than the best even on time
      const shifts = shiftsOf(svc, k, asOf);
      const time = start + realTime(shifts, dep);
      if (time >= ready && (!best || time < best.time)) best = { k, start, shifts, time };
      if (++seen === 80) return best;
    }
  }
  return best;
}

// Seconds until the next train of svc leaves stop i after time t (Infinity if none soon).
export function waitAt(svc, i, t) {
  const next = nextTripAt(svc, i, t, t);
  return next ? next.time - t : Infinity;
}

// A timetable's gap (s) around x: the mean between its departures within GAP_SPAN of it (they
// go 4, 5, 4, 5 minutes apart), or the gap x falls in when they are further apart than that.
const GAP_SPAN = 1200;
function gapAround(starts, x) {
  let b = Math.min(Math.max(lowerBound(starts, x), 1), starts.length - 1);
  let a = b - 1;
  while (a > 0 && x - starts[a - 1] <= GAP_SPAN) a--;
  while (b < starts.length - 1 && starts[b + 1] - x <= GAP_SPAN) b++;
  return (starts[b] - starts[a]) / (b - a);
}

// The usual (median) gap (s) between a service's departures on a kind of day between two hours;
// null with fewer than two of them.
export function usualGap(svc, kind, from, to) {
  const starts = (svc.allStarts ?? svc.starts)[kind];
  const gaps = [];
  for (let i = Math.max(1, lowerBound(starts, from * 3600)); i < starts.length && starts[i] <= to * 3600; i++) if (starts[i - 1] >= from * 3600) gaps.push(starts[i] - starts[i - 1]);
  gaps.sort((a, b) => a - b);
  return gaps.length ? gaps[gaps.length >> 1] : null;
}

// What service svc runs at time t: { kind: 'day' | 'night', headway } or null when it
// isn't running (between its last and first train). Night: the night metro.
export function serviceAt(svc, t) {
  if (cancelledAt(svc, t)) return null; // weather at sea: none leaving now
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
    // A line running day and night is always in service (also across midnight).
    if (allDay ? t >= base && t < base + DAY : t >= base + starts[0] && t <= last) {
      const night = !allDay && t - base > hours[1];
      if (night) return { kind: 'night', headway: Math.max(svc.headway, NIGHT_SERVICE.headway) };
      return { kind: 'day', headway: svc.headway * factorAt(bandsOfKind(runsAs(d)), t) };
    }
  }
  return null;
}

// Is the line of svc in service at time t (between its first and last departure)?
export const inService = (svc, t) => serviceAt(svc, t) !== null;

// Nominal gap between trains of svc at time t, in seconds, or null when it isn't running.
export const currentHeadway = (svc, t) => serviceAt(svc, t)?.headway ?? null;

// Time svc next leaves its first stop, at or after t (null: not in two days).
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

// Running time (s) between consecutive stations of a line (forward order, without dwell).
// Distances are measured along the real track where tracks.json has it (line.trackMeters),
// otherwise in a straight line. The speed is the line's `speedKmh` or its type's default,
// unless the line gives an official trip time: `tripMinutes` from leaving the first station
// to arriving at the last (or between the two stations in `tripBetween`), including the
// stops on the way. The speed is then whatever makes the timetable match that time.
// Returns { runs: [seconds], speed: m/s }. inherited: a speed to use instead (m/s).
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
    // total(v) falls as v grows: bisect for the speed that gives the target time.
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
  const speedOf = new Map(); // line code -> running speed (m/s), for lines that inherit it

  for (const line of network.lines) {
    const dwell = line.dwellTime ?? DEFAULT_DWELL;

    const forward = line.stationIds.map((id) => network.stations.get(id));
    // A loop ends where it started; it runs in one direction only.
    if (line.loop) forward.push(forward[0]);
    const indexOf = new Map(line.stationIds.map((id, i) => [id, i]));
    const { runs: runForward, speed } = runTimes(line, forward, indexOf, dwell, speedOf.get(line.speedFrom));
    speedOf.set(line.code, speed);
    const tracks = line.track ?? null; // one polyline per segment, forward order

    // Service patterns over station index ranges [a, b] of the line.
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
        // stops[i].path: the track from stop i to stop i + 1 (absent: straight line).
        if (paths) paths.forEach((p, i) => (profile.stops[i].path = p));
        services.push({
          id: many ? `${line.code}-${pi}-${dir}` : `${line.code}-${dir}`,
          // Passengers wait per line + direction and take any pattern going their way.
          dirKey: `${line.code}-${dir}`,
          pattern: pat.name,
          line,
          dir,
          loop: line.loop,
          headway, // peak-hour headway (s)
          timetable: pat.timetable?.[dir], // its departures, if it has a timetable (below)
          offset: 0,
          hours: serviceHours(line),
          starts: null, // filled in below
          profile,
          stopIndex: new Map(profile.stops.map((s, i) => [s.station.id, i])),
          terminus: stations[stations.length - 1],
        });
      }
    });

    // Stagger extra patterns so their trains fall between the main pattern's on the
    // shared section: at its first station, pattern j runs j/n of a headway after the main one.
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
      // Timetabled: when it gets to its first stop, from when it leaves `at`: that stop itself,
      // or one further on where a what-if extends the line. (Where a closure has cut `at` off,
      // the part left sets off at those times.)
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

// Stations moved or tracks changed (geographic ↔ schematic map): update where trains run.
// Each stop takes its station's position; stops[i].path follows the line's track from
// stop i to stop i + 1 (line.track, in forward order; reversed for the other direction).
export function refreshGeometry(services) {
  const trackOf = new Map(); // line -> Map("a>b" -> path)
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
      // (via: stations passed on the way to the next stop)
      const on = i < stops.length - 1 ? [stop.station.id, ...(stop.via ?? []), stops[i + 1].station.id] : [];
      const segs = on.slice(1).map((id, k) => m.get(`${on[k]}>${id}`));
      if (segs.length && segs.every(Boolean)) stop.path = makePath(segs.flatMap((seg, k) => (k ? seg.slice(1) : seg)));
      else delete stop.path;
    });
  }
}

// The next `n` trains of `svc` at its stop `stopIndex`, from time t on (a train
// still standing at the platform counts). Times are seconds from t.
// Delays known at time t are included: `late` is how many seconds late the train leaves.
export function nextArrivals(svc, stopIndex, t, n = 3) {
  const stop = svc.profile.stops[stopIndex];
  // First trip not yet departed from this stop: start + depart > t (a delayed trip may
  // have been due earlier, so look back by the largest delay).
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
      running: t >= start + realTime(shifts, 0), // (a trip held in the depot starts late)
    });
  }
  return out.sort((a, b) => a.departIn - b.departIn).slice(0, n);
}

// Trips in progress at time t: [{ id, service, k, start, elapsed, held, late, shifts }].
// elapsed: where the trip is in its nominal profile; held: the delay it is standing
// still for, if any; late: seconds behind its timetable.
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
      if (at.held?.depot) return; // still in the depot, waiting to start
      trips.push({ id: `${svc.id}-${k}`, service: svc, k, start, elapsed: at.held ? Math.max(0, at.e - 1e-3) : at.e, held: at.held?.boarding ? null : at.held, late: at.late, shifts });
    });
  }
  return trips;
}
