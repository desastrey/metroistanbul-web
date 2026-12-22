// Passenger demand over the day, as a multiplier of the base spawn rate, by day of the week.
// With real ridership data (ridership.js) the curve comes from it instead; this model is the
// fallback when data/ridership.json is missing.
//   Weekdays: ~0.15 at night, ~1 during the day, commuter peaks of ~3 around 08:00 and 18:00.
//   Saturdays: a small morning commute, then a broad afternoon and evening of other trips.
//   Sundays: quieter still, mostly afternoon trips.
//   Friday and Saturday nights: more people out late (the night metro runs, config.js).
// Time t counts from Monday 00:00 (see WEEKDAYS in config.js).

import { crowdDay } from './calendar.js';

const gauss = (h, mu, sigma) => Math.exp(-0.5 * ((h - mu) / sigma) ** 2);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const hourOf = (t) => (((t % 86400) + 86400) % 86400) / 3600;
const weekdayOf = (t) => ((Math.floor(t / 86400) % 7) + 7) % 7;

// Commuting (home → work in the morning, back in the evening) and other trips, per day.
const DAYS = {
  weekday: {
    morning: (h) => 2.0 * gauss(h, 8.25, 0.9),
    evening: (h) => 1.7 * gauss(h, 18.25, 1.1),
    other: () => 0,
    level: 0.85,
  },
  saturday: {
    morning: (h) => 0.6 * gauss(h, 8.75, 1.1),
    evening: (h) => 0.5 * gauss(h, 18, 1.3),
    other: (h) => 0.9 * gauss(h, 15.5, 3.2),
    level: 0.75,
  },
  sunday: {
    morning: () => 0,
    evening: () => 0,
    other: (h) => 0.8 * gauss(h, 15.5, 3.5),
    level: 0.6,
  },
};
const dayOf = (t) => [DAYS.weekday, DAYS.saturday, DAYS.sunday, DAYS.sunday, DAYS.sunday, DAYS.saturday][crowdDay(Math.floor(t / 86400))];

// Extra trips in the small hours after a Friday or Saturday night out (Saturday and
// Sunday 00:00–04:00), and on those evenings themselves.
function nightOut(wd, h) {
  if ((wd === 5 || wd === 6) && h < 4) return 0.3 * clamp01((4 - h) / 3);
  if ((wd === 4 || wd === 5) && h >= 21) return 0.3 * clamp01((h - 21) / 2);
  return 0;
}

// The curve in use: real boardings once data/ridership.json is loaded (useDemandCurve,
// main.js), else the hand-made one below.
// peak: its highest value in the year's busiest month, or null (demandPeak: what a curve is drawn to).
let override = null;
let peakOf = null;
export function useDemandCurve(fn, peak = null) {
  override = fn;
  peakOf = peak;
}
export const demandPeak = () => peakOf;

export function demandFactor(t) {
  if (override) return override(t);
  return modelFactor(t);
}

function modelFactor(t) {
  const h = hourOf(t);
  const wd = weekdayOf(t);
  const d = dayOf(t);
  // Ramps up 05:00–06:30, down 22:30–24:00.
  const day = clamp01((h - 5) / 1.5) * clamp01((24 - h) / 1.5);
  return 0.15 + d.level * day + d.morning(h) + d.evening(h) + d.other(h) + nightOut(wd, h);
}

// Fractions of all demand at time t that come from the morning and evening commute.
export function peakShares(t) {
  const h = hourOf(t);
  const d = dayOf(t);
  const f = modelFactor(t);
  return { morning: d.morning(h) / f, evening: d.evening(h) / f };
}
