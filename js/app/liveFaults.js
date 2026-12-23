// A fault Metro İstanbul announces (data/live.js), tried in the simulation (ui/panel/notices.js
// tryForm): a stretch or station closed, or trains running late there (sim/incidents.js slowDown),
// and taken back when Metro İstanbul no longer lists the line.
//
// A closure loads the page again, so what is to be taken back is kept for the browser session:
// [{ name: 'M2', at: when it was tried (ms), key: the closure's (without its hours and days) }]. Delays are
// the page's own: gone when it loads again, like a breakdown.

import { closureKey } from '../data/closures.js';
import { t as tr } from '../ui/i18n.js';

const STORE = 'metroistanbul.tried';
const CHECK = 60 * 1000;
const MOST = 86400; // s: how long delays go on if nobody ends them
const keyOf = (c) => closureKey({ ...c, hours: null, days: null });

export function createLiveFaults(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    tryClosure, tryDelays, checkFaults,
  });
  const {
    clock, closedNowAll, goRealTime, guide, incidents, incidentsChanged, network, officialNow, player, setClosures, showToast,
  } = hub;

  let tried = [];
  try {
    tried = JSON.parse(sessionStorage.getItem(STORE)) ?? [];
  } catch {
    // No session storage: closures stay until they are opened by hand.
  }
  const shut = new Set(closedNowAll.map(keyOf));
  tried = tried.filter((x) => shut.has(x.key));
  const keep = () => {
    try {
      sessionStorage.setItem(STORE, JSON.stringify(tried));
    } catch {
      // (as above)
    }
  };
  const late = []; // { name, at, inc }: delays to take back

  // Closed here too, at the real time and day. until: the line's name if it is to open again
  // when Metro İstanbul stops listing it.
  function tryClosure(c, until = null) {
    const key = keyOf(c);
    tried = tried.filter((x) => x.key !== key);
    if (until) tried.push({ name: until, at: Date.now(), key });
    keep();
    setClosures([...closedNowAll.filter((x) => keyOf(x) !== key), c], { now: true });
  }

  // Trains `minutes` late between a and b (station ids) from `since` (ms) on.
  function tryDelays({ line, a, b, minutes, since }, until = null) {
    goRealTime();
    const on = network.lines.find((l) => l.code === line);
    const ago = Math.max(0, (Date.now() - since) / 1000);
    const inc = incidents.slowDown({ line: on, a, b, delay: minutes * 60, t0: clock.time - ago, t1: clock.time + MOST, listed: Boolean(until) });
    if (!inc) return;
    if (until) late.push({ name: until, at: Date.now(), inc, offset: clock.time - Date.now() / 1000 });
    incidentsChanged();
  }

  // The lines tried whose fault an answer given since then doesn't list any more. (An answer
  // that is too old or didn't come says nothing.)
  function checkFaults() {
    const now = officialNow?.now();
    if (!now || document.hidden) return;
    const over = (x) => now.at > x.at && !now.lines.some((l) => l.line === x.name);
    for (const x of late.filter(over)) {
      late.splice(late.indexOf(x), 1);
      if (!incidents.byId(x.inc.id)) continue;
      // (At the real time, wherever the clock has been moved to since.)
      incidents.resolve(x.inc, Math.min(x.inc.t1, Date.now() / 1000 + x.offset));
      incidentsChanged();
      showToast(tr('{line}: Metro İstanbul no longer lists the fault, so its delays end here too', { line: x.name }));
    }
    // Opening loads the page again: not in the middle of a journey, or under someone typing.
    if (guide?.active() || player?.playing() || document.activeElement?.matches('input, select, textarea')) return;
    const done = tried.filter(over);
    if (!done.length) return;
    tried = tried.filter((x) => !done.includes(x));
    keep();
    try {
      sessionStorage.setItem(`${STORE}.over`, JSON.stringify(done.map((x) => x.name)));
    } catch {
      // Opened without saying so.
    }
    setClosures(closedNowAll.filter((c) => !done.some((x) => x.key === keyOf(c))));
  }

  // Said on the page that loads with the line open again.
  try {
    const names = JSON.parse(sessionStorage.getItem(`${STORE}.over`));
    sessionStorage.removeItem(`${STORE}.over`);
    // (Once the page is up: the parts that say things are still being made.)
    if (names?.length) setTimeout(() => showToast(tr('{line}: Metro İstanbul no longer lists the fault, so it is open here again', { line: names.join(', ') })), 1000);
  } catch {
    // (as above)
  }
  keep();
  setInterval(checkFaults, CHECK);
  setTimeout(checkFaults, 3000);
}
