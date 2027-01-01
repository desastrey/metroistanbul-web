import { createMapCards } from './mapCards.js';
import { busNet } from '../sim/busnet.js';
import { onOwn } from '../sim/points.js';
import { findSign, signOf } from './dom.js';
import { t } from './i18n.js';
import { byKeys, lastTarget, typing } from './keyboard.js';
import { formatCount, lineLabel } from './labels.js';
import { createNotices } from './panel/notices.js';
import { createOverview } from './panel/overview.js';
import { createFleetView } from './panel/fleet.js';
import { createLineView } from './panel/line.js';
import { createDrawView } from './panel/draw.js';
import { createStationView } from './panel/station.js';
import { createOverviewTools } from './panel/tools.js';
import { createVehicleViews } from './panel/vehicles.js';
import { createRouteView } from './panel/route.js';
import { createRouteWays } from './panel/routeWays.js';
import { createReachView } from './panel/reach.js';
import { createMeetView } from './panel/meet.js';
import { createNearView } from './panel/near.js';
import { h, keepFocus, patch } from './panel/parts.js';
export function createSidePanel(root, ctx, handlers) {
const hub = {
ctx, handlers, refresh, root, show, smooth, stayIn,
get network() { return network; },
get services() { return services; },
get passengers() { return passengers; },
get stations() { return stations; },
get lines() { return lines; },
get lineByCode() { return lineByCode; },
get svcById() { return svcById; },
get dirLabel() { return dirLabel; },
get lineEnd() { return lineEnd; },
get setRoot() { return setRoot; },
get view() { return view; },
get liveEl() { return liveEl; }, set liveEl(v) { liveEl = v; },
get notesOpen() { return notesOpen; },
get reducedMotion() { return reducedMotion; },
get count() { return count; },
};
const { network, services, passengers } = ctx;
const { stations, lines } = network;
const lineByCode = new Map(lines.map((l) => [l.code, l]));
const svcById = new Map(services.map((s) => [s.id, s]));
const dirLabel = (svc) => (svc.loop ? t('↻ loop') : `→ ${svc.terminus.name}`);
const lineEnd = (line, dir) => stations.get(dir === 0 ? line.stationIds.at(-1) : line.stationIds[0]);
const grip = h('div', { className: 'sheet-grip', role: 'button', tabIndex: 0, ariaLabel: t('Resize panel') });
const setRoot = (...nodes) => {
const had = root.contains(document.activeElement) && document.activeElement !== grip ? signOf(root, document.activeElement) : null;
root.replaceChildren(grip, ...nodes.filter(Boolean));
if (had) queueMicrotask(() => document.activeElement === document.body && !arriving && (findSign(root, had) ?? titleEl())?.focus({ preventScroll: true }));
};
let view = { kind: 'overview' };
let liveEl = null;
const NOTES_KEY = 'metroistanbul.overviewNotes';
let notesOpen = (() => { try { return localStorage.getItem(NOTES_KEY) === '1'; } catch { return false; } })();
const shown = new Map();
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function smooth(key, target) {
const prev = shown.get(key);
let v = target;
if (prev !== undefined && !reducedMotion()) {
v = prev + (target - prev) * 0.45;
if (Math.abs(target - v) < 1) v = target;
}
shown.set(key, v);
return Math.round(v);
}
const count = (key, target) => formatCount(smooth(key, target));
root.addEventListener('click', (e) => {
const st = e.target.closest('[data-station]');
if (st) return handlers.onSelectStation?.(stations.get(st.dataset.station));
const tr = e.target.closest('[data-trip]');
if (tr) return handlers.onSelectTrain?.(tr.dataset.trip);
const depot = e.target.closest('[data-depot]');
if (depot) return handlers.onSelectDepot?.(depot.dataset.depot);
const ln = e.target.closest('[data-line]');
if (ln) return handlers.onSelectLine?.(ln.dataset.line);
const bus = e.target.closest('[data-bus]');
if (bus) return handlers.onSelectBus?.(bus.dataset.bus);
const stop = e.target.closest('[data-stop]');
if (stop) return handlers.onSelectStop?.(Number(stop.dataset.stop));
const brk = e.target.closest('[data-breakdown]');
if (brk) return ctx.breakDown?.(brk.dataset.trip2, Number(brk.dataset.breakdown));
const fix = e.target.closest('[data-resolve]');
if (fix) return ctx.resolve?.(Number(fix.dataset.resolve));
if (e.target.closest('[data-notes]')) {
notesOpen = !notesOpen;
try { localStorage.setItem(NOTES_KEY, notesOpen ? '1' : '0'); } catch {}
if (view.kind === 'overview' && liveEl) hub.patchOverview();
}
});
createNotices(hub);
createFleetView(hub);
createOverview(hub);
createLineView(hub);
createDrawView(hub);
createStationView(hub);
createOverviewTools(hub);
createVehicleViews(hub);
createRouteView(hub);
createRouteWays(hub);
createReachView(hub);
createMeetView(hub);
createNearView(hub);
const DEPTH = { overview: 0, line: 1, bus: 1, route: 1, meet: 1, near: 1, draw: 1, rider: 1, station: 2, depot: 2, stop: 2, reach: 3, train: 3 };
const viewKey = (v) => `${v.kind}:${v.station?.id ?? v.code ?? v.vehicle ?? v.depot ?? v.stop ?? ''}`;
function ghostOf(next) {
if (!root.classList.contains('open') || root.children.length < 2 || reducedMotion() || viewKey(view) === viewKey(next)) return null;
const back = (DEPTH[next.kind] ?? 1) < (DEPTH[view.kind] ?? 1);
const ghost = document.createElement('div');
ghost.className = `panel-ghost${back ? ' back' : ''}`;
ghost.setAttribute('aria-hidden', 'true');
ghost.inert = true;
const inner = document.createElement('div');
const first = [...root.children].find((n) => n !== grip && !n.classList.contains('panel-ghost'));
inner.style.marginTop = `${(first ? first.offsetTop - parseFloat(getComputedStyle(root).paddingTop) : 0) - root.scrollTop}px`;
for (const node of root.children) {
if (node.classList.contains('panel-ghost') || node === grip) continue;
const copy = node.cloneNode(true);
const from = node.querySelectorAll('canvas');
copy.querySelectorAll('canvas').forEach((c, i) => {
try {
c.getContext('2d')?.drawImage(from[i], 0, 0);
} catch {}
});
inner.append(copy);
}
inner.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
ghost.append(inner);
root.style.setProperty('--enter-x', back ? '-16px' : '16px');
return ghost;
}
const titleEl = () => root.querySelector('.p-name');
let cameFrom = null;
const leftAt = new Map();
let arriving = null;
function leave(next) {
const at = document.activeElement;
const from = lastTarget();
if (!from) return;
const inside = root.contains(at) || root.contains(from);
if (viewKey(view) === viewKey(next) && (next === view || inside || !byKeys())) return;
const control = at !== document.body ? at : from.closest?.('button, a[href], input, select, summary, [tabindex]');
if (!inside && (next.kind === 'overview' || (next.kind === 'reach' && view.kind === 'reach') || typing(at) || at.matches('input') || (!byKeys() && from.closest?.('.stage')))) return;
if (root.contains(control)) leftAt.set(viewKey(view), signOf(root, control));
else if (control) cameFrom = control;
arriving = { back: byKeys() && (DEPTH[next.kind] ?? 1) < (DEPTH[view.kind] ?? 1) };
}
function arrive() {
if (!arriving || root.inert) return;
const sign = arriving.back ? leftAt.get(viewKey(view)) : null;
arriving = null;
const link = sign && findSign(root, sign);
if (link) link.focus();
else titleEl()?.focus({ preventScroll: true });
}
function giveBack() {
const to = cameFrom;
cameFrom = arriving = null;
if (to?.isConnected && to.getClientRects().length && !to.closest('[inert]')) to.focus({ preventScroll: true });
else ctx.focusMap?.();
}
function stayIn() {
cameFrom = null;
}
function escape() {
const inside = root.contains(document.activeElement);
const deep = view.kind !== 'overview';
if (deep) handlers.onOverview?.();
if (inside && (cameFrom || !deep)) giveBack();
}
const cards = createMapCards(hub);
function show(next) {
leave(next);
const ghost = ghostOf(next);
if (view.kind === 'draw' && next.kind !== 'draw') handlers.onDrawEnd?.();
if (view.kind === 'bus' && (next.kind !== 'bus' || next.code !== view.code)) ctx.leaveBus?.();
if (next.kind !== 'line') ctx.showLoad?.(null);
if (next.kind !== 'route') {
ctx.showRouteEnds?.(null);
ctx.showCarWay?.(null);
}
if (next.kind !== 'overview' && hub.crossOnMap) {
hub.crossOnMap = false;
ctx.crossings?.show(null);
}
view = next;
if (view.kind === 'draw') hub.showDraw();
else if (view.kind === 'station') hub.showStation(view.station);
else if (view.kind === 'train') hub.showTrain(view.vehicle);
else if (view.kind === 'depot') hub.showDepot(view.depot);
else if (view.kind === 'line') hub.showLine(view.code);
else if (view.kind === 'bus') hub.showBus(view);
else if (view.kind === 'stop') hub.showBusStop(view);
else if (view.kind === 'route') hub.showRoute(view);
else if (view.kind === 'reach') hub.showReach(view.station);
else if (view.kind === 'meet') hub.showMeet(view);
else if (view.kind === 'near') hub.showNear(view);
else if (view.kind === 'rider') hub.showRider();
else hub.showOverview();
cards.show();
root.scrollTop = 0;
root.classList.remove('view-enter');
root.classList.toggle('view-move', !!ghost);
void root.offsetWidth;
root.classList.add('view-enter');
if (ghost) {
root.append(ghost);
const done = () => ghost.remove();
ghost.addEventListener('animationend', done, { once: true });
setTimeout(done, 500);
}
arrive();
handlers.onShow?.();
}
function refresh() {
cards.refresh();
hub.updateCrossMap();
if (!root.classList.contains('open') || !liveEl) return;
if (view.kind === 'overview' && hub.seaBox) patch(hub.seaBox, hub.seaContent());
if (view.kind === 'station') hub.patchStation(view.station);
else if (view.kind === 'train') hub.updateTrain(view.vehicle);
else if (view.kind === 'depot') patch(liveEl, hub.renderDepotLive(view.depot));
else if (view.kind === 'line') {
patch(liveEl, hub.renderLineLive(lineByCode.get(view.code)));
hub.updateMarey(lineByCode.get(view.code));
hub.updateLoad();
} else if (view.kind === 'bus') hub.updateBus(view);
else if (view.kind === 'stop') patch(liveEl, hub.busViews().stop.live(view));
else if (view.kind === 'reach') patch(liveEl, hub.renderReachLive(view.station));
else if (view.kind === 'draw') hub.updateDraw();
else if (view.kind === 'near') patch(liveEl, hub.renderNearLive(view));
else if (view.kind === 'rider') patch(liveEl, hub.renderRiderLive());
else if (view.kind === 'route') {
if (!ctx.isPlaying?.() && !ctx.isGuiding?.() && hub.route.when.mode === 'now' && hub.route.plan && ctx.now() > hub.route.plan.leaveBy) hub.replan(true);
} else if (view.kind === 'meet') {
if (!ctx.isPlaying?.() && hub.meet.minute !== Math.floor(ctx.now() / 60)) hub.recomputeMeet(true);
}
else {
hub.patchOverview();
hub.myPlaces?.live();
hub.renderCharts();
hub.updateCross();
}
}
return {
show,
refresh,
timeChanged() {
if (typeof hub.loadPeriod === 'number') hub.loadPeriod = 'hour';
if (typeof hub.crossPeriod === 'number') hub.crossPeriod = 'hour';
hub.crossMapAt = null;
if (ctx.isPlaying?.() && (view.kind === 'route' || view.kind === 'meet')) return;
if (ctx.isGuiding?.() && view.kind === 'route') return;
if (view.kind === 'route') hub.replan(true);
else if (view.kind === 'meet') hub.recomputeMeet(true);
else refresh();
},
view: () => view,
stepsOn: () => hub.stepsOn(),
showSteps: (on) => hub.showSteps(on),
shared() {
if (view.kind === 'route') return hub.sharedRoute();
if (view.kind === 'meet') return hub.sharedMeet();
if (view.kind === 'station') return hub.sharedStation(view.station);
if (view.kind === 'reach') return { title: view.station.name, text: t('Travel times from {name}', { name: view.station.name }) };
if (view.kind === 'line') return { title: lineLabel(view.code), text: lineLabel(view.code) };
return null;
},
sitesReady() {
if (view.kind !== 'station' || !liveEl) return;
const section = hub.siteSection(view.station);
if (section) liveEl.before(section);
},
liveChanged() {
if (!liveEl) return;
if (view.kind === 'overview' && hub.liveBox) { hub.fillLive(); hub.fillLiveTile(); }
else if (view.kind === 'line' && hub.newsBox) hub.fillLineNews(view.code);
else if (view.kind === 'station') hub.patchStation(view.station);
else if (view.kind === 'route') {
if (hub.route.stepFree && hub.route.avoidLifts && !ctx.isGuiding?.() && !ctx.isPlaying?.() && hub.route.avoidAt !== (hub.equipment()?.at ?? null)) hub.replan(true);
else patch(liveEl, hub.renderRouteLive());
} else if (view.kind === 'reach' && hub.route.stepFree) {
patch(liveEl, hub.renderReachLive(view.station));
if (hub.route.avoidLifts) handlers.onReachSteps?.();
} else if (view.kind === 'meet' && hub.route.stepFree && !ctx.isPlaying?.()) hub.recomputeMeet(true);
},
forecastChanged() {
if (view.kind !== 'overview' || root.contains(document.activeElement) && document.activeElement.matches('input, select')) return;
const open = root.querySelector('.ov-tools details.event-day[open] .sum-icon')?.classList[1];
const top = root.scrollTop;
hub.showOverview();
const again = open && root.querySelector(`.ov-tools details.event-day .${open}`)?.closest('details');
if (again) again.open = true;
hub.syncTiles();
root.scrollTop = top;
},
savedChanged() {
if (view.kind === 'overview') { hub.myPlaces?.changed(); hub.syncTiles(); }
else if (['station', 'stop', 'bus'].includes(view.kind)) {
const id = view.kind === 'station' ? view.station.id : view.kind === 'bus' ? view.code : busNet().code[view.stop];
keepFocus(root, () => root.querySelector('.p-star')?.replaceWith(hub.starButton(view.kind, id)));
}
else if (view.kind === 'route' && hub.route.inputs) {
for (const key of ['from', 'to']) if (document.activeElement !== hub.route.inputs[key]) hub.route.inputs[key].value = hub.endName(hub.route[key]);
hub.patchLast();
if (liveEl && hub.route.plan) patch(liveEl, hub.renderRouteLive());
}
},
tripsChanged() {
if (view.kind === 'overview') hub.myTrips.changed();
},
fareTotal: (plan) => (plan.legs.some((l) => !onOwn(l)) ? hub.fareOn(plan)?.total ?? 0 : 0),
goTo: (kind) => hub.goTo(kind),
goNamed: (x) => hub.goNamed(x),
askPlace(kind) {
hub.myPlaces?.ask(kind);
hub.syncTiles();
},
parksReady() {
if (view.kind === 'route' && !ctx.isGuiding?.() && !ctx.isPlaying?.()) hub.replan(true);
else this.parksChanged();
},
crowdKnown() {
if (liveEl && view.kind === 'route') hub.replan(true);
},
parksChanged() {
if (!liveEl) return;
if (view.kind === 'route') patch(liveEl, hub.renderRouteLive());
else if (view.kind === 'station') hub.patchStation(view.station);
},
guidePlan(plan) {
hub.route.fast = hub.route.plan = plan;
hub.route.cheap = hub.route.calm = null;
hub.route.useCheap = hub.route.useCalm = false;
hub.route.base = undefined;
if (plan.fare === undefined) plan.fare = plan.legs.some((l) => !onOwn(l)) ? hub.fareOn(plan) : null;
if (liveEl && view.kind === 'route') patch(liveEl, hub.renderRouteLive());
},
guideEnded() {
if (view.kind === 'route') hub.replan(true);
},
streetsReady() {
hub.meet.cache?.clear();
if (view.kind === 'route') hub.replan(true);
else if (view.kind === 'meet' && liveEl) hub.recomputeMeet(true);
else if (view.kind === 'near') show({ ...view, stations: ctx.stationsNear(view.here) });
},
busesReady() {
hub.meet.cache?.clear();
if (view.kind === 'route') hub.replan(true);
else if (view.kind === 'meet') hub.recomputeMeet(true);
else refresh();
},
roadsReady() {
if (view.kind !== 'route' || !liveEl) return;
if ((hub.route.park || hub.route.parkWay) && !ctx.isGuiding?.() && !ctx.isPlaying?.()) return hub.replan(true);
patch(liveEl, hub.renderRouteLive());
hub.showCarWay();
},
route: () => ({ from: hub.route.from, to: hub.route.to, vias: hub.viaIds(), stepFree: hub.route.stepFree, park: hub.route.park, when: hub.route.when }),
routeOpenEnd: () => (!hub.route.from ? 'from' : !hub.route.to ? 'to' : null),
routeFocusedEnd: () => (view.kind === 'route' && hub.route.inputs ? (['from', 'to'].find((k) => document.activeElement === hub.route.inputs[k]) ?? null) : null),
routeEndFor: (focused) => hub.routeEndFor(focused),
setRouteEnd: (key, end) => hub.setEndpoint(key, end),
stepFree: () => hub.route.stepFree,
setStepFree: () => (hub.route.stepFree = true),
avoiding: () => hub.avoiding(),
reachMode: () => (ctx.whatIf ? hub.reachMode : 'time'),
meetIds: () => hub.meet.ids.filter(Boolean),
meetChoice: () => ({ place: hub.meet.focus, at: hub.meet.when.mode === 'at' ? hub.meet.when.at : null }),
meetOpen: () => hub.meet.ids.some((x) => !x),
fillMeet: (id) => hub.fillMeet(id),
fillRoute(id, focused = null) {
hub.setEndpoint(hub.routeEndFor(focused), id);
},
isOpen: () => root.classList.contains('open'),
focus: () => titleEl()?.focus({ preventScroll: true }),
escape,
crossMapOff() {
hub.crossOnMap = false;
hub.crossMapAt = null;
hub.updateCross();
},
hoverLoad(seg) {
if (!hub.load?.section.isConnected || hub.load.hover === seg) return;
hub.load.hover = seg;
hub.updateLoad();
},
pinLoad(seg) {
if (!hub.load?.section.isConnected) return;
hub.load.pinned = hub.load.pinned === seg ? null : seg;
hub.updateLoad();
},
open() {
if (root.inert && !arriving && lastTarget() && byKeys() && !typing(document.activeElement)) {
cameFrom = document.activeElement;
arriving = { back: false };
}
root.classList.add('open');
root.inert = false;
refresh();
arrive();
},
close() {
const had = root.contains(document.activeElement);
ctx.showLoad?.(null);
root.classList.remove('open');
root.inert = true;
if (had && byKeys()) giveBack();
},
};
}
