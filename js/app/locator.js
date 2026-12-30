import { h } from '../ui/dom.js';
import { t } from '../ui/i18n.js';
import { svg, wrap } from './page.js';
export function createLocator(hub) {
const { bounds, viewport, network, coastline } = hub;
const canvas = h('canvas', { width: 384, height: 216, ariaHidden: 'true' });
const windowBox = h('span', { className: 'locator-window' });
const jump = h('button', { type: 'button', className: 'locator-map', ariaLabel: t('Move the map here') }, canvas, windowBox);
const toggle = h('button', { type: 'button', className: 'locator-toggle', ariaExpanded: 'true', title: t('Mini map') }, t('Mini map'));
const box = h('div', { className: 'locator', hidden: true }, jump, toggle);
wrap.append(box);
const { width, height } = canvas;
const scale = Math.max((bounds.maxX - bounds.minX) / (width - 24), (bounds.maxY - bounds.minY) / (height - 24));
const left = (bounds.maxX + bounds.minX - width * scale) / 2;
const top = (bounds.maxY + bounds.minY - height * scale) / 2;
const X = (x) => (x - left) / scale;
const Y = (y) => (y - top) / scale;
let theme;
function draw() {
const ctx = canvas.getContext('2d');
const cs = getComputedStyle(svg);
ctx.fillStyle = cs.getPropertyValue('--land');
ctx.fillRect(0, 0, width, height);
ctx.fillStyle = cs.getPropertyValue('--water');
ctx.beginPath();
for (const ring of coastline?.rings ?? []) {
for (let i = 0; i < ring.length; i++) {
const [x, y] = bounds.project(...ring[i]);
if (!i) ctx.moveTo(X(x), Y(y));
else ctx.lineTo(X(x), Y(y));
}
ctx.closePath();
}
ctx.fill('evenodd');
ctx.lineWidth = 2.2;
ctx.lineJoin = 'round';
for (const line of network.lines) {
if (line.type === 'ferry' || hub.hiddenNow.has(line.code)) continue;
ctx.strokeStyle = line.color;
ctx.beginPath();
for (const id of line.stationIds) {
const s = network.stations.get(id);
if (s) ctx.lineTo(X(s.x), Y(s.y));
}
ctx.stroke();
}
}
function update() {
const hide = viewport.getView().zoom < 3 || svg.matches('.schematic, .morphing, .history-preview') || !!hub.timeOrigin;
if (box.hidden !== hide) box.hidden = hide;
if (hide || jump.hidden) return;
const key = document.documentElement.dataset.theme + ':' + matchMedia('(prefers-color-scheme: dark)').matches + ':' + [...hub.hiddenNow].join();
if (theme !== key) {
draw();
theme = key;
}
const { x, y, upp } = viewport.origin();
const { w, h } = viewport.size();
const from = [X(x), Y(y)];
const size = [w * upp / scale, h * upp / scale];
const clamp = (a, max) => Math.min(max, Math.max(0, a));
const position = from.map((v, i) => clamp(v, (i ? height : width) - 6));
windowBox.style.left = position[0] / width * 100 + '%';
windowBox.style.top = position[1] / height * 100 + '%';
windowBox.style.width = Math.max(6, clamp(from[0] + size[0], width) - position[0]) / width * 100 + '%';
windowBox.style.height = Math.max(6, clamp(from[1] + size[1], height) - position[1]) / height * 100 + '%';
}
toggle.onclick = () => {
jump.hidden = !jump.hidden;
toggle.ariaExpanded = String(!jump.hidden);
update();
};
jump.onclick = (e) => {
const r = jump.getBoundingClientRect();
const fx = e.detail ? (e.clientX - r.left) / r.width : .5;
const fy = e.detail ? (e.clientY - r.top) / r.height : .5;
if (hub.following) hub.setFollow(null);
viewport.flyTo(left + fx * scale * width, top + fy * scale * height, viewport.getView().zoom, ...hub.freeMiddle());
};
update();
return update;
}
