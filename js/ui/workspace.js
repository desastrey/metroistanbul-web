import { h, patch } from './dom.js';
import { t } from './i18n.js';
import { ICONS } from './icons.js';
import { formatClock } from '../sim/clock.js';
import { formatCount, textOn } from './labels.js';
import { wallet, passport } from './travelKit.js';
import { createStudio } from './studio.js';
import { splitMap } from './splitMap.js';
const button = (text, onclick, props) => h('button', { type: 'button', onclick, ...props }, text);
const icon = (name) => h('span', { ariaHidden: 'true', innerHTML: ICONS[name] });
const desktop = matchMedia('(min-width: 701px)');
export function snapEdge(value, size, limit, spans, start = 0) {
const targets = [start + 8, limit - size - 8];
for (const [a,b] of spans) targets.push(a, b - size, b + 8, a - size - 8);
let nearest = value, distance = 15;
for (const at of targets) {
if (Math.abs(at - value) >= distance) continue;
nearest = at;
distance = Math.abs(at - value);
}
return nearest;
}
function movable(box) {
let drag;
function position(x, y) {
const parent = box.parentElement.getBoundingClientRect();
const r = box.getBoundingClientRect();
const top = document.querySelector('.topbar').getBoundingClientRect().bottom - parent.top;
if (drag) {
const others = [...box.parentElement.querySelectorAll('#sim-controls, .side-panel.open, .compare-card:not([hidden])')]
.filter((el) => el !== box && el.offsetWidth).map((el) => el.getBoundingClientRect());
x = snapEdge(x, r.width, parent.width, others.map((b) => [b.left - parent.left, b.right - parent.left]));
y = snapEdge(y, r.height, parent.height, others.map((b) => [b.top - parent.top, b.bottom - parent.top]), top);
}
box.style.left = Math.max(0, Math.min(x, parent.width - r.width)) + 'px';
box.style.top = Math.max(top, Math.min(y, parent.height - r.height)) + 'px';
box.style.right = box.style.bottom = 'auto';
}
function reset() {
for (const key of ['top', 'left', 'right', 'bottom', 'width', 'height']) box.style.removeProperty(key);
}
box.addEventListener('pointerdown', (e) => {
if (desktop.matches && e.target === box && box !== document.getElementById('sim-controls')) {
const rect = box.getBoundingClientRect();
if (e.clientX > rect.right - 20 && e.clientY > rect.bottom - 20) position(box.offsetLeft, box.offsetTop);
}
if (!desktop.matches || !e.isPrimary || e.button || !e.target.closest('.p-head, .sim-time, .compare-card header') ||
e.target.closest('button,input,select,.panel-ghost')) return;
const x = box.offsetLeft, y = box.offsetTop;
drag = { dx: e.clientX - x, dy: e.clientY - y };
drag.target = e.target;
drag.target.setPointerCapture(e.pointerId);
});
box.addEventListener('pointermove', (e) => {
if (drag && drag.target.hasPointerCapture(e.pointerId)) position(e.clientX - drag.dx, e.clientY - drag.dy);
});
box.addEventListener('lostpointercapture', () => { drag = null; });
box.addEventListener('dblclick', (e) => {
if (e.target.closest('.p-head, .sim-time, .compare-card header') && !e.target.closest('button')) reset();
});
function fit() {
if (!desktop.matches) reset();
else if (box.style.left && box.offsetWidth) position(box.offsetLeft, box.offsetTop);
}
window.addEventListener('resize', fit);
new ResizeObserver(fit).observe(box);
return reset;
}
export function workspace(hub) {
const menu = document.getElementById('more-panel');
const panel = document.getElementById('side-panel');
const clock = document.getElementById('sim-controls');
const resets = [panel, clock, document.querySelector('.compare-card')].map(movable);
const mini = button('−', () => {
const on = clock.classList.toggle('mini-clock');
mini.textContent = on ? '+' : '−';
mini.setAttribute('aria-pressed', String(on));
}, { className: 'mini-toggle', title: t('Compact clock'), ariaLabel: t('Compact clock'), ariaPressed: 'false' });
clock.querySelector('.sim-day').before(mini);
const dialog = h('dialog', { className: 'workspace' });
let timer, cleanup;
const stop = () => {
clearInterval(timer);
cleanup?.();
cleanup = null;
};
dialog.addEventListener('close', () => {
if (dialog.open) return;
stop();
dialog.remove();
dialog.replaceChildren();
});
const events = [];
const prefs = 'metroistanbul.toolbar';
let pinned = [];
try {
const items = JSON.parse(localStorage.getItem(prefs));
if (Array.isArray(items)) pinned = items;
} catch {}
const studio = createStudio(hub);
hub.refreshWidgets = studio.refresh;
const tools = [
['ops', t('Operations'), 'board', operations],
['split', t('Split map'), 'rail', (box) => { cleanup = splitMap(box, hub); }],
['events', t('Notifications'), 'recent', notices],
['quad', t('Command screen'), 'dashboard', (box) => { cleanup = splitMap(box, hub, true); }],
['wallet', t('Simulated İstanbulkart'), 'board', wallet],
['passport', t('Discovery passport'), 'star', passport],
['widgets', t('Map widgets'), 'sliders', studio.widgets],
['drone', t('Drone camera'), 'rail', studio.drone],
['photo', t('Photo mode'), 'dashboard', studio.photo],
['wallpaper', t('Wallpaper mode'), 'dashboard', wallpaper],
['layout', t('Customize toolbar'), 'sliders', customize],
];
function wallpaper() {
const root = document.documentElement;
const playing = hub.clock.playing;
const shield = h('button', { type: 'button', className: 'wall-exit', ariaLabel: t('Tap or press Escape to leave wallpaper mode') },
h('span', {}, t('Tap or press Escape to leave wallpaper mode')));
function exit() {
root.classList.remove('wallpaper');
shield.remove();
window.removeEventListener('keydown', key, true);
hub.clock.playing = playing;
launcher.focus({ preventScroll: true });
}
function key(e) {
if (e.key === 'Tab') { e.preventDefault(); return; }
if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); exit(); }
}
shield.onclick = exit;
root.classList.add('wallpaper');
document.body.append(shield);
hub.clock.playing = true;
shield.focus();
window.addEventListener('keydown', key, true);
}
function open([id, label, , render]) {
expand(false);
for (const toggle of ['more-toggle', 'menu-toggle']) {
const b = document.getElementById(toggle);
if (b.getAttribute('aria-expanded') === 'true') b.click();
}
stop();
if (id === 'drone' || id === 'photo' || id === 'wallpaper') return render();
const body = h('div', { className: 'ws-content' });
dialog.dataset.tool = id;
dialog.setAttribute('aria-label', label);
dialog.replaceChildren(h('header', {}, h('h2', {}, label), button(t('Close'), () => dialog.close())), body);
document.body.append(dialog);
dialog.showModal();
render(body);
}
const shortcuts = h('div', { className: 'ws-pins' });
menu.parentElement.before(shortcuts);
const drawer = h('nav', { className: 'tool-drawer', id: 'tool-drawer', ariaLabel: t('Tool drawer'), hidden: true });
const launcher = button(icon('drawer'), () => expand(drawer.hidden), {
className: 'drawer-toggle', title: t('Tool drawer'), ariaLabel: t('Tool drawer'), ariaExpanded: 'false', 'aria-controls': drawer.id,
});
const mobile = button([icon('drawer'), t('Tool drawer')], () => {
for (const id of ['more-toggle', 'menu-toggle']) {
const toggle = document.getElementById(id);
if (toggle.getAttribute('aria-expanded') === 'true') toggle.click();
}
expand(true);
}, { className: 'tb-button mobile-drawer' });
menu.prepend(mobile);
function expand(on) {
drawer.hidden = !on;
launcher.ariaExpanded = String(on);
if (on) drawer.querySelector('button').focus({ preventScroll: true });
}
drawer.append(h('header', {}, t('Tool drawer'), button('×', () => expand(false), { ariaLabel: t('Close') })));
const sections = [t('Simulation'), t('Views and cameras'), t('Passenger tools'), t('Appearance')]
.map((name) => h('section', {}, h('h3', {}, name)));
drawer.append(...sections);
document.getElementById('tools-toggle').before(launcher);
document.getElementById('map-wrap').append(drawer);
document.addEventListener('pointerdown', (e) => {
if (!drawer.hidden && !drawer.contains(e.target) && !launcher.contains(e.target)) expand(false);
}, true);
window.addEventListener('keydown', (e) => {
if (!drawer.hidden && e.key === 'Escape') {
e.preventDefault(); e.stopImmediatePropagation(); expand(false); launcher.focus();
}
}, true);
for (const tool of tools) {
const [id, label, glyph] = tool;
const item = button(null, () => open(tool), { className: 'tb-button', id: 'ws-' + id });
item.append(icon(glyph), h('span', { className: 'label' }, label));
const category = { ops: 0, events: 0, split: 1, quad: 1, drone: 1, photo: 1, wallpaper: 1, wallet: 2, passport: 2, widgets: 3, layout: 3 };
sections[category[id]].append(item);
}
function updatePins() {
shortcuts.replaceChildren(...tools.filter(([id]) => pinned.includes(id)).map((tool) =>
button(icon(tool[2]), () => open(tool), { className: 'tb-button', title: tool[1], ariaLabel: tool[1] })));
window.dispatchEvent(new Event('resize'));
}
if (pinned.length) updatePins();
function customize(box) {
for (const [id, label] of tools.slice(0, -1)) {
box.append(h('label', {}, h('input', { type: 'checkbox', checked: pinned.includes(id), onchange(e) {
pinned = pinned.filter((x) => x !== id);
if (e.target.checked) pinned.push(id);
try { localStorage.setItem(prefs, JSON.stringify(pinned)); } catch {}
updatePins();
} }), label));
}
box.append(h('p', {}, t('Drag a panel header or the clock on desktop. Double-click to reset.')),
button(t('Reset layout'), () => {
resets.forEach((reset) => reset());
if (clock.classList.contains('mini-clock')) mini.click();
dialog.close();
}));
}
function notices(box) {
const list = h('ol', { className: 'ws-events' });
function draw() {
patch(list, events.length ? events.map(({ time, text, go }) =>
h('li', {}, h('time', {}, time), go ? button(text + '  →', () => { dialog.close(); go(); },
{ title: t('Open related details') }) : h('span', {}, text))) : [h('li', {}, t('No notifications yet'))]);
}
box.append(button(t('Clear notifications'), () => { events.length = 0; draw(); }), list);
draw();
timer = setInterval(draw, 1000);
}
function operations(box) {
const summary = h('strong');
const rows = h('div', { className: 'ws-rows' });
const sort = h('select', { ariaLabel: t('Sort by') });
for (const [key, name] of [['late', t('Delays')], ['ratio', t('Average occupancy')], ['waiting', t('Waiting')], ['active', t('Active trains')]]) sort.add(new Option(name, key));
const search = h('input', { type: 'search', placeholder: t('Lines'), ariaLabel: t('Lines') });
box.append(h('div', { className: 'ws-filters' }, summary, search, sort),
h('div', { className: 'ws-row ws-head' }, [t('Lines'), t('Active trains'), t('Delays'), t('Waiting'), t('Average occupancy')].map((s) => h('span', {}, s))), rows);
function draw() {
const { passengers, trainList, network } = hub;
const byCode = new Map(network.lines.map((line) => [line.code, { line, active: 0, load: 0, cap: 0, late: 0 }]));
for (const train of trainList) {
const r = byCode.get(train.line.code);
if (!r) continue;
r.active++;
r.load += passengers.loadOf(train.id);
r.cap += passengers.capacityOf(train.service);
if (train.late >= 60) r.late++;
}
const data = [...byCode.values()].filter(({ line }) =>
(line.code + ' ' + line.name).toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase()));
for (const r of data) {
r.ratio = r.cap ? Math.round(100 * r.load / r.cap) : 0;
r.waiting = r.line.stationIds.reduce((n, id) => n + (passengers.waitingCount.get(id) ?? 0), 0);
}
summary.textContent = formatClock(hub.clock.time) + ' · ' + t('{n} late', { n: data.reduce((n, r) => n + r.late, 0) });
data.sort((a, b) => b[sort.value] - a[sort.value]);
patch(rows, data.map(({ line, active, late, waiting, ratio, cap }) =>
h('button', { type: 'button', key: line.code, className: 'ws-row', title: line.name,
onclick: () => { dialog.close(); hub.selectLine(line.code); } },
h('b', { style: { background: line.color, color: textOn(line.color) } }, line.code),
h('span', {}, active), h('span', { className: late ? 'ws-late' : '' }, late),
h('span', {}, formatCount(waiting)), h('span', { className: 'ws-load',
style: { '--level': Math.min(100, ratio) + '%' } }, cap ? ratio + '%' : '–'))));
}
search.oninput = sort.onchange = draw;
draw();
timer = setInterval(draw, 1000);
}
return (text, go) => {
events.unshift({ time: formatClock(hub.clock.time), text, go });
if (events.length > 150) events.pop();
};
}
