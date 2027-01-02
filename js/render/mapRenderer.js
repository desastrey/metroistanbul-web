import { CROWD_TINT_FROM, LABEL_ZOOM, PLAIN_ZOOM, lineWidthAt } from '../sim/config.js';
import { busRoad } from '../sim/busFleet.js';
import { busNet } from '../sim/busnet.js';
import { legStreetPath, onOwn } from '../sim/points.js';
import { t as tr } from '../ui/i18n.js';
import { lineLabel, textOn } from '../ui/labels.js';
import { smoothSegs } from '../model/path.js';
import { createCellField } from './cellField.js';
import { BLANK } from './viewport.js';
const SVG_NS = 'http://www.w3.org/2000/svg';
const LABEL_FONT = 11;
const BUSY_LEVEL = 0.5;
const NAME_FONT = 11;
const MAJOR_NAME_FONT = 12.5;
let textScale = 1;
const nameFont = (s) => (s.isTransfer ? MAJOR_NAME_FONT : NAME_FONT) * textScale;
const PLACE_FONT = 12;
const WATER_FONT = 13;
const UNITS_PER_DEGREE = 10000;
const RADIUS = { station: 3.5, transfer: 6.5, hitMin: 11 };
const lineWidth = (zoom) => (zoom >= ZOOM.splitTracks ? 12 : lineWidthAt(zoom));
const SPLIT_TYPES = new Set(['metro', 'marmaray', 'tram', 'bus']);
const MID = 0.18;
const radiusFor = (s, lw, plain, terminal) => {
if (terminal && plain) return lw * 0.55 + 1;
if (plain && (!s.isTransfer || s.pier)) return Math.max(1.6, lw * 0.36);
return s.isTransfer ? Math.min(7.5, lw * 0.55 + (plain ? 1.8 : 2.5)) : RADIUS.station + (lw - 5) * 0.5;
};
const ZOOM = {
regularStations: 1.8,
transferNames: 2.4,
allNames: 6,
crowdedCounts: 2,
allCounts: 14,
districtsUntil: 9,
reliefUntil: 7,
splitTracks: 10,
};
const HUBS = ['yenikapi', 'uskudar', 'sisli-mecidiyekoy', 'kadikoy', 'taksim', 'levent', 'sogutlucesme', 'bakirkoy', 'kartal', 'halkali', 'istanbul-havalimani', 'sabiha-gokcen'];
const HUB_RANK = new Map(HUBS.map((id, i) => [id, i]));
export const HILLSHADE = { href: 'data/hillshade.jpg', phone: 'data/hillshade-phone.jpg', south: 40.55, west: 28.3, north: 41.45, east: 29.9 };
const LANDCOVER = { href: 'data/landcover.webp', phone: 'data/landcover-phone.webp' };
export const ON_PHONE = Math.min(window.screen?.width || Infinity, window.screen?.height || Infinity) <= 500;
const SHARED_EDGE = 1.5;
const LINE_HIT = 14;
function boxOf(points) {
const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
for (const p of points) {
b.minX = Math.min(b.minX, p.x);
b.maxX = Math.max(b.maxX, p.x);
b.minY = Math.min(b.minY, p.y);
b.maxY = Math.max(b.maxY, p.y);
}
return b.minX <= b.maxX ? b : null;
}
function el(name, attrs = {}) {
const node = document.createElementNS(SVG_NS, name);
for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
return node;
}
const widths = new Map();
let measure = null;
function textWidth(text, size, upp = 1) {
const at = Math.round(Math.min(100, Math.max(4, size * upp)));
const key = `${at}|${text}`;
let w = widths.get(key);
if (w === undefined) {
measure ??= document.createElement('canvas').getContext('2d');
measure.font = `700 ${at}px -apple-system, system-ui, "Segoe UI", Roboto, sans-serif`;
if (widths.size > 20000) widths.clear();
widths.set(key, (w = measure.measureText(text).width / at));
}
return w * size;
}
function haloText(attrs = {}) {
const { class: cls = '', ...rest } = attrs;
const g = el('g', { class: cls });
const halo = el('text', { ...rest, class: 'halo' });
const ink = el('text', { ...rest, class: 'ink' });
g.append(halo, ink);
return {
node: g,
style: g.style,
classList: g.classList,
setAttribute(k, v) {
if (k === 'font-size') g.setAttribute(k, v);
else {
halo.setAttribute(k, v);
ink.setAttribute(k, v);
}
},
get textContent() {
return ink.textContent;
},
set textContent(v) {
halo.textContent = v;
ink.textContent = v;
},
};
}
export function projectStations(stations) {
const all = [...stations.values()];
const lat0 = all.reduce((sum, s) => sum + s.lat, 0) / all.length;
const k = Math.cos((lat0 * Math.PI) / 180);
const project = (lng, lat) => [lng * k * UNITS_PER_DEGREE, -lat * UNITS_PER_DEGREE];
const unproject = (x, y) => [x / (k * UNITS_PER_DEGREE), -y / UNITS_PER_DEGREE];
const metresPerUnit = 111320 / UNITS_PER_DEGREE;
const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, project, unproject, metresPerUnit };
for (const s of all) {
[s.x, s.y] = project(s.lng, s.lat);
bounds.minX = Math.min(bounds.minX, s.x);
bounds.maxX = Math.max(bounds.maxX, s.x);
bounds.minY = Math.min(bounds.minY, s.y);
bounds.maxY = Math.max(bounds.maxY, s.y);
}
return bounds;
}
export function crowdColor(level) {
if (level < CROWD_TINT_FROM) return null;
const t = Math.round(12 * Math.min(1, (level - CROWD_TINT_FROM) / (1 - CROWD_TINT_FROM))) / 12;
const hue = Math.round(50 * (1 - t));
const light = Math.round(62 - 12 * t);
return `hsl(${hue} 92% ${light}%)`;
}
export const REACH_BANDS = [
{ max: 10, color: '#1a9850' },
{ max: 20, color: '#66bd63' },
{ max: 30, color: '#a6d96a' },
{ max: 45, color: '#fee08b' },
{ max: 60, color: '#fdae61' },
{ max: 90, color: '#f46d43' },
{ max: 120, color: '#d73027' },
];
export const reachBand = (seconds) => REACH_BANDS.findIndex((b) => seconds <= b.max * 60);
export const SAVED_BANDS = [
{ min: 20, color: '#3f007d', label: '20+ min faster' },
{ min: 10, color: '#6a51a3', label: '10–20 min faster' },
{ min: 5, color: '#9e9ac8', label: '5–10 min faster' },
{ min: 2, color: '#cbc9e2', label: '2–5 min faster' },
{ min: -Infinity, color: '#a3a3a3', label: 'About the same' },
];
export const savedBand = (seconds) => SAVED_BANDS.findIndex((b) => seconds >= b.min * 60);
const segKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
function offsetPolyline(pts, d) {
if (!d) return pts;
return pts.map((p, j) => {
const a = pts[Math.max(0, j - 1)];
const b = pts[Math.min(pts.length - 1, j + 1)];
const dx = b[0] - a[0];
const dy = b[1] - a[1];
const len = Math.hypot(dx, dy) || 1;
return [p[0] + (dy / len) * d, p[1] - (dx / len) * d];
});
}
const fmt = (pts) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
export function renderMap(svg, network, { onHover, onClick, onLineClick, onLoadHover, onLoadClick, coastline, project, construction = [], places = null, landmarks = [], population = null, linkRoad = null } = {}) {
const { lines, stations } = network;
const colorOf = new Map(lines.map((l) => [l.code, l.color]));
svg.replaceChildren();
const defs = el('defs');
for (const [id, color] of [['heat-low', '#f5c518'], ['heat-mid', '#f08a24'], ['heat-high', '#e5383b']]) {
const g = el('radialGradient', { id });
g.append(el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.6' }));
g.append(el('stop', { offset: '60%', 'stop-color': color, 'stop-opacity': '0.22' }));
g.append(el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0' }));
defs.append(g);
}
const waterLayer = el('g', { class: 'water' });
const tilesUnder = el('g', { class: 'tiles tiles-under' });
const tilesOver = el('g', { class: 'tiles tiles-over' });
waterLayer.append(tilesUnder);
const wide = { x: 0, y: 0, width: 0, height: 0 };
if (project) {
const [vx, vy] = project(HILLSHADE.west - 1, HILLSHADE.north + 1);
const [wx, wy] = project(HILLSHADE.east + 1, HILLSHADE.south - 1);
Object.assign(wide, { x: vx, y: vy, width: wx - vx, height: wy - vy });
}
if (project) {
const [x0, y0] = project(HILLSHADE.west, HILLSHADE.north);
const [x1, y1] = project(HILLSHADE.east, HILLSHADE.south);
for (const [cls, href] of [['landcover', ON_PHONE ? LANDCOVER.phone : LANDCOVER.href], ['hillshade', ON_PHONE ? HILLSHADE.phone : HILLSHADE.href]]) {
const image = el('image', { class: cls, x: x0, y: y0, width: x1 - x0, height: y1 - y0, preserveAspectRatio: 'none' });
waterLayer.append(image);
fetch(href)
.then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
.then((blob) => URL.createObjectURL(blob))
.catch(() => href)
.then((url) => {
const pic = new Image();
pic.src = url;
return (pic.decode?.() ?? Promise.resolve()).catch(() => {}).then(() => image.setAttribute('href', url));
});
}
}
const tilesMid = el('g', { class: 'tiles tiles-mid' });
waterLayer.append(tilesMid);
const lightsImage = project ? el('image', { class: 'city-lights', preserveAspectRatio: 'none' }) : null;
if (lightsImage) waterLayer.append(lightsImage);
const glint = el('linearGradient', { id: 'sea-glint' });
const glintStops = [el('stop', { offset: '0' }), el('stop', { offset: '0.6' }), el('stop', { offset: '1' })];
glint.append(...glintStops);
defs.append(glint);
let glintPath = null;
let seaFog = null;
let seaFoam = null;
const foam = el('pattern', { id: 'foam', patternUnits: 'userSpaceOnUse', width: 1, height: 1 });
const foamMarks = el('path', {
class: 'foam-marks',
d: (() => {
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
let d = '';
for (let i = 0; i < 16; i++) {
const x = rnd() * 84;
const y = rnd() * 84;
const w = 3 + rnd() * 5;
d += `M${x.toFixed(1)} ${y.toFixed(1)}q${(w / 2).toFixed(1)} ${(-w * 0.45).toFixed(1)} ${w.toFixed(1)} ${(w * 0.1).toFixed(1)}`;
}
return d;
})(),
});
const foamBox = el('g');
foamBox.append(foamMarks);
foam.append(foamBox);
const galeGrad = el('radialGradient', { id: 'gale-fade' });
galeGrad.append(el('stop', { offset: '0.55', 'stop-color': '#fff' }), el('stop', { offset: '1', 'stop-color': '#000' }));
const galeMask = el('mask', { id: 'gale-area', maskUnits: 'userSpaceOnUse' });
const galeArea = el('ellipse', { fill: 'url(#gale-fade)' });
galeMask.append(galeArea);
defs.append(foam, galeGrad, galeMask);
const FOAM_PX = 90;
const placeFoam = () => {
const s = FOAM_PX * upp;
foam.setAttribute('width', s);
foam.setAttribute('height', s);
foamBox.setAttribute('transform', `scale(${upp})`);
};
if (coastline && project) {
const d = coastline.rings
.map((ring) => 'M' + ring.map(([lng, lat]) => project(lng, lat).map((v) => v.toFixed(1)).join(',')).join('L') + 'Z')
.join('');
waterLayer.append(el('path', { class: 'sea', d, 'fill-rule': 'evenodd' }));
const seaClip = el('clipPath', { id: 'sea-clip' });
seaClip.append(el('path', { d, 'clip-rule': 'evenodd' }));
defs.append(seaClip);
const shore = el('g', { class: 'sea-shore', 'clip-path': 'url(#sea-clip)' });
shore.append(el('path', { class: 'shore-wide', d }), el('path', { class: 'shore-near', d }));
waterLayer.append(shore);
glintPath = el('path', { class: 'sea-glint', d, 'fill-rule': 'evenodd', fill: 'url(#sea-glint)' });
waterLayer.append(glintPath);
const reflections = el('g', { class: 'reflections', 'clip-path': 'url(#sea-clip)' });
const metre = Math.abs(project(29, 41)[1] - project(29, 41.01)[1]) / 1113;
const streaks = Array(6).fill('');
function reflect(x, y, cool, phase) {
for (let i = 0; i < 18; i++) {
const wave = Math.sin(phase * 31 + i * 17);
const width = (12 + i * 1.9 + 8 * wave) * metre;
const left = x + wave * i * metre - width / 2;
const top = y + (i * 15 + wave * 4) * metre;
streaks[(cool ? 3 : 0) + Math.floor(i / 6)] += `M${left.toFixed(3)} ${top.toFixed(3)}h${width.toFixed(3)}`;
}
}
for (const lm of landmarks) {
if (lm.kind !== 'bridge') continue;
const [x, y] = project(lm.from[1], lm.from[0]);
const [u, v] = project(lm.to[1], lm.to[0]);
for (let i = 1; i < 16; i++) reflect(x + (u - x) * i / 16, y + (v - y) * i / 16, i % 5 !== 0, i);
}
const piers = new Set(lines.filter((l) => l.type === 'ferry').flatMap((l) => l.stationIds));
for (const id of piers) {
const { lng, lat } = stations.get(id);
const [x, y] = project(lng, lat);
for (let i = -2; i <= 2; i++) reflect(x + i * 48 * metre, y - 100 * metre, false, i);
}
streaks.forEach((d, i) => reflections.append(el('path', {
d, stroke: i < 3 ? '#ffd28a' : '#9deaff', opacity: [0.86, 0.48, 0.22][i % 3],
'stroke-width': 8 * metre, 'stroke-linecap': 'round', fill: 'none',
})));
waterLayer.append(reflections);
seaFog = el('path', { class: 'sea-fog', d, 'fill-rule': 'evenodd' });
seaFoam = el('g', { class: 'sea-foam', mask: 'url(#gale-area)' });
seaFoam.append(el('path', { class: 'sea-churn', d, 'fill-rule': 'evenodd' }), el('path', { d, 'fill-rule': 'evenodd', fill: 'url(#foam)', class: 'sea-crests' }));
waterLayer.append(seaFog, seaFoam);
}
waterLayer.append(tilesOver);
function cityLights() {
if (!lightsImage || !places?.districts) return;
const W = 1600;
const H = Math.round((W * (HILLSHADE.north - HILLSHADE.south)) / ((HILLSHADE.east - HILLSHADE.west) * Math.cos((41 * Math.PI) / 180)));
const canvas = document.createElement('canvas');
canvas.width = W;
canvas.height = H;
const ctx = canvas.getContext('2d');
const pxX = (lng) => ((lng - HILLSHADE.west) / (HILLSHADE.east - HILLSHADE.west)) * W;
const pxY = (lat) => ((HILLSHADE.north - lat) / (HILLSHADE.north - HILLSHADE.south)) * H;
const pxPerKm = W / ((HILLSHADE.east - HILLSHADE.west) * 111.32 * Math.cos((41 * Math.PI) / 180));
let seed = 20240601;
const rand = () => {
seed = (seed + 0x6d2b79f5) | 0;
let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
const speck = document.createElement('canvas');
speck.width = speck.height = 16;
const sc = speck.getContext('2d');
const g = sc.createRadialGradient(8, 8, 0, 8, 8, 8);
g.addColorStop(0, 'rgba(255, 214, 140, 1)');
g.addColorStop(0.3, 'rgba(255, 190, 110, 0.55)');
g.addColorStop(1, 'rgba(255, 170, 90, 0)');
sc.fillStyle = g;
sc.fillRect(0, 0, 16, 16);
ctx.globalCompositeOperation = 'lighter';
const stamp = (x, y, size, alpha) => {
ctx.globalAlpha = alpha;
ctx.drawImage(speck, x - size / 2, y - size / 2, size, size);
};
const lamps = [];
for (const d of places.districts) {
const homes = population?.[d.name]?.homes ?? 100;
const n = Math.round(homes / 2);
const sigma = (1.6 + Math.sqrt(homes) / 12) * pxPerKm;
const cx = pxX(d.lng);
const cy = pxY(d.lat);
stamp(cx, cy, sigma * 4, 0.14);
for (let i = 0; i < n; i++) {
const x = cx + gauss() * sigma;
const y = cy + gauss() * sigma;
stamp(x, y, 4 + rand() * 6, 0.22);
stamp(x, y, 2.2, 0.85);
const [u, v] = project(HILLSHADE.west + x / W * (HILLSHADE.east - HILLSHADE.west),
HILLSHADE.north - y / H * (HILLSHADE.north - HILLSHADE.south));
lamps.push(`M${u.toFixed(2)} ${v.toFixed(2)}h0.01`);
}
}
for (const st of stations.values()) {
const cx = pxX(st.lng);
const cy = pxY(st.lat);
for (let i = 0; i < 6; i++) stamp(cx + gauss() * 0.5 * pxPerKm, cy + gauss() * 0.5 * pxPerKm, 3 + rand() * 3, 0.3 + rand() * 0.3);
}
lightsImage.after(el('path', { class: 'city-lamps', d: lamps.join(''), fill: 'none',
stroke: '#ffdd97', 'stroke-linecap': 'round', 'stroke-width': 1.65, 'vector-effect': 'non-scaling-stroke' }));
const [x0, y0] = project(HILLSHADE.west, HILLSHADE.north);
const [x1, y1] = project(HILLSHADE.east, HILLSHADE.south);
canvas.toBlob((blob) => {
if (!blob) return;
lightsImage.setAttribute('href', URL.createObjectURL(blob));
for (const [k, v] of Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })) lightsImage.setAttribute(k, v);
});
}
setTimeout(cityLights, 300);
const diagramSea = el('path', { class: 'diagram-sea', 'fill-rule': 'evenodd' });
const diagramNames = el('g', { class: 'diagram-names' });
const placeLayer = el('g', { class: 'places' });
const placeTexts = [];
const districtNames = [];
if (places && project) {
for (const p of places.districts ?? []) {
const [x, y] = project(p.lng, p.lat);
const t = haloText({ class: 'district', x, y, 'text-anchor': 'middle' });
const name = p.name.toLocaleUpperCase('tr');
t.textContent = name;
placeLayer.append(t.node);
const label = { t, x, y, px: PLACE_FONT, size: PLACE_FONT * textScale, spacing: 2.4, name };
placeTexts.push(label);
districtNames.push(label);
}
for (const p of places.water ?? []) {
const [x, y] = project(p.lng, p.lat);
const t = el('text', { class: 'water-label', x, y, 'text-anchor': 'middle' });
t.textContent = p.name;
placeLayer.append(t);
placeTexts.push({ t, x, y, px: WATER_FONT, size: WATER_FONT * textScale, spacing: 2.2, angle: p.angle ?? 0 });
}
}
const LANDMARK_ZOOM = 2.5;
const LANDMARK_NAMES = 7;
const SYMBOLS = {
tower: 'M-3 0V-13H3V0Z M-4.5-13L0-21L4.5-13Z',
mosque: 'M-7 0V-6A7 7 0 0 1 7-6V0Z M-11 0V-15L-10-19L-9-15V0Z M9 0V-15L10-19L11-15V0Z',
palace: 'M-11 0V-8H11V0Z M-12-8L0-13L12-8Z M-7 0V-5H-5V0Z M-1 0V-5H1V0Z M5 0V-5H7V0Z',
};
const landmarkLayer = el('g', { class: 'landmarks' });
const landmarkMarks = [];
if (project) {
for (const lm of landmarks) {
if (lm.kind === 'bridge') {
const [x1, y1] = project(lm.from[1], lm.from[0]);
const [x2, y2] = project(lm.to[1], lm.to[0]);
const line = el('line', { class: 'lm-bridge', x1, y1, x2, y2 });
const title = el('title');
title.textContent = lm.name;
line.append(title);
landmarkLayer.append(line);
continue;
}
const [x, y] = project(lm.lng, lm.lat);
const g = el('g', { class: 'lm' });
const shape = el('path', { class: 'lm-shape', d: SYMBOLS[lm.kind] ?? SYMBOLS.tower });
const title = el('title');
title.textContent = lm.name;
shape.append(title);
const label = haloText({ class: 'lm-name', x: 0, y: 11, 'text-anchor': 'middle' });
label.textContent = lm.name;
g.append(shape, label.node);
landmarkLayer.append(g);
landmarkMarks.push({ g, label, name: lm.name, x, y });
}
}
const placeLandmarks = () => {
landmarkLayer.classList.toggle('far', zoom < LANDMARK_ZOOM);
landmarkLayer.classList.toggle('named', zoom >= LANDMARK_NAMES);
if (zoom < LANDMARK_ZOOM) return;
for (const m of landmarkMarks) m.g.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${upp})`);
};
const ringLayer = el('g', { class: 'time-rings' });
let ringLabels = [];
const placeRingLabels = () => {
for (const r of ringLabels) {
r.t.setAttribute('font-size', 11 * textScale * upp);
r.t.setAttribute('y', r.y - 4 * upp);
}
};
const heatLayer = el('g', { class: 'heat' });
const heatSpots = new Map();
let heatOn = false;
const constructionLayer = el('g', { class: 'construction' });
const busLayer = el('g', { class: 'bus-routes' });
const constructionStops = [];
if (project) {
construction.forEach((c) => {
const g = el('g', { class: 'c-project', 'data-project': c.code });
for (const seg of c.segments) {
const [curve] = smoothSegs([seg.map(([lng, lat]) => project(lng, lat))]);
g.append(el('polyline', { class: 'c-line', points: fmt(curve), stroke: c.color }));
}
for (const st of c.stations) {
const [x, y] = project(st.lng, st.lat);
const dot = el('circle', { class: 'c-station', cx: x, cy: y, stroke: c.color });
const title = el('title');
title.textContent = tr('{station} · {line} (under construction)', { station: st.name, line: c.name });
dot.append(title);
g.append(dot);
constructionStops.push(dot);
}
constructionLayer.append(g);
});
}
const glowLayer = el('g', { class: 'line-glows' });
const lineLayer = el('g', { class: 'lines' });
const hitLayer = el('g', { class: 'line-hits' });
const carLayer = el('g', { class: 'car-way' });
const routeLayer = el('g', { class: 'route' });
const routeEndLayer = el('g', { class: 'route-ends' });
const parkLayer = el('g', { class: 'route-parks' });
const reachLayer = el('g', { class: 'reach' });
const accessLayer = el('g', { class: 'access' });
const homesLayer = el('g', { class: 'access-homes' });
const reachGroundLayer = el('g', { class: 'access-homes' });
const stationLayer = el('g', { class: 'stations' });
const COMPLEX_M = 400;
const walkLayer = el('g', { class: 'walk-links' });
const walkEls = (network.walks ?? []).map((w) => {
const [a, b] = w.between.map((id) => stations.get(id));
const metres = Math.hypot((a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180), (a.lat - b.lat) * 111320);
const pier = [a, b].some((s) => !network.lines.some((l) => l.type !== 'ferry' && l.stationIds.includes(s.id)));
const cls = (metres <= COMPLEX_M ? ' complex' : '') + (pier ? ' to-pier' : '');
const links = [el('line', { class: `walk-link${cls}` }), el('line', { class: `walk-link-inner${cls}` })];
walkLayer.append(...links);
return { a, b, links };
});
const placeWalks = () => {
for (const { a, b, links } of walkEls) {
for (const link of links) {
link.setAttribute('x1', a.x);
link.setAttribute('y1', a.y);
link.setAttribute('x2', b.x);
link.setAttribute('y2', b.y);
}
}
};
placeWalks();
const nameLayer = el('g', { class: 'names' });
const labelLayer = el('g', { class: 'crowd-labels' });
const draftLayer = el('g', { class: 'draft' });
let draftStops = [];
const closureLayer = el('g', { class: 'closures' });
const criticalLayer = el('g', { class: 'critical' });
const flowLayer = el('g', { class: 'flows' });
const loadLayer = el('g', { class: 'load-bands' });
const closureMarkLayer = el('g', { class: 'closures closure-marks' });
let closureMarks = [];
const lightLayer = el('g', { class: 'light' });
const sunGradient = el('linearGradient', { id: 'sun-light', y1: '0.5', y2: '0.5' });
const sunStops = [el('stop', { offset: '0' }), el('stop', { offset: '1' })];
sunGradient.append(...sunStops);
defs.append(sunGradient);
for (const cls of ['night-shade', 'sun-light']) {
const r = el('rect', { class: cls });
for (const [k, v] of Object.entries(wide)) r.setAttribute(k, v);
lightLayer.append(r);
}
const groundHit = el('rect', { class: 'ground-hit', ...wide });
svg.append(defs, groundHit, waterLayer, diagramSea, diagramNames, placeLayer, landmarkLayer, lightLayer, homesLayer, reachGroundLayer, ringLayer, heatLayer, busLayer, constructionLayer, loadLayer, glowLayer, walkLayer, lineLayer, closureLayer, criticalLayer, flowLayer, hitLayer, accessLayer, reachLayer, carLayer, routeLayer, routeEndLayer, stationLayer, parkLayer, draftLayer);
const placeClosureMarks = () => {
const small = zoom < PLAIN_ZOOM ? 0.75 : 1;
for (const m of closureMarks) m.g.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${upp * small})`);
for (const m of [...(eventMark ? [eventMark] : []), ...(hereMark ? [hereMark] : [])]) m.g.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${upp})`);
};
const overlay = document.createElementNS(SVG_NS, 'svg');
overlay.setAttribute('aria-hidden', 'true');
const mirror = () => {
for (const a of ['viewBox', 'style', 'preserveAspectRatio', 'class']) {
const own = svg.getAttribute(a);
const v = a === 'class' ? `${own ?? ''} map-overlay` : own;
if (v === overlay.getAttribute(a)) continue;
if (v === null) overlay.removeAttribute(a);
else overlay.setAttribute(a, v);
}
};
mirror();
new MutationObserver(mirror).observe(svg, { attributes: true, attributeFilter: ['viewBox', 'style', 'class', 'preserveAspectRatio'] });
const eventLayer = el('g', { class: 'event-venue' });
let eventMark = null;
const hereLayer = el('g', { class: 'here' });
let hereMark = null;
overlay.append(closureMarkLayer, eventLayer, hereLayer, nameLayer, labelLayer);
(svg.parentElement ?? svg).append(overlay);
const sizeDraft = () => {
for (const { c, r } of draftStops) c.setAttribute('r', r * upp);
};
let lw = 5;
let cssLw = null;
let lineGap = lw + SHARED_EDGE;
let split = false;
const typeOf = new Map(lines.map((l) => [l.code, l.type]));
const segmentsOf = (line) => {
const ids = line.loop ? [...line.stationIds, line.stationIds[0]] : line.stationIds;
return ids.slice(1).map((b, i) => [ids[i], b]);
};
const usersOf = new Map();
for (const line of lines) {
for (const [a, b] of segmentsOf(line)) {
const k = segKey(a, b);
if (!usersOf.has(k)) usersOf.set(k, []);
if (!usersOf.get(k).includes(line.code)) usersOf.get(k).push(line.code);
}
}
const firstWay = new Map();
for (const line of lines) for (const [a, b] of segmentsOf(line)) if (!firstWay.has(segKey(a, b))) firstWay.set(segKey(a, b), a);
const offsetIndex = (code, a, b) => {
const users = usersOf.get(segKey(a, b));
if (!users || users.length < 2) return 0;
return (users.indexOf(code) - (users.length - 1) / 2) * (firstWay.get(segKey(a, b)) === a ? 1 : -1);
};
const segsOf = (line) =>
segmentsOf(line).map(([a, b], i) => {
const pts = line.track?.[i] ?? [
[stations.get(a).x, stations.get(a).y],
[stations.get(b).x, stations.get(b).y],
];
return { pts, o: offsetIndex(line.code, a, b) };
});
const drawn = lines.map((line) => {
const segs = segsOf(line);
return { line, segs, shifted: segs.some((s) => s.o) };
});
const pairPts = new Map();
function layoutPairs() {
for (const d of drawn) {
const m = new Map();
segmentsOf(d.line).forEach(([a, b], i) => {
m.set(`${a}>${b}`, d.segs[i].pts);
if (!d.line.loop) m.set(`${b}>${a}`, [...d.segs[i].pts].reverse());
});
pairPts.set(d.line.code, m);
}
}
layoutPairs();
const LOAD_WIDTH = 2.4;
let load = null;
function placeLoad() {
if (!load) return;
const inner = 0.6 * lw + 3.5;
load.d.segs.forEach((s, i) => {
load.els[i].forEach((e, dir) => {
const w = (load.widths[i * 2 + dir] ?? 0) * LOAD_WIDTH * lw;
if (w < 0.5) {
e.setAttribute('visibility', 'hidden');
return;
}
e.removeAttribute('visibility');
const side = dir === 0 ? -1 : 1;
e.setAttribute('points', fmt(offsetPolyline(s.pts, (s.o * lineGap + side * (inner + w / 2)) * upp)));
e.style.strokeWidth = `${w.toFixed(1)}px`;
});
});
}
loadLayer.addEventListener('pointerover', (e) => {
const band = e.target.closest?.('[data-seg]');
if (band) onLoadHover?.(Number(band.dataset.seg));
});
loadLayer.addEventListener('pointerleave', () => onLoadHover?.(null));
loadLayer.addEventListener('click', (e) => {
const band = e.target.closest?.('[data-seg]');
if (!band) return;
e.stopPropagation();
onLoadClick?.(Number(band.dataset.seg));
});
const FLOW_MAX = 16;
const FLOW_GAP = 10;
let flows = null;
function placeFlows() {
for (const f of flows ?? []) {
const [ax, ay] = f.a;
const [bx, by] = f.b;
const dx = bx - ax;
const dy = by - ay;
const len = Math.hypot(dx, dy) || 1;
const cx = (ax + bx) / 2 - (dy / len) * len * 0.2;
const cy = (ay + by) / 2 + (dx / len) * len * 0.2;
const at = (t) => [(1 - t) ** 2 * ax + 2 * (1 - t) * t * cx + t * t * bx, (1 - t) ** 2 * ay + 2 * (1 - t) * t * cy + t * t * by];
const gap = Math.min(0.3, (FLOW_GAP * upp) / len);
const head = (f.w * 0.9 + 7) * upp;
const [ex, ey] = at(1 - gap);
const [px, py] = at(1 - gap - 0.02);
const tl = Math.hypot(ex - px, ey - py) || 1;
const ux = (ex - px) / tl;
const uy = (ey - py) / tl;
const bxh = ex - ux * head;
const byh = ey - uy * head;
const [sx, sy] = at(gap);
const d = `M${sx.toFixed(1)},${sy.toFixed(1)}Q${cx.toFixed(1)},${cy.toFixed(1)} ${bxh.toFixed(1)},${byh.toFixed(1)}`;
const hw = (f.w / 2 + 4) * upp;
const tri = `M${ex.toFixed(1)},${ey.toFixed(1)}L${(bxh - uy * hw).toFixed(1)},${(byh + ux * hw).toFixed(1)}L${(bxh + uy * hw).toFixed(1)},${(byh - ux * hw).toFixed(1)}Z`;
f.els[0].setAttribute('d', d);
f.els[1].setAttribute('d', d);
f.els[2].setAttribute('d', tri);
}
}
const pointsFor = (d, upp) =>
fmt(d.segs.flatMap((s, i) => {
const pts = offsetPolyline(s.pts, s.o * lineGap * upp);
return i === 0 ? pts : pts.slice(1);
}));
const lineEls = [];
for (const d of drawn) {
const { line } = d;
const points = pointsFor(d, 1);
const els = [];
if (line.type !== 'bus' && line.type !== 'ferry') {
for (const k of ['outer', 'inner']) {
const glow = el('polyline', { class: `line-glow glow-${k}`, points, stroke: line.color, 'data-line': line.code });
glowLayer.append(glow);
els.push(glow);
}
}
if (line.type !== 'bus' && line.type !== 'ferry') {
const edge = el('polyline', { class: `line line-edge edge-${line.type}`, points, 'data-line': line.code });
lineLayer.append(edge);
els.push(edge);
} else {
const casing = el('polyline', { class: `line casing casing-${line.type}`, points, 'data-line': line.code });
lineLayer.append(casing);
els.push(casing);
}
const pl = el('polyline', { class: `line type-${line.type}`, points, stroke: line.color, 'data-line': line.code });
if (line.type === 'ferry' || textOn(line.color) === '#fff') {
pl.classList.add('deep-color');
pl.style.setProperty('--line-color', line.color);
}
lineLayer.append(pl);
els.push(pl);
if (SPLIT_TYPES.has(line.type)) {
const mid = el('polyline', { class: `line line-mid mid-${line.type}`, points, 'data-line': line.code });
lineLayer.append(mid);
els.push(mid);
}
const hit = el('polyline', { class: 'line-hit', points, 'data-line': line.code });
hit.addEventListener('click', (e) => {
e.stopPropagation();
onLineClick?.(line.code, e);
});
hitLayer.append(hit);
els.push(hit);
lineEls.push({ d, els });
}
const sideBySide = new Map();
for (const d of drawn) {
if (d.line.type === 'ferry') continue;
segmentsOf(d.line).forEach(([a, b], i) => {
const users = usersOf.get(segKey(a, b));
if (users.length < 2 || users[0] !== d.line.code) return;
for (const [id, end] of [[a, 0], [b, 1]]) {
if (!sideBySide.has(id)) sideBySide.set(id, { n: 0, ends: [], axis: [1, 0] });
const p = sideBySide.get(id);
p.n = Math.max(p.n, users.length);
p.ends.push([d, i, end]);
}
});
}
const PILL_REACH = 5;
function pillAxis(p) {
let ux = 0;
let uy = 0;
for (const [d, i, end] of p.ends) {
const pts = end ? [...d.segs[i].pts].reverse() : d.segs[i].pts;
const [x0, y0] = pts[0];
let [x1, y1] = pts[pts.length - 1];
for (const [x, y] of pts) {
if (Math.hypot(x - x0, y - y0) >= PILL_REACH) {
[x1, y1] = [x, y];
break;
}
}
const len = Math.hypot(x1 - x0, y1 - y0) || 1;
const sign = end ? -1 : 1;
ux += (sign * (x1 - x0)) / len;
uy += (sign * (y1 - y0)) / len;
}
const len = Math.hypot(ux, uy);
return len ? [ux / len, uy / len] : [1, 0];
}
function sizeDot(d) {
const [ux, uy] = d.pill?.axis ?? [0, 0];
const half = d.pill ? ((d.pill.n - 1) / 2) * lineGap : 0;
d.hx = Math.abs(uy) * half + d.r;
d.hy = Math.abs(ux) * half + d.r;
return half;
}
function placeDot(d) {
const { s } = d;
const half = sizeDot(d);
if (!d.pill) {
d.dot.setAttribute('r', d.r * upp);
return;
}
const [ux, uy] = d.pill.axis;
const hw = (half + d.r) * upp;
const hh = d.r * upp;
const angle = (Math.atan2(ux, -uy) * 180) / Math.PI;
for (const [k, v] of Object.entries({ x: s.x - hw, y: s.y - hh, width: 2 * hw, height: 2 * hh, rx: hh, transform: `rotate(${angle.toFixed(2)} ${s.x} ${s.y})` })) d.dot.setAttribute(k, v);
}
const ends = new Set(lines.filter((l) => !l.loop && l.type !== 'ferry').flatMap((l) => [l.stationIds[0], l.stationIds.at(-1)]));
const ferryCodes = new Set(lines.filter((l) => l.type === 'ferry').map((l) => l.code));
for (const s of stations.values()) s.pier = s.lines.every((code) => ferryCodes.has(code));
const ordered = [...stations.values()].sort((a, b) => Number(a.isTransfer) - Number(b.isTransfer));
const dots = [];
const groups = new Map();
let selectedId = null;
for (const s of ordered) {
const terminal = !s.isTransfer && ends.has(s.id);
const g = el('g', { class: `station${terminal ? ' terminal' : ''}${s.isTransfer ? ' transfer' : ''}${HUB_RANK.has(s.id) ? ' hub' : ''}${s.pier ? ' pier' : ''}`, 'data-id': s.id, 'data-lines': s.lines.join(' ') });
const hit = el('circle', { class: 'hit', cx: s.x, cy: s.y });
const pill = sideBySide.get(s.id) ?? null;
const dot = pill ? el('rect', { class: 'dot pill' }) : el('circle', { class: 'dot', cx: s.x, cy: s.y });
if (!s.isTransfer) dot.setAttribute('stroke', colorOf.get(s.lines[0]));
g.append(hit, dot);
stationLayer.append(g);
const r = radiusFor(s, 5);
if (pill) pill.axis = pillAxis(pill);
const priority = s.pier ? 0 : s.lines.length * 10 + s.transfers.size + (s.isTransfer ? 5 : 0);
dots.push({ s, g, hit, dot, pill, terminal, r, hx: r, hy: r, label: null, name: null, priority, count: 0, level: 0 });
g.addEventListener('pointerenter', () => {
g.classList.add('hover');
onHover?.(s, dot);
});
g.addEventListener('pointerleave', () => {
g.classList.remove('hover');
onHover?.(null);
});
g.addEventListener('click', (e) => {
e.stopPropagation();
onClick?.(s);
});
groups.set(s.id, g);
}
const dotById = new Map(dots.map((d) => [d.s.id, d]));
const markless = () => ['reach-mode', 'access-mode', 'history-preview', 'intro'].some((c) => svg.classList.contains(c)) || Boolean(svg.closest('.journey-play'));
const BADGE_FONT = 11;
const BADGE_H = 18;
const BADGE_REACH = 10;
const BADGE_REACH_PX = 20;
const BADGE_STEP_PX = 34;
const BADGE_ONCE_PX = 130;
const BADGE_GAP_PX = 6;
const boxGap = (a, b) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
const TYPE_ORDER = { metro: 0, marmaray: 0, bus: 1, tram: 2, funicular: 3, cablecar: 4 };
const badgeLayer = el('g', { class: 'line-badges' });
nameLayer.before(badgeLayer);
const badges = [];
{
const codes = new Set(lines.map((l) => l.code));
const seen = new Set();
for (const d of [...drawn].sort((a, b) => (TYPE_ORDER[a.line.type] ?? 5) - (TYPE_ORDER[b.line.type] ?? 5))) {
const { line } = d;
const label = lineLabel(line.code);
if (line.type === 'ferry' || !d.segs.length || seen.has(label) || (label !== line.code && codes.has(label))) continue;
seen.add(label);
const w = Math.round(textWidth(label, BADGE_FONT) + 12);
const ids = line.stationIds;
for (const [id, end] of line.loop ? [[ids[0], 0]] : [[ids[0], 0], [ids.at(-1), 1]]) {
const g = el('g', { class: 'line-badge', 'data-line': line.code });
g.append(el('rect', { x: -w / 2, y: -BADGE_H / 2, width: w, height: BADGE_H, rx: BADGE_H / 2, fill: line.color }));
const text = el('text', { y: BADGE_FONT * 0.36, 'text-anchor': 'middle', 'font-size': BADGE_FONT, fill: textOn(line.color) });
text.textContent = label;
g.append(text);
badgeLayer.append(g);
badges.push({ line, d, end, id, w, g });
}
}
}
function badgeWay(b) {
const { segs } = b.d;
const pts = b.end ? [...segs[segs.length - 1].pts].reverse() : segs[0].pts;
const [x0, y0] = pts[0];
let [x1, y1] = pts[pts.length - 1];
const reach = Math.max(BADGE_REACH, BADGE_REACH_PX * upp);
for (const [x, y] of pts) {
if (Math.hypot(x - x0, y - y0) >= reach) {
[x1, y1] = [x, y];
break;
}
}
const len = Math.hypot(x1 - x0, y1 - y0);
return len ? [(x0 - x1) / len, (y0 - y1) / len] : [1, 0];
}
const BADGE_TURNS = [[0, 0], [40, 1], [-40, 1], [80, 2], [-80, 2]];
const BADGE_MAX_COST = 8;
const MAIN_TYPES = new Set(['metro', 'marmaray', 'bus']);
function placeBadges(dotBoxes, names, lineCost) {
const out = [];
const taken = boxGrid();
const atStation = new Map();
const all = zoom >= ZOOM.transferNames || focusCode;
for (const b of badges) {
const st = dotById.get(b.id);
if (!st || hiddenLines.has(b.line.code) || (focusCode && focusCode !== b.line.code) || !(all || MAIN_TYPES.has(b.line.type))) {
b.g.style.display = 'none';
continue;
}
const sx = st.s.x / upp;
const sy = st.s.y / upp;
const rad = Math.max(st.hx, st.hy) + 2;
const stBox = { x0: sx - st.hx, x1: sx + st.hx, y0: sy - st.hy, y1: sy + st.hy };
const near = atStation.get(b.id) ?? [];
const other = b.end === 1 && !focusCode ? badges.find((o) => o.line === b.line && o.end === 0) : null;
const st0 = other && other.g.style.display !== 'none' ? dotById.get(other.id) : null;
if (st0 && Math.hypot(st0.s.x - st.s.x, st0.s.y - st.s.y) / upp < BADGE_ONCE_PX) {
b.g.style.display = 'none';
continue;
}
const [ox, oy] = badgeWay(b);
const [bw, bh, step] = [b.w, BADGE_H, BADGE_STEP_PX].map((n) => n * textScale);
let best = null;
for (const [deg, pen] of BADGE_TURNS) {
const a = (deg * Math.PI) / 180;
const ux = ox * Math.cos(a) - oy * Math.sin(a);
const uy = ox * Math.sin(a) + oy * Math.cos(a);
const e = (Math.abs(ux) * bw) / 2 + (Math.abs(uy) * bh) / 2;
const f = (Math.abs(uy) * bw) / 2 + (Math.abs(ux) * bh) / 2;
const along = 2 * e + 3;
const across = 2 * f + 3;
const steps = [[0, 0]];
if (zoom >= ZOOM.transferNames) {
if (along <= step) steps.push([along, 0]);
if (across <= step) steps.push([0, across], [0, -across]);
}
for (const [out, side] of steps) {
const dist = rad + e + out;
const cx = sx + ux * dist - uy * side;
const cy = sy + uy * dist + ux * side;
const box = { x0: cx - bw / 2, x1: cx + bw / 2, y0: cy - bh / 2, y1: cy + bh / 2 };
if (dotBoxes.hit(box) || names.hit(box) || taken.hit(box)) continue;
if (boxGap(box, stBox) > BADGE_GAP_PX && !near.some((o) => boxGap(box, o) <= BADGE_GAP_PX)) continue;
const cost = pen + (out || side ? 1.5 : 0) + lineCost(box);
if (!best || cost < best.cost) best = { cx, cy, box, cost };
}
if (best && best.cost === 0) break;
}
if (!best || best.cost > BADGE_MAX_COST) {
b.g.style.display = 'none';
continue;
}
const { box } = best;
taken.add({ x0: box.x0 - 2, x1: box.x1 + 2, y0: box.y0 - 2, y1: box.y1 + 2 });
atStation.set(b.id, [...near, box]);
out.push(box);
b.g.style.display = '';
b.g.setAttribute('transform', `translate(${(best.cx * upp).toFixed(1)} ${(best.cy * upp).toFixed(1)}) scale(${upp * textScale})`);
}
return out;
}
let upp = 1;
let zoom = 1;
let seen = true;
let scaled = 0;
let counted = 0;
let placedUpp = 1;
let hiddenLines = new Set();
let focusCode = null;
const stationHidden = (s) => s.lines.every((code) => hiddenLines.has(code));
const pulse = el('g', { class: 'pulses' });
const rings = [el('circle', { class: 'pulse' }), el('circle', { class: 'pulse late' })];
pulse.append(...rings);
const placePulse = () => {
const d = selectedId && dots.find((x) => x.s.id === selectedId);
if (!d) {
pulse.remove();
return;
}
for (const c of rings) {
c.setAttribute('cx', d.s.x);
c.setAttribute('cy', d.s.y);
c.setAttribute('r', (Math.max(d.hx, d.hy) + 3) * upp);
}
if (!pulse.isConnected) stationLayer.prepend(pulse);
};
let around = null;
function countSpot(d) {
d.countAt = { dx: d.hx + 3, dy: -d.hy - 3, anchor: 'start' };
if (!around) return;
const sx = d.s.x / around.upp;
const sy = d.s.y / around.upp;
const w = textWidth(d.label.textContent, LABEL_FONT * textScale, upp) + 2;
const h = LABEL_FONT * textScale * 0.8;
const [gx, gy] = [d.hx + 3, d.hy + 3];
let best = null;
const spots = [
['start', gx, -gy], ['end', -gx, -gy], ['start', gx, gy + h], ['end', -gx, gy + h],
['middle', 0, -gy - 1], ['middle', 0, gy + h + 1], ['start', gx + 1, h / 2], ['end', -gx - 1, h / 2],
];
spots.forEach(([anchor, dx, dy], i) => {
const x0 = sx + dx - (anchor === 'start' ? 0 : anchor === 'end' ? w : w / 2);
const b = { x0: x0 - 1, x1: x0 + w + 1, y0: sy + dy - h - 1, y1: sy + dy + 1 };
const over = around.names.hit(b) || around.counts.hit(b) || around.dots.hit(b);
const cost = i * 0.5 + around.lineCost(b) + (over ? 1000 : 0);
if (!best || cost < best.cost) best = { dx, dy, anchor, b, cost, over };
});
d.countAt = best;
if (!best.over) around.counts.add(best.b);
}
function placeCount(d) {
if (!d.countAt) countSpot(d);
d.label.setAttribute('x', d.s.x + d.countAt.dx * upp);
d.label.setAttribute('y', d.s.y + d.countAt.dy * upp);
d.label.setAttribute('text-anchor', d.countAt.anchor);
d.label.setAttribute('font-size', LABEL_FONT * textScale * upp);
}
const countShows = (d) =>
(d.count > 0 || (zoom >= 24 && d.departure)) &&
!stationHidden(d.s) &&
((d.level >= 1 && zoom >= ZOOM.crowdedCounts) || (d.level >= BUSY_LEVEL && zoom >= LABEL_ZOOM) || zoom >= ZOOM.allCounts);
function updateCount(d) {
if (!seen) return;
if (!countShows(d)) {
if (d.label) d.label.style.display = 'none';
return;
}
if (!d.label) {
d.label = haloText({ class: 'crowd-label' });
labelLayer.append(d.label.node);
}
const text = zoom >= 24 && d.departure
? tr('{n} waiting', { n: d.count }) + ' · ' + d.departure : String(d.count);
if (d.label.textContent !== text) {
if (d.label.textContent?.length !== text.length) d.countAt = null;
d.label.textContent = text;
}
if (!d.countAt) placeCount(d);
d.label.style.display = d.countAt.over && d.level < 1 ? 'none' : '';
d.label.classList.toggle('crowded', d.level >= 1);
d.label.classList.toggle('busy', d.level >= BUSY_LEVEL && d.level < 1);
}
let laidOutAt = null;
let trackPts = null;
const TRACK_STEP = 4;
function trackPoints() {
if (trackPts) return trackPts;
const out = [];
for (const d of drawn) {
for (const seg of d.segs) {
for (let i = 1; i < seg.pts.length; i++) {
const [x0, y0] = seg.pts[i - 1];
const [x1, y1] = seg.pts[i];
const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / TRACK_STEP));
for (let k = 0; k < n; k++) out.push(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n);
}
}
}
trackPts = Float32Array.from(out);
return trackPts;
}
const baseName = (name) => name.toLocaleLowerCase('tr').replace(/\s+(iskelesi|i̇skelesi)$/u, '').trim();
const SAME_NAME_PX = 70;
const MERGE_GAP = 2;
const showDot = (d) =>
zoom >= ZOOM.regularStations || d.s.isTransfer || d.terminal || HUB_RANK.has(d.s.id) || d.s.id === selectedId || (focusCode && d.s.lines.includes(focusCode));
function mergeDots() {
const merge = zoom < ZOOM.allNames;
const rank = (d) => (d.s.id === selectedId ? 2000 : 0) + (focusCode && d.s.lines.includes(focusCode) ? 1000 : 0) + d.priority;
const byImportance = [...dots].sort((a, b) => rank(b) - rank(a));
const CELL = 24;
const grid = new Map();
for (const d of byImportance) {
const drawn = !stationHidden(d.s) && showDot(d);
const sx = d.s.x / upp;
const sy = d.s.y / upp;
const cx = Math.floor(sx / CELL);
const cy = Math.floor(sy / CELL);
let hide = false;
if (merge && drawn && rank(d) < 1000) {
for (let i = cx - 1; i <= cx + 1 && !hide; i++) {
for (let j = cy - 1; j <= cy + 1 && !hide; j++) {
for (const k of grid.get(i * 1e6 + j) ?? []) {
if (Math.hypot(k.sx - sx, k.sy - sy) < k.r + Math.max(d.hx, d.hy) + MERGE_GAP) {
hide = true;
break;
}
}
}
}
}
d.merged = hide;
d.g.classList.toggle('merged', hide);
if (!drawn || hide) continue;
const key = cx * 1e6 + cy;
if (!grid.has(key)) grid.set(key, []);
grid.get(key).push({ sx, sy, r: Math.max(d.hx, d.hy) });
}
const mergedIds = new Set(dots.filter((d) => d.merged).map((d) => d.s.id));
for (const { a, b, links } of walkEls) {
const out = mergedIds.has(a.id) || mergedIds.has(b.id) || stationHidden(a) || stationHidden(b);
for (const link of links) link.classList.toggle('merged', out);
}
}
function boxGrid(GRID = 40) {
const cells = new Map();
const each = (b, fn) => {
for (let i = Math.floor(b.x0 / GRID); i <= Math.floor(b.x1 / GRID); i++) {
for (let j = Math.floor(b.y0 / GRID); j <= Math.floor(b.y1 / GRID); j++) if (fn(i * 1e6 + j)) return true;
}
return false;
};
return {
add(b) {
each(b, (k) => {
const c = cells.get(k);
if (c) c.push(b);
else cells.set(k, [b]);
});
},
hit: (r) => each(r, (k) => cells.get(k)?.some((p) => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0)),
};
}
function layoutNames() {
mergeDots();
if (!seen) return;
const showAll = zoom >= ZOOM.allNames;
const showTransfers = zoom >= ZOOM.transferNames;
const placed = boxGrid();
const dotBoxes = boxGrid();
const shown = focusCode
? (d) => d.s.lines.includes(focusCode)
: (d) => showAll || (showTransfers ? d.s.isTransfer && !d.s.pier : HUB_RANK.has(d.s.id));
const first = (d) => (d.s.id === selectedId ? 1 : 0);
const order = (d) => (!showTransfers && HUB_RANK.has(d.s.id) ? 1000 - HUB_RANK.get(d.s.id) : d.priority);
const candidates = dots
.filter((d) => !stationHidden(d.s) && !d.merged && (shown(d) || d.s.id === selectedId))
.sort((a, b) => first(b) - first(a) || order(b) - order(a));
const CELL = 5;
const cells = new Set();
const pts = trackPoints();
for (let i = 0; i < pts.length; i += 2) cells.add(Math.floor(pts[i] / upp / CELL) * 1e6 + Math.floor(pts[i + 1] / upp / CELL));
const lineCost = (b) => {
let n = 0;
for (let cx = Math.floor(b.x0 / CELL); cx <= Math.floor(b.x1 / CELL); cx++) {
for (let cy = Math.floor(b.y0 / CELL); cy <= Math.floor(b.y1 / CELL); cy++) if (cells.has(cx * 1e6 + cy)) n++;
}
return n;
};
const drawnDot = (d) => !stationHidden(d.s) && !d.merged && showDot(d);
for (const d of dots) {
if (!drawnDot(d)) continue;
const sx = d.s.x / upp;
const sy = d.s.y / upp;
dotBoxes.add({ x0: sx - d.hx, x1: sx + d.hx, y0: sy - d.hy, y1: sy + d.hy });
}
const bars = boxGrid();
const onDiagram = svg.classList.contains('schematic');
for (const { a, b, links } of walkEls) {
if (links[0].classList.contains('merged') || !links[0].classList.contains('complex') || (onDiagram && links[0].classList.contains('to-pier'))) continue;
const [ax, ay, bx, by] = [a.x / upp, a.y / upp, b.x / upp, b.y / upp];
const r = onDiagram ? Math.min(7.5, lw * 0.55 + 2.5) : 2;
const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 6));
for (let k = 0; k <= n; k++) {
const [x, y] = [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
bars.add({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
}
}
const pad = focusCode || zoom >= PLAIN_ZOOM ? 2 : showAll ? 6 : 14;
const named = new Map();
const where = new Map();
for (const d of candidates) {
const sx = d.s.x / upp;
const sy = d.s.y / upp;
const key = baseName(d.s.name);
if ((named.get(key) ?? []).some(([x, y]) => Math.hypot(x - sx, y - sy) < SAME_NAME_PX)) continue;
const f = nameFont(d.s);
const w = textWidth(d.s.name, f, upp) + 4;
const h = f * 1.25;
const gx = d.hx + 3;
const gy = d.hy + 3;
const options = [
{ pen: 0, anchor: 'start', dx: gx + 1, dy: f * 0.36, box: { x0: sx + gx, x1: sx + gx + w, y0: sy - f * 0.7, y1: sy + f * 0.6 } },
{ pen: 1, anchor: 'end', dx: -gx - 1, dy: f * 0.36, box: { x0: sx - gx - w, x1: sx - gx, y0: sy - f * 0.7, y1: sy + f * 0.6 } },
{ pen: 2, anchor: 'middle', dx: 0, dy: -gy - f * 0.3, box: { x0: sx - w / 2, x1: sx + w / 2, y0: sy - gy - h, y1: sy - gy } },
{ pen: 2.5, anchor: 'middle', dx: 0, dy: gy + f * 0.95, box: { x0: sx - w / 2, x1: sx + w / 2, y0: sy + gy, y1: sy + gy + h } },
];
const selected = d.s.id === selectedId || (!showTransfers && HUB_RANK.has(d.s.id));
let best = null;
for (const o of options) {
const b = o.box;
const overDot = dotBoxes.hit(b);
if ((overDot && !selected) || placed.hit({ x0: b.x0 - pad, x1: b.x1 + pad, y0: b.y0 - pad / 2, y1: b.y1 + pad / 2 })) continue;
const cost = o.pen + 2 * lineCost(b) + (bars.hit(b) ? 200 : 0) + (overDot ? 1000 : 0);
if (!best || cost < best.cost) best = { ...o, cost, upp };
if (cost === 0) break;
}
if (!best) continue;
placed.add(best.box);
where.set(d, best);
if (!named.has(key)) named.set(key, []);
named.get(key).push([sx, sy]);
}
for (const b of placeBadges(dotBoxes, placed, (box) => lineCost(box) + (bars.hit(box) ? 20 : 0))) dotBoxes.add(b);
around = { upp, names: placed, dots: dotBoxes, counts: boxGrid(), lineCost };
for (const d of dots) {
d.countAt = null;
if (!d.label || d.label.style.display === 'none') continue;
placeCount(d);
if (d.countAt.over && d.level < 1) d.label.style.display = 'none';
else if (d.countAt.b) dotBoxes.add(d.countAt.b);
}
if (zoom < ZOOM.districtsUntil) placeDistricts(placed, dotBoxes, lineCost);
if (zoom >= LANDMARK_NAMES) {
for (const m of landmarkMarks) {
const sx = m.x / upp;
const sy = m.y / upp;
const half = (textWidth(m.name, 10 * textScale) + 4) / 2;
const b = { x0: sx - half, x1: sx + half, y0: sy + 1, y1: sy + 11 + 3 * textScale };
m.label.style.display = placed.hit(b) || dotBoxes.hit(b) ? 'none' : '';
}
}
for (const d of dots) d.nameAt = where.get(d) ?? null;
drawNames();
laidOutAt = zoom;
}
function drawNames() {
const { x, y, width, height } = svg.viewBox.baseVal;
const [mx, my] = [width * BLANK, height * BLANK];
for (const d of dots) {
const at = d.nameAt;
const [cx, cy] = [d.s.x / at?.upp, d.s.y / at?.upp];
const near =
at &&
d.s.x + (at.box.x1 - cx) * upp > x - mx &&
d.s.x + (at.box.x0 - cx) * upp < x + width + mx &&
d.s.y + (at.box.y1 - cy) * upp > y - my &&
d.s.y + (at.box.y0 - cy) * upp < y + height + my;
if (!near) {
if (d.name && d.nameDrawn) d.name.style.display = 'none';
d.nameDrawn = null;
continue;
}
if (d.nameDrawn?.at === at && d.nameDrawn.upp === upp) continue;
if (!d.name) {
d.name = haloText({ class: 'station-name' });
d.name.textContent = d.s.name;
nameLayer.append(d.name.node);
}
d.name.setAttribute('x', d.s.x + at.dx * upp);
d.name.setAttribute('y', d.s.y + at.dy * upp);
d.name.setAttribute('text-anchor', at.anchor);
d.name.classList.toggle('major', d.s.isTransfer || d.s.id === selectedId);
d.name.setAttribute('font-size', nameFont(d.s) * upp);
if (!d.nameDrawn) d.name.style.display = '';
d.nameDrawn = { at, upp };
}
}
const DISTRICT_FAR = 70;
const DISTRICT_FAR_M = 2500;
const DISTRICT_SHIFT = [];
for (let dx = -70; dx <= 70; dx += 7) for (let dy = -70; dy <= 70; dy += 7) if (Math.hypot(dx, dy) <= DISTRICT_FAR) DISTRICT_SHIFT.push([dx, dy]);
DISTRICT_SHIFT.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
function placeDistricts(placed, dotBoxes, lineCost) {
const taken = boxGrid();
const far = DISTRICT_FAR_M / 11.1 / upp;
for (const p of districtNames) {
const sx = p.x / upp;
const sy = p.y / upp;
const w = p.name.length * (p.size * 0.66 + p.spacing);
let best = null;
for (const [dx, dy] of DISTRICT_SHIFT) {
if (Math.hypot(dx, dy) > far) break;
const x = sx + dx;
const y = sy + dy;
const b = { x0: x - w / 2, x1: x + w / 2, y0: y - p.size * 0.9, y1: y + p.size * 0.25 };
if (placed.hit(b) || dotBoxes.hit(b) || taken.hit(b)) continue;
if (lineCost({ x0: b.x0 - 2, x1: b.x1 + 2, y0: b.y0 - 2, y1: b.y1 + 2 })) continue;
best = { dx, dy, b };
break;
}
p.t.classList.toggle('off', !best);
if (!best) continue;
taken.add({ x0: best.b.x0 - 12, x1: best.b.x1 + 12, y0: best.b.y0 - 6, y1: best.b.y1 + 6 });
p.t.setAttribute('x', p.x + best.dx * upp);
p.t.setAttribute('y', p.y + best.dy * upp);
}
}
function heatFor(d) {
let spot = heatSpots.get(d.s.id);
const show = heatOn && d.count >= 75 && !stationHidden(d.s);
if (!show) {
if (spot) spot.c.style.display = 'none';
return;
}
if (!spot) {
spot = { c: el('circle', { class: 'heat-spot', cx: d.s.x, cy: d.s.y }), px: 0 };
heatLayer.append(spot.c);
heatSpots.set(d.s.id, spot);
}
spot.px = Math.min(70, 10 + Math.sqrt(d.count) * 1.8);
spot.c.setAttribute('r', spot.px * upp);
spot.c.setAttribute('fill', `url(#${d.level >= 1 ? 'heat-high' : d.level >= 0.5 ? 'heat-mid' : 'heat-low'})`);
spot.c.style.display = '';
}
function routeMarkers() {
for (const c of routeLayer.querySelectorAll('.route-marker')) c.setAttribute('r', 8 * upp);
for (const g of parkLayer.querySelectorAll('.route-park')) g.setAttribute('transform', `translate(${g.dataset.x} ${g.dataset.y}) scale(${upp})`);
routeLayer.classList.toggle('stops-far', upp > 1);
for (const c of routeLayer.querySelectorAll('.route-busstop')) c.setAttribute('r', (c.classList.contains('mine') ? 5 : 3) * upp);
for (const c of routeEndLayer.querySelectorAll('.route-marker')) c.setAttribute('r', 8 * upp);
for (const c of reachLayer.querySelectorAll('.route-marker')) c.setAttribute('r', 8 * upp);
for (const c of reachLayer.querySelectorAll('.reach-dot')) c.setAttribute('r', 4.5 * upp);
}
let reachSig = null;
let lastRoute = null;
let routeStarts = null;
let lastLeg = null;
let lastRouteMarks = true;
let lastEnds = null;
let roadCache = new WeakMap();
const pointPos = (p) => {
const s = p.near && stations.get(p.near);
return s ? [s.x + p.dx, s.y + p.dy] : [p.x, p.y];
};
let lastReach = null;
let lastAccess = null;
let homes = null;
let reachGround = null;
let version = 0;
function applyFocus() {
svg.classList.toggle('focus-mode', Boolean(focusCode));
for (const { d, els } of lineEls) for (const e of els) e.classList.toggle('focused', d.line.code === focusCode);
for (const d of dots) d.g.classList.toggle('on-focus', Boolean(focusCode) && d.s.lines.includes(focusCode));
layoutNames();
}
const api = {
lineElements: (code) => lineEls.filter(({ d }) => d.line.code === code).flatMap(({ els }) => els),
showRings(center, rings) {
ringLayer.replaceChildren();
ringLabels = [];
if (!center) return;
for (const { r, label } of rings) {
ringLayer.append(el('circle', { class: 'time-ring', cx: center.x, cy: center.y, r }));
const t = haloText({ class: 'time-ring-label', x: center.x, y: center.y - r, 'text-anchor': 'middle' });
t.textContent = label;
ringLayer.append(t.node);
ringLabels.push({ t, x: center.x, y: center.y - r });
}
placeRingLabels();
},
setDiagramSea(sea) {
diagramSea.setAttribute('d', (sea?.rings ?? []).map((r) => `M${r.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`).join(''));
if (diagramNames.childNodes.length) return;
for (const { name, x, y, angle } of sea?.names ?? []) {
const text = el('text', { class: 'water-label', x, y, 'text-anchor': 'middle', 'font-size': WATER_FONT * textScale * upp, 'letter-spacing': 2.2 * upp });
text.textContent = name;
if (angle) text.setAttribute('transform', `rotate(${angle} ${x} ${y})`);
diagramNames.append(text);
placeTexts.push({ t: text, x, y, px: WATER_FONT, size: WATER_FONT * textScale, spacing: 2.2, angle });
}
},
setGeometry(schematic) {
version++;
svg.classList.toggle('schematic', schematic);
const aboveWalks = schematic ? stationLayer : lineLayer;
if (walkLayer.nextSibling !== aboveWalks) aboveWalks.before(walkLayer);
roadCache = new WeakMap();
for (const d of drawn) d.segs = segsOf(d.line);
layoutPairs();
placeLoad();
trackPts = null;
for (const { d, els } of lineEls) {
const pts = pointsFor(d, upp);
for (const e of els) e.setAttribute('points', pts);
}
for (const d of dots) {
for (const c of d.pill ? [d.hit] : [d.hit, d.dot]) {
c.setAttribute('cx', d.s.x);
c.setAttribute('cy', d.s.y);
}
if (d.pill) {
d.pill.axis = pillAxis(d.pill);
placeDot(d);
}
if (d.label) placeCount(d);
const spot = heatSpots.get(d.s.id);
if (spot) {
spot.c.setAttribute('cx', d.s.x);
spot.c.setAttribute('cy', d.s.y);
}
}
placeWalks();
placePulse();
layoutNames();
if (lastRoute) api.showRoute(lastRoute, { ends: lastRouteMarks });
if (lastEnds) api.showRouteEnds(lastEnds);
if (lastReach) {
reachSig = null;
api.showReach(...lastReach);
}
if (lastAccess) api.showAccess(...lastAccess);
},
showDraft(lines, { cur = 0, next = null, ghost = null } = {}) {
draftLayer.replaceChildren();
draftStops = [];
svg.classList.toggle('draft-mode', lines.some((l) => l.stops.length > 0));
const draw = ({ color, stops }, on) => {
const g = el('g', { class: on ? 'draft-on' : 'draft-off' });
if (stops.length > 1) g.append(el('polyline', { class: 'draft-line', points: fmt(stops.map((s) => [s.x, s.y])), stroke: color }));
if (on && next && stops.length) g.append(el('line', { class: 'draft-next', x1: stops.at(-1).x, y1: stops.at(-1).y, x2: next.x, y2: next.y, stroke: color }));
stops.forEach((s, i) => {
const end = i === 0 || i === stops.length - 1;
const c = el('circle', { class: `draft-stop${s.existing ? ' existing' : ''}`, cx: s.x, cy: s.y, stroke: color, ...(s.existing ? {} : { fill: color }) });
g.append(c);
draftStops.push({ c, r: s.held ? 9 : end ? 7 : 5.5 });
});
if (on && ghost) {
const c = el('circle', { class: 'draft-stop draft-ghost', cx: ghost.x, cy: ghost.y, stroke: color });
g.append(c);
draftStops.push({ c, r: 6 });
}
draftLayer.append(g);
};
lines.forEach((l, i) => i !== cur && draw(l, false));
if (lines[cur]) draw(lines[cur], true);
sizeDraft();
},
legRoad(leg, plan) {
if (!project || !leg || svg.classList.contains('schematic') || svg.classList.contains('morphing')) return null;
if (roadCache.has(leg)) return roadCache.get(leg);
let road = null;
if (leg.kind === 'bus') road = leg.link ? (linkRoad?.(leg) ?? null) : busRoad(busNet(), leg.pattern, leg.i, leg.j, project);
else if (leg.kind === 'car') road = leg.path?.map(([lat, lng]) => project(lng, lat)) ?? null;
else if (plan) road = legStreetPath(leg, plan, stations)?.map(([lat, lng]) => project(lng, lat)) ?? null;
roadCache.set(leg, road);
return road;
},
clearRoads() {
roadCache = new WeakMap();
if (lastRoute) api.showRoute(lastRoute, { ends: lastRouteMarks });
},
showCarWay(path) {
carLayer.replaceChildren();
if (!path?.length) return;
const points = fmt(path.map(([lat, lng]) => project(lng, lat)));
carLayer.append(el('polyline', { class: 'car-casing', points }), el('polyline', { class: 'car-line', points }));
},
routeIsBus: () => (Array.isArray(lastRoute) ? lastRoute : [lastRoute]).some((p) => p?.busLine),
routeStarts: () => routeStarts,
routeBox: () => boxOf([...routeLayer.querySelectorAll('polyline')].flatMap((way) => [...way.points])),
legBox(leg) {
const points = (n) => [...(routeLayer.querySelector(`[data-leg="${n}"]`)?.points ?? [])];
return boxOf(points(leg).length ? points(leg) : points(leg - 1).slice(-1));
},
showLeg(leg) {
lastLeg = leg;
for (const way of routeLayer.querySelectorAll('[data-leg]')) way.classList.toggle('leg-on', way.dataset.leg === String(leg));
routeLayer.classList.toggle('one-leg', routeLayer.querySelector('.leg-on') !== null);
},
legShown: () => lastLeg,
showRoute(planOrPlans, { ends: marks = true } = {}) {
lastRoute = planOrPlans;
lastRouteMarks = marks;
routeLayer.replaceChildren();
parkLayer.replaceChildren();
const plans = (Array.isArray(planOrPlans) ? planOrPlans : [planOrPlans]).filter((p) => p?.legs?.length);
svg.classList.toggle('route-mode', plans.length > 0);
routeStarts = plans.length ? new Set(plans.flatMap((p) => p.legs.filter((l) => l.kind === 'ride').map((l) => l.stops[0]))) : null;
for (const d of dots) d.g.classList.remove('on-route');
if (!plans.length) {
carLayer.replaceChildren();
api.showLeg(null);
return;
}
let plan = null;
const pos = (id) => (plan?.points?.[id] ? pointPos(plan.points[id]) : [stations.get(id).x, stations.get(id).y]);
const onRoute = new Set();
const parkMarks = [];
for (const [leg, p, n] of plans.flatMap((p) => p.legs.map((leg, n) => [leg, p, n]))) {
plan = p;
if (onOwn(leg)) {
const points = fmt(api.legRoad(leg, plan) ?? [pos(leg.from), pos(leg.to)]);
if (leg.kind === 'car') {
routeLayer.append(el('polyline', { 'data-leg': n, class: 'route-casing', points }));
const [x, y] = pos(leg.to);
parkMarks.push([x, y]);
}
routeLayer.append(el('polyline', { 'data-leg': n, class: `route-${leg.kind}`, points }));
onRoute.add(leg.from).add(leg.to);
continue;
}
if (leg.kind === 'bus') {
const road = api.legRoad(leg, plan);
if (leg.faint) {
if (road) routeLayer.append(el('polyline', { 'data-leg': n, class: 'route-bus route-busline faint', points: fmt(road) }));
continue;
}
const points = fmt(road ?? (leg.via?.length > 1 ? leg.via : leg.link ? leg.stops : [leg.from, leg.to]).map(pos));
const line = plan.busLine ? ' route-busline' : '';
routeLayer.append(el('polyline', { 'data-leg': n, class: `route-casing${line}`, points }));
routeLayer.append(el('polyline', { 'data-leg': n, class: `route-bus${line}`, points }));
if (road) {
leg.stops.forEach((id, k) => {
const [x, y] = pos(id);
const mine = !plan.busLine && (k === 0 || k === leg.stops.length - 1);
routeLayer.append(el('circle', { class: `route-busstop${mine ? ' mine' : ''}`, cx: x, cy: y }));
});
}
for (const id of leg.via ?? [leg.from, leg.to]) onRoute.add(id);
continue;
}
const m = pairPts.get(leg.line.code);
const pts = leg.stops.slice(1).flatMap((b, k) => {
const seg = m.get(`${leg.stops[k]}>${b}`) ?? [pos(leg.stops[k]), pos(b)];
return k === 0 ? seg : seg.slice(1);
});
const points = fmt(pts);
routeLayer.append(el('polyline', { 'data-leg': n, class: 'route-casing', points }));
routeLayer.append(el('polyline', { 'data-leg': n, class: 'route-ride', points, stroke: leg.line.color }));
leg.stops.forEach((id) => onRoute.add(id));
}
for (const d of dots) d.g.classList.toggle('on-route', onRoute.has(d.s.id));
const ends = new Map(marks ? plans.map((p) => [p.legs[0].from, 'route-start']) : []);
if (marks) for (const p of plans) ends.set(p.legs.at(-1).to, 'route-end');
for (const id of ends.keys()) if (!stations.has(id)) ends.delete(id);
for (const [id, cls] of ends) {
const [x, y] = pos(id);
const c = el('circle', { class: `route-marker ${cls}`, cx: x, cy: y });
routeLayer.append(c);
}
for (const [x, y] of parkMarks) {
const g = el('g', { class: 'route-park', 'data-x': x, 'data-y': y });
const letter = el('text', { x: 0, y: 5 });
letter.textContent = 'P';
g.append(el('rect', { x: -10, y: -10, width: 20, height: 20, rx: 5 }), letter);
parkLayer.append(g);
}
api.showLeg(lastLeg);
routeMarkers();
},
showRouteEnds(ends) {
lastEnds = ends;
routeEndLayer.replaceChildren();
const marks = [...(ends?.starts ?? []).map((p) => [p, 'route-start']), [ends?.from, 'route-start'], [ends?.to, 'route-end']];
for (const [p, cls] of marks) {
if (!p || typeof p !== 'object') continue;
const [x, y] = pointPos(p);
routeEndLayer.append(el('circle', { class: `route-marker route-point ${cls}`, cx: x, cy: y }));
}
routeMarkers();
},
showReach(origin, times, scale = null) {
lastReach = times ? [origin, times, scale] : null;
svg.classList.toggle('reach-mode', Boolean(times));
if (!times) {
reachLayer.replaceChildren();
reachGround?.clear();
reachSig = null;
return;
}
const bands = scale?.bands ?? REACH_BANDS;
const bandOf = scale?.band ?? reachBand;
const band = (id) => (times.has(id) ? bandOf(times.get(id)) : -1);
const sig = `${scale ? 's' : 't'}${origin}:${[...stations.keys()].map(band).join(',')}`;
if (sig === reachSig) return;
reachSig = sig;
const segs = [];
for (const d of drawn) {
if (hiddenLines.has(d.line.code)) continue;
segmentsOf(d.line).forEach(([a, b], i) => {
const ba = band(a);
const bb = band(b);
if (ba < 0 || bb < 0) return;
const color = bands[Math.max(ba, bb)].color;
segs.push(el('polyline', { class: 'reach-seg', points: fmt(d.segs[i].pts), stroke: color }));
});
}
const dotsOut = [];
for (const d of dots) {
const b = band(d.s.id);
if (b < 0 || stationHidden(d.s)) continue;
dotsOut.push(el('circle', { class: 'reach-dot', cx: d.s.x, cy: d.s.y, fill: bands[b].color }));
}
const o = stations.get(origin);
reachLayer.replaceChildren(...segs, ...dotsOut, el('circle', { class: 'route-marker route-start', cx: o.x, cy: o.y }));
routeMarkers();
},
showReachGround(cells, band, colors) {
reachGround ??= createCellField(reachGroundLayer, project);
reachGround.show(cells, band, colors);
},
reachGroundShown: () => reachGroundLayer.childElementCount > 0,
showAccess(bands, cls = 'acc') {
lastAccess = bands ? [bands, cls] : null;
svg.classList.toggle('access-mode', Boolean(bands));
accessLayer.replaceChildren();
if (!bands) return;
const band = (id) => bands.get(id) ?? -1;
const segs = [];
for (const d of drawn) {
if (hiddenLines.has(d.line.code)) continue;
segmentsOf(d.line).forEach(([a, b], i) => {
const k = Math.max(band(a), band(b));
if (band(a) < 0 || band(b) < 0) return;
segs.push(el('polyline', { class: `reach-seg ${cls}-${k}`, points: fmt(d.segs[i].pts) }));
});
}
const dotsOut = [];
for (const d of dots) {
const k = band(d.s.id);
if (k < 0 || stationHidden(d.s)) continue;
dotsOut.push(el('circle', { class: `reach-dot ${cls}-${k}`, cx: d.s.x, cy: d.s.y }));
}
accessLayer.replaceChildren(...segs, ...dotsOut);
},
showHomes(cells, band, colors) {
homes ??= createCellField(homesLayer, project);
if (cells) homes.show(cells, band, colors);
else homes.clear();
},
stationMark(id) {
const d = dotById.get(id);
if (!d || stationHidden(d.s) || d.merged || markless()) return null;
if (!showDot(d)) return null;
return {
x: d.s.x,
y: d.s.y,
r: d.r,
half: d.pill ? ((d.pill.n - 1) / 2) * lineGap : 0,
axis: d.pill?.axis ?? null,
stroke: d.s.isTransfer ? null : colorOf.get(d.s.lines[0]),
};
},
sideOffset(code, fromId, toId) {
if (!fromId || !toId) return 0;
const shared = offsetIndex(code, fromId, toId) * lineGap;
const type = typeOf.get(code);
if (!split || !SPLIT_TYPES.has(type)) return shared;
const width = type === 'bus' ? lw * 0.8 : lw;
return shared - (width * (1 + MID)) / 4;
},
setHiddenConstruction(hidden) {
for (const g of constructionLayer.children) g.classList.toggle('is-hidden', hidden.has(g.dataset.project));
},
setSeaWeather(w) {
const stopped = new Set(w?.lines ?? []);
for (const { d, els } of lineEls) for (const e of els) e.classList.toggle('weather-stopped', stopped.has(d.line.code));
svg.classList.toggle('sea-fog-on', w?.kind === 'fog');
svg.classList.toggle('sea-gale-on', Boolean(w && w.kind !== 'fog' && w.area));
if (w?.area) {
galeArea.setAttribute('cx', w.area.cx);
galeArea.setAttribute('cy', w.area.cy);
galeArea.setAttribute('rx', w.area.rx);
galeArea.setAttribute('ry', w.area.ry);
galeMask.setAttribute('x', w.area.cx - w.area.rx);
galeMask.setAttribute('y', w.area.cy - w.area.ry);
galeMask.setAttribute('width', 2 * w.area.rx);
galeMask.setAttribute('height', 2 * w.area.ry);
}
},
setHiddenLines(hidden) {
hiddenLines = hidden;
for (const e of [...glowLayer.children, ...lineLayer.children, ...hitLayer.children]) e.classList.toggle('is-hidden', hidden.has(e.dataset.line));
for (const d of dots) {
d.g.classList.toggle('is-hidden', stationHidden(d.s));
if (d.label) updateCount(d);
heatFor(d);
}
layoutNames();
},
setLight({ night = 0, warm = 0, color = '#ffb36b', east = true } = {}) {
svg.style.setProperty('--city-lights', Math.max(0, night - warm * 0.4).toFixed(2));
svg.style.setProperty('--night', night.toFixed(2));
svg.style.setProperty('--warm', warm.toFixed(2));
sunGradient.setAttribute('x1', east ? '1' : '0');
sunGradient.setAttribute('x2', east ? '0' : '1');
sunStops.forEach((st, i) => {
st.setAttribute('stop-color', color);
st.setAttribute('stop-opacity', i ? '0.45' : '1');
});
let a;
if (warm >= night * 0.5) {
glint.setAttribute('x1', east ? '1' : '0');
glint.setAttribute('x2', east ? '0' : '1');
glint.setAttribute('y1', '0.5');
glint.setAttribute('y2', '0.5');
for (const st of glintStops) st.setAttribute('stop-color', color);
a = warm * 0.32;
} else {
glint.setAttribute('x1', '0.5');
glint.setAttribute('x2', '0.5');
glint.setAttribute('y1', '1');
glint.setAttribute('y2', '0');
for (const st of glintStops) st.setAttribute('stop-color', '#c9d8ff');
a = night * 0.25;
}
glintStops[0].setAttribute('stop-opacity', a.toFixed(3));
glintStops[1].setAttribute('stop-opacity', (a * 0.3).toFixed(3));
glintStops[2].setAttribute('stop-opacity', '0');
glintPath?.style.setProperty('display', a < 0.01 ? 'none' : '');
},
showClosures(items) {
closureLayer.replaceChildren();
closureMarkLayer.replaceChildren();
closureMarks = [];
for (const it of items) {
let at = it.at;
if (it.pts) {
const points = fmt(it.pts);
if (!it.later) closureLayer.append(el('polyline', { class: 'closed-edge', points }));
closureLayer.append(el('polyline', { class: it.later ? 'closed-track later' : 'closed-track', points }));
const len = it.pts.slice(1).reduce((sum, q, i) => sum + Math.hypot(q[0] - it.pts[i][0], q[1] - it.pts[i][1]), 0);
let left = len / 2;
at = it.pts[0];
for (let i = 1; i < it.pts.length; i++) {
const [ax, ay] = it.pts[i - 1];
const [bx, by] = it.pts[i];
const d = Math.hypot(bx - ax, by - ay);
if (d >= left && d > 0) {
at = [ax + ((bx - ax) * left) / d, ay + ((by - ay) * left) / d];
break;
}
left -= d;
}
}
const g = el('g', { class: `closed-mark${it.label ? ' closed-station' : ''}${it.later ? ' later' : ''}` });
const title = el('title', {});
title.textContent = it.name;
g.append(title, el('circle', { r: 8 }), el('path', { d: 'M-3.5-3.5L3.5 3.5M3.5-3.5L-3.5 3.5' }));
if (it.label) {
const name = haloText({ class: 'closed-name', x: 12, y: 4 });
name.textContent = it.label;
g.append(name.node);
}
closureMarkLayer.append(g);
closureMarks.push({ g, x: at[0], y: at[1] });
}
placeClosureMarks();
},
showLoad(spec) {
if (!spec) {
loadLayer.replaceChildren();
load = null;
return;
}
if (!load || load.code !== spec.code) {
loadLayer.replaceChildren();
const d = drawn.find((x) => x.line.code === spec.code);
if (!d) {
load = null;
return;
}
const els = d.segs.map((_, i) =>
(d.line.loop ? [0] : [0, 1]).map(() => {
const e = el('polyline', { class: 'load-band', stroke: d.line.color, 'data-seg': i });
e.append(el('title'));
loadLayer.append(e);
return e;
}),
);
load = { code: spec.code, d, els, widths: null, focus: undefined };
}
const moved = !load.widths || spec.widths.some((w, k) => Math.abs(w - load.widths[k]) > 0.003);
load.widths = spec.widths;
if (moved) placeLoad();
load.els.forEach((pair, i) =>
pair.forEach((e, dir) => {
const text = spec.titles?.[i * 2 + dir] ?? '';
if (e.firstChild.textContent !== text) e.firstChild.textContent = text;
}),
);
if (spec.focus !== load.focus) {
load.focus = spec.focus;
loadLayer.classList.toggle('has-focus', spec.focus !== null);
load.els.forEach((pair, i) => pair.forEach((e) => e.classList.toggle('on', i === spec.focus)));
}
},
showFlows(items) {
flowLayer.replaceChildren();
flows = null;
svg.classList.toggle('flows-mode', Boolean(items?.length));
if (!items?.length) return;
flows = [...items]
.sort((x, y) => y.share - x.share)
.map((it) => {
const w = Math.max(1.5, it.share * FLOW_MAX);
const g = el('g', { class: `flow flow-${it.dir}` });
const casing = el('path', { class: 'flow-casing' });
const body = el('path', { class: 'flow-body' });
casing.style.strokeWidth = `${(w + 3).toFixed(1)}px`;
body.style.strokeWidth = `${w.toFixed(1)}px`;
const head = el('path', { class: 'flow-head' });
const title = el('title');
title.textContent = it.title ?? '';
g.append(casing, body, head, title);
flowLayer.append(g);
return { a: it.a, b: it.b, w, els: [casing, body, head] };
});
placeFlows();
},
showCritical(items, focus = null) {
criticalLayer.replaceChildren();
svg.classList.toggle('critical-mode', Boolean(items));
if (!items) return;
const order = [...items].sort((a, b) => a.level - b.level || (a.key === focus) - (b.key === focus));
for (const it of order) {
const points = fmt(it.pts);
const g = el('g', { class: `crit crit-${it.level}${it.key === focus ? ' focus' : ''}` });
g.append(el('polyline', { class: 'crit-edge', points }), el('polyline', { class: 'crit-line', points }));
criticalLayer.append(g);
}
},
showEvent(venue) {
eventLayer.replaceChildren();
eventMark = null;
if (!venue) return;
const g = el('g', { class: 'event-mark' });
const star = 'M0-6.5L1.9-2.1L6.6-1.9L2.9 1.1L4.1 5.7L0 3.1L-4.1 5.7L-2.9 1.1L-6.6-1.9L-1.9-2.1Z';
const label = haloText({ class: 'event-name', x: 17, y: 5 });
label.textContent = venue.name;
label.setAttribute('font-size', 13 * textScale);
g.append(el('circle', { class: 'event-glow', r: 22 }), el('circle', { r: 12 }), el('path', { d: star }), label.node);
eventLayer.append(g);
eventMark = { g, x: venue.x, y: venue.y };
placeClosureMarks();
},
showHere(where) {
hereLayer.replaceChildren();
hereMark = null;
if (!where) return;
const g = el('g', { class: 'here-mark' });
g.append(el('circle', { class: 'here-ring', r: 16 }), el('circle', { class: 'here-dot', r: 7 }));
hereLayer.append(g);
hereMark = { g, x: where.x, y: where.y };
placeClosureMarks();
},
setFocusLine(code) {
focusCode = code;
applyFocus();
},
setHeatMap(on) {
heatOn = on;
for (const d of dots) heatFor(d);
},
setLandmarksVisible(on) {
landmarkLayer.classList.toggle('is-hidden', !on);
},
parts: {
lines: lineEls, dots, badges, places: placeTexts, landmarks: landmarkMarks, overlay,
hubs: HUB_RANK, zooms: ZOOM, landmarkZooms: { symbols: LANDMARK_ZOOM, names: LANDMARK_NAMES },
get version() { return version; },
get scaled() { return scaled; },
get counted() { return counted; },
get gap() { return lineGap; },
get widths() { return cssLw ? lw / cssLw : 1; },
get upp() { return upp; },
get placedUpp() { return placedUpp; },
get zoom() { return zoom; },
get selected() { return selectedId; },
get focus() { return focusCode; },
shows: (d) => !stationHidden(d.s) && !d.merged && Boolean(showDot(d)),
lineHidden: (code) => hiddenLines.has(code),
stationHidden,
countShows,
crowdKind: (d) => (d.level >= 1 ? 'crowded' : d.level >= BUSY_LEVEL ? 'busy' : ''),
nameSize: (d) => nameFont(d.s),
get textScale() { return textScale; },
baseName,
mainTypes: MAIN_TYPES,
},
setTextScale(k) {
if (k === textScale) return;
textScale = k;
for (const p of placeTexts) p.size = p.px * k;
for (const d of dots) d.nameDrawn = null;
laidOutAt = null;
api.setScale(upp, zoom);
},
setSeen(on) {
seen = on;
laidOutAt = null;
},
tileLayers: { under: tilesUnder, mid: tilesMid, over: tilesOver },
setPlacesVisible(on) {
placeLayer.classList.toggle('is-hidden', !on);
},
setCrowding(counts, levels, nextLabel) {
const box = zoom >= 24 && nextLabel ? svg.viewBox.baseVal : null;
for (const d of dots) {
const count = counts.get(d.s.id) ?? 0;
const level = levels.get(d.s.id) ?? 0;
const departure = box && d.s.x >= box.x && d.s.x <= box.x + box.width &&
d.s.y >= box.y && d.s.y <= box.y + box.height && (!focusCode || d.s.lines.includes(focusCode))
? nextLabel(d.s) : '';
if (count === d.count && level === d.level && departure === d.departure) continue;
d.departure = departure;
d.count = count;
d.level = level;
counted++;
const color = crowdColor(level) ?? '';
if (color !== d.color) d.dot.style.fill = d.color = color;
updateCount(d);
heatFor(d);
}
},
setSelected(id) {
if (selectedId) groups.get(selectedId)?.classList.remove('selected');
selectedId = id;
if (id) groups.get(id)?.classList.add('selected');
placePulse();
layoutNames();
},
setScale(unitsPerPixel, zoomLevel = 1, rough = false) {
const zoomChanged = Math.abs(zoomLevel - zoom) > 1e-9 || unitsPerPixel !== upp;
upp = unitsPerPixel;
zoom = zoomLevel;
svg.classList.toggle('zoom-far', zoom < ZOOM.regularStations);
svg.classList.toggle('zoom-plain', zoom < PLAIN_ZOOM);
svg.classList.toggle('zoom-unnamed', zoom < ZOOM.allNames);
split = zoom >= ZOOM.splitTracks;
svg.classList.toggle('tracks-split', split);
const w = Math.round(lineWidth(zoom) * 4) / 4;
if (w !== lw) {
lw = w;
lineGap = lw + SHARED_EDGE;
}
scaled++;
for (const d of dots) d.r = radiusFor(d.s, lw, zoom < PLAIN_ZOOM, d.terminal);
svg.classList.toggle('zoom-close', zoom >= ZOOM.reliefUntil);
if (rough) {
dots.forEach(sizeDot);
mergeDots();
return;
}
placedUpp = upp;
if (lw !== cssLw) {
cssLw = lw;
svg.style.setProperty('--lw', lw);
}
dots.forEach(placeDot);
placePulse();
for (const c of constructionStops) c.setAttribute('r', 3.5 * upp);
for (const d of dots) {
d.hit.setAttribute('r', Math.max(Math.max(d.hx, d.hy) + 4, d.r + 5, RADIUS.hitMin) * upp);
if (seen && d.label) placeCount(d);
updateCount(d);
}
for (const spot of heatSpots.values()) spot.c.setAttribute('r', spot.px * upp);
placeRingLabels();
placeLandmarks();
placeFoam();
routeMarkers();
sizeDraft();
placeClosureMarks();
placeLoad();
placeFlows();
for (const { d, els } of lineEls) {
if (!d.shifted) continue;
const pts = pointsFor(d, upp);
for (const e of els) e.setAttribute('points', pts);
}
for (const e of hitLayer.children) e.style.strokeWidth = `${LINE_HIT}px`;
placeLayer.classList.toggle('close-up', zoom >= ZOOM.districtsUntil);
for (const p of placeTexts) {
p.t.setAttribute('font-size', p.size * upp);
p.t.setAttribute('letter-spacing', p.spacing * upp);
if (p.angle) p.t.setAttribute('transform', `rotate(${p.angle} ${p.x} ${p.y})`);
}
if (zoomChanged || laidOutAt === null || Math.abs(zoom / laidOutAt - 1) > 0.02) layoutNames();
else if (seen) drawNames();
},
};
return api;
}
