const names = ['Galata Kulesi', 'Kız Kulesi', 'Ayasofya'];
const long = ['Sultanahmet Camii', 'Dolmabahçe Sarayı', 'Haydarpaşa Garı', 'Çamlıca Kulesi'];
const stone = [206, 177, 142], ivory = [240, 220, 185], lead = [95, 119, 131];
const brick = [200, 121, 91], slate = [65, 78, 89], gold = [248, 188, 82];
const white = [236, 234, 228], steel = [150, 160, 168], asphalt = [112, 118, 124], glass = [128, 152, 170];
const DECK = 7;
const BRIDGES = {
'15 Temmuz Şehitler Köprüsü': { length: 1556, main: 1082, width: 32, turn: -52, tall: 101 },
'Fatih Sultan Mehmet Köprüsü': { length: 1161, main: 1088, width: 39, turn: 3, tall: 101 },
'Yavuz Sultan Selim Köprüsü': { length: 1983, main: 1408, width: 58, turn: -31, tall: 258, stays: true },
'Galata Köprüsü': { length: 460, width: 42, turn: 61.4, piers: 11 },
'Atatürk Köprüsü': { length: 509, width: 25, turn: 32, piers: 12 },
};
const kept = new Map();
function modelOf(name) {
if (!names.includes(name) && !long.includes(name) && !(name in BRIDGES)) return null;
if (!kept.has(name)) kept.set(name, build(name));
return kept.get(name);
}
export const landmarkFaces = (name) => modelOf(name)?.faces ?? null;
export const landmarkHeight = (name) => landmarkFaces(name).reduce((top, f) => f.points.reduce((t, p) => Math.max(t, p[2]), top), 0);
export const trueToScale = (name) => long.includes(name) || name in BRIDGES;
export function landmarkGround(name) {
const { feet } = modelOf(name);
return (east, south) => feet.some((f) => {
const [x, y] = [east - f.x, south - f.y];
return Math.abs(x * f.cos - y * f.sin) <= f.w / 2 + 3 && Math.abs(x * f.sin + y * f.cos) <= f.d / 2 + 3;
});
}
function build(name) {
const faces = [];
const feet = [];
let middle = [0, 0];
const face = (points, color, window = false) => faces.push({ points, color, window, middle });
function turned(degrees, make) {
const [from, foot] = [faces.length, feet.length];
make();
const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
const at = ([x, y]) => [x * cos + y * sin, y * cos - x * sin];
for (const f of faces.slice(from)) {
f.points = f.points.map((p) => [...at(p), p[2]]);
f.middle = at(f.middle);
}
for (const f of feet.slice(foot)) {
[f.x, f.y] = at([f.x, f.y]);
[f.cos, f.sin] = [cos, sin];
}
}
function block(x, y, z, w, d, h, color, roof = lead) {
middle = [x, y];
if (z === 0) feet.push({ x, y, w, d, cos: 1, sin: 0 });
const at = (i, j, up) => [x + (i * w) / 2, y + (j * d) / 2, z + up];
for (const [a, b] of [[[-1, 1], [1, 1]], [[1, 1], [1, -1]], [[1, -1], [-1, -1]], [[-1, -1], [-1, 1]]]) {
face([at(...a, 0), at(...b, 0), at(...b, h), at(...a, h)], color);
}
face([at(-1, 1, h), at(1, 1, h), at(1, -1, h), at(-1, -1, h)], roof);
}
function turn(x, y, profile, n = 16) {
middle = [x, y];
if (profile[0][1] === 0) feet.push({ x, y, w: 1.8 * profile[0][0], d: 1.8 * profile[0][0], cos: 1, sin: 0 });
const vertex = (i, r, z) => [x + r * Math.cos((i * 2 * Math.PI) / n), y + r * Math.sin((i * 2 * Math.PI) / n), z];
for (let j = 1; j < profile.length; j++) {
const [r, z] = profile[j - 1];
const [s, h, color] = profile[j];
for (let i = 0; i < n; i++) {
const corners = [vertex(i, r, z), vertex(i + 1, r, z), vertex(i + 1, s, h), vertex(i, s, h)];
face(r === 0 ? corners.slice(1) : s === 0 ? corners.slice(0, 3) : corners, color);
}
}
}
function windows(x, y, z, r, count, h) {
middle = [x, y];
for (let i = 0; i < count; i++) {
const angle = (Math.PI * (i + 0.5)) / count;
const [a, b] = [x + r * Math.cos(angle), y + r * Math.sin(angle)];
const w = (r / count) * 0.68;
const [u, v] = [-Math.sin(angle) * w, Math.cos(angle) * w];
face([[a - u, b - v, z], [a + u, b + v, z], [a + u, b + v, z + h * 0.74], [a, b, z + h], [a - u, b - v, z + h * 0.74]], ivory, true);
}
}
function spire(x, y, z) {
turn(x, y, [[1.2, z], [1.2, z + 3, gold], [0, z + 7, gold]], 8);
}
function panes(x, y, z, w, d, rows, every, [wide, high] = [1.6, 2.6], floor = 5.5) {
middle = [x, y];
for (const [length, off, along] of [[w, d / 2, 0], [w, -d / 2, 0], [d, w / 2, 1], [d, -w / 2, 1]]) {
const count = Math.floor((length - 1.5) / every);
for (let i = 0; i < count; i++) {
const m = (i - (count - 1) / 2) * every;
const at = (a, up) => (along ? [x + off, y + a, up] : [x + a, y + off, up]);
for (let row = 0; row < rows; row++) {
const up = z + 1.8 + row * floor;
face([at(m - wide / 2, up), at(m + wide / 2, up), at(m + wide / 2, up + high), at(m - wide / 2, up + high)], ivory, true);
}
}
}
}
function hip(x, y, z, w, d, h, color) {
middle = [x, y];
const [a, b] = [w / 2, d / 2];
const [i, j] = w > d ? [a - b, 0] : [0, b - a];
const [p, q] = [[x - i, y - j, z + h], [x + i, y + j, z + h]];
const [nw, ne, se, sw] = [[x - a, y - b, z], [x + a, y - b, z], [x + a, y + b, z], [x - a, y + b, z]];
if (w > d) for (const f of [[nw, ne, q, p], [sw, se, q, p], [nw, sw, p], [ne, se, q]]) face(f, color);
else for (const f of [[nw, sw, q, p], [ne, se, q, p], [nw, ne, p], [sw, se, q]]) face(f, color);
}
const minaret = (x, y, tall = 63, r = 1) => {
const k = tall / 63;
turn(x, y, [[3.6 * r, 0], [3.6 * r, 8 * k, stone], [2.2 * r, 11 * k, ivory], [1.8 * r, 41 * k, ivory], [3.4 * r, 43 * k, stone], [3.4 * r, 45 * k, ivory], [1.6 * r, 45 * k, lead], [1.6 * r, 51 * k, stone], [2.1 * r, 51 * k, lead], [0, tall, slate]], 10);
};
const dome = (x, y, z, r) => {
turn(x, y, [[r, z], [r, z + 4, ivory], [r * 1.04, z + 5, lead], [r * 0.94, z + 5 + r * 0.24, lead], [r * 0.72, z + 5 + r * 0.52, lead], [r * 0.4, z + 5 + r * 0.68, lead], [0, z + 5 + r * 0.75, lead]]);
windows(x, y, z, r, 10, 3.3);
};
function rope([x, y, z], [u, v, w], thick, color) {
middle = [(x + u) / 2, (y + v) / 2 + 1];
const t = thick / 2;
face([[x, y, z - t], [u, v, w - t], [u, v, w + t], [x, y, z + t]], color);
face([[x, y - t, z], [u, v - t, w], [u, v + t, w], [x, y + t, z]], color);
}
function bridge({ length, main = 0, width, tall = 0, stays, piers = 0 }) {
const parts = Math.ceil(length / 120);
for (let i = 0; i < parts; i++) block(((i + 0.5) / parts - 0.5) * length, 0, DECK - 3, length / parts, width, 3, steel, asphalt);
for (let i = 0; i < piers; i++) for (const side of [-0.3, 0.3]) block(((i + 1) / (piers + 1) - 0.5) * length, side * width, 0.1, 6, width * 0.22, DECK - 3.1, stone);
if (!main) {
if (width > 30) for (const x of [-26, 26]) for (const y of [-1, 1]) block(x, y * (width / 2 - 2), DECK, 5, 4, 7, white, lead);
return;
}
const edge = width / 2 - 1;
const top = DECK + tall;
for (const x of [-main / 2, main / 2]) {
for (const y of [-edge, edge]) {
if (stays) {
for (const [a, b] of [[-4, -4], [4, -4], [4, 4], [-4, 4]].map((p, i, all) => [p, all[(i + 1) % 4]])) {
middle = [x, y];
face([[x + a[0], y + a[1], 0], [x + b[0], y + b[1], 0], [x + b[0] * 0.7, y * 0.3 + b[1] * 0.7, top], [x + a[0] * 0.7, y * 0.3 + a[1] * 0.7, top]], white);
}
} else block(x, y, 0, 6.5, 6.5, top, steel, steel);
}
for (const up of stays ? [0.12, 0.72] : [0.5, 0.92]) block(x, 0, DECK + tall * up, 5, 2 * edge * (stays ? 1 - 0.7 * up : 1), 5, stays ? white : steel, steel);
}
for (const side of [-1, 1]) {
const y = side * edge;
const high = stays ? y * 0.34 : y;
const count = 36;
const cable = (i) => {
const f = (2 * i) / count - 1;
return [(f * main) / 2, high + (y - high) * (1 - f * f), DECK + 3 + (tall - 4) * f * f];
};
for (let i = 0; i < count; i++) rope(cable(i), cable(i + 1), 1.6, steel);
for (let i = 1; i < count; i++) if (!stays || (i > 9 && i < 27)) rope(cable(i), [cable(i)[0], y, DECK], 0.5, steel);
for (const end of [-1, 1]) {
rope([(end * main) / 2, high, top - 1], [(end * length) / 2, y, DECK], 1.6, steel);
if (stays) {
for (let i = 1; i <= 10; i++) {
const from = [(end * main) / 2, high, DECK + tall * (0.5 + 0.045 * i)];
rope(from, [end * (main / 2 - i * 32), y, DECK], 0.7, white);
rope(from, [end * (main / 2 + (i / 10) * (length - main) * 0.48), y, DECK], 0.7, white);
}
}
}
}
}
if (name in BRIDGES) turned(BRIDGES[name].turn, () => bridge(BRIDGES[name]));
else if (name === 'Sultanahmet Camii') {
turned(228, () => {
const [x, y] = [11, -11];
for (const u of [-28, 28]) {
for (const v of [-27, 27]) minaret(x + u, y - 9 + v, 64, 0.75);
minaret(x + u, y + 74, 54, 0.75);
}
block(x, y - 9, 0, 56, 52, 17, stone);
panes(x, y - 9, 0, 56, 52, 2, 5.5, [1.8, 3.6], 7.5);
block(x, y - 9, 17, 46, 43, 6, ivory);
block(x, y - 9, 23, 27, 27, 7, stone);
for (const [u, v] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) dome(x + u * 14, y - 9 + v * 14, 17, 11);
for (const u of [-1, 1]) for (const v of [-1, 1]) {
dome(x + u * 20, y - 9 + v * 19, 15, 4.5);
turn(x + u * 13.5, y - 9 + v * 13.5, [[2.4, 23], [2.4, 36, ivory], [2.8, 36, lead], [0, 40, lead]], 8);
}
dome(x, y - 9, 29, 12);
spire(x, y - 9, 42);
const [near, far] = [y + 17, y + 74];
for (const v of [near + 3.5, far - 3.5]) block(x, v, 0, 55, 7, 11, stone);
for (const u of [-24, 24]) block(x + u, (near + far) / 2, 0, 7, far - near - 14, 11, stone);
for (let i = 0; i < 8; i++) for (const v of [near + 3.5, far - 3.5]) turn(x + (i - 3.5) * 6.9, v, [[2.7, 11], [2.2, 12.6, lead], [0, 13.6, lead]], 8);
for (let i = 1; i < 7; i++) for (const u of [-24, 24]) turn(x + u, near + 3.5 + i * 7.1, [[2.7, 11], [2.2, 12.6, lead], [0, 13.6, lead]], 8);
block(x, (near + far) / 2, 0, 7, 7, 6, ivory);
});
} else if (name === 'Dolmabahçe Sarayı') {
turned(21, () => {
const wing = (x, y, w, d, h, rows) => {
block(x, y, 0, w, d, h, white, ivory);
panes(x, y, 0, w, d, rows, 5);
hip(x, y, h, w - 2, d - 2, 4, lead);
};
wing(-81, 11, 98, 38, 14, 2);
for (const x of [-122, -39]) wing(x, 11, 13, 45, 16, 2);
wing(-81, 11, 28, 45, 17, 2);
wing(13, 3, 91, 44, 15, 2);
block(16, 7, 0, 47, 58, 25, white, ivory);
panes(16, 7, 0, 47, 58, 3, 6, [2.4, 5], 7.5);
hip(16, 7, 25, 45, 56, 6, lead);
turn(16, 7, [[13, 27], [12, 31, white], [8, 34.5, lead], [0, 36, lead]]);
wing(109, 11, 98, 37, 14, 2);
for (const x of [66, 109, 152]) wing(x, 12, 14, 44, 16, 2);
wing(138, -57, 33, 98, 14, 2);
});
} else if (name === 'Haydarpaşa Garı') {
turned(37, () => {
for (const [x, y, w, d] of [[-28, 0, 20, 72], [12, 28, 60, 18], [-5.5, -27.5, 25, 17]]) {
block(x, y, 0, w, d, 23, stone, slate);
panes(x, y, 0, w, d, 4, 4.4, [1.7, 3], 5.4);
hip(x, y, 23, w + 1, d + 1, 10, slate);
}
block(-37, 0, 0, 5, 18, 30, ivory, slate);
panes(-37, 0, 0, 5, 18, 5, 4.4, [1.7, 3], 5.4);
for (const y of [-31, 31]) turn(-38, y, [[5.4, 0], [5.2, 28, stone], [6, 29, ivory], [5, 33, slate], [0.5, 45, slate], [0, 48, lead]]);
});
} else if (name === 'Çamlıca Kulesi') {
turn(0, 0, [[24, 0], [22, 4, white], [13, 9, glass], [8.5, 22, white], [7.5, 60, white], [7.5, 95, white], [10, 118, glass], [13, 142, glass], [13.5, 156, white], [11, 172, glass], [8.5, 184, white], [9.5, 194, glass], [11.5, 206, glass], [10, 216, white], [6, 224, white], [3.2, 230, steel], [2.8, 290, steel], [1.6, 291, steel], [1.3, 340, brick], [0.6, 341, steel], [0, 369, white]], 20);
for (const [z, r] of [[146, 13.6], [198, 10.6]]) windows(0, 0, z, r, 12, 5);
} else if (name === names[0]) {
turn(0, 0, [[10, 0], [9, 4, slate], [8.5, 35, stone], [10, 37, ivory], [10, 39, slate], [8.5, 40, ivory], [8.5, 45, stone], [10, 46, lead], [0.6, 64, slate]]);
for (const z of [7, 17, 27, 40]) windows(0, 0, z, 8.7, z === 40 ? 10 : 5, 4);
spire(0, 0, 62);
} else if (name === names[1]) {
turn(0, 0, [[20, 0], [19, 1.8, stone], [0, 1.8, ivory]]);
block(-4, 0, 2, 23, 14, 7, ivory, brick);
block(5, 0, 2, 11, 11, 14, stone, ivory);
block(5, 0, 16, 13, 13, 1, slate);
block(5, 0, 17, 9, 9, 5, ivory);
windows(5, 4.6, 18, 4, 4, 3);
turn(5, 0, [[6, 22], [5, 23, lead], [3, 25, lead], [2, 29, slate], [0, 31, lead]]);
block(5, 0, 30, 0.42, 0.42, 9, ivory);
face([[5, 0, 39], [13, 0, 38], [13, 0, 35], [5, 0, 36]], [218, 51, 50]);
} else {
for (const x of [-36, 36]) for (const y of [-26, 26]) minaret(x, y);
block(0, 0, 0, 66, 49, 18, brick);
block(0, 0, 18, 38, 35, 16, stone);
for (const x of [-22, 22]) dome(x, 0, 18, 12);
dome(0, 0, 34, 17);
spire(0, 0, 51);
for (const x of [-15, 15]) block(x, 18, 0, 7, 9, 33, ivory);
for (const x of [-24, 0, 24]) dome(x, 22, 13, 8);
}
return { faces, feet };
}
