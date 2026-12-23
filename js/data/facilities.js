const SHARED = [['M1A', 'M1B']];
export const sameLifts = (a, b) => a === b || SHARED.some((s) => s.includes(a) && s.includes(b));
export async function loadFacilities(url = 'data/facilities.json') {
try {
const res = await fetch(url);
return res.ok ? readFacilities(await res.json()) : null;
} catch {
return null;
}
}
export function readFacilities(doc) {
const byStation = new Map();
const byNumber = new Map();
for (const [id, entries] of Object.entries(doc?.stations ?? {})) {
for (const [number] of entries) byNumber.set(number, id);
byStation.set(id, entries.map(([, line, lifts, escalators, rooms]) => ({ line, lifts, escalators, rooms })).filter((x) => x.lifts || x.escalators || x.rooms));
}
return {
of: (id) => byStation.get(id) ?? [],
faults(equipment, id = null) {
const out = [];
for (const x of equipment?.list ?? []) {
const at = byNumber.get(x.station);
if (at && (id === null || at === id)) out.push({ id: at, line: x.line, kind: x.kind, since: x.since, state: x.state });
}
return out;
},
};
}
export function liftsOnTheWay(plan, facilities, equipment, label = (code) => code) {
if (!plan || !facilities || !equipment) return [];
const used = new Map();
const use = (id, code) => (used.get(id) ?? used.set(id, new Set()).get(id)).add(label(code));
for (const leg of plan.legs) {
if (leg.kind !== 'ride') continue;
use(leg.from, leg.line.code);
use(leg.to, leg.line.code);
}
const out = [];
for (const [id, lines] of used) {
const on = (code) => [...lines].some((l) => sameLifts(l, code));
const broken = facilities.faults(equipment, id).filter((x) => x.kind === 'lift' && on(x.line));
if (!broken.length) continue;
const lifts = facilities.of(id).filter((x) => on(x.line)).reduce((n, x) => n + x.lifts, 0);
out.push({ id, lines: [...new Set(broken.map((x) => x.line))], out: broken.length, lifts, since: Math.max(...broken.map((x) => x.since ?? 0)) || null });
}
return out;
}
export function liftsToAvoid(facilities, equipment, label = (code) => code) {
const at = new Map();
for (const x of facilities?.faults(equipment) ?? []) if (x.kind === 'lift') (at.get(x.id) ?? at.set(x.id, new Set()).get(x.id)).add(x.line);
if (!at.size) return null;
return (id, code) => [...(at.get(id) ?? [])].some((l) => sameLifts(l, label(code)));
}
