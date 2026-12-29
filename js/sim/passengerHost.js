import { setCalendar, setCalendarMonth } from './calendar.js';
import { BASE_SPAWN_RATE } from './config.js';
import { useDemandCurve } from './demand.js';
import { eventTrips } from './events.js';
import { createPassengerSim } from './passengers.js';
import { buildRunning } from './running.js';
const STEP = 5;
const WORK = 12;
const POST_EVERY = 100;
const WALKERS_EVERY = 400;
export function createPassengerHost(post, later) {
let sim = null;
let network = null;
let services = null;
let run = 0;
let time = 0;
let target = 0;
let working = false;
let posted = -Infinity;
let walked = { now: -Infinity, time: -Infinity };
let rider = 0;
function send(done) {
const now = performance.now();
const walkers = now - walked.now >= WALKERS_EVERY || (done && time - walked.time >= STEP);
if (walkers) walked = { now, time };
posted = now;
const s = sim.snapshot({ walkers });
post({ type: 'snapshot', run, time, done, riderNumber: rider, ...s }, sim.snapshot.buffers(s));
}
function work() {
working = false;
if (time >= target) return;
const end = performance.now() + WORK;
while (time < target && performance.now() < end) {
const to = Math.min(target, time + STEP);
sim.advance(time, to);
time = to;
}
if (time >= target) send(true);
else {
if (performance.now() - posted >= POST_EVERY) send(false);
goOn();
}
}
function goOn() {
if (working) return;
working = true;
later(work);
}
const does = {
setup({ setup, ids }) {
const built = buildRunning(setup.running, setup.closures);
({ network, services } = built);
if (services.length !== ids.length || services.some((s, i) => s.id !== ids[i])) throw new Error('the worker built other services than the page');
sim = createPassengerSim(network, services, built.router, {
places: setup.places, demand: setup.demand, ridership: setup.running.ridership, timed: built.timed, log: true,
});
if (sim.ridership) useDemandCurve((t) => sim.ridership.rate(t) / BASE_SPAWN_RATE);
},
calendar({ calendar }) {
setCalendar(calendar.monday, calendar.list);
setCalendarMonth(calendar.month);
},
services({ list }) {
for (const [i, state] of list) Object.assign(services[i], state);
},
event({ event }) {
const gen = event && eventTrips(event, {
homeOf: (dayStart) => sim.sampleTrip(dayStart + 8 * 3600)?.origin ?? null,
has: (id) => network.stations.has(id),
scale: sim.ridership?.scale ?? 1,
});
sim.setExtraTrips(gen ? (t0, t1) => gen.trips(t0, t1) : null);
},
weather: () => sim.weatherChanged(),
reset(m) {
sim.reset();
run = m.run;
time = target = m.from;
posted = -Infinity;
walked = { now: -Infinity, time: -Infinity };
},
advance({ to }) {
target = to;
if (time >= target) send(true);
else goOn();
},
track({ t }) {
const found = Boolean(sim.track(t));
if (found) rider++;
send(time >= target);
post({ type: 'tracked', run, found });
},
untrack: () => sim.untrack(),
};
return {
take: (m) => does[m.type](m),
sim: () => sim,
services: () => services,
};
}
