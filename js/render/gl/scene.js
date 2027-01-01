import { SCENE_FLOATS, createProgramBlock, createTarget, mix, picture, rgba } from './gl.js';
import { createBlocks } from './blocks.js';
import { createBoxes } from './boxes.js';
import { createBuildings, createModels, readBuildings } from './buildings.js';
import { createGround, filterMatrix } from './ground.js';
import { createLabels } from './labels.js';
import { createLayers } from './layers.js';
import { createReader } from './reader.js';
import { createShapes } from './shapes.js';
import { createSprites, textSprite } from './sprites.js';
import { createStrips } from './strips.js';
import { createTiles } from './tiles.js';
import { createVehicles } from './vehicles.js';
import { landmarkFaces, landmarkGround, trueToScale } from '../landmarkModels.js';
const NEAR = 0.04;
const FAR = 8;
const SEEN = 2.5;
const BUILDINGS_FROM = 6;
const SHADOW = { day: 0.2, night: 0.12 };
const SLOW = { ms: 26, frames: 45 };
const TILES_EVERY = 120;
export function createScene({ wrap, stage, svg, canvas, flat, viewport, bounds, area, map, basemap, streets, coastline, landmarks, trains, columns, city, state, onPhone, lost }) {
const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
if (!gl) return null;
const { parts } = map;
const { project, metresPerUnit } = bounds;
const [fx, fy] = project(28.98, 41.03);
const fixed = { x: fx, y: fy };
let want = true;
const redraw = () => (want = true);
const pixels = () => Math.min(2, window.devicePixelRatio || 1);
let scale = pixels();
const block = createProgramBlock(gl);
const target = createTarget(gl);
const strips = createStrips(gl);
const shapes = createShapes(gl);
const boxes = createBoxes(gl);
const sprites = createSprites(gl, scale);
const ground = createGround(gl, { redraw });
const tiles = createTiles(gl, { ground, project, fixed, area, streets, onPhone, redraw });
const vehicles = createVehicles(gl, { boxes, shapes });
const reader = createReader();
parts.text ??= textSprite;
const quiet = () => wrap.classList.contains('journey-play');
const cityShown = () => !/\b(schematic|morphing|history-preview|intro)\b/.test(svg.getAttribute('class')) && !quiet();
const modelsShown = () => Boolean(svg.querySelector('.landmarks.named:not(.is-hidden)')) && cityShown();
const signsOff = new Set([...parts.landmarks.filter((m) => landmarkFaces(m.name)).map((m) => m.g), ...svg.querySelectorAll('.lm-bridge')]);
const layers = createLayers(gl, { svg, parts, fixed, strips, shapes, ground, sprites, reader, picture, redraw, skip: (g) => signsOff.has(g) && modelsShown() });
const labels = createLabels({ parts, sprites, fixed, reader });
const [west, north] = project(area.west, area.north);
const [east, south] = project(area.east, area.south);
const data = [west - fx, north - fy, east - west, south - north];
const wide = [data[0] - data[2], data[1] - data[3], 3 * data[2], 3 * data[3]];
const rings = (coastline?.rings ?? []).map((ring) => ring.flatMap(([lng, lat]) => {
const [x, y] = project(lng, lat);
return [x - fx, y - fy];
}));
const sea = ground.mesh(rings);
const shore = strips.batch();
for (const row of [0, 1]) {
for (const ring of rings) {
shore.start(row);
for (let i = 0; i < ring.length; i += 2) shore.to(ring[i], ring[i + 1]);
shore.stop({ closed: true });
}
}
shore.done();
const $ = (selector) => svg.querySelector(selector);
const lamps = shapes.list(256);
let lampsFrom = null;
function readLamps() {
const path = $('.city-lamps');
if (!path || path === lampsFrom) return;
lampsFrom = path;
for (const [, x, y] of path.getAttribute('d').matchAll(/M(-?[\d.]+) (-?[\d.]+)/g)) lamps.add(x - fx, y - fy, { r: 0.9, fill: [1, 0.87, 0.59, 1] });
lamps.send();
}
const streaks = strips.batch();
[...svg.querySelectorAll('.reflections path')].forEach((path, i) => {
const c = rgba(path.getAttribute('stroke'));
streaks.style(i, { color: [c[0], c[1], c[2], Number(path.getAttribute('opacity'))], metres: Number(path.getAttribute('stroke-width')) }, { at: true });
for (const [, x, y, w] of path.getAttribute('d').matchAll(/M(-?[\d.]+) (-?[\d.]+)h(-?[\d.]+)/g)) {
streaks.start(i);
streaks.to(x - fx, y - fy);
streaks.to(Number(x) + Number(w) - fx, y - fy);
streaks.stop();
}
});
streaks.done();
const modelled = landmarks.flatMap((lm) => {
const faces = landmarkFaces(lm.name);
if (!faces) return [];
const [x, y] = lm.from ? project((lm.from[1] + lm.to[1]) / 2, (lm.from[0] + lm.to[0]) / 2) : project(lm.lng, lm.lat);
const reach = faces.reduce((far, f) => f.points.reduce((r, p) => Math.max(r, Math.hypot(p[0], p[1])), far), 0);
return [{ name: lm.name, x: x - fx, y: y - fy, faces, toScale: trueToScale(lm.name), reach, ground: landmarkGround(lm.name) }];
});
const models = createModels(gl, modelled);
const solidNames = new Set(modelled.map((m) => m.name));
const taken = (x, y) => modelled.some((m) => Math.hypot(x - m.x, y - m.y) * metresPerUnit < m.reach + 5 && m.ground((x - m.x) * metresPerUnit, (y - m.y) * metresPerUnit));
let buildings = null;
let blocks = null;
let rise = 0;
let look = null;
const tint = document.createElementNS('http://www.w3.org/2000/svg', 'g');
tint.setAttribute('class', 'scene-probe scene-tints');
for (const name of ['land', 'sky', 'wall', 'roof', 'ink']) {
const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
t.setAttribute('class', `tint-${name}`);
tint.append(t);
}
parts.overlay.append(tint);
const NONE = [0, 0, 0, 0];
function readLook() {
const of = (selector) => {
const el = $(selector);
return el ? reader.look(el, 'ground') : null;
};
const tints = Object.fromEntries([...tint.children].map((t) => [t.getAttribute('class').slice(5), reader.look(t, 'tints')?.fill ?? NONE]));
const waterGroup = of('.water');
const [cover, relief, lights, water, shade, sun, fog, foam] = ['.landcover', '.hillshade', '.city-lights', '.sea', '.night-shade', '.sun-light', '.sea-fog', '.sea-foam'].map(of);
const sky = of('.light');
const attribute = (selector, name) => $(selector)?.getAttribute(name) ?? null;
const stop = $('#sun-light stop');
const glints = [...svg.querySelectorAll('#sea-glint stop')];
const glint = of('.sea-glint');
const gale = $('#gale-area ellipse');
const sheen = glint && rgba(glints[0]?.getAttribute('stop-color') ?? '#fff');
const at = (el, ...names) => names.map((n) => Number(el?.getAttribute(n)) || 0);
const [gx, gy, rx, ry] = at(gale, 'cx', 'cy', 'rx', 'ry');
const moon = glints.length > 0 && attribute('#sea-glint', 'y1') === '1';
look = {
tints,
ground: waterGroup?.alpha ?? 0,
cover: cover && waterGroup ? { alpha: cover.alpha, multiply: cover.blend === 'multiply', filter: cover.filter } : null,
relief: relief && waterGroup ? relief.alpha : 0,
lights: lights && waterGroup ? lights.alpha : 0,
water: water && waterGroup ? [...water.fill.slice(0, 3), water.fill[3] * water.alpha * waterGroup.alpha] : null,
shore: [of('.shore-wide'), of('.shore-near')],
shoreShown: Boolean(of('.sea-shore')),
glint: glint ? [...sheen.slice(0, 3), Number(glints[0].getAttribute('stop-opacity')) * glint.alpha] : NONE,
side: [attribute('#sea-glint', 'x1') === '1' ? 1 : 0, 0, moon ? 1 : 0, 0],
reflections: of('.reflections')?.alpha ?? 0,
lamps: of('.city-lamps')?.alpha ?? 0,
fog: fog && waterGroup ? [...fog.fill.slice(0, 3), fog.fill[3] * fog.alpha] : NONE,
gale: foam ? [gx - fx, gy - fy, rx, ry] : NONE,
shade: shade && sky ? [...shade.fill.slice(0, 3), shade.fill[3] * shade.alpha] : NONE,
glow: sun && stop && sky ? [...rgba(stop.getAttribute('stop-color')).slice(0, 3), sun.alpha * 0.7] : NONE,
vehicles: Number(getComputedStyle(trainsCanvas).opacity),
models: modelsShown(),
};
const { shade: dim, glow } = look;
for (const [i, s] of look.shore.entries()) if (s) shore.style(i, { color: [...mix(mix(s.stroke, dim, dim[3]), glow, glow[3]).slice(0, 3), s.stroke[3] * s.alpha], metres: s.width }, { at: true });
const address = (selector) => attribute(selector, 'href') ?? $(selector)?.dataset.away;
const pictures = [['cover', '.landcover', look.cover], ['relief', '.hillshade', look.relief], ['lights', '.city-lights', look.lights]];
for (const [name, selector, shows] of pictures) if (shows) ground.picture(name, address(selector));
readLamps();
const name = $('.landmarks:not(.is-hidden) .lm-name');
const shown = name && reader.look(name.closest('.landmarks'), 'svg') && reader.look(name, 'landmarks');
labels.landmarks(shown ? { fill: shown.fill, ink: tints.ink, halo: reader.look(name.querySelector('.halo'), 'lm-name')?.stroke ?? tints.land, alpha: shown.alpha } : null, look.models ? solidNames : null);
}
const trainsCanvas = stage.querySelector('.train-canvas');
const rootKey = () => `${(svg.getAttribute('class') ?? '').replace(/\s*\b(previewing|dragging|bleed)\b/g, '')}|${svg.dataset.season}|${svg.style.getPropertyValue('--lw')}|${wrap.className}`;
const lightKey = () => ['--city-lights', '--night', '--warm'].map((k) => svg.style.getPropertyValue(k)).join();
let [seenRoot, seenLight] = [rootKey(), lightKey()];
let looks = true;
let painted = false;
const observers = [svg, parts.overlay].map((root) => [new MutationObserver((records) => layers.note(records, root)), root]);
let framed = false;
const frames = new MutationObserver(() => (framed = true));
const theme = () => {
painted = looks = true;
layers.restyle();
tiles.clear((layer) => Boolean(layer.render));
redraw();
};
const themes = new MutationObserver(() => requestAnimationFrame(theme));
const dark = window.matchMedia?.('(prefers-color-scheme: dark)');
function watch() {
for (const [observer, root] of observers) layers.note(observer.takeRecords(), root);
if (frames.takeRecords().length) framed = true;
if (!layers.rooted() && !framed) return;
framed = false;
const [key, light] = [rootKey(), lightKey()];
if (key !== seenRoot) layers.restyle();
else if (light !== seenLight) layers.relight();
[seenRoot, seenLight] = [key, light];
}
let settledTilt = false;
const stageMoves = () => (settledTilt = false);
for (const ev of ['transitionrun', 'transitionend', 'transitioncancel']) stage.addEventListener(ev, stageMoves);
let transform = null;
let transformAt = -Infinity;
const camera = { matrix: new Float32Array(16), w: 1, h: 1, upp: 1, scale: 1, dpr: 1, tilt: 0, x: 0, y: 0 };
function aim(now) {
const { w, h } = viewport.size();
const o = viewport.origin();
if (!settledTilt || !transform || w !== camera.w || h !== camera.h) {
const css = getComputedStyle(stage).transform;
const moving = css !== transform?.css;
if (moving) {
transform = { css, m: css === 'none' ? new DOMMatrix() : new DOMMatrix(css) };
transformAt = now;
viewport.tilted(css === 'none' ? null : transform.m);
} else if (now - transformAt > 300) settledTilt = true;
}
const { m } = transform;
const [ox, oy] = [w * 0.5, h * 0.65];
const s = m.m11;
const up = [m.m31 * s, m.m32 * s, m.m34 * s];
const columns_ = [[m.m11, m.m12, m.m14], [m.m21, m.m22, m.m24], up, [m.m41, m.m42, m.m44]];
const A = (FAR + NEAR) / (FAR - NEAR);
const B = (-2 * FAR * NEAR) / (FAR - NEAR);
columns_.forEach(([X, Y, W], i) => {
const c = camera.matrix;
c[i * 4] = (2 * X) / w + ((2 * ox) / w - 1) * W;
c[i * 4 + 1] = (-2 * Y) / h + (1 - (2 * oy) / h) * W;
c[i * 4 + 2] = A * W + (i === 3 ? B : i === 2 ? -2e-5 : 0);
c[i * 4 + 3] = W;
});
camera.w = w;
camera.h = h;
camera.upp = o.upp;
camera.scale = s;
camera.dpr = scale;
camera.tilt = Math.min(1, Math.max(0, (1 - m.m22 / s) / (1 - Math.cos((52 * Math.PI) / 180))));
camera.x = fx - o.x - ox * o.upp;
camera.y = fy - o.y - oy * o.upp;
}
camera.at = (x, y, up = 0) => {
const c = camera.matrix;
const u = (x + camera.x) / camera.upp;
const v = (y + camera.y) / camera.upp;
const W = c[3] * u + c[7] * v + c[11] * up + c[15];
if (W < NEAR) return null;
const X = (c[0] * u + c[4] * v + c[8] * up + c[12]) / W;
const Y = (c[1] * u + c[5] * v + c[9] * up + c[13]) / W;
if (X < -1.3 || X > 1.3 || Y < -1.3 || Y > 1.3) return null;
return [(X * 0.5 + 0.5) * camera.w, (0.5 - Y * 0.5) * camera.h, W];
};
camera.far = (x, y) => camera.at(x, y)?.[2] ?? 0;
const corners = [new Float64Array(3), new Float64Array(3), new Float64Array(3), new Float64Array(3)];
camera.sees = ([x, y, w, h]) => {
const c = camera.matrix;
let [all, any] = [31, 0];
for (let i = 0; i < 4; i++) {
const u = (x + (i === 1 || i === 2 ? w : 0) + camera.x) / camera.upp;
const v = (y + (i > 1 ? h : 0) + camera.y) / camera.upp;
const p = corners[i];
p[0] = c[0] * u + c[4] * v + c[12];
p[1] = c[1] * u + c[5] * v + c[13];
p[2] = c[3] * u + c[7] * v + c[15];
const code = (p[2] < NEAR ? 1 : 0) | (p[0] < -p[2] ? 2 : 0) | (p[0] > p[2] ? 4 : 0) | (p[1] < -p[2] ? 8 : 0) | (p[1] > p[2] ? 16 : 0);
all &= code;
any |= code;
}
if (all) return 0;
let list = corners;
if (any) {
for (const side of [(p) => p[2] - NEAR, (p) => p[0] + p[2], (p) => p[2] - p[0], (p) => p[1] + p[2], (p) => p[2] - p[1]]) {
const out = [];
for (let i = 0; i < list.length; i++) {
const [a, b] = [list[i], list[(i + 1) % list.length]];
const [da, db] = [side(a), side(b)];
if (da >= 0) out.push(a);
if (da >= 0 !== db >= 0) {
const f = da / (da - db);
out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
}
}
list = out;
if (!list.length) return 0;
}
}
let w_ = Infinity;
for (const p of list) w_ = Math.min(w_, p[2]);
return Math.max(w_, NEAR);
};
let traffic = null;
let ground_ = null;
const painter = {
view() {
aim(performance.now());
const { upp } = camera;
const b = viewport.visibleBox(0, SEEN);
ground_ = { x: b.x0, y: b.y0, upp, w: (b.x1 - b.x0) / upp, h: (b.y1 - b.y0) / upp };
return ground_;
},
paint(scene) {
traffic = scene;
redraw();
},
};
const pen = flat.getContext('2d');
let flatDrawn = false;
function fillVehicles(now) {
if (!traffic) return;
const { env } = traffic;
const { x, y, upp } = env.view;
const at = (sx, sy) => [x + sx * upp - fx, y + sy * upp - fy];
vehicles.fill(traffic, at, camera);
const extra = { ...env, at, rgba, put: vehicles, now, screen: camera };
const over = [];
for (const l of traffic.layers) {
if (l.solid) l.solid(extra);
else if (l.on()) over.push(l);
}
layers.parked(([x0, y0, x1, y1], color) => {
const len = Math.hypot(x1 - x0, y1 - y0) || 1;
vehicles.standing((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / len, (y1 - y0) / len, len / camera.upp, Math.max(3 / metresPerUnit / camera.upp, 2), color);
});
if (look.vehicles > 0.9 && camera.tilt > 0 && !quiet()) {
const looked = { at: (wx, wy) => camera.at(wx - fx, wy - fy) };
for (const c of columns.list(looked, camera.w)) vehicles.pillar(c.x - fx, c.y - fy, (c.tall / camera.scale) * rise01(camera.tilt), c.across / camera.scale, c.color);
}
const chosen = layers.chosen();
if (chosen) {
for (const start of env_still ? [0.4] : [0, 0.5]) {
const f = env_still ? start : (now / 1800 + start) % 1;
const e = 1 - (1 - f) ** 2;
vehicles.under.add(chosen.x, chosen.y, { r: chosen.r * (1 + 2.6 * e), edge: chosen.color, line: 2.5, alpha: 0.7 * (1 - e) });
}
}
vehicles.send();
const dpr = pixels();
const [w, h] = over.length ? [Math.round(camera.w * dpr), Math.round(camera.h * dpr)] : [1, 1];
if (flat.width !== w || flat.height !== h) [flat.width, flat.height] = [w, h];
else if (flatDrawn) {
pen.setTransform(1, 0, 0, 1, 0, 0);
pen.clearRect(0, 0, w, h);
}
flatDrawn = over.length > 0;
for (const l of over) {
pen.setTransform(dpr, 0, 0, dpr, 0, 0);
pen.globalAlpha = 1;
pen.save();
l.draw({
...env, ctx: pen, dpr, width: camera.w, height: camera.h,
toScreen(wx, wy) {
const p = viewport.toScreen(wx, wy);
return [p.x, p.y];
},
});
pen.restore();
}
}
const env_still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const rise01 = (t) => t * t * (3 - 2 * t);
function light() {
const { hour, sunrise, sunset, daylight, summer } = state();
let [x, y, z, dark_] = [-0.45, 0.62, 0.9, SHADOW.day];
if (daylight) {
const f = (hour - sunrise) / (sunset - sunrise);
const high = 0.45 + 0.5 * summer;
if (f > 0 && f < 1) {
[x, y, z] = [Math.cos(Math.PI * f), 0.75 * Math.sin(Math.PI * f), 0.12 + Math.sin(Math.PI * f) * high];
dark_ = SHADOW.day * Math.min(1, Math.min(f, 1 - f) * 8);
} else [x, y, z, dark_] = [0.35, 0.6, 0.8, SHADOW.night];
}
const len = Math.hypot(x, y, z);
return [x / len, y / len, z / len, dark_];
}
let last = performance.now();
let tilesAt = -Infinity;
let tilesKey = '';
let busy = false;
let slow = 0;
const values = new Float32Array(SCENE_FLOATS);
function resize() {
const [w, h] = [Math.max(1, Math.round(camera.w * scale)), Math.max(1, Math.round(camera.h * scale))];
if (canvas.width !== w || canvas.height !== h) {
canvas.width = w;
canvas.height = h;
}
}
function coarser(ms, own) {
slow = ms > SLOW.ms && ms < 120 && own < 9 ? slow + 1 : Math.max(0, slow - 2);
if (slow < SLOW.frames || scale <= 1) return;
slow = 0;
scale = Math.max(1, scale - 0.25);
sprites.sharpness(scale);
}
let own = 0;
function draw(now) {
if (gl.isContextLost()) return;
const began = performance.now();
const dt = Math.min(100, Math.max(0, now - last));
if (steady) coarser(now - last, own);
last = now;
aim(now);
resize();
watch();
const what = layers.refresh(painted);
if (looks || what?.has('ground')) {
looks = false;
readLook();
}
if (painted) {
sprites.repaint();
vehicles.clear();
}
painted = false;
if (what?.has('names')) labels.names();
if (what?.has('counts')) labels.counts();
if (what?.has('places')) labels.places();
let moving = layers.step(dt);
shore.step(dt);
streaks.step(dt);
fillVehicles(now);
const shown = basemap.layers();
const viewKey = `${camera.x.toFixed(1)}|${camera.y.toFixed(1)}|${camera.upp.toFixed(5)}|${camera.tilt.toFixed(2)}|${camera.w}|${camera.h}|${shown.map((l) => l.layer.url ?? l.layer.render).join()}`;
if ((viewKey !== tilesKey || busy) && now - tilesAt > TILES_EVERY) {
tilesKey = viewKey;
tilesAt = now;
tiles.update(shown.map((l) => ({ ...l, id: l.layer.id ?? l.layer.url ?? l.layer.render })), camera);
}
tiles.upload(now);
const tileLook = new Map(shown.map((l) => [l.layer, reader.look(l.group, 'water')]));
const mpp = camera.upp * metresPerUnit;
const { buildings: wanted, motion } = state();
const geographic = basemap.layers().length > 0 || look.water !== null || look.ground > 0;
const up = wanted && geographic && cityShown() && mpp < BUILDINGS_FROM && camera.tilt > 0 ? 1 : 0;
if (up && !buildings) {
const file = city.buildings(redraw);
if (file) buildings = createBuildings(gl, { items: readBuildings(file), project, fixed, metresPerUnit, taken });
}
if (up) blocks ??= createBlocks(gl, { project, fixed, metresPerUnit, stands: modelled, onPhone, redraw });
if (blocks && rise !== up) {
rise += Math.sign(up - rise) * Math.min(Math.abs(up - rise), dt / 450);
moving = true;
}
if (rise > 0 && buildings?.near(camera)) moving = true;
if (rise > 0 && blocks.near(camera, mpp, dt)) moving = true;
const { tints } = look;
const shadeOf = (c, a = 1) => mix(mix(c, look.shade, look.shade[3] * a), look.glow, look.glow[3] * a);
const haze = shadeOf(tints.sky, 0.8);
const sun = light();
values.set(camera.matrix, 0);
values.set([camera.x, camera.y, camera.upp, scale], 16);
values.set([haze[0], haze[1], haze[2], camera.tilt], 20);
values.set(sun, 24);
values.set([state().night, look.glow[3], (motion / 1000) % 3600, camera.scale], 28);
values.set([camera.w, camera.h, 2 / canvas.width, 2 / canvas.height], 32);
values.set([...tints.land.slice(0, 3), 0.045 + 0.2 * (1 - look.ground)], 36);
values.set(look.water ?? NONE, 40);
values.set(look.glow, 44);
values.set(data, 48);
values.set(look.shade, 52);
block.send(values);
target.begin(canvas.width, canvas.height, scale > 1.4 ? 2 : 4);
gl.viewport(0, 0, canvas.width, canvas.height);
gl.depthMask(true);
gl.stencilMask(255);
gl.clearColor(haze[0], haze[1], haze[2], 1);
gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
gl.disable(gl.DEPTH_TEST);
gl.disable(gl.CULL_FACE);
gl.disable(gl.STENCIL_TEST);
gl.enable(gl.BLEND);
gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
drawGround(now, tileLook);
const still = stillFor(now);
sprites.layout(camera, camera);
moving = sprites.step(dt) || moving;
sprites.draw(0, { still });
layers.draw((name) => {
if (name === 'walk-links') {
layers.glows();
linesDone = false;
}
if (!linesDone && (name === 'closures' || name === 'critical')) {
linesDone = true;
layers.tracks(1);
}
if (name.startsWith('depot-marks') || name.startsWith('route-parks')) stationsNow();
});
if (!linesDone) layers.tracks(1);
linesDone = false;
stationsNow();
stationsDone = false;
vehicles.ground(look.vehicles);
const metre = (1 / mpp) * rise01(rise);
const modelMetre = Math.max(0.42, 1 / mpp) * rise01(camera.tilt);
const exact = (1 / mpp) * rise01(camera.tilt);
const solidModels = Boolean(look.models) && camera.tilt > 0;
gl.enable(gl.STENCIL_TEST);
gl.stencilMask(255);
gl.clear(gl.STENCIL_BUFFER_BIT);
gl.stencilFunc(gl.EQUAL, 0, 255);
gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
if (camera.tilt > 0) {
if (rise > 0) {
buildings?.shadows({ metre, alpha: 0.8 });
blocks.shadows({ metre, alpha: 0.8 });
}
if (solidModels) models.shadows({ metre: modelMetre, exact, alpha: 0.8 });
}
vehicles.shadows(look.vehicles);
gl.disable(gl.STENCIL_TEST);
sprites.draw(1, { still });
gl.enable(gl.DEPTH_TEST);
gl.depthFunc(gl.LEQUAL);
const standing = rise > 0 || solidModels;
if (rise > 0) {
const how = { metre, wall: tints.wall, roof: tints.roof, windows: Math.min(1, Math.max(0, (3.2 - mpp) / 1.6)) };
buildings?.draw(how);
blocks.draw(how);
}
if (solidModels) models.draw({ metre: modelMetre, exact });
if (standing) {
gl.depthFunc(gl.GREATER);
gl.depthMask(false);
layers.tracks(0.4);
layers.stations(0.5);
gl.depthMask(true);
gl.depthFunc(gl.LEQUAL);
gl.clear(gl.DEPTH_BUFFER_BIT);
}
vehicles.bodies(look.vehicles);
vehicles.pillars(1);
gl.disable(gl.DEPTH_TEST);
gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
vehicles.shine(look.vehicles);
gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
vehicles.alerts(look.vehicles);
sprites.draw(2, { still });
gl.bindVertexArray(null);
target.end();
want = false;
busy = moving || tiles.moving(now) || !settledTilt;
own = performance.now() - began;
}
let linesDone = false;
let stationsDone = false;
function stationsNow() {
if (stationsDone) return;
stationsDone = true;
layers.stations(1);
}
let stillKey = '';
let stillSince = 0;
function stillFor(now) {
const key = `${camera.x}|${camera.y}|${camera.upp}|${camera.tilt}`;
if (key !== stillKey) {
stillKey = key;
stillSince = now;
}
return now - stillSince > 120;
}
function drawGround(now, tileLook) {
const how = (l) => {
const c = tileLook.get(l.layer);
const number = (name) => Number(new RegExp(`${name}\\(([\\d.]+)\\)`).exec(c?.filter ?? '')?.[1] ?? 1);
return { alpha: (c?.alpha ?? 0) * look.ground, bright: number('brightness'), contrast: number('contrast'), multiply: c?.blend === 'multiply' };
};
const { cover } = look;
const g = look.ground;
const foliage = cover ? filterMatrix(cover.filter) : filterMatrix('');
ground.land(wide, { cover: cover && !cover.multiply ? cover.alpha * g : 0, relief: look.relief * g, lights: look.lights * g, foliage });
tiles.draw('under', now, how);
if (cover?.multiply) ground.land(data, { cover: cover.alpha * g, multiply: true, foliage });
tiles.draw('mid', now, how);
if (look.lamps * g > 0.01) shapes.draw(lamps, { alpha: look.lamps * g });
if (look.water && look.water[3] > 0) {
gl.enable(gl.STENCIL_TEST);
gl.stencilMask(1);
gl.stencilFunc(gl.ALWAYS, 1, 255);
gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
ground.water(sea, { glint: look.glint, side: look.side, fog: look.fog, gale: look.gale, metres: metresPerUnit });
if (look.shoreShown) {
gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
for (const [row, bit] of [[0, 2], [1, 4]]) {
gl.stencilMask(bit);
gl.stencilFunc(gl.EQUAL, 1, 1 | bit);
shore.draw({ hard: true, only: row, alpha: g, ends: true });
}
}
if (look.reflections > 0.01) {
gl.stencilMask(0);
gl.stencilFunc(gl.EQUAL, 1, 1);
gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
streaks.draw({ alpha: look.reflections * g });
gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}
gl.disable(gl.STENCIL_TEST);
}
tiles.draw('over', now, how);
}
const gone = (e) => {
e.preventDefault();
lost();
};
canvas.addEventListener('webglcontextlost', gone);
function pictures(there) {
for (const el of svg.querySelectorAll('.landcover, .hillshade, .city-lights')) {
if (!there && el.hasAttribute('href')) {
el.dataset.away = el.getAttribute('href');
el.removeAttribute('href');
} else if (there && el.dataset.away) {
if (!el.hasAttribute('href')) el.setAttribute('href', el.dataset.away);
delete el.dataset.away;
}
}
}
let steady = false;
return {
cameraChanged: stageMoves,
canvas,
pictures,
start() {
for (const [observer, root] of observers) observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
frames.observe(wrap, { attributes: true, attributeFilter: ['class'] });
themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-text'] });
dark?.addEventListener?.('change', theme);
[seenRoot, seenLight] = [rootKey(), lightKey()];
layers.restyle(true);
painted = looks = true;
settledTilt = false;
transform = null;
trains.setPainter(painter);
trains.redraw();
},
stop() {
pictures(true);
trains.setPainter(null);
for (const [observer] of observers) observer.disconnect();
frames.disconnect();
themes.disconnect();
dark?.removeEventListener?.('change', theme);
traffic = null;
flat.width = flat.height = 1;
flatDrawn = false;
},
draw,
moving: () => busy || want,
setSteady(on) {
steady = on;
},
copyTo(ctx, x, y, w, h, now) {
if (last !== now) draw(now ?? performance.now());
ctx.drawImage(canvas, x, y, w, h);
if (flatDrawn) ctx.drawImage(flat, x, y, w, h);
},
free() {
for (const ev of ['transitionrun', 'transitionend', 'transitioncancel']) stage.removeEventListener(ev, stageMoves);
canvas.removeEventListener('webglcontextlost', gone);
labels.free();
tint.remove();
gl.getExtension('WEBGL_lose_context')?.loseContext();
},
};
}
