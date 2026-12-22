// Ties the timetable to train positions: trainsAt(t) -> [{ id, line, dir, x, y, state, ... }], the trains on a
// trip; idleAt(t) -> the same for those between two of them (fleet.js): waiting at a terminus, or empty on the
// way from or to the depot.

import { createFleet } from './fleet.js';
import { trainStateAt } from '../model/train.js';
import { activeTrips, buildServices, isExtraTrip, realTime } from './scheduler.js';
import { applyTimedClosures } from './timedClosures.js';

// closures: those for part of the day (timedClosures.js), [] for none. depots: data/depots.json, or null;
// repairs: { line code: trains in maintenance }.
export function createSimulation(network, closures = [], depots = null, repairs = {}) {
  const timed = applyTimedClosures(network, buildServices(network), closures);
  const { services } = timed;
  const fleet = createFleet(services, depots, repairs);

  return {
    services,
    timed,
    fleet,
    // trains: trainsAt(t).
    idleAt: (t, trains) => fleet.idleAt(t, new Set(trains.map((tr) => tr.unit))),
    trainsAt(t) {
      return activeTrips(services, t).map(({ id, service, k, start, elapsed, held, late, shifts }) => {
        const s = trainStateAt(service.profile, elapsed);
        const stops = service.profile.stops;
        const next = s.nextIndex === null ? null : stops[s.nextIndex];
        const real = (e) => start + realTime(shifts, e) - t; // seconds from now until nominal moment e
        const vehicle = fleet.ofTrip(service, k, start);
        return {
          id,
          unit: vehicle?.key ?? null, // the vehicle, the same one on its next trip (fleet.js)
          number: vehicle?.n ?? null,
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
          lane: next ? null : [stops.at(-2).station.id, stops.at(-1).station.id], // (at its last stop: the way it came)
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
