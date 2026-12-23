const FROM = [[30, 200], [20, 100], [15, 50], [10, 20], [0, 1]];
const STRONG = [500, 200, 60];
export function createBusRoutes(layer, net, { project, metresPerUnit }) {
const { hops, hopFrom, hopTo, patterns, pStart, seqHop, depStart, ptStart, ptLng, ptLat, lng, lat } = net;
const busy = new Uint32Array(hops);
for (let p = 0; p < patterns; p++) {
const n = depStart[p * 3 + 1] - depStart[p * 3];
for (let s = pStart[p]; s < pStart[p + 1] - 1; s++) busy[seqHop[s]] += n;
}
const ends = new Float64Array(hops * 4);
for (let h = 0; h < hops; h++) ends.set([...project(lng[hopFrom[h]], lat[hopFrom[h]]), ...project(lng[hopTo[h]], lat[hopTo[h]])], h * 4);
const text = new Array(hops);
function pathOf(h) {
if (text[h]) return text[h];
const at = (x, y) => project(x, y).map((v) => v.toFixed(2)).join(',');
const points = [];
for (let k = ptStart[h]; k < ptStart[h + 1]; k++) points.push(at(ptLng[k] / 1e5, ptLat[k] / 1e5));
if (points.length < 2) points.splice(0, 1, at(lng[hopFrom[h]], lat[hopFrom[h]]), at(lng[hopTo[h]], lat[hopTo[h]]));
return (text[h] = `M${points.join('L')}`);
}
const paths = [...STRONG, 0].map((_, k) => {
const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
path.setAttribute('class', `bus-route b${k}`);
return path;
});
function draw({ x0, y0, x1, y1 }, upp) {
const mpp = upp * metresPerUnit;
const least = FROM.find(([from]) => mpp > from)?.[1] ?? 1;
const pad = 400 / metresPerUnit;
const d = paths.map(() => []);
for (let h = 0; h < hops; h++) {
if (busy[h] < least) continue;
const o = h * 4;
if (Math.max(ends[o], ends[o + 2]) < x0 - pad || Math.min(ends[o], ends[o + 2]) > x1 + pad) continue;
if (Math.max(ends[o + 1], ends[o + 3]) < y0 - pad || Math.min(ends[o + 1], ends[o + 3]) > y1 + pad) continue;
const k = STRONG.findIndex((n) => busy[h] >= n);
d[k < 0 ? STRONG.length : k].push(pathOf(h));
}
paths.forEach((path, k) => path.setAttribute('d', d[k].join('')));
if (!layer.firstChild) layer.append(...[...paths].reverse());
}
return { draw, clear: () => layer.replaceChildren() };
}
