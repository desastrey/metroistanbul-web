import { BUS, CHANGE_TIME, FERRY, TRANSFER_PENALTY } from './config.js';
import { busKey } from './buses.js';
import { changeSeconds } from '../data/loader.js';
export function createRouter(network, services, { skipBuses = null } = {}) {
const nodeOf = new Map();
const nodeStation = [];
const nodeCode = [];
const key = (stationId, code) => {
const k = `${stationId}|${code}`;
let n = nodeOf.get(k);
if (n === undefined) {
n = nodeStation.length;
nodeOf.set(k, n);
nodeStation.push(stationId);
nodeCode.push(code);
}
return n;
};
const adj = [];
const edges = [];
const addEdge = (a, b, w, hop = null) => {
const e = { id: edges.length, from: a, to: b, w, hop, ride: -1 };
edges.push(e);
(adj[a] ??= []).push(e);
return e;
};
const indexOnLine = new Map();
for (const line of network.lines) {
indexOnLine.set(line.code, new Map(line.stationIds.map((id, i) => [id, i])));
}
const rideOut = new Map();
const rides = [];
for (const svc of services) {
const stops = svc.profile.stops;
const k = svc.line.type === 'ferry' ? FERRY.ride : 1;
for (let i = 0; i < stops.length - 1; i++) {
const w = (stops[i + 1].arrive - stops[i].arrive) * k;
const from = key(stops[i].station.id, svc.line.code);
const e = addEdge(from, key(stops[i + 1].station.id, svc.line.code), w);
e.ride = rides.length;
rides.push([svc, i, e]);
const at = `${svc.dirKey}|${stops[i].station.id}`;
if (!rideOut.has(at)) rideOut.set(at, []);
rideOut.get(at).push(e);
}
}
const ways = new Map();
const hops = new Map();
const offer = (a, b, seconds, weight, bus = null) => {
const k = `${a}>${b}`;
const hop = { seconds, weight, bus };
if (!ways.has(k)) ways.set(k, []);
const list = ways.get(k);
const same = list.findIndex((h) => (h.bus ? h.bus.link === bus?.link : !bus));
if (same < 0) list.push(hop);
else if (list[same].weight > weight) list[same] = hop;
if (!hops.has(k) || hops.get(k).weight > weight) hops.set(k, hop);
};
for (const { between: [a, b], seconds } of network.walks ?? []) {
offer(a, b, seconds, seconds + TRANSFER_PENALTY);
offer(b, a, seconds, seconds + TRANSFER_PENALTY);
}
for (const link of network.buses ?? []) {
if (skipBuses?.has(busKey(link))) continue;
const wait = link.headway / 2 + BUS.access;
for (let i = 0; i < link.stops.length; i++) {
for (let j = i + 1; j < link.stops.length; j++) {
const [a, ta] = link.stops[i];
const [b, tb] = link.stops[j];
if (a === b) continue;
const seconds = Math.round(tb - ta + wait);
offer(a, b, seconds, seconds + BUS.penalty, { code: link.code, link, i, ride: tb - ta });
}
}
}
const lineByCode = new Map(network.lines.map((l) => [l.code, l]));
const boardWait = new Map(
network.lines.map((l) => [l.code, l.type === 'ferry' ? Math.max(0, (l.headway ?? 0) / 2 - FERRY.waitFree) : 0]),
);
const hopEdges = new Set();
const busEdges = new Map();
for (const [k, list] of ways) {
const [a, b] = k.split('>');
for (const hop of list) {
for (const la of network.stations.get(a).lines) {
for (const lb of network.stations.get(b).lines) {
if (la === lb) continue;
const e = addEdge(key(a, la), key(b, lb), hop.weight + boardWait.get(lb), hop);
hopEdges.add(e);
if (hop.bus) {
const bk = busKey(hop.bus.link);
if (!busEdges.has(bk)) busEdges.set(bk, []);
busEdges.get(bk).push(e);
}
}
}
}
}
const pier = (id) => network.stations.get(id).lines.every((code) => lineByCode.get(code).type === 'ferry');
for (const st of network.stations.values()) {
for (const l1 of st.lines) {
for (const l2 of st.lines) {
if (l1 !== l2) addEdge(key(st.id, l1), key(st.id, l2), TRANSFER_PENALTY + changeSeconds(st, l1, l2) - CHANGE_TIME + boardWait.get(l2));
}
}
}
const nodesAt = new Map();
for (const st of network.stations.values()) nodesAt.set(st.id, st.lines.map((code) => key(st.id, code)));
const sameLine = new Map();
function sameLineHops(code) {
if (!sameLine.has(code)) {
const idx = indexOnLine.get(code);
const list = [];
for (const [k, hop] of hops) {
const [a, b] = k.split('>');
if (idx.has(a) && idx.has(b)) list.push({ from: key(a, code), to: key(b, code), ia: idx.get(a), ib: idx.get(b), w: hop.weight + boardWait.get(code) });
}
sameLine.set(code, list);
}
return sameLine.get(code);
}
const csrs = [null, null];
function graph(all) {
return (csrs[all ? 1 : 0] ??= flatGraph(all));
}
function flatGraph(all) {
const N = nodeStation.length;
const leaving = Array.from({ length: N }, (_, n) => adj[n] ?? []);
if (!all) {
leaving.forEach((list, n) => {
const best = new Map();
for (const e of list) if (e.ride < 0 && !(best.get(e.to)?.w <= e.w)) best.set(e.to, e);
leaving[n] = list.filter((e) => e.ride >= 0 || best.get(e.to) === e);
});
}
const M = leaving.reduce((sum, list) => sum + list.length, 0);
const first = new Int32Array(N + 1);
const edgeId = new Int32Array(M);
const edgeTo = new Int32Array(M);
const edgeW = new Float64Array(M);
const edgeRide = new Int32Array(M);
const edgeHop = new Uint8Array(M);
let m = 0;
for (let n = 0; n < N; n++) {
first[n] = m;
for (const e of leaving[n]) {
edgeId[m] = e.id;
edgeTo[m] = e.to;
edgeW[m] = e.w;
edgeRide[m] = e.ride;
edgeHop[m] = hopEdges.has(e) ? 1 : 0;
m++;
}
}
first[N] = m;
return { N, first, edgeId, edgeTo, edgeW, edgeRide, edgeHop };
}
let heapD = new Float64Array(0);
let heapN = new Int32Array(0);
function shortestPaths(origin, blocked = null, extra = null, weight = null, everyBus = false) {
const { N, first, edgeId, edgeTo, edgeW, edgeRide, edgeHop } = graph(everyBus);
const dist = new Float64Array(N).fill(Infinity);
const prev = new Int32Array(N).fill(-1);
const via = new Int32Array(N).fill(-1);
let hd = heapD;
let hn = heapN;
let len = 0;
const push = (d, n) => {
if (len === hd.length) {
heapD = new Float64Array(2 * len + 1024);
heapN = new Int32Array(2 * len + 1024);
heapD.set(hd);
heapN.set(hn);
hd = heapD;
hn = heapN;
}
let i = len++;
while (i > 0) {
const p = (i - 1) >> 1;
if (hd[p] <= d) break;
hd[i] = hd[p];
hn[i] = hn[p];
i = p;
}
hd[i] = d;
hn[i] = n;
};
let popD = 0;
const pop = () => {
popD = hd[0];
const top = hn[0];
len--;
const lastD = hd[len];
const lastN = hn[len];
if (len) {
let i = 0;
for (;;) {
let m = 2 * i + 1;
if (m >= len) break;
if (m + 1 < len && hd[m + 1] < hd[m]) m++;
if (hd[m] >= lastD) break;
hd[i] = hd[m];
hn[i] = hn[m];
i = m;
}
hd[i] = lastD;
hn[i] = lastN;
}
return top;
};
const startNodes = new Set();
for (const n of nodesAt.get(origin)) {
const code = nodeCode[n];
startNodes.add(n);
dist[n] = boardWait.get(code);
push(boardWait.get(code), n);
}
const fromPier = pier(origin);
while (len) {
const u = pop();
const d = popD;
if (d > dist[u]) continue;
const atStart = fromPier && startNodes.has(u);
for (let k = first[u], end = first[u + 1]; k < end; k++) {
if (blocked !== null && blocked[edgeId[k]] === 1) continue;
if (atStart && edgeHop[k] === 1) continue;
const to = edgeTo[k];
const nd = d + (weight !== null && edgeRide[k] >= 0 ? weight[edgeRide[k]] : edgeW[k]);
if (nd < dist[to]) {
dist[to] = nd;
prev[to] = u;
via[to] = edgeId[k];
push(nd, to);
}
}
const more = atStart ? null : extra?.get(u);
if (more) {
for (const e of more) {
const nd = d + e.w;
if (nd < dist[e.to]) {
dist[e.to] = nd;
prev[e.to] = u;
via[e.to] = -1;
push(nd, e.to);
}
}
}
}
return { dist, prev, via };
}
function secondsIn({ dist }, dest) {
let best = Infinity;
for (const n of nodesAt.get(dest) ?? []) best = Math.min(best, dist[n]);
return best === Infinity ? null : best;
}
function search({ dist }, dest) {
let end = -1;
let best = Infinity;
const nodes = nodesAt.get(dest);
for (let k = 0; k < nodes.length; k++) {
const n = nodes[k];
if (dist[n] < best) {
best = dist[n];
end = n;
}
}
return end;
}
function toLegs(end, prev, via) {
const keys = [];
for (let n = end; n >= 0; n = prev[n]) keys.push(n);
keys.reverse();
const nodes = keys.map((n) => [nodeStation[n], nodeCode[n]]);
const legs = [];
let start = nodes[0];
for (let i = 1; i <= nodes.length; i++) {
const cur = nodes[i];
const prevNode = nodes[i - 1];
if (!cur || cur[1] !== prevNode[1]) {
if (prevNode[0] !== start[0]) {
const line = lineByCode.get(start[1]);
const idx = indexOnLine.get(start[1]);
const dir = line.loop || idx.get(prevNode[0]) > idx.get(start[0]) ? 0 : 1;
legs.push({ line: start[1], svcId: `${start[1]}-${dir}`, from: start[0], to: prevNode[0] });
}
if (cur && cur[0] !== prevNode[0]) {
const hop = (via[keys[i]] >= 0 ? edges[via[keys[i]]].hop : null) ?? hops.get(`${prevNode[0]}>${cur[0]}`);
const bus = hop.bus ? { bus: hop.bus.code, link: hop.bus.link, at: hop.bus.i, ride: hop.bus.ride } : {};
legs.push({ walk: true, from: prevNode[0], to: cur[0], seconds: hop.seconds, ...bus });
}
start = cur;
}
}
return legs;
}
function view(blocked, weight = null, parent = null, everyBus = false) {
const trees = new Map();
const cache = new Map();
function own(origin) {
let t = trees.get(origin);
if (!t) {
t = shortestPaths(origin, blocked, null, weight, everyBus);
trees.set(origin, t);
}
return t;
}
const crossed = new Map();
function crosses(t, end) {
let known = crossed.get(t);
if (!known) crossed.set(t, (known = new Uint8Array(t.prev.length)));
let n = end;
while (known[n] === 0 && t.prev[n] >= 0 && blocked[t.via[n]] !== 1) n = t.prev[n];
const is = known[n] || (t.prev[n] >= 0 ? 2 : 1);
for (let m = end; m !== n; m = t.prev[m]) known[m] = is;
known[n] = is;
return is === 2;
}
let endAt = -1;
function tree(origin, dest) {
if (parent) {
const t = parent.tree(origin);
endAt = search(t, dest);
if (endAt < 0 || !crosses(t, endAt)) return t;
}
const t = own(origin);
endAt = search(t, dest);
return t;
}
return {
weight,
tree: (origin) => own(origin),
cost(origin, dest) {
if (origin === dest) return { seconds: 0, changes: 0 };
const t = tree(origin, dest);
const end = endAt;
if (end < 0) return null;
const { prev } = t;
const known = (t.changes ??= new Uint8Array(prev.length));
if (known[end] === 0) {
const way = [];
let n = end;
for (; known[n] === 0 && prev[n] >= 0; n = prev[n]) way.push(n);
if (known[n] === 0) known[n] = 1;
for (let i = way.length - 1; i >= 0; i--) known[way[i]] = known[prev[way[i]]] + (nodeCode[way[i]] !== nodeCode[prev[way[i]]] ? 1 : 0);
}
return { seconds: t.dist[end], changes: known[end] - 1 };
},
seconds(origin, dest) {
if (origin === dest) return 0;
return secondsIn(tree(origin, dest), dest);
},
route(origin, dest) {
if (origin === dest) return null;
let known = cache.get(origin);
if (!known) cache.set(origin, (known = new Map()));
let legs = known.get(dest);
if (legs === undefined) {
const t = tree(origin, dest);
legs = endAt < 0 ? null : t !== trees.get(origin) ? parent.route(origin, dest) : toLegs(endAt, t.prev, t.via);
known.set(dest, legs);
}
return legs;
},
};
}
let fanned = null;
function fan(origin, groupOf, each) {
if (fanned?.groupOf !== groupOf) {
const place = new Map([...network.stations.keys()].map((id, i) => [id, i]));
const group = Int32Array.from(nodeCode, (code) => groupOf.get(code));
fanned = { groupOf, group, gate: Int32Array.from(nodeStation, (id, n) => group[n] * place.size + place.get(id)) };
}
const { group, gate } = fanned;
const t = all.tree(origin);
const { prev } = t;
const gates = [];
let j = -1;
for (const id of network.stations.keys()) {
j++;
const end = id === origin ? -1 : search(t, id);
if (end < 0) continue;
let count = 0;
let changes = 0;
let riding = -1;
let boarded = -1;
for (let n = end, u = prev[n]; u >= 0; n = u, u = prev[n]) {
if (nodeCode[u] !== nodeCode[n]) {
changes++;
continue;
}
if (group[n] !== riding) {
if (riding >= 0) gates[count++] = boarded;
gates[count++] = gate[n];
riding = group[n];
}
boarded = gate[u];
}
if (riding >= 0) gates[count++] = boarded;
each(j, t.dist[end], changes, gates, count);
}
}
let into = null;
function edgesInto(id) {
if (!into) {
into = new Map();
for (const e of edges) {
const st = nodeStation[e.to];
if (!into.has(st)) into.set(st, []);
into.get(st).push(e);
}
}
return into.get(id) ?? [];
}
const all = view(null);
const views = new Map();
const VIEWS = 12;
const crowded = new Map();
function unblocked(crowd) {
if (!crowd) return all;
let v = crowded.get(crowd.key);
if (!v) {
const weight = new Float64Array(rides.length);
for (const [svc, i, e] of rides) weight[e.ride] = e.w * crowd.factor(svc, i);
v = view(null, weight);
if (crowded.size >= 2) crowded.delete(crowded.keys().next().value);
crowded.set(crowd.key, v);
}
return v;
}
return {
has: (id) => network.stations.has(id),
lineOf: (code) => lineByCode.get(code),
cost: all.cost,
seconds: all.seconds,
route: all.route,
fan,
without(stops, buses = [], crowd = null) {
if (!stops.length && !buses.length && !crowd) return all;
const k = stops.map(([dirKey, id]) => `${dirKey}|${id}`).join(',') + ';' + buses.join(',') + ';' + (crowd?.key ?? '');
let v = views.get(k);
if (v) views.delete(k);
else {
let blocked = null;
const block = (e) => ((blocked ??= new Uint8Array(edges.length))[e.id] = 1);
for (const [dirKey, id] of stops) for (const e of dirKey === '' ? edgesInto(id) : (rideOut.get(`${dirKey}|${id}`) ?? [])) block(e);
for (const bk of buses) for (const e of busEdges.get(bk) ?? []) block(e);
const parent = unblocked(crowd);
v = blocked ? view(blocked, parent.weight, parent, buses.length > 0) : parent;
if (views.size >= VIEWS) views.delete(views.keys().next().value);
}
views.set(k, v);
return v;
},
closing(code, a, b) {
const blocked = new Uint8Array(edges.length);
for (const [u, v] of [[key(a, code), key(b, code)], [key(b, code), key(a, code)]]) {
for (const e of adj[u] ?? []) if (e.to === v) blocked[e.id] = 1;
}
const extra = new Map();
if (!lineByCode.get(code)?.loop) {
const cut = Math.min(indexOnLine.get(code).get(a), indexOnLine.get(code).get(b));
for (const hop of sameLineHops(code)) {
if ((hop.ia <= cut) === (hop.ib <= cut)) continue;
if (!extra.has(hop.from)) extra.set(hop.from, []);
extra.get(hop.from).push({ to: hop.to, w: hop.w });
}
}
const own = new Map();
return {
seconds(origin, dest) {
if (origin === dest) return 0;
if (!own.has(origin)) own.set(origin, shortestPaths(origin, blocked, extra));
return secondsIn(own.get(origin), dest);
},
};
},
};
}
