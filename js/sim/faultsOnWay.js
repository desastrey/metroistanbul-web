import { sameLifts } from '../data/facilities.js';
import { readDelay, readFault } from '../data/faults.js';
const pairOf = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export function readFaults(said, network, label = (code) => code) {
const out = [];
for (const { line, text } of said ?? []) {
const own = network.lines.filter((l) => label(l.code) === line).sort((a, b) => b.stationIds.length - a.stationIds.length);
if (!own.length) continue;
const ids = own[0].stationIds;
const { kind, a, b } = readFault(text, ids.map((id) => network.stations.get(id)));
const closed = kind === 'stretch' || kind === 'station' || kind === 'line';
const on = closed ? network.lines.filter((l) => sameLifts(label(l.code), line)) : own;
const pairs = new Set();
for (let i = ids.indexOf(a); i < ids.indexOf(b); i++) pairs.add(pairOf(ids[i], ids[i + 1]));
if (kind === 'line') for (const l of own) l.stationIds.slice(1).forEach((id, i) => pairs.add(pairOf(l.stationIds[i], id)));
out.push({ line, text, kind, closed, a, b, minutes: readDelay(text), codes: new Set(on.map((l) => l.code)), pairs, sig: `${line}|${kind}|${a}|${b}` });
}
return out;
}
export function hitAt(leg, fault, from = 0) {
if (leg.kind !== 'ride' || !fault.codes.has(leg.line.code)) return -1;
if (fault.kind === 'station') return leg.from === fault.a && from === 0 ? 0 : leg.to === fault.a ? leg.stops.length - 2 : -1;
for (let i = from; i + 1 < leg.stops.length; i++) if (fault.pairs.has(pairOf(leg.stops[i], leg.stops[i + 1]))) return i;
return -1;
}
export function shutOf(faults) {
const stretches = faults.filter((f) => f.kind !== 'station');
const stations = faults.filter((f) => f.kind === 'station');
return {
stretch(svc, i) {
const { stops } = svc.profile;
return stretches.some((f) => f.codes.has(svc.line.code) && f.pairs.has(pairOf(stops[i].station.id, stops[i + 1].station.id)));
},
station: (id, code) => stations.some((f) => f.a === id && f.codes.has(code)),
};
}
