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

// Optional relief pool at each terminus. Reserve a set for the outward
// run, an empty return and five minutes for each reversal. Assign in time
// order, independently of unscheduled incidents. Pools reset by service day.
export function allocateFleet(plan, fleet, cycle) {
  const ready = Array(fleet.total - fleet.maintenance).fill(0);
  const runs = [];
  let refused = 0;
  for (const start of plan.starts) {
    if (!plan.extra.has(start)) continue;
    const unit = ready.findIndex((time) => time <= start);
    if (unit < 0) {
      refused++;
    } else {
      ready[unit] = start + cycle;
      runs.push({ start, unit, ready: ready[unit] });
    }
  }
  const booked = new Set(runs.map((r) => r.start));
  return { runs, refused, booked };
}

export function nextSlot(svc, time) {
  const day = Math.floor(time / DAY);
  const starts = startsOn(svc, day);
  const pool = svc.dispatch?.fleet;
  const plan = pool && svc.dispatch.plan(scheduledStarts(svc, day), day);
  if (pool && pool.total === pool.maintenance) return null;
  for (let i = 1; i < starts.length; i++) {
    let start = Math.max(Math.ceil(time - day * DAY), Math.ceil(starts[i - 1] + SIGNAL_GAP));
    if (pool) {
      const active = plan.runs.filter((r) => r.start <= start && r.ready > start);
      if (active.length >= pool.total - pool.maintenance) start = Math.min(...active.map((r) => r.ready));
    }
    if (start + svc.profile.stops[0].depart >= DAY) break;
    if (fits(starts[i - 1], start, starts[i])) return start;
  }
  return null;
}

export function configureDispatch(services, ridership, enabled, curtailed = new Set(), orders = [], fleets = {}) {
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
    const fleet = fleets[line.code];
    const cycle = pair[0].profile.duration + pair[1].profile.duration + 600;
    if (!adaptive && !manual.length && !fleet) continue;
    const hours = Array.from({ length: 6 }, (_, d) => Array.from({ length: 24 }, (_, h) =>
      rows.reduce((sum, row) => sum + (row[d] ?? row[2])[h], 0)));
    const peak = Math.max(...hours[0]);
    for (const svc of pair) {
      const cache = new WeakMap();
      svc.dispatch = {
        gap: SIGNAL_GAP, fleet,
        plan(base, day) {
          const kind = crowdDay(day);
          if (!cache.has(base)) cache.set(base, []);
          const plans = cache.get(base);
          const weekday = weekdayOf(day * DAY);
          const key = kind * 7 + (manual.length ? weekday : 0);
          if (plans[key]) return plans[key];
          const dwell = svc.profile.stops[0].depart;
          const plan = adaptive ? planDispatch(base, hours[kind], peak, dwell)
            : { starts: base, held: 0, extra: new Set() };
          if (!manual.length && !fleet) return plans[key] = plan;
          const starts = Array.from(plan.starts);
          for (const o of manual) {
            if (o.dir !== svc.dir || o.day !== weekday || o.start + dwell >= DAY) continue;
            const i = starts.findIndex((s) => s >= o.start);
            if (i <= 0 || !fits(starts[i - 1], o.start, starts[i])) continue;
            starts.splice(i, 0, o.start);
            plan.extra.add(o.start);
          }
          plan.starts = Float64Array.from(starts);
          if (fleet) {
            const { runs, refused, booked } = allocateFleet(plan, fleet, cycle);
            plan.runs = runs;
            plan.refused = refused;
            plan.starts = plan.starts.filter((s) => !plan.extra.has(s) || booked.has(s));
            plan.extra = booked;
          }
          return plans[key] = plan;
        },
      };
    }
  }
  return eligible;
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
  for (const svc of services) {
    const plan = svc.dispatch.plan(scheduledStarts(svc, day), day);
    extra += plan.extra.size;
    held += plan.held;
  }
  return { extra, held, gap: SIGNAL_GAP };
}
