import { crowdColor } from './mapRenderer.js';
const MIN_WAITING = 5;
const WIDE = { perRoot: 5.2, most: 180, across: 6 };
const PHONE = { below: 700, perRoot: 2.7, most: 80, across: 4, apart: 26 };
const STAY = 1.4;
const CALM = '#5ec8ff';
export function createColumns({ stations, counts, level, only }) {
let on = true;
let shown = new Set();
return {
setVisible(v) {
on = v;
},
list(camera, width) {
if (!on) return [];
let list = [];
const some = only();
for (const [id, n] of counts()) {
if (n < MIN_WAITING || (some && !some.has(id))) continue;
const { x, y } = stations.get(id);
const p = camera.at(x, y);
if (p) list.push({ id, x, y, p, n });
}
const look = width < PHONE.below ? PHONE : WIDE;
if (look === PHONE) {
const rank = (c) => c.n * (shown.has(c.id) ? STAY : 1);
list.sort((a, b) => rank(b) - rank(a));
const kept = [];
for (const c of list) {
const apart = PHONE.apart * Math.min(1.5, Math.max(0.6, 1 / c.p[2]));
if (!kept.some((k) => Math.abs(k.p[0] - c.p[0]) < apart && Math.abs(k.p[1] - c.p[1]) < apart)) kept.push(c);
}
shown = new Set(kept.map((c) => c.id));
list = kept;
}
return list.map(({ id, x, y, n }) => ({ x, y, tall: Math.min(look.most, look.perRoot * Math.sqrt(n)), across: look.across, color: crowdColor(level(id)) ?? CALM }));
},
};
}
