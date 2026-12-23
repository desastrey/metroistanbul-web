import { cancelledAt, DAY, startsOn } from './scheduler.js';
const hm = (s) => {
const [h, m] = s.split(':').map(Number);
return h * 3600 + m * 60;
};
export const SEA_WEATHER = [
{
id: 'fog',
name: 'Fog',
from: '05:30',
to: '11:00',
allFerries: true,
ships: true,
look: 'fog',
note: 'Thick fog on a winter morning: every ferry stays at the pier and the Bosphorus is closed to ships until it lifts.',
},
{
id: 'lodos',
name: 'Lodos gale',
from: '13:00',
to: '23:30',
piers: ['kadikoy-iskele', 'haydarpasa-iskele', 'moda-iskele', 'bostanci-iskele', 'maltepe-iskele', 'kartal-iskele', 'kinaliada-iskele', 'burgazada-iskele', 'heybeliada-iskele', 'buyukada-iskele'],
cablecars: true,
look: 'rain',
note: 'A south-west gale over the Sea of Marmara: the boats from Kadıköy, Moda, Bostancı, Maltepe and Kartal and to the islands are canceled, and the cable cars stop.',
},
{
id: 'poyraz',
name: 'Poyraz gale',
from: '06:00',
to: '16:00',
piers: ['yenikoy-iskele', 'beykoz-iskele', 'buyukdere-iskele', 'sariyer-iskele', 'rumeli-kavagi-iskele', 'anadolu-kavagi-iskele', 'poyraz-iskele'],
cablecars: true,
look: 'rain',
note: 'A north-east gale from the Black Sea: the boats to the upper Bosphorus (Yeniköy, Beykoz, Sarıyer, the Kavaks, Poyraz) are canceled, and the cable cars stop.',
},
];
export const SEA_CLIMATE = {
fog: { chance: [0.15, 0.12, 0.08, 0.05, 0.02, 0.01, 0, 0, 0.01, 0.05, 0.1, 0.15], start: ['04:30', '07:30'], hours: [2, 6] },
lodos: { chance: [0.08, 0.08, 0.06, 0.03, 0.01, 0, 0, 0, 0.01, 0.03, 0.06, 0.08], start: ['05:00', '16:00'], hours: [6, 15] },
poyraz: { chance: [0.05, 0.05, 0.04, 0.02, 0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.04, 0.05], start: ['04:00', '14:00'], hours: [5, 12] },
};
function rng(seed) {
let a = seed >>> 0;
return () => {
a = (a + 0x6d2b79f5) >>> 0;
let x = Math.imul(a ^ (a >>> 15), 1 | a);
x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};
}
export function linesStopped(lines, w) {
if (!w) return [];
const piers = new Set(w.piers ?? []);
return lines
.filter((l) => (l.type === 'ferry' && (w.allFerries || l.stationIds.some((id) => piers.has(id)))) || (l.type === 'cablecar' && w.cablecars))
.map((l) => l.code);
}
export function createSeaWeather(services, lines, { mode = 'season', month = 1, forecast = () => null } = {}) {
const byId = new Map(SEA_WEATHER.map((w) => [w.id, w]));
const stopsOf = new Map(SEA_WEATHER.map((w) => [w.id, linesStopped(lines, w)]));
const days = new Map();
let shownDay = null;
function spellsOf(d) {
const base = d * DAY;
const spell = (kind, t0, t1) => ({ id: `${d}:${kind.id}`, kind, t0, t1, lines: stopsOf.get(kind.id) });
if (mode === 'off') return [];
if (byId.has(mode)) {
const kind = byId.get(mode);
return [spell(kind, base + hm(kind.from), base + hm(kind.to))];
}
const real = forecast(d);
if (real) {
return real.filter((x) => x.stop).map((x) => ({ ...spell(byId.get(x.id), base + x.stop[0], base + x.stop[1]), id: `${d}:${x.id}:${x.stop[0]}`, peak: x.peak }));
}
const r = rng(Math.imul(d + 1000, 2654435761) ^ (month * 40503));
for (const kind of SEA_WEATHER) {
const c = SEA_CLIMATE[kind.id];
if (!(r() < c.chance[month - 1])) continue;
const [a, b] = c.start.map(hm);
const t0 = base + Math.round((a + r() * (b - a)) / 300) * 300;
const len = Math.round(((c.hours[0] + r() * (c.hours[1] - c.hours[0])) * 3600) / 300) * 300;
return [spell(kind, t0, t0 + len)];
}
return [];
}
function apply() {
const spans = new Map();
for (const list of days.values()) {
for (const s of list) for (const code of s.lines) (spans.get(code) ?? spans.set(code, []).get(code)).push([s.t0, s.t1]);
}
for (const svc of services) svc.cancel = spans.get(svc.line.code) ?? null;
}
function ensure(t) {
const d = Math.floor(t / DAY);
if (d === shownDay) return false;
shownDay = d;
let changed = false;
for (const x of days.keys()) {
if (x < d - 1 || x > d + 1) {
if (days.get(x).length) changed = true;
days.delete(x);
}
}
for (const x of [d - 1, d, d + 1]) {
if (days.has(x)) continue;
const list = spellsOf(x);
days.set(x, list);
if (list.length) changed = true;
}
if (changed) apply();
return changed;
}
function reset() {
days.clear();
shownDay = null;
apply();
}
const all = () => [...days.values()].flat();
return {
get mode() {
return mode;
},
setMode(m) {
mode = m === 'off' || byId.has(m) ? m : 'season';
reset();
},
setMonth(m) {
month = m;
reset();
},
restart: () => reset(),
ensure,
at: (t) => all().find((s) => s.t0 <= t && t < s.t1) ?? null,
on: (d) => all().filter((s) => s.t1 > d * DAY && s.t0 < (d + 1) * DAY).sort((a, b) => a.t0 - b.t0),
risks(d) {
const real = mode === 'season' ? forecast(d) : null;
return real?.map((x) => ({ id: `${d}:${x.id}:${x.from}`, kind: byId.get(x.id), t0: d * DAY + x.from, t1: d * DAY + x.to, lines: stopsOf.get(x.id), peak: x.peak, likely: x.stop !== null })) ?? null;
},
next(t, ahead = 21) {
const d0 = Math.floor(t / DAY);
for (let d = d0; d <= d0 + ahead; d++) {
const s = (days.get(d) ?? spellsOf(d)).find((x) => x.t0 > t);
if (s) return s;
}
return null;
},
chance() {
const m = month - 1;
return 1 - SEA_WEATHER.reduce((p, w) => p * (1 - SEA_CLIMATE[w.id].chance[m]), 1);
},
sailings(d) {
let n = 0;
for (const svc of services) {
if (!svc.cancel || svc.line.type !== 'ferry') continue;
const base = d * DAY;
for (const s of startsOn(svc, d)) if (cancelledAt(svc, base + s)) n++;
}
return n;
},
};
}
