// The way to work in the morning and home later: which of the two it is now, and when to set off.
//
// commuteOf(tod, workday) -> 'work' | 'home' | null   tod: s from midnight; workday: neither a
//   weekend nor a public holiday
// waysOn(plan, now, n) -> [{ leave, arrive, plan }]   the next n ways, each setting off as late as it
//   can; plan(t) -> a plan from t on (planner.js) or null

const HOUR = 3600;
const MORNING = [4 * HOUR, 12 * HOUR]; // to work; home from its end on
const TRIES = 4; // ways looked at beyond n (one is dropped when a later one gets there as soon)
const FAR = 3 * HOUR; // s: nothing that sets off later than this is a way for now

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
    if (out.length && p.arrive <= out.at(-1).arrive) out.pop(); // (sets off later, there as soon)
    else if (out.length === n) break;
    out.push({ leave, arrive: p.arrive, plan: p });
    t = leave + 60;
  }
  return out;
}
