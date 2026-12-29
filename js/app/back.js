import { encodeClosures } from '../data/closures.js';
import { encodeDrawn } from '../data/drawn.js';
import { busNet } from '../sim/busnet.js';
export function createBack(hub) {
const { closedNowAll, drawn, drawnRun, network, openedCodes, panel, pastYear } = hub;
const world = [pastYear ?? '', [...openedCodes].join(','), drawnRun.length ? encodeDrawn(drawn) : '', encodeClosures(closedNowAll)].join('|');
function screen() {
const view = panel.view();
const over = Boolean(document.querySelector('dialog[open]'));
if (!panel.isOpen()) return { kind: 'map', of: view.kind, over };
return { ...viewNow(view), over };
}
function viewNow(view) {
const { kind } = view;
if (kind === 'station' || kind === 'reach') return { kind, id: view.station.id };
if (kind === 'line' || kind === 'bus') return { kind, id: view.code };
if (kind === 'stop') return { kind, id: view.stop };
if (kind === 'train') return { kind, id: view.vehicle };
if (kind === 'depot') return { kind, id: view.depot };
if (kind === 'near') return { kind, id: `${view.here.lat},${view.here.lng}`, here: view.here, accuracy: view.accuracy };
if (kind === 'route' && panel.stepsOn()) return { kind, id: 'steps', ends: endsOf(kind) };
if (kind === 'route' || kind === 'meet') return { kind, ends: endsOf(kind) };
return { kind };
}
const endsOf = (kind) => {
if (kind === 'meet') return { ids: panel.meetIds(), ...panel.meetChoice() };
const { from, to, vias, when } = panel.route();
return { from, to, vias, when };
};
const keyOf = (s) => `${s.kind}:${s.id ?? ''}${s.over ? '+' : ''}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = (x) => JSON.parse(JSON.stringify(x));
let touched = false;
for (const type of ['pointerdown', 'keydown', 'click']) window.addEventListener(type, () => (touched = true), { capture: true, once: true });
let leaving = 0;
let returning = false;
const write = (how, state) => {
try {
history[how](plain(state), '');
} catch {   }
};
function sync() {
if (leaving || returning) return;
const next = screen();
const key = keyOf(next);
const now = history.state;
if (!now?.screen || !touched) return write('replaceState', { screen: next, before: now?.before ?? null, world });
const was = keyOf(now.screen);
if (key === was) return;
if ((now.screen.kind === 'route' || now.screen.kind === 'meet') && next.kind !== now.screen.kind) write('replaceState', { ...now, screen: { ...now.screen, ends: endsOf(now.screen.kind) } });
const out = next.kind === 'map' || next.kind === 'overview' || now.screen.over || (now.screen.id === 'steps' && next.kind === 'route');
if (out && !next.over && now.before === key) {
leaving = setTimeout(() => (leaving = 0), 1000);
history.back();
} else if (now.screen.over && !next.over) write('replaceState', { ...now, screen: next });
else write('pushState', { screen: next, before: was, world });
hub.scheduleUrlUpdate();
}
let waiting = false;
function screenChanged() {
if (waiting) return;
waiting = true;
queueMicrotask(() => {
waiting = false;
sync();
});
}
function screenState() {
const now = history.state;
return plain({ screen: screen(), before: now?.before ?? null, world });
}
const openers = {
overview: () => hub.showOverview(),
station: ({ id }) => network.stations.has(id) && hub.selectStation(network.stations.get(id)),
reach: ({ id }) => network.stations.has(id) && hub.showReach(network.stations.get(id)),
line: ({ id }) => network.lines.some((l) => l.code === id) && hub.selectLine(id),
bus: ({ id }) => busNet() && hub.selectBus(id),
stop: ({ id }) => busNet() && hub.selectStop(id),
train: ({ id }) => hub.vehicleById(id) && hub.selectTrain(id),
depot: ({ id }) => hub.selectDepot(id),
near: ({ here, accuracy }) => hub.showNearMe(here.lat, here.lng, accuracy),
route: ({ ends, id }) => hub.openRoute({ ...ends, quiet: true, steps: id === 'steps' }),
meet: ({ ends }) => hub.openMeet(ends),
draw: () => hub.startDraw(drawn),
};
function open(to) {
if (hub.player?.playing()) hub.player.stop();
const view = panel.view();
if (to.kind === 'map') {
if (to.of !== view.kind) hub.showOverview();
return hub.setPanelOpen(false);
}
if (same(plain(viewNow(view)), { ...to, over: undefined })) return hub.setPanelOpen(true);
if (to.kind === 'route' && view.kind === 'route' && same(plain(endsOf('route')), to.ends)) {
panel.showSteps(to.id === 'steps');
return hub.setPanelOpen(true);
}
if (view.kind !== 'overview') hub.showOverview();
openers[to.kind]?.(to);
hub.setPanelOpen(true);
}
window.addEventListener('popstate', (e) => {
if (leaving) {
clearTimeout(leaving);
leaving = 0;
screenChanged();
hub.scheduleUrlUpdate();
return;
}
const to = e.state;
if (!to?.screen) return;
if (to.world !== world) return location.reload();
returning = true;
for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
open(to.screen);
setTimeout(() => {
returning = false;
write('replaceState', { ...to, screen: screen() });
hub.scheduleUrlUpdate();
}, 0);
});
new MutationObserver((list) => list.some((m) => m.target.nodeName === 'DIALOG') && screenChanged()).observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true });
Object.assign(hub, { screenChanged, screenState, steppingBack: () => leaving !== 0 });
sync();
}
