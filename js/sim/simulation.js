import { createFleet } from './fleet.js';
import { trainStateAt } from '../model/train.js';
import { activeTrips, buildServices, isExtraTrip, realTime } from './scheduler.js';
import { applyTimedClosures } from './timedClosures.js';
export function createSimulation(network, closures = [], depots = null, repairs = {}) {
const timed = applyTimedClosures(network, buildServices(network), closures);
const { services } = timed;
const fleet = createFleet(services, depots, repairs);
return {
services,
timed,
fleet,
idleAt: (t, trains) => fleet.idleAt(t, new Set(trains.map((tr) => tr.unit))),
trainsAt(t) {
return activeTrips(services, t).map(({ id, service, k, start, elapsed, held, late, shifts }) => {
const s = trainStateAt(service.profile, elapsed);
const stops = service.profile.stops;
const next = s.nextIndex === null ? null : stops[s.nextIndex];
const real = (e) => start + realTime(shifts, e) - t;
const vehicle = fleet.ofTrip(service, k, start);
return {
id,
unit: vehicle?.key ?? null,
number: vehicle?.n ?? null,
service,
k,
start,
extra: isExtraTrip(service, k),
elapsed,
stopIndex: s.stopIndex,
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
lane: next ? null : [stops.at(-2).station.id, stops.at(-1).station.id],
broken: Boolean(held?.broken),
held: held ?? null,
boardingDelay: shifts?.find((sh) => sh.boarding && sh.index === s.stopIndex)?.delay ?? 0,
late,
resumesIn: held ? real(held.from) : null,
};
});
},
};
}
