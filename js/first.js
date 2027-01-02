import { ask } from './data/early.js';
import { textOn } from './model/color.js';
import { lineWidthAt } from './sim/config.js';
import { foldBar, sizeText, translatePage } from './ui/firstPage.js';
const CLOSEST = 0.4;
const EDGE = { south: 40.55, west: 28.3, north: 41.45, east: 29.9 };
const PANEL_WIDTH = 340;
const NARROW = 700;
const LOW = 500;
function el(name, attrs) {
const node = document.createElementNS('http://www.w3.org/2000/svg', name);
for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
return node;
}
const styled = () =>
new Promise((done) => {
const link = document.querySelector('link[rel="stylesheet"]');
if (!link || link.sheet) done();
else for (const type of ['load', 'error']) link.addEventListener(type, done, { once: true });
});
function opening(stations, link) {
const k = Math.cos((stations.reduce((sum, s) => sum + s.lat, 0) / stations.length / 180) * Math.PI);
const project = (lng, lat) => [lng * k * 10000, -lat * 10000];
const at = stations.map((s) => project(s.lng, s.lat));
const [xs, ys] = [0, 1].map((i) => at.map((p) => p[i]).sort((a, b) => a - b));
const q = (list, f) => list[Math.round(f * (list.length - 1))];
const wrap = document.getElementById('map-wrap').getBoundingClientRect();
const [W, H] = [wrap.width, wrap.height];
const fit = (x0, x1, y0, y1, w, h) => Math.max(((x1 - x0) * 1.12) / w, ((y1 - y0) * 1.12) / h);
const whole = fit(xs[0], xs.at(-1), ys[0], ys.at(-1), W, H);
const [left, top] = project(EDGE.west, EDGE.north);
const [right, bottom] = project(EDGE.east, EDGE.south);
const scale = (u) => Math.max(CLOSEST / 11.132, Math.min(u, whole * 1.25, (right - left) / W, (bottom - top) / H));
const inside = (v, span, lo, hi) => (span >= hi - lo ? (lo + hi - span) / 2 : Math.min(Math.max(v, lo), hi - span));
const open = W > NARROW && H > LOW;
let u;
let x;
let y;
const [zoom, lat, lng] = (link.get('map') ?? '').split('/').map(Number);
if (zoom && lat && lng) {
u = scale(whole / zoom);
const [px, py] = project(lng, lat);
x = px - (open ? (W - PANEL_WIDTH) / 2 : W / 2) * u;
y = py - (H / 2) * u;
} else {
const [x0, x1, y0, y1] = [q(xs, 0.05), q(xs, 0.95), q(ys, 0.03), q(ys, 0.95)];
const under = Math.max(0, ...['.topbar', '#sim-controls'].map((s) => document.querySelector(s).getBoundingClientRect().bottom - wrap.top));
const beside = W > NARROW ? (open ? PANEL_WIDTH + 12 : 16) + document.querySelector('.zoom-controls').offsetWidth + 8 : 0;
const free = [W - beside, H - under - (W > NARROW ? 24 : 0)];
u = scale(fit(x0, x1, y0, y1, ...free));
x = (x0 + x1) / 2 - (free[0] * u) / 2;
y = (y0 + y1) / 2 - (under + free[1] / 2) * u;
}
return { project, x: inside(x, W * u, left, right), y: inside(y, H * u, top, bottom), w: W * u, h: H * u, zoom: whole / u };
}
async function start(svg) {
const link = new URLSearchParams(location.hash.slice(1));
const lakes = ask('data/lakes.json');
const coast = ask('data/coastline.json');
const [data, tracks] = await Promise.all([ask('data/lines.json'), ask('data/tracks.json'), styled().then(foldBar)]);
const drawn = () => performance.getEntriesByName('mi:map').length > 0;
if (!data || drawn()) return;
const stations = new Map();
for (const line of data.lines) {
const passed = data.serviceChanges?.find((c) => c.line === line.code)?.passed ?? [];
for (const s of line.stations) if (!stations.has(s.id) && !passed.includes(s.id)) stations.set(s.id, s);
}
const { project, x, y, w, h, zoom } = opening([...stations.values()], link);
svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
svg.style.setProperty('--lw', Math.round(lineWidthAt(zoom) * 4) / 4);
svg.classList.add('zoom-plain');
const water = el('g', { class: 'water' });
const lines = el('g', { class: 'lines' });
svg.append(water, lines);
const fmt = (p) => project(...p).map((v) => v.toFixed(1)).join(',');
for (const line of link.get('year') ? [] : data.lines) {
const ids = line.loop ? [...line.stations, line.stations[0]] : line.stations;
const way = tracks?.lines?.[line.code];
const points = (way?.length === ids.length - 1 ? way.flatMap((part, i) => (i ? part.slice(1) : part)) : ids.map((s) => [s.lng, s.lat])).map(fmt).join(' ');
const plain = line.type === 'bus' || line.type === 'ferry';
const stroke = el('polyline', { class: `line type-${line.type}`, points, stroke: line.color });
if (line.type === 'ferry' || textOn(line.color) === '#fff') {
stroke.classList.add('deep-color');
stroke.style.setProperty('--line-color', line.color);
}
lines.append(el('polyline', { class: plain ? `line casing casing-${line.type}` : `line line-edge edge-${line.type}`, points }), stroke);
}
performance.mark('mi:lines', { detail: { x, y, w, h, zoom } });
const shape = (rings) => rings.map((ring) => `M${ring.map(fmt).join('L')}Z`).join('');
coast.then((sea) => {
if (!sea || drawn()) return;
const d = shape(sea.rings);
const clip = el('clipPath', { id: 'sea-clip' });
clip.append(el('path', { d, 'clip-rule': 'evenodd' }));
const shore = el('g', { class: 'sea-shore', 'clip-path': 'url(#sea-clip)' });
shore.append(el('path', { class: 'shore-wide', d }), el('path', { class: 'shore-near', d }));
water.append(clip, el('path', { class: 'sea', d, 'fill-rule': 'evenodd' }), shore);
performance.mark('mi:first');
});
lakes.then((more) => {
if (more && !drawn()) water.append(el('path', { class: 'sea', d: shape(more.rings), 'fill-rule': 'evenodd' }));
});
}
const svg = document.getElementById('map');
if (svg) {
try {
const theme = JSON.parse(localStorage.getItem('metroistanbul.theme'));
if (theme === 'oled') {
document.documentElement.dataset.theme = 'dark';
document.documentElement.toggleAttribute('data-oled', true);
} else if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {}
sizeText();
translatePage();
performance.mark('mi:page');
start(svg).catch((err) => console.warn('The first map was not drawn:', err));
}
