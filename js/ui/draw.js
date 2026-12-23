import { DEFAULT_DWELL, SPEED_KMH } from '../sim/config.js';
import { DRAWN_COLORS, drawnLength, MAX_DRAWN, samePlace, tidyName } from '../data/drawn.js';
const SNAP_PX = 16;
const STOP_PX = 12;
const TRACK_PX = 8;
const TOUCH = 1.7;
const DRAG_PX = 4;
const WALK_M = 500;
const MAX_STOPS = 40;
const MAX_UNDO = 100;
function metres(a, b) {
const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111320;
const dy = (b.lat - a.lat) * 110574;
return Math.hypot(dx, dy);
}
export function createDrawMode({ svg, map, viewport, network, bounds, onChange = () => {} }) {
const blank = () => ({ kind: 'metro', name: undefined, stops: [] });
let on = false;
let lines = [blank()];
let cur = 0;
let past = [];
let pointer = null;
let ghost = null;
let drag = null;
let swallow = false;
let frame = null;
const stations = [...network.stations.values()].filter((s) => !s.id.startsWith('new-'));
const stops = () => lines[cur].stops;
const place = (s) => {
if (s.id) return network.stations.get(s.id);
const [x, y] = bounds.project(s.lng, s.lat);
return { x, y };
};
const fromStation = (st) => ({ id: st.id, name: st.name, lat: st.lat, lng: st.lng });
const copy = () => ({ lines: lines.map((l) => ({ ...l, stops: l.stops.map((s) => ({ ...s })) })), cur });
function render() {
frame = null;
if (!on) {
map.showDraft([]);
return;
}
map.showDraft(
lines.map((l, n) => ({ color: DRAWN_COLORS[n], stops: l.stops.map((s, i) => ({ x: place(s).x, y: place(s).y, existing: Boolean(s.id), held: n === cur && drag?.moved && drag.i === i })) })),
{ cur, next: drag || ghost ? null : pointer, ghost },
);
}
const redraw = () => {
if (!frame) frame = requestAnimationFrame(render);
};
const changed = () => {
redraw();
onChange();
};
function change(fn, was = copy()) {
fn();
past.push(was);
if (past.length > MAX_UNDO) past.shift();
ghost = null;
changed();
}
function snap(p, px = SNAP_PX) {
let best = null;
let d = px * viewport.unitsPerPixel();
const near = (x, y, make) => {
const k = Math.hypot(x - p.x, y - p.y);
if (k < d) [best, d] = [make, k];
};
for (const st of stations) near(st.x, st.y, () => fromStation(st));
lines.forEach((l, n) => {
if (n === cur) return;
for (const s of l.stops) if (!s.id && !drag?.along.includes(s)) near(place(s).x, place(s).y, () => ({ ...s }));
});
return best?.() ?? null;
}
const sameStop = (a, b) => (a.id ? a.id === b.id : samePlace(a, b));
function stopAt(p, held = -1) {
const s = snap(p);
if (s) return stops().some((x, i) => i !== held && sameStop(x, s)) ? null : s;
const [lng, lat] = bounds.unproject(p.x, p.y);
return { lat, lng };
}
function heldAt(p, far) {
let best = -1;
let d = STOP_PX * far * viewport.unitsPerPixel();
stops().forEach((s, i) => {
const k = Math.hypot(place(s).x - p.x, place(s).y - p.y);
if (k <= d) [best, d] = [i, k];
});
return best;
}
function trackAt(p, far) {
if (stops().length >= MAX_STOPS) return null;
let best = null;
let d = TRACK_PX * far * viewport.unitsPerPixel();
for (let i = 0; i + 1 < stops().length; i++) {
const [a, b] = [place(stops()[i]), place(stops()[i + 1])];
const [vx, vy] = [b.x - a.x, b.y - a.y];
const len2 = vx * vx + vy * vy;
const f = len2 ? Math.min(1, Math.max(0, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2)) : 0;
const [x, y] = [a.x + f * vx, a.y + f * vy];
const k = Math.hypot(x - p.x, y - p.y);
if (k <= d) [best, d] = [{ after: i, x, y }, k];
}
return best;
}
svg.addEventListener(
'pointerdown',
(e) => {
swallow = false;
if (!on) return;
if (drag) return cancelDrag();
if (e.button !== 0) return;
const p = viewport.toWorld(e.clientX, e.clientY);
const far = e.pointerType === 'touch' ? TOUCH : 1;
const i = heldAt(p, far);
const track = i < 0 ? trackAt(p, far) : null;
if (i < 0 && !track) return;
e.stopPropagation();
svg.setPointerCapture(e.pointerId);
const held = stops()[i];
const along = held ? lines.flatMap((l, n) => (n === cur ? [] : l.stops.filter((s) => samePlace(s, held)))) : [];
drag = { id: e.pointerId, i, after: track?.after, own: held?.id ? undefined : held?.name, along, x: e.clientX, y: e.clientY, moved: false, was: copy() };
swallow = true;
},
true,
);
svg.addEventListener(
'pointermove',
(e) => {
if (!on) return;
const p = viewport.toWorld(e.clientX, e.clientY);
if (drag) {
if (e.pointerId !== drag.id) return;
e.stopPropagation();
if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_PX) return;
drag.moved = true;
ghost = null;
const s = stopAt(p, drag.i);
if (!s) return;
if (drag.i < 0) {
drag.i = drag.after + 1;
stops().splice(drag.i, 0, s);
} else {
if (!s.id && !s.name && drag.own) s.name = drag.own;
for (const x of [stops()[drag.i], ...drag.along]) {
for (const key of Object.keys(x)) delete x[key];
Object.assign(x, s);
}
}
return changed();
}
if (e.pointerType === 'touch' || viewport.isDragging()) return;
pointer = p;
const i = heldAt(p, 1);
ghost = i < 0 ? trackAt(p, 1) : null;
svg.classList.toggle('draft-grab', i >= 0);
redraw();
},
true,
);
function cancelDrag() {
if (!drag) return;
({ lines, cur } = drag.was);
drag = null;
changed();
}
svg.addEventListener('pointerup', (e) => {
if (!on || !drag || e.pointerId !== drag.id) return;
const { i, after, moved, was } = drag;
drag = null;
if (moved) return change(() => {}, was);
if (i >= 0) {
if (i === stops().length - 1) change(() => stops().pop());
return;
}
const s = stopAt(viewport.toWorld(e.clientX, e.clientY));
if (s) change(() => stops().splice(after + 1, 0, s));
});
svg.addEventListener('pointercancel', cancelDrag);
svg.addEventListener(
'click',
(e) => {
if (!on) return;
if (swallow) {
swallow = false;
e.stopPropagation();
return;
}
if (viewport.didMove()) return;
e.stopPropagation();
if (stops().length >= MAX_STOPS) return;
const s = stopAt(viewport.toWorld(e.clientX, e.clientY));
if (s) change(() => stops().push(s));
},
true,
);
svg.addEventListener('pointerleave', () => {
if (!on || (!pointer && !ghost)) return;
pointer = ghost = null;
redraw();
});
window.addEventListener('keydown', (e) => {
if (!on || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
const undo = (e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey);
if (e.key !== 'Backspace' && !undo) return;
e.preventDefault();
if (undo) api.undo();
else if (stops().length) change(() => stops().pop());
});
const read = (list) =>
list.slice(0, MAX_DRAWN).map((l) => ({
kind: l.kind,
name: l.name,
stops: l.stops
.map((s) => {
if (!s.id) return { lat: s.lat, lng: s.lng, ...(s.name ? { name: s.name } : {}) };
const st = network.stations.get(s.id);
return st ? fromStation(st) : null;
})
.filter(Boolean),
}));
const api = {
active: () => on,
start(drawn = null, n = 0) {
on = true;
pointer = ghost = drag = null;
if (drawn) {
lines = read(drawn);
past = [];
cur = Math.min(Math.max(0, n), lines.length - 1);
}
changed();
},
stop() {
if (!on) return;
on = false;
pointer = ghost = drag = null;
svg.classList.remove('draft-grab');
render();
},
state: copy,
select(n) {
if (!lines[n]) return;
cur = n;
changed();
},
addLine(line = null) {
const empty = !stops().length;
if (!empty && lines.length >= MAX_DRAWN) return false;
change(() => {
const next = line ? read([line])[0] : blank();
if (empty) lines[cur] = next;
else cur = lines.push(next) - 1;
});
return true;
},
removeLine(n) {
change(() => {
lines.splice(n, 1);
if (!lines.length) lines.push(blank());
cur = Math.min(cur > n ? cur - 1 : cur, lines.length - 1);
});
},
renameLine: (name) => change(() => (lines[cur].name = tidyName(name))),
setKind: (kind) => change(() => (lines[cur].kind = kind)),
remove: (i) => change(() => stops().splice(i, 1)),
rename(i, name) {
const old = { ...stops()[i] };
if (old.id) return;
change(() => {
for (const l of lines) for (const s of l.stops) if (samePlace(s, old)) s.name = tidyName(name);
});
},
reverse: () => change(() => stops().reverse()),
undo() {
if (!past.length) return;
({ lines, cur } = past.pop());
ghost = null;
changed();
},
canUndo: () => past.length > 0,
clear: () => change(() => (stops().length = 0)),
stats() {
const { kind } = lines[cur];
const list = stops();
const km = drawnLength(list);
const minutes = list.length > 1 ? (km / SPEED_KMH[kind]) * 60 + ((list.length - 2) * DEFAULT_DWELL) / 60 : 0;
const shared = (s) => lines.some((l, n) => n !== cur && l.stops.some((x) => samePlace(x, s)));
const transfers = list.filter((s) => s.id || shared(s) || stations.some((st) => metres(s, st) <= WALK_M)).length;
return { km, minutes, stops: list.length, newStops: list.filter((s) => !s.id).length, transfers };
},
};
return api;
}
