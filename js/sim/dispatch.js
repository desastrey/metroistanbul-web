// Optional simulation for a single-pattern metro corridor. A forecast, not live
// telemetry: day type and hourly station entries determine the extra departures.
// Plan the whole service day so trip ids stay stable on time jumps and the planner,
// station boards and passengers all see the same trains.
import { crowdDay } from './calendar.js';
import { DAY, forEachTrip, realTime, shiftsOf, scheduledStarts } from './scheduler.js';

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

export function configureDispatch(services, ridership, enabled, curtailed = new Set()) {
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
    if (!enabled.has(line.code)) continue;
    const hours = Array.from({ length: 6 }, (_, d) => Array.from({ length: 24 }, (_, h) =>
      rows.reduce((sum, row) => sum + (row[d] ?? row[2])[h], 0)));
    const peak = Math.max(...hours[0]);
    for (const svc of pair) {
      const cache = new WeakMap();
      svc.dispatch = {
        gap: SIGNAL_GAP,
        plan(base, day) {
          const kind = crowdDay(day);
          if (!cache.has(base)) cache.set(base, []);
          const plans = cache.get(base);
          return plans[kind] ??= planDispatch(base, hours[kind], peak, svc.profile.stops[0].depart);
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
