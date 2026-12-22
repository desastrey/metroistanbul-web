// Optional simulation for a single-pattern metro corridor. A forecast, not live
// telemetry: day type and hourly station entries determine the extra departures.
// Plan the whole service day so trip ids stay stable on time jumps and the planner,
// station boards and passengers all see the same trains.
import { crowdDay } from './calendar.js';
import { DAY, forEachTrip, realTime, shiftsOf, scheduledStarts, startsOn, weekdayOf } from './scheduler.js';

export const SIGNAL_GAP = 90; // simulated seconds between successive releases
const CAUTION = 30;

export function planDispatch(base, demand, peak, dwell) {
  const starts = [];
  const extra = new Set();
  let held = 0;
  let credit = 0;
  for (let i = 0; i < base.length; i++) {
    // Keep every scheduled train. Hold at the origin if the previous train is too close.
    const start = Math.max(base[i], (starts.at(-1) ?? -Infinity) + SIGNAL_GAP);
    if (start > base[i]) held++;
    starts.push(start);
    const gap = base[i + 1] - start;
    if (!(gap >= SIGNAL_GAP * 2 && gap <= 900)) continue;
    const hour = Math.floor((start + dwell + gap / 2) / 3600);
    if (hour < 5 || hour >= 24) continue;
    // At 60% of the weekday peak dispatch a relief train every fourth gap,
    // rising to every second gap at peak. Never shorten the signal interval.
    const ratio = peak ? demand[hour] / peak : 0;
    if (ratio < 0.6) continue;
    credit += Math.min(0.5, 0.25 + (ratio - 0.6) * 0.625);
    if (credit < 1) continue;
    credit--;
    const relief = start + gap / 2;
    starts.push(relief);
    extra.add(relief);
  }
  return { starts: Float64Array.from(starts), extra, held };
}

// A manual order reserves a start on a weekday in one direction. Keep
// departures inside service hours and never displace an existing trip.
function fits(a, start, b) {
  return b - a <= 900 && start - a >= SIGNAL_GAP && b - start >= SIGNAL_GAP;
}

// Extra trips take a train out of the depot: only while the line has one that its timetable doesn't need then
// and that isn't in maintenance. It runs there and back once and goes in again. extras: [{ start, lead: how long
// before it the train leaves the depot, cycle: until it is back in it }], those that matter most first; out:
// { times, n }: how many the timetable has out (fleet.js); trains: how many can be out.
export function allocateFleet(extras, out, trains) {
  const runs = [];
  const refused = [];
  for (const x of extras) {
    const [from, to] = [x.start - x.lead, x.start + x.cycle];
    let busy = 0;
    out.times.forEach((time, i) => {
      if (time < to && (out.times[i + 1] ?? Infinity) > from) busy = Math.max(busy, out.n[i]);
    });
    busy += runs.filter((r) => r.from < to && r.to > from).length;
    if (busy < trains) runs.push({ ...x, from, to });
    else refused.push(x);
  }
  return { runs, refused };
}

// The next time a manual train can set off, today: a gap wide enough, and a train to run it.
export function nextSlot(svc, time) {
  const day = Math.floor(time / DAY);
  const starts = startsOn(svc, day);
  for (let i = 1; i < starts.length; i++) {
    const start = Math.max(Math.ceil(time - day * DAY), Math.ceil(starts[i - 1] + SIGNAL_GAP));
    if (start + svc.profile.stops[0].depart >= DAY) break;
    if (fits(starts[i - 1], start, starts[i]) && (svc.room?.(start, day) ?? true)) return start;
  }
  return null;
}

