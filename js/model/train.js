// Position of a train along a trip profile.
//
// A profile is the ordered list of stops for one direction of a line:
//   stops: [{ station, x, y, arrive, depart }]  (times in seconds from trip start)
// The train waits at stop 0 until stops[0].depart, runs to stop 1, waits, ...,
// and finishes after its dwell at the last stop (profile.duration).

import { pointAlong } from './path.js';

const ease = (p) => p * p * (3 - 2 * p); // accelerate out of a station, brake into the next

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
    return { state: 'dwelling', x: here.x, y: here.y, angle, stopIndex: lo, nextIndex: lo === last ? null : lo + 1 };
  }

  const next = stops[lo + 1];
  const progress = (elapsed - here.depart) / (next.arrive - here.depart);
  const e = ease(progress);
  if (here.path) {
    const p = pointAlong(here.path, e);
    return { state: 'moving', x: p.x, y: p.y, angle: p.angle, stopIndex: lo, nextIndex: lo + 1, progress };
  }
  return {
    state: 'moving',
    x: here.x + (next.x - here.x) * e,
    y: here.y + (next.y - here.y) * e,
    angle,
    stopIndex: lo,
    nextIndex: lo + 1,
    progress,
  };
}
