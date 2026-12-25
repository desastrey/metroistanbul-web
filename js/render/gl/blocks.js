import { LIGHT, WINDOWS } from './buildings.js';
import { buffer, program } from './gl.js';
const FOLDER = 'data/blocks/';
const BYTES = 8;
const AT_ONCE = 4;
const KEPT = { phone: 14, computer: 40 };
const MOST = { phone: 22_000, computer: 60_000 };
const LEAST = 3;
const SHADOWS_FROM = 1.6;
const AGAIN = 20_000;
const VERTEX = `
layout(location = 0) in vec3 a_corner;  // along its width, its depth (-.5 … .5), up 0–1
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_at;      // in the cell, 0–1
layout(location = 3) in vec4 a_box;     // width, depth (half metres), which way, height (metres)
uniform vec4 u_cell;   // its south-west corner, its sides (map units)
uniform vec4 u_how;    // px a metre up, 1: its shadow, opacity, how much of the windows shows
uniform vec4 u_size;   // px a metre, map units a metre, px wide where one begins to rise
out vec3 v_normal;
out vec3 v_p;          // metres along, up; a number of its own
out float v_roof;
void main() {
  vec2 middle = u_cell.xy + a_at * u_cell.zw;
  vec2 wide = a_box.xy * .5;
  float px = sqrt(wide.x * wide.y) * u_size.x / max((cam * vec4((middle + view.xy) / view.z, 0., 1.)).w, .3);
  float rise = smoothstep(u_size.z, u_size.z * 1.5, px);
  float turn = a_box.z * 3.14159265 / 256.;
  vec2 u = vec2(cos(turn), -sin(turn));
  vec2 v = vec2(u.y, -u.x);
  vec2 at = middle + (u * a_corner.x * wide.x + v * a_corner.y * wide.y) * u_size.y;
  float tall = a_box.w * a_corner.z;
  float up = tall * u_how.x * rise;
  if (u_how.y > .5) {
    at -= sun.xy / max(sun.z, .6) * up * view.z;
    up = 0.;
  }
  gl_Position = rise <= 0. ? vec4(2., 2., 2., 1.) : place(at, up);
  v_normal = vec3(u * a_normal.x + v * a_normal.y, a_normal.z);
  v_p = vec3((abs(a_normal.x) > .5 ? a_corner.y * wide.y : a_corner.x * wide.x) + 200., tall, fract(dot(a_at, vec2(173.1, 91.7))));
  v_roof = a_normal.z;
}`;
const FRAGMENT = `
in vec3 v_normal;
in vec3 v_p;
in float v_roof;
${LIGHT}
${WINDOWS}
void main() {
  if (u_how.y > .5) { color = vec4(0., 0., 0., sun.w * u_how.z * (1. - haze.a * smoothstep(1.45, 3.2, v_far))); return; }
  vec3 c = v_roof > .5 ? shaded(u_roof.rgb * (1. + (v_p.z - .5) * .1), vec3(0., 0., 1.)) : windowed(shaded(u_wall.rgb * (1. + (v_p.z - .5) * .12), v_normal));
  color = vec4(hazed(c), 1.);
}`;
function box() {
const v = [-0.5, -0.5, 1, 0, 0, 1, 0.5, -0.5, 1, 0, 0, 1, 0.5, 0.5, 1, 0, 0, 1, -0.5, 0.5, 1, 0, 0, 1];
for (const [[ax, ay], [bx, by], n] of [[[-0.5, -0.5], [0.5, -0.5], [0, -1]], [[0.5, -0.5], [0.5, 0.5], [1, 0]], [[0.5, 0.5], [-0.5, 0.5], [0, 1]], [[-0.5, 0.5], [-0.5, -0.5], [-1, 0]]]) {
for (const [x, y, z] of [[ax, ay, 0], [bx, by, 0], [bx, by, 1], [ax, ay, 1]]) v.push(x, y, z, ...n, 0);
}
return { corners: new Float32Array(v), index: new Uint16Array([0, 1, 2, 3, 4].flatMap((k) => [0, 1, 2, 0, 2, 3].map((i) => 4 * k + i))) };
}
export function createBlocks(gl, { project, fixed, metresPerUnit, stands, onPhone, redraw }) {
const kind = onPhone ? 'phone' : 'computer';
const paint = program(gl, VERTEX, FRAGMENT);
const shape = box();
const corners = buffer(gl, shape.corners);
const index = buffer(gl, shape.index, { index: true });
const count = shape.index.length;
let files = null;
let failed = -Infinity;
let coming = 0;
let least = LEAST;
let shown = [];
let frame = 0;
async function fetched(url, how) {
const r = await fetch(url);
if (!r.ok) throw new Error(`${r.status} ${url}`);
return r[how]();
}
async function load(work) {
coming++;
try {
await work();
} catch (err) {
failed = performance.now();
console.warn('City blocks unavailable', err);
}
coming--;
redraw();
}
const rect = (south, west, height, width) => {
const [x, y] = project(west, south);
const [x1, y1] = project(west + width, south + height);
return [x - fixed.x, y1 - fixed.y, x1 - x, y - y1];
};
let size = null;
async function list() {
const { size: [lat, lng], cells, files: names } = await fetched(`${FOLDER}index.json`, 'json');
size = { lat, lng, cells };
files = names.map((name) => {
const [row, col] = name.split('_').map(Number);
return { name, row, col, box: rect(row * lat, col * lng, lat, lng), cells: null, buffer: null, rise: 0, seen: 0, coming: false };
});
}
async function fill(file) {
file.coming = true;
let data;
try {
data = await fetched(`${FOLDER}${file.name}.bin`, 'arrayBuffer');
} finally {
file.coming = false;
}
if (gl.isContextLost()) return;
const k = size.cells;
const counts = new Uint32Array(data, 0, k * k);
const bytes = new Uint8Array(data, k * k * 4);
const places = new Uint16Array(data, k * k * 4);
let from = 0;
const cells = [...counts].map((n, c) => {
const cell = { n, from, box: rect((file.row + Math.floor(c / k) / k) * size.lat, (file.col + (c % k) / k) * size.lng, size.lat / k, size.lng / k), areas: new Uint16Array(n) };
const [x, y, w, h] = cell.box;
const close = stands.filter((s) => {
const reach = s.reach / metresPerUnit;
return s.x > x - reach && s.x < x + w + reach && s.y > y - reach && s.y < y + h + reach;
});
for (let i = 0; i < n; i++) {
const at = (from + i) * BYTES;
cell.areas[i] = bytes[at + 4] * bytes[at + 5];
if (!close.length) continue;
const [px, py] = [x + (places[at / 2] / 65536) * w, y + h - (places[at / 2 + 1] / 65536) * h];
if (close.some((s) => s.ground((px - s.x) * metresPerUnit, (py - s.y) * metresPerUnit))) bytes[at + 4] = bytes[at + 5] = 0;
}
from += n;
return cell;
});
file.buffer = buffer(gl, bytes);
for (const cell of cells) {
cell.vao = gl.createVertexArray();
gl.bindVertexArray(cell.vao);
gl.bindBuffer(gl.ARRAY_BUFFER, corners);
for (const [at, offset] of [[0, 0], [1, 12]]) {
gl.enableVertexAttribArray(at);
gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 24, offset);
}
gl.bindBuffer(gl.ARRAY_BUFFER, file.buffer);
for (const [at, parts, type, whole, offset] of [[2, 2, gl.UNSIGNED_SHORT, true, 0], [3, 4, gl.UNSIGNED_BYTE, false, 4]]) {
gl.enableVertexAttribArray(at);
gl.vertexAttribPointer(at, parts, type, whole, BYTES, cell.from * BYTES + offset);
gl.vertexAttribDivisor(at, 1);
}
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
gl.bindVertexArray(null);
}
gl.bindBuffer(gl.ARRAY_BUFFER, null);
file.cells = cells;
file.rise = 0;
}
function drop(file) {
for (const cell of file.cells) gl.deleteVertexArray(cell.vao);
gl.deleteBuffer(file.buffer);
file.cells = file.buffer = null;
}
function larger(areas, than) {
let [lo, hi] = [0, areas.length];
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (areas[mid] >= than) lo = mid + 1;
else hi = mid;
}
return lo;
}
function all({ metre, wall, roof, windows, alpha = 1 }, shadow) {
if (!shown.length || !paint.ready()) return;
paint.use();
paint.set({ u_wall: wall ?? [0, 0, 0, 0], u_roof: roof ?? [0, 0, 0, 0], u_size: [1 / mppNow, 1 / metresPerUnit, least, 0] });
if (!shadow) gl.enable(gl.CULL_FACE);
let risen = -1;
for (const { cell, n, rise } of shown) {
const { box } = cell;
if (rise !== risen) paint.four('u_how', metre * (risen = rise), shadow, alpha, windows ?? 0);
paint.four('u_cell', box[0], box[1] + box[3], box[2], -box[3]);
gl.bindVertexArray(cell.vao);
gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0, n);
}
gl.disable(gl.CULL_FACE);
}
let mppNow = 1;
let seenFrom = '';
return {
near(camera, mpp, dt) {
const now = performance.now();
const from = `${camera.x}|${camera.y}|${camera.upp}|${camera.tilt}|${camera.w}|${camera.h}`;
if (from === seenFrom) return false;
seenFrom = '';
frame++;
mppNow = mpp;
shown = [];
if (!files) {
if (!coming && now - failed > AGAIN) load(list);
return false;
}
let moving = false;
const wanted = [];
let total = 0;
for (const file of files) {
const far = camera.sees(file.box);
if (!far) continue;
file.seen = frame;
if (!file.cells) {
if (!file.coming) wanted.push([far, file]);
continue;
}
if (file.rise < 1) {
file.rise = Math.min(1, file.rise + dt / 450);
moving = true;
}
const rise = file.rise * file.rise * (3 - 2 * file.rise);
for (const cell of file.cells) {
const w = cell.n && camera.sees(cell.box);
if (!w) continue;
const side = 2 * least * mpp * Math.max(w, 0.3);
const n = larger(cell.areas, side * side);
if (!n) continue;
total += n;
shown.push({ cell, n, rise, w });
}
}
shown.sort((a, b) => a.w - b.w);
if (total > MOST[kind]) {
least *= 1.06;
moving = true;
} else if (least > LEAST && total < MOST[kind] * 0.75) {
least = Math.max(LEAST, least / 1.03);
moving = true;
}
if (wanted.length && now - failed > AGAIN) {
wanted.sort((a, b) => a[0] - b[0]);
for (const [, file] of wanted.slice(0, AT_ONCE - coming)) load(() => fill(file));
const kept = files.filter((f) => f.cells);
if (kept.length > KEPT[kind]) kept.filter((f) => f.seen !== frame).sort((a, b) => a.seen - b.seen).slice(0, kept.length - KEPT[kind]).forEach(drop);
}
if (!moving && !wanted.length && !coming) seenFrom = from;
return moving;
},
drawn: () => shown.reduce((sum, s) => sum + s.n, 0),
draw: (how) => all(how, 0),
shadows: (how) => mppNow < SHADOWS_FROM && all(how, 1),
};
}
