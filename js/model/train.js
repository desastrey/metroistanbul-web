// Position of a train along a trip profile.
//
// A profile is the ordered list of stops for one direction of a line:
//   stops: [{ station, x, y, arrive, depart }]  (times in seconds from trip start)
// The train waits at stop 0 until stops[0].depart, runs to stop 1, waits, ...,
// and finishes after its dwell at the last stop (profile.duration).

import { pointAlong } from './path.js';

const ease = (p) => p * p * (3 - 2 * p); // accelerate out of a station, brake into the next

// Integrate a trapezoidal speed curve. Aim for 1 m/s², using a triangular
// profile when the timetable is tighter than that acceleration allows.
export function railMotion(meters, duration, seconds) {
  const ramp = (duration - Math.sqrt(Math.max(0, duration ** 2 - 4 * meters))) / 2;
  const peak = meters / (duration - ramp);
  const edge = Math.min(seconds, duration - seconds);
  const speed = peak * Math.min(1, edge / ramp);
  const distance = edge < ramp ? speed * edge / 2 : peak * (edge - ramp / 2);
  return { speed, fraction: seconds > duration / 2 ? 1 - distance / meters : distance / meters };
}

// A central platform entrance attracts more riders. Spread overflow to
// other cars, then round cumulative counts to conserve the onboard total.
export function carLoads(load, capacity, cars) {
  const result = Array.from({ length: cars }, (_, i) => ({
    capacity: Math.floor((i + 1) * capacity / cars) - Math.floor(i * capacity / cars),
    weight: 1 - 0.4 * Math.abs((2 * i + 1) / cars - 1),
  }));
  let remaining = load;
  let weight = result.reduce((sum, car) => sum + car.weight, 0);
  for (const car of [...result].sort((a, b) => a.capacity / a.weight - b.capacity / b.weight)) {
    car.load = Math.min(car.capacity, remaining * car.weight / weight);
    remaining -= car.load;
    weight -= car.weight;
  }
  // Keep exact half-passenger ties consistent across full cars.
  let total = 0;
  for (const car of result) {
    const before = Math.round(total + 1e-9);
    total += car.load;
    car.load = Math.round(total + 1e-9) - before;
    car.ratio = car.load / car.capacity;
  }
  return result;
}

export function trainStateAt(profile, elapsed) {
  const { stops } = profile;
  const last = stops.length - 1;

  // Last stop the train has reached (arrive <= elapsed).
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (stops[mid].arrive <= elapsed) lo = mid;
    else hi = mid - 1;
  }

  const here = stops[lo];

  // Heading in degrees (SVG: 0 = east, 90 = south). At the last stop keep
  // the heading of the segment the train arrived on; on a track shape use the
  // direction of the track at the station.
  let angle;
  if (lo < last && here.path) angle = pointAlong(here.path, 0).angle;
  else if (lo === last && stops[lo - 1].path) angle = pointAlong(stops[lo - 1].path, 1).angle;
  else {
    const from = lo === last ? stops[lo - 1] : here;
    const to = lo === last ? here : stops[lo + 1];
    angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  }

  if (lo === last || elapsed < here.depart) {
    const doors = Math.max(0, Math.min(1, (elapsed - here.arrive) / 1.5, (here.depart - elapsed - 1) / 1.5));
    return { state: 'dwelling', doors, speed: 0, x: here.x, y: here.y, angle, stopIndex: lo, nextIndex: lo === last ? null : lo + 1 };
  }

  const next = stops[lo + 1];
  const progress = (elapsed - here.depart) / (next.arrive - here.depart);
  const motion = here.meters > 0 ? railMotion(here.meters, next.arrive - here.depart, elapsed - here.depart) : null;
  const e = motion?.fraction ?? ease(progress);
  if (here.path) {
    const p = pointAlong(here.path, e);
    return { state: 'moving', fraction: e, speed: motion?.speed, x: p.x, y: p.y, angle: p.angle, stopIndex: lo, nextIndex: lo + 1, progress };
  }
  return {
    state: 'moving', fraction: e, speed: motion?.speed,
    x: here.x + (next.x - here.x) * e,
    y: here.y + (next.y - here.y) * e,
    angle,
    stopIndex: lo,
    nextIndex: lo + 1,
    progress,
  };
}