// repairs: { line code: trains in maintenance }; fleet: the vehicles' rosters (createFleet), or null: a line
// then has as many trains as it takes.
export function configureDispatch(services, ridership, enabled, curtailed = new Set(), orders = [], repairs = {}, fleet = null) {
  const eligible = new Set();
  // Shared trunks (M1), shuttles and split/temporarily closed lines need a
  // joint dispatch plan. Do not change them independently.
  for (const line of new Set(services.map((s) => s.line))) {
    if (curtailed.has(line.code) || line.type !== 'metro' || !/^M([2-9]|1[0-2])$/.test(line.code)) continue;
    const pair = services.filter((s) => (s.line.label ?? s.line.code) === line.code);
    if (pair.length !== 2 || pair.some((s) => s.when || s.part || s.loop)) continue;
    const rows = line.stationIds.map((id) => ridership?.stations?.[id]?.origins).filter(Boolean);
    if (!rows.length) continue;
    eligible.add(line.code);
    const manual = orders.filter((o) => o.code === line.code);
    const adaptive = enabled.has(line.code);
    const hours = Array.from({ length: 6 }, (_, d) => Array.from({ length: 24 }, (_, h) =>
      rows.reduce((sum, row) => sum + (row[d] ?? row[2])[h], 0)));
    const peak = Math.max(...hours[0]);
    const extra = (svc, start, first = false) => ({ start, svc, first, ...fleet.outAndBack(svc) });
    // (Worked out when first needed: not for a line without extra trains.)
    let left = null;
    const trains = () => (left ??= fleet.trainsOf(fleet.groupOf(pair[0])) - (repairs[line.code] ?? 0));

    // One way's departures on a day of the timetable: { starts, extra: those added, held: later than planned }.
    function planWay(svc, base, day) {
      const dwell = svc.profile.stops[0].depart;
      const plan = adaptive ? planDispatch(base, hours[crowdDay(day)], peak, dwell) : { starts: base, held: 0, extra: new Set() };
      if (!manual.length) return plan;
      const starts = Array.from(plan.starts);
      plan.manual = new Set();
      for (const o of manual) {
        if (o.dir !== svc.dir || o.day !== weekdayOf(day * DAY) || o.start + dwell >= DAY) continue;
        const i = starts.findIndex((s) => s >= o.start);
        if (i <= 0 || !fits(starts[i - 1], o.start, starts[i])) continue;
        starts.splice(i, 0, o.start);
        plan.extra.add(o.start);
        plan.manual.add(o.start);
      }
      plan.starts = Float64Array.from(starts);
      return plan;
    }
    // Both ways' on a day, of the extra ones those there is a train for (the ones ordered by hand first).
    const made = new Map(pair.map((svc) => [svc, new WeakMap()]));
    function planDay(day) {
      const key = crowdDay(day) * 7 + (manual.length ? weekdayOf(day * DAY) : 0);
      const bases = pair.map((svc) => scheduledStarts(svc, day));
      const plans = pair.map((svc, i) => planWay(svc, bases[i], day));
      if (fleet) {
        const wanted = plans.flatMap((plan, i) => [...plan.extra].map((start) => extra(pair[i], start, plan.manual?.has(start))));
        wanted.sort((a, b) => b.first - a.first || a.start - b.start);
        const alone = fleet.scheduledOut(pair[0], day);
        const { runs, refused } = allocateFleet(wanted, alone, trains());
        const most = Math.max(trains(), ...alone.n);
        for (;;) {
          plans.forEach((plan, i) => {
            const kept = new Set(runs.filter((r) => r.svc === pair[i]).map((r) => r.start));
            plan.starts = plan.starts.filter((s) => !plan.extra.has(s) || kept.has(s));
            plan.extra = kept;
            plan.runs = runs;
            plan.refused = refused.filter((r) => r.svc === pair[i]).length;
          });
          // (Waiting among the others for its way back, an extra train can stay out longer than its round trip:
          // the last one out by the time there is one too many doesn't run.)
          if (!runs.length) break;
          const out = fleet.scheduledOut(pair[0], day, (svc, x) => (x === day ? plans[pair.indexOf(svc)].starts : scheduledStarts(svc, x)));
          const over = out.times.find((_, i) => out.n[i] > most);
          if (over === undefined) break;
          const last = runs.reduce((a, r, i) => (r.from <= over && (a < 0 || r.first - runs[a].first < 0 || (r.first === runs[a].first && r.from > runs[a].from)) ? i : a), -1);
          refused.push(...runs.splice(Math.max(0, last), 1));
        }
      }
      pair.forEach((svc, i) => {
        const kept = made.get(svc);
        if (!kept.has(bases[i])) kept.set(bases[i], []);
        kept.get(bases[i])[key] = plans[i];
      });
    }
    for (const svc of pair) {
      const kept = made.get(svc);
      const plan = (base, day) => {
        const key = crowdDay(day) * 7 + (manual.length ? weekdayOf(day * DAY) : 0);
        if (!kept.get(base)?.[key]) planDay(day);
        return kept.get(base)[key];
      };
      // Is there a train for one more, setting off at `start` on a day?
      if (fleet) svc.room = (start, day) => allocateFleet([extra(svc, start)], withRuns(fleet.scheduledOut(svc, day), svc.dispatch ? plan(scheduledStarts(svc, day), day).runs : []), trains()).runs.length > 0;
      if (adaptive || manual.length) svc.dispatch = { gap: SIGNAL_GAP, plan };
    }
  }
  return eligible;
}
// How many trains are out with the extra ones running: { times, n }.
function withRuns(out, runs) {
  if (!runs.length) return out;
  const steps = out.times.map((time, i) => [time, out.n[i] - (out.n[i - 1] ?? 0)]);
  for (const r of runs) steps.push([r.from, 1], [r.to, -1]);
  steps.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let n = 0;
  return { times: steps.map((x) => x[0]), n: steps.map((x) => (n += x[1])) };
}

// Platform departure signals for one direction. Use the actual departure after
// holds, including trains from the previous service day. 0 clear, 1 caution, 2 stop.
export function signalStates(svc, t) {
  const { stops, duration } = svc.profile;
  const state = new Uint8Array(stops.length - 1);
  const window = SIGNAL_GAP + CAUTION;
  forEachTrip(svc, t - duration - window - (svc.maxDelay ?? 0), t, (k, start) => {
    const shifts = shiftsOf(svc, k, t);
    for (let i = 0; i < state.length; i++) {
      const due = start + stops[i].depart;
      const age = t - (start + realTime(shifts, stops[i].depart));
      if (age >= window) continue;
      if (age < 0 && due > t) break;
      state[i] = Math.max(state[i], age < SIGNAL_GAP ? 2 : 1);
    }
  });
  return state;
}

export function dispatchStats(services, t) {
  const day = Math.floor(t / DAY);
  let extra = 0;
  let held = 0;
  let refused = 0;
  for (const svc of services) {
    const plan = svc.dispatch.plan(scheduledStarts(svc, day), day);
    extra += plan.extra.size;
    held += plan.held;
    refused += plan.refused ?? 0;
  }
  return { extra, held, refused, gap: SIGNAL_GAP };
}
