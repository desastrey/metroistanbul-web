import { h } from './dom.js';
import { t } from './i18n.js';
import { formatClock } from '../sim/clock.js';
export function splitMap(box, hub, quad = false) {
const { network, bounds } = hub;
const stations = [...network.stations.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
const coast = new Path2D();
for (const ring of hub.coastline?.rings ?? []) {
ring.forEach((p, i) => coast[i ? 'lineTo' : 'moveTo'](...bounds.project(...p)));
coast.closePath();
}
const clock = h('strong');
box.append(clock);
const panes = h('div', { className: quad ? 'dual-map quad' : 'dual-map' });
box.append(panes);
function pane(id, n) {
const select = h('select', { ariaLabel: t('Station') + ' ' + n });
for (const s of stations) select.add(new Option(s.name + ' · ' + s.lines.join(' '), s.id));
const canvas = h('canvas', { tabIndex: 0, ariaLabel: t('Split map') + ' ' + n });
const base = document.createElement('canvas');
const c = canvas.getContext('2d');
const g = base.getContext('2d');
let x, y, scale, drag;
const span = bounds.maxX - bounds.minX;
const zoom = (factor) => {
scale = Math.min(35000 / span, Math.max(240 / span, scale * factor));
draw();
};
const control = (label, factor) => h('button', { type: 'button', ariaLabel: factor > 1 ? t('Zoom in') : t('Zoom out'), onclick: () => zoom(factor) }, label);
panes.append(h('section', {}, h('div', {}, select, control('−', .66), control('+', 1.5)), canvas));
function draw() {
const w = canvas.clientWidth, height = canvas.clientHeight;
if (!w || !height) return;
base.width = canvas.width = w * 2;
base.height = canvas.height = height * 2;
g.scale(2, 2);
g.fillStyle = '#1c252f';
g.fillRect(0, 0, w, height);
g.translate(w / 2, height / 2);
g.save();
g.scale(scale, scale);
g.translate(-x, -y);
g.fillStyle = '#0a3a54';
g.fill(coast, 'evenodd');
g.restore();
g.lineWidth = 4;
g.lineJoin = 'round';
const visible = new Set();
for (const line of network.lines) {
if (hub.hiddenNow.has(line.code)) continue;
g.beginPath();
g.strokeStyle = line.color;
line.stationIds.forEach((key, i) => {
const s = network.stations.get(key);
visible.add(s);
const track = line.track?.[i - 1];
if (track) for (const [u, v] of track) g.lineTo((u - x) * scale, (v - y) * scale);
g.lineTo((s.x - x) * scale, (s.y - y) * scale);
});
g.stroke();
}
g.font = '600 12px system-ui';
g.fillStyle = '#fff';
g.strokeStyle = '#121921';
const labels = [];
for (const s of [network.stations.get(select.value), ...visible]) {
const u = (s.x - x) * scale, v = (s.y - y) * scale;
if (Math.abs(u) > w/2 || Math.abs(v) > height/2) continue;
g.beginPath(); g.arc(u, v, 3, 0, 2 * Math.PI); g.fill();
if (s.lines.length < 2 && scale * span < 4500 && s.id !== select.value) continue;
const width = g.measureText(s.name).width;
if (labels.some(([a, b, end]) => Math.abs(b - v) < 17 && u < end && u + width + 8 > a)) continue;
labels.push([u, v, u + width + 8]);
g.strokeText(s.name, u + 6, v - 6);
g.fillText(s.name, u + 6, v - 6);
}
render();
}
function render() {
c.drawImage(base, 0, 0);
for (const tr of hub.trainList) {
if (hub.hiddenNow.has(tr.line.code)) continue;
const u = canvas.width/2 + (tr.x - x) * scale * 2;
const v = canvas.height/2 + (tr.y - y) * scale * 2;
if (u < 0 || v < 0 || u > canvas.width || v > canvas.height) continue;
c.fillStyle = tr.line.color;
c.strokeStyle = '#fff';
c.lineWidth = 2;
c.beginPath(); c.arc(u, v, 7, 0, 2 * Math.PI); c.fill(); c.stroke();
}
}
select.onchange = () => {
const s = network.stations.get(select.value);
x = s.x; y = s.y;
draw();
};
select.value = network.stations.has(id) ? id : stations[0].id;
scale = 6200 / span;
select.onchange();
canvas.onpointerdown = (e) => {
drag = { x, y, u: e.clientX, v: e.clientY };
canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove = (e) => {
if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
x = drag.x - (e.clientX - drag.u) / scale;
y = drag.y - (e.clientY - drag.v) / scale;
draw();
};
canvas.onlostpointercapture = () => { drag = null; };
canvas.onwheel = (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.2 : 1 / 1.2); };
canvas.onkeydown = (e) => {
const move = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowRight: [1,0], ArrowLeft: [-1,0] }[e.key];
if (!move) return;
e.preventDefault();
e.stopPropagation();
x += move[0] * 60 / scale; y += move[1] * 60 / scale;
draw();
};
const observer = new ResizeObserver(draw);
observer.observe(canvas);
return { render, stop: () => observer.disconnect() };
}
const views = [pane('taksim', 1), pane('kadikoy', 2)];
if (quad) views.push(pane('yenikapi', 3), pane('levent', 4));
const tick = () => {
clock.textContent = formatClock(hub.clock.time);
views.forEach((v) => v.render());
};
tick();
const timer = setInterval(tick, 150);
return () => { clearInterval(timer); views.forEach((v) => v.stop()); };
}
