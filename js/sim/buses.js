import { dayNumber, trafficDay } from './calendar.js';
import { BUS } from './config.js';
const DAY = 86400;
const dayType = (t) => dayNumber(Math.floor(t / DAY));
const roadDay = (t) => trafficDay(Math.floor(t / DAY));
const hourOf = (t) => Math.floor((((t % DAY) + DAY) % DAY) / 3600);
export const busKey = (link) => `${link.code}/${link.dir}`;
export const busPace = (link, t) => (link.pace ? link.pace[roadDay(t)][hourOf(t)] / 100 : 1);
export const busAt = (link, i, dep) => link.stops[i][1] * busPace(link, dep);
export function busesInHour(link, t) {
if (!link.trips) {
const h = hourOf(t);
return h >= 6 && h < 23 ? 3600 / link.headway : 0;
}
return link.trips[dayType(t)][hourOf(t)];
}
const decoded = new WeakMap();
export function busDepartures(link, type) {
if (!link.departs) return null;
let d = decoded.get(link);
if (!d) {
d = link.departs.map((diffs) => {
let m = 0;
return Float64Array.from(diffs, (x) => (m += x) * 60);
});
decoded.set(link, d);
}
return d[type];
}
export const busPaceMax = (link) => paceBounds(link)[1];
const paceRange = new WeakMap();
function paceBounds(link) {
let r = paceRange.get(link);
if (!r) {
const all = link.pace ? link.pace.flat().map((x) => x / 100) : [1];
r = [Math.min(...all), Math.max(...all)];
paceRange.set(link, r);
}
return r;
}
export function nextBus(link, i, t) {
const s = link.stops[i][1];
const [fast, slow] = paceBounds(link);
const from = t - s * slow;
let best = null;
for (let d = Math.floor(from / DAY) - 1; d <= Math.floor(t / DAY) + 2; d++) {
const deps = busDepartures(link, dayType(d * DAY));
const base = d * DAY;
let lo = 0;
let hi = deps.length;
while (lo < hi) {
const mid = (lo + hi) >> 1;
if (base + deps[mid] < from) lo = mid + 1;
else hi = mid;
}
for (let k = lo; k < deps.length; k++) {
const dep = base + deps[k];
if (best && dep + s * fast >= best.time) break;
const time = dep + s * busPace(link, dep);
if (time >= t && (!best || time < best.time)) best = { time, dep, k: d * 1000 + k };
}
if (best && base + DAY + s * fast >= best.time) break;
}
return best;
}
export function busBoard(link, i, t, within = 6 * 3600) {
if (link.departs) {
const next = nextBus(link, i, t);
return next && next.time - t <= within ? next : null;
}
const at = t - busAt(link, i, t - link.stops[i][1]);
const hour0 = Math.floor(at / 3600) * 3600;
for (let h = hour0; h < at + within; h += 3600) {
const n = busesInHour(link, h);
if (n > 0) {
const wait = Math.max(0, h - at) + 1800 / n;
return { time: t + wait, dep: at + wait };
}
}
return null;
}
export function busWait(link, i, t, within = 6 * 3600) {
const b = busBoard(link, i, t, within);
return b ? b.time - t : Infinity;
}
export const busRoom = (link, t) => busesInHour(link, t) * BUS.vehicle * BUS.spare;
