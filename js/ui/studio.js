import { h } from './dom.js';
import { t } from './i18n.js';
import { formatClock } from '../sim/clock.js';
import { dateOf } from '../sim/calendar.js';
import { DAY } from '../sim/scheduler.js';
const button = (text, onclick) => h('button', { type: 'button', onclick }, text);
const clamp = (x, max) => Math.min(Math.max(0, x), Math.max(0, max));
const filters = ['none', 'grayscale(1)', 'sepia(.55) saturate(1.3)', 'contrast(1.15) saturate(1.6)'];
export function develop(canvas, { filter, blur }) {
const { width, height } = canvas;
const c = canvas.getContext('2d');
if (filter) {
if ('filter' in c) {
c.save();
c.filter = filters[filter];
c.drawImage(canvas, 0, 0);
c.restore();
} else {
const image = c.getImageData(0, 0, width, height);
const p = image.data;
for (let i = 0; i < p.length; i += 4) {
const y = .213 * p[i] + .715 * p[i + 1] + .072 * p[i + 2];
for (let j = 0; j < 3; j++) {
const v = p[i + j];
p[i + j] = filter === 1 ? y : filter === 2 ? .5 * v + y * [.72, .58, .39][j] : (v * 1.6 - y * .6 - 128) * 1.15 + 128;
}
}
c.putImageData(image, 0, 0);
}
}
if (!blur) return;
const small = h('canvas', { width: Math.ceil(width / blur), height: Math.ceil(height / blur) });
const s = small.getContext('2d');
s.imageSmoothingQuality = 'high';
s.drawImage(canvas, 0, 0, small.width, small.height);
const mask = s.createLinearGradient(0, 0, 0, small.height);
for (const pivot of [0, .36, .64, 1]) mask.addColorStop(pivot, pivot === 0 || pivot === 1 ? 'black' : 'transparent');
s.globalCompositeOperation = 'destination-in';
s.fillStyle = mask;
s.fillRect(0, 0, small.width, small.height);
c.drawImage(small, 0, 0, width, height);
}
export function createStudio(hub) {
const wrap = document.getElementById('map-wrap');
const stage = document.getElementById('stage');
const group = h('div', { className: 'map-widgets' });
const tools = h('section', { className: 'studio-tools', hidden: true });
wrap.append(group, tools);
const store = 'metroistanbul.mapWidgets';
let config = {};
try { config = JSON.parse(localStorage.getItem(store)) || {}; } catch {}
const save = () => { try { localStorage.setItem(store, JSON.stringify(config)); } catch {} };
const lines = hub.network.lines;
const types = { clock: t('Simulation controls'), load: t('Average occupancy'), rain: t('Rain'), line: t('Favorite line') };
const nodes = new Map();
function refresh() {
const time = hub.clock.time;
for (const [id, node] of nodes) {
let text;
if (id === 'clock') text = formatClock(time);
else if (id === 'rain') {
const rain = hub.forecast?.rain(dateOf(Math.floor(time / DAY)), Math.floor(time / 3600) % 24);
text = rain == null ? t('No forecast') : rain.toFixed(1) + ' mm';
} else {
let load = 0, cap = 0, active = 0;
for (const train of hub.trainList) {
if (id === 'line' && train.line.code !== config.line.code) continue;
load += hub.passengers.loadOf(train.id);
cap += hub.passengers.capacityOf(train.service);
active++;
}
text = (id === 'line' ? config.line.code + ' · ' + active + ' · ' : '') + (cap ? Math.round(load / cap * 100) + '%' : '–');
}
if (node.textContent !== text) node.textContent = text;
}
}
function build() {
nodes.clear();
group.replaceChildren();
for (const [id, label] of Object.entries(types)) {
const point = config[id];
if (!point) continue;
const value = h('strong');
const tile = h('div', { className: 'studio-widget', tabIndex: 0, ariaLabel: label }, h('small', {}, label), value);
group.append(tile);
nodes.set(id, value);
function place(x, y) {
point.x = clamp(x, wrap.clientWidth - tile.offsetWidth);
point.y = Math.max(60, clamp(y, wrap.clientHeight - tile.offsetHeight - 18));
tile.style.transform = 'translate(' + point.x + 'px,' + point.y + 'px)';
}
place(point.x, point.y);
let dx, dy;
tile.onpointerdown = (e) => {
dx = e.clientX - point.x; dy = e.clientY - point.y;
tile.setPointerCapture(e.pointerId);
};
tile.onpointermove = (e) => {
if (tile.hasPointerCapture(e.pointerId)) place(e.clientX - dx, e.clientY - dy);
};
tile.onlostpointercapture = save;
tile.onkeydown = (e) => {
if (!e.key.startsWith('Arrow')) return;
e.stopPropagation(); e.preventDefault();
place(point.x + 15 * ((e.key === 'ArrowRight') - (e.key === 'ArrowLeft')),
point.y + 15 * ((e.key === 'ArrowDown') - (e.key === 'ArrowUp')));
save();
};
}
refresh();
}
build();
window.addEventListener('resize', build);
function widgets(box) {
for (const [id, label] of Object.entries(types)) {
const check = h('input', { type: 'checkbox', checked: !!config[id], onchange() {
if (check.checked) config[id] = { x: 16, y: 200 + Object.keys(types).indexOf(id) * 72, code: select.value };
else delete config[id];
save(); build();
} });
box.append(h('label', {}, check, label));
}
const select = h('select', { ariaLabel: t('Favorite line') });
for (const line of lines) select.add(new Option(line.code + ' · ' + line.name, line.code));
if (config.line) select.value = config.line.code;
select.onchange = () => {
if (config.line) { config.line.code = select.value; save(); refresh(); }
};
box.append(select, h('p', {}, t('Drag cards on the map or use the arrow keys.')));
}
let undo;
function close() {
undo?.(); undo = null;
tools.hidden = true;
tools.replaceChildren();
wrap.style.removeProperty('--studio-filter');
wrap.classList.remove('studio-on');
}
function start(title, keep = false) {
if (keep) tools.replaceChildren();
else close();
tools.hidden = false;
const exit = button(t('Close'), close);
tools.append(h('header', {}, h('strong', {}, title), exit));
exit.focus();
}
document.addEventListener('keydown', (e) => {
if (!tools.hidden && e.key === 'Escape' && !document.querySelector('dialog[open]')) {
e.preventDefault(); e.stopPropagation(); close();
}
}, true);
function slider(name, min, max, value, change) {
const input = h('input', { type: 'range', min, max, value });
const output = h('output', {}, value);
input.oninput = () => { output.value = input.value; change(+input.value); };
tools.append(h('label', {}, name, input, output));
return input;
}
function drone() {
start(t('Drone camera'));
const was = hub.tiltOn;
if (hub.following) hub.setFollow(null);
hub.setTilt(true);
function adjust(pitch) {
stage.style.setProperty('--pitch', pitch + 'deg');
stage.style.setProperty('--fly-scale', String(1 + pitch / 96));
hub.scene?.cameraChanged();
hub.viewport.remeasure();
hub.drawInView();
}
slider(t('Camera angle'), 5, 60, 52, adjust);
slider(t('Altitude'), 1, 100, Math.max(1, 100 - Math.round(Math.log2(hub.viewport.getView().zoom) * 12)), (v) => {
const { cx, cy } = hub.viewport.getView();
hub.viewport.flyTo(cx, cy, 2 ** ((100 - v) / 12), .5, .5, 100);
});
const pad = h('div', { className: 'kit-add' });
for (const [arrow, dx, dy, title] of [['←',-1,0,t('West')],['↑',0,-1,t('North')],['↓',0,1,t('South')],['→',1,0,t('East')]]) {
const direction = button(arrow, () => {
const { cx, cy, zoom } = hub.viewport.getView();
const step = 160 * hub.viewport.unitsPerPixel();
hub.viewport.flyTo(cx + dx * step, cy + dy * step, zoom, .5, .5, 450);
});
direction.setAttribute('aria-label', title);
pad.append(direction);
}
tools.append(pad, button(t('Photo mode'), () => photo(true)));
undo = () => {
stage.style.removeProperty('--pitch');
stage.style.removeProperty('--fly-scale');
hub.scene?.cameraChanged();
hub.setTilt(was);
};
}
function photo(keep = false) {
start(t('Photo mode'), keep);
const options = { filter: 0, blur: 0, scale: 2 };
const select = h('select', { ariaLabel: t('Color filter') });
[t('Original colors'), t('Monochrome'), t('Warm tones'), t('Vivid colors')].forEach((name, i) => select.add(new Option(name, i)));
select.onchange = () => {
options.filter = +select.value;
wrap.classList.add('studio-on');
wrap.style.setProperty('--studio-filter', filters[options.filter]);
};
tools.append(select);
slider(t('Depth of field'), 0, 16, 0, (v) => { options.blur = v; });
slider(t('Output scale'), 1, 3, 2, (v) => { options.scale = v; });
tools.append(button(t('Save PNG'), async () => {
tools.hidden = true;
wrap.classList.remove('studio-on');
await hub.takePhoto(options);
close();
}));
}
return { widgets, drone, photo, refresh };
}
