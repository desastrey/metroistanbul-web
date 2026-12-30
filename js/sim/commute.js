import { demandFactor } from './demand.js';
import { currentHeadway } from './scheduler.js';
const HOUR = 3600;
const MORNING = [4 * HOUR, 12 * HOUR];
const TRIES = 4;
const FAR = 3 * HOUR;
export function commuteOf(tod, workday) {
if (!workday || tod < MORNING[0]) return null;
return tod < MORNING[1] ? 'work' : 'home';
}
export function waysOn(plan, now, n = 3) {
const out = [];
let t = now;
for (let i = 0; i < n + TRIES; i++) {
const p = plan(t);
if (!p) break;
const leave = Math.max(t, p.leaveBy ?? p.depart);
if (leave - now > FAR) break;
if (out.length && p.arrive <= out.at(-1).arrive) out.pop();
else if (out.length === n) break;
out.push({ leave, arrive: p.arrive, plan: p });
t = leave + 60;
}
return out;
}
export function* waysAhead(plan, now, { span = 2 * 3600, step = 15 * 60 } = {}) {
const out = [];
for (let t = now; t <= now + span; t += step) {
if (out.length && t <= out.at(-1).leave) continue;
const p = plan(t);
if (!p) continue;
const leave = Math.max(t, p.leaveBy ?? p.depart);
if (leave > now + span + step) break;
if (out.length && p.arrive <= out.at(-1).arrive) out.pop();
out.push({ asked: t, leave, arrive: p.arrive, plan: p });
yield [...out];
}
}
export function crowdScale(svc, now, t) {
const ref = now - 15 * 60;
const [was, will] = [currentHeadway(svc, ref), currentHeadway(svc, t)];
const gap = was && will ? will / was : 1;
const people = demandFactor(ref);
return people > 0 ? Math.min(4, (demandFactor(t) / people) * gap) : 1;
}
