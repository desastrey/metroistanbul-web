// The estimates that route thousands of sampled trips — a new line's riders (impact.js),
// what closures cost (closureImpact.js), suggested lines (suggest.js) and the stretches
// whose closure would cost most (critical.js) — run in a Web
// Worker (estimates.worker.js), so the map keeps moving while they work and they can use
// bigger samples. Where module workers aren't available they run on the page, as before,
// with the smaller samples.
//
// The worker builds its own networks from the same data the page started from:
//   setup = { current: { data, tracks, ridership }  the network running (what-if lines and
//                                                    closures applied; ridership moved off
//                                                    closed stations), with { dispatch, orders,
//                                                    repairs, depots } of its extra trains,
//             before:  { data, tracks, ridership } | null  without the closures,
//             today:   { data, tracks } | null      today's network (what-if comparisons),
//             closures: those for part of the day (timedClosures.js), on the network running for
//                       what they cost and for access at a time; the rest judge whole days
//                       without them,
//             places, demand, substitutes (closures.js) }
//
// createEstimator(setup) -> { run(kind, args, onProgress) -> Promise of the result }
//   kind 'impact'  args { code, dayStart }        -> estimateImpact result
//        'closure' args { dayStart }              -> estimateClosure result
//        'suggest' args { dayStart, time }        -> suggestLines result
//        'critical' args { dayStart }             -> findCritical result
//        'access'  args { t, cells (data/access.bin's bytes), buses (data/busnet.bin's, or null: a
//                  past year) } -> { now, base }: accessMap results on the network running and
//                  (what-if, past year) today's, or null
// Results hold station ids and numbers only.

import { attachTracks, buildNetwork } from '../data/loader.js';
import { busNet, setBusNet } from './busnet.js';
import { calendarState } from './calendar.js';
import { BASE_SPAWN_RATE } from './config.js';
import { demandFactor } from './demand.js';
import { createPassengerSim } from './passengers.js';
import { createRouter } from './routing.js';
import { configureDispatch } from './dispatch.js';
import { createFleet } from './fleet.js';
import { buildServices } from './scheduler.js';
import { applyTimedClosures } from './timedClosures.js';
import { estimateImpact } from './impact.js';
import { estimateClosure, lineRoomOf } from './closureImpact.js';
import { suggestLines } from './suggest.js';
import { findCritical } from './critical.js';
import { createPlanner } from './planner.js';
import { readAccess } from './access.js';
import { accessMap } from './accessMap.js';

// Sampled trips: in the worker, and on the page without one.
export const SAMPLES = {
  worker: { impact: 16000, closure: 16000, suggest: 6000, critical: 12000 },
  page: { impact: 4000, closure: 4000, suggest: 2500, critical: 4000 },
};

// Networks, routers and trip samplers, made the first time an estimate needs them.
export function createEstimateState(setup) {
  const built = new Map();
  const net = (name) => {
    if (!built.has(name)) {
      const s = setup[name === 'timed' ? 'current' : name];
      if (!s) throw new Error(`no ${name} network`);
      const network = buildNetwork(s.data);
      attachTracks(network, s.tracks);
      const timed = applyTimedClosures(network, buildServices(network), name === 'timed' ? setup.closures : []);
      const { services } = timed;
      if (s.dispatch?.length || s.orders?.length) configureDispatch(services, s.ridership, new Set(s.dispatch), new Set(), s.orders, s.repairs, createFleet(services, s.depots, s.repairs));
      const router = createRouter(network, services);
      const x = { network, services, router, timed };
      if (s.ridership !== undefined && name !== 'timed') {
        const passengers = createPassengerSim(network, services, router, { places: setup.places, demand: setup.demand, ridership: s.ridership });
        x.passengers = passengers;
        x.rate = passengers.ridership ? passengers.ridership.rate : (t) => BASE_SPAWN_RATE * demandFactor(t);
        x.scale = passengers.ridership?.scale ?? 1;
      }
      built.set(name, x);
    }
    return built.get(name);
  };
  return { setup, net };
}

