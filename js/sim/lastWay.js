import { onOwn } from './points.js';
import { DAY } from './scheduler.js';
const HOUR = 3600;
export const NIGHT_OVER = 4.5 * HOUR;
const LONGER = 25 * 60;
const ROUND = 2 * HOUR;
const WAIT = 1.5 * HOUR;
const USUAL = [15, 18, 21];
const EVENING = 21;
const QUIET = 25;
const LATE = 28;
const NOON = 12;
export const nightOf = (now) => Math.floor((now - NIGHT_OVER) / DAY);
export function* searchLastWay(plan, night) {
const at = (hour) => night * DAY + hour * HOUR;
const leaveOf = (p, t) => Math.max(t, p.leaveBy ?? p.depart);
const onFoot = (p) => p.legs.every(onOwn);
let usual = null;
for (const hour of USUAL) {
const p = plan(at(hour));
yield;
const took = p && p.arrive - leaveOf(p, at(hour));
if (p && !(usual?.took <= took)) usual = { took, plan: p };
}
if (!usual) return { kind: 'none' };
if (onFoot(usual.plan)) return { kind: 'walk', plan: usual.plan };
let walk = null;
let after = null;
const way = (t) => {
const p = plan(t);
if (!p) return null;
if (onFoot(p)) {
walk = p.duration;
return null;
}
const leave = leaveOf(p, t);
const took = p.arrive - leave;
if (leave - t > WAIT) return null;
if (took <= usual.took + LONGER) return { leave, plan: p };
if (took <= usual.took + ROUND) after = took;
return null;
};
let last = null;
for (let hour = EVENING; hour <= LATE; hour++) {
after = null;
const w = way(at(hour));
yield;
if (w) last = { hour, ...w };
else if (hour >= QUIET) break;
}
for (let hour = EVENING - 1; !last && hour >= NOON; hour--) {
const w = way(at(hour));
yield;
if (w) last = { hour, ...w };
}
if (!last) return { kind: 'none' };
if (last.hour === LATE) return { kind: 'night', plan: last.plan };
const later = after;
let lo = at(last.hour);
let hi = at(last.hour + 1);
while (hi - lo > 240) {
const mid = Math.floor((lo + hi) / 120) * 60;
const w = way(mid);
yield;
if (w) [lo, last] = [mid, w];
else hi = mid;
}
for (;;) {
const w = way(last.leave + 60);
yield;
if (!w) break;
last = w;
}
return { kind: 'last', leave: last.leave, plan: last.plan, after: later, walk };
}
export function lastWay(plan, night) {
const search = searchLastWay(plan, night);
for (;;) {
const { done, value } = search.next();
if (done) return value;
}
}
