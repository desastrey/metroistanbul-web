const SLOT = 300;
const NOTICE = 60;
export const STRANDED_HOURS = 1;
const SLICE = 30;
export async function findCritical({ network, router, sampleTrip, rate, scale, dayStart, samples = 6000, onProgress = () => {} }) {
let sliceStart = performance.now();
const maybePause = async () => {
if (performance.now() - sliceStart < SLICE) return;
await new Promise((r) => setTimeout(r, 0));
sliceStart = performance.now();
};
const slots = 86400 / SLOT;
const cum = new Float64Array(slots);
let total = 0;
for (let i = 0; i < slots; i++) cum[i] = total += rate(dayStart + (i + 0.5) * SLOT) * SLOT;
const drawTime = () => {
const r = Math.random() * total;
let lo = 0;
let hi = slots - 1;
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (cum[mid] <= r) lo = mid + 1;
else hi = mid;
}
return dayStart + (lo + Math.random()) * SLOT;
};
const pairs = new Map();
let made = 0;
for (let n = 0; n < samples; n++) {
const trip = sampleTrip(drawTime());
if (!trip) continue;
const k = `${trip.origin}>${trip.dest}`;
let p = pairs.get(k);
if (!p) {
const before = router.seconds(trip.origin, trip.dest);
if (before === null) continue;
p = { o: trip.origin, d: trip.dest, w: 0, before };
pairs.set(k, p);
}
p.w++;
made++;
if (n % 500 === 0) await maybePause();
}
if (!made) return null;
const perDay = (total * scale) / made;
const lineOf = new Map(network.lines.map((l) => [l.code, l]));
const indexOf = new Map(network.lines.map((l) => [l.code, new Map(l.stationIds.map((id, i) => [id, i]))]));
const riders = new Map();
for (const p of pairs.values()) {
if (p.o === p.d) continue;
for (const leg of router.route(p.o, p.d) ?? []) {
if (leg.walk) continue;
const line = lineOf.get(leg.line);
const idx = indexOf.get(leg.line);
const i = idx.get(leg.from);
const j = idx.get(leg.to);
const n = line.stationIds.length;
const ks = [];
if (line.loop) for (let k = i; k !== j; k = (k + 1) % n) ks.push(k);
else for (let k = Math.min(i, j); k < Math.max(i, j); k++) ks.push(k);
for (const k of ks) {
const key = `${leg.line}|${k}`;
if (!riders.has(key)) riders.set(key, []);
riders.get(key).push(p);
}
}
}
await maybePause();
const out = [];
let done = 0;
for (const [key, list] of riders) {
const [code, ks] = key.split('|');
const k = Number(ks);
const ids = lineOf.get(code).stationIds;
const a = ids[k];
const b = ids[(k + 1) % ids.length];
const closed = router.closing(code, a, b);
let ride = 0;
let affected = 0;
let extra = 0;
let stranded = 0;
for (const p of list) {
ride += p.w;
const after = closed.seconds(p.o, p.d);
if (after === null) stranded += p.w;
else if (after - p.before >= NOTICE) {
affected += p.w;
extra += p.w * (after - p.before);
}
}
const extraHours = (extra / 3600) * perDay;
out.push({
code,
a,
b,
k,
riders: ride * perDay,
affected: affected * perDay,
extraMinutes: affected ? extra / affected / 60 : 0,
extraHours,
stranded: stranded * perDay,
hours: extraHours + stranded * perDay * STRANDED_HOURS,
});
done++;
onProgress(done / riders.size);
await maybePause();
}
out.sort((x, y) => y.hours - x.hours);
return { stretches: out, trips: total * scale };
}
