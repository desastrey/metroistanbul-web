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
