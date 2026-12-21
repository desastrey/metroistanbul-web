// Ties the timetable to train positions: trainsAt(t) -> [{ id, line, dir, x, y, state, ... }].

import { trainStateAt } from '../model/train.js';
import { activeTrips, buildServices, isExtraTrip, realTime } from './scheduler.js';
import { applyTimedClosures } from './timedClosures.js';

// closures: those for part of the day (timedClosures.js), [] for none.
export function createSimulation(network, closures = []) {
  const timed = applyTimedClosures(network, buildServices(network), closures);
  const { services } = timed;

  return {
    services,
    timed,
    trainsAt(t) {
      return activeTrips(services, t).map(({ id, service, k, start, elapsed, held, late, shifts }) => {
        const s = trainStateAt(service.profile, elapsed);
        const stops = service.profile.stops;
        const next = s.nextIndex === null ? null : stops[s.nextIndex];
        const real = (e) => start + realTime(shifts, e) - t; // seconds from now until nominal moment e
        return {
          id,
          service,
          k,
          start,
          extra: isExtraTrip(service, k),
          elapsed, // where it is in its nominal profile
          stopIndex: s.stopIndex,
          // Seconds until arrival at the next stop, and until leaving the current one (if stopped).
          nextIn: next ? real(next.arrive) : null,
          departIn: s.state === 'dwelling' && next ? real(stops[s.stopIndex].depart) : null,
          line: service.line,
          dir: service.dir,
          terminus: service.terminus,
          x: s.x,
          y: s.y,
          angle: s.angle,
          state: s.state,
          fraction: s.fraction ?? 0,
          speed: held ? 0 : s.speed,
          doors: s.doors ?? 0,
          at: stops[s.stopIndex].station,
          next: s.nextIndex === null ? null : stops[s.nextIndex].station,
          // Delays: broken (this vehicle has broken down), held (standing still for a
          // breakdown ahead; the shift), late (seconds behind the timetable).
          broken: Boolean(held?.broken),
          held: held ?? null,
          boardingDelay: shifts?.find((sh) => sh.boarding && sh.index === s.stopIndex)?.delay ?? 0,
          late,
          // When it moves on again, in seconds from now.
          resumesIn: held ? real(held.from) : null,
        };
      });
    },
  };
}