export function runEstimate(state, kind, args, { samples, onProgress = () => {} }) {
  const cur = state.net((kind === 'closure' || kind === 'access') && state.setup.closures?.length ? 'timed' : 'current');
  if (kind === 'impact') {
    return estimateImpact({
      sampleTrip: cur.passengers.sampleTrip,
      rate: cur.rate,
      scale: cur.scale,
      router: cur.router,
      baseRouter: state.net('today').router,
      codes: new Set([args.code]),
      dayStart: args.dayStart,
      samples: samples.impact,
    });
  }
  if (kind === 'closure') {
    const before = state.net('before');
    return estimateClosure({
      sampleTrip: before.passengers.sampleTrip,
      rate: before.rate,
      scale: before.scale,
      router: cur.router,
      baseRouter: before.router,
      routerWithout: (buses, stops = []) => cur.router.without(stops, [...buses]),
      lineRoom: lineRoomOf(cur.services),
      substitutes: state.setup.substitutes,
      timed: cur.timed,
      labelOf: (code) => code.replace(/P\d+$/, ''),
      dayStart: args.dayStart,
      samples: samples.closure,
    });
  }
  if (kind === 'suggest') {
    const r = cur.passengers.ridership;
    return suggestLines({
      network: cur.network,
      router: cur.router,
      sampleTrip: cur.passengers.sampleTrip,
      rate: cur.rate,
      scale: cur.scale,
      dayStart: args.dayStart,
      // Busy stations: real boardings that day, or the station's size.
      weightOf: (id) => r?.station(id, args.time)?.hours.reduce((a, b) => a + b, 0) ?? 1,
      samples: samples.suggest,
      onProgress,
    });
  }
  if (kind === 'access') {
    state.cells ??= readAccess(args.cells);
    if (!state.cells) throw new Error('data/access.bin is not one');
    if (args.buses && !busNet()) setBusNet(args.buses);
    const both = Boolean(state.setup.today);
    const run = (x, from, part, points) => {
      x.planner ??= createPlanner(x.network, x.services, { closed: x.timed });
      return accessMap({ network: x.network, planner: x.planner, cells: state.cells, t: args.t, points, onProgress: (p) => onProgress(from + p * part) });
    };
    const now = run(cur, 0, both ? 0.5 : 1);
    if (!both) return { now, base: null };
    // Stations today's network doesn't have: what someone living there reaches today.
    const today = state.net('today');
    const fresh = [...cur.network.stations.values()].filter((s) => !today.network.stations.has(s.id)).map((s) => ({ id: s.id, lat: s.lat, lng: s.lng }));
    const base = run(today, 0.5, 0.5, fresh);
    return { now, base, fresh: fresh.map((p) => p.id) };
  }
  if (kind === 'critical') {
    return findCritical({
      network: cur.network,
      router: cur.router,
      sampleTrip: cur.passengers.sampleTrip,
      rate: cur.rate,
      scale: cur.scale,
      dayStart: args.dayStart,
      samples: samples.critical,
      onProgress,
    });
  }
  throw new Error(`unknown estimate ${kind}`);
}

export function createEstimator(setup) {
  let worker = null;
  let local = null; // state on the page, without a worker
  let nextId = 0;
  const jobs = new Map(); // id -> { kind, args, onProgress, resolve, reject }

  const runLocally = async (job) => {
    local ??= createEstimateState(setup);
    // Let the panel show "Estimating…" first.
    await new Promise((r) => setTimeout(r, 30));
    return runEstimate(local, job.kind, job.args, { samples: SAMPLES.page, onProgress: job.onProgress });
  };
  const fallBack = (reason) => {
    console.warn('Estimates run on the page:', reason);
    worker?.terminate();
    worker = false;
    for (const [id, job] of jobs) {
      jobs.delete(id);
      runLocally(job).then(job.resolve, job.reject);
    }
  };
  function start() {
    try {
      worker = new Worker(new URL('./estimates.worker.js', import.meta.url), { type: 'module' });
    } catch (err) {
      fallBack(err);
      return;
    }
    worker.addEventListener('error', (e) => fallBack(e.message || 'the worker failed to start'));
    worker.addEventListener('message', ({ data: m }) => {
      const job = jobs.get(m.id);
      if (!job) return;
      if (m.type === 'progress') return job.onProgress(m.p);
      jobs.delete(m.id);
      if (m.type === 'done') job.resolve(m.result);
      else job.reject(new Error(m.message));
    });
    try {
      worker.postMessage({ type: 'setup', setup });
    } catch (err) {
      fallBack(err); // (data that can't be copied to it)
    }
  }

  return {
    run(kind, args = {}, onProgress = () => {}) {
      return new Promise((resolve, reject) => {
        const job = { kind, args, onProgress, resolve, reject };
        if (worker === null) start();
        if (worker === false) return runLocally(job).then(resolve, reject);
        const id = ++nextId;
        jobs.set(id, job);
        worker.postMessage({ type: 'run', id, kind, args, calendar: calendarState() });
      });
    },
  };
}
