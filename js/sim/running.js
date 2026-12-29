import { attachTracks, buildNetwork } from '../data/loader.js';
import { configureDispatch } from './dispatch.js';
import { createFleet } from './fleet.js';
import { createRouter } from './routing.js';
import { buildServices } from './scheduler.js';
import { applyTimedClosures } from './timedClosures.js';
export function buildRunning(s, closures = []) {
const network = buildNetwork(s.data);
attachTracks(network, s.tracks);
const timed = applyTimedClosures(network, buildServices(network), closures);
const { services } = timed;
if (s.dispatch?.length || s.orders?.length) configureDispatch(services, s.ridership, new Set(s.dispatch), new Set(), s.orders, s.repairs, createFleet(services, s.depots, s.repairs));
return { network, services, router: createRouter(network, services), timed };
}
