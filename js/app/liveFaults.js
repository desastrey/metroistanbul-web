import { closureKey } from '../data/closures.js';
import { t as tr } from '../ui/i18n.js';
const STORE = 'metroistanbul.tried';
const CHECK = 60 * 1000;
const MOST = 86400;
const keyOf = (c) => closureKey({ ...c, hours: null, days: null });
export function createLiveFaults(hub) {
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
}
const shut = new Set(closedNowAll.map(keyOf));
tried = tried.filter((x) => shut.has(x.key));
const keep = () => {
try {
sessionStorage.setItem(STORE, JSON.stringify(tried));
} catch {
}
};
const late = [];
function tryClosure(c, until = null) {
const key = keyOf(c);
tried = tried.filter((x) => x.key !== key);
if (until) tried.push({ name: until, at: Date.now(), key });
keep();
setClosures([...closedNowAll.filter((x) => keyOf(x) !== key), c], { now: true });
}
function tryDelays({ line, a, b, minutes, since }, until = null) {
goRealTime();
const on = network.lines.find((l) => l.code === line);
const ago = Math.max(0, (Date.now() - since) / 1000);
const inc = incidents.slowDown({ line: on, a, b, delay: minutes * 60, t0: clock.time - ago, t1: clock.time + MOST, listed: Boolean(until) });
if (!inc) return;
if (until) late.push({ name: until, at: Date.now(), inc, offset: clock.time - Date.now() / 1000 });
incidentsChanged();
}
function checkFaults() {
const now = officialNow?.now();
if (!now || document.hidden) return;
const over = (x) => now.at > x.at && !now.lines.some((l) => l.line === x.name);
for (const x of late.filter(over)) {
late.splice(late.indexOf(x), 1);
if (!incidents.byId(x.inc.id)) continue;
incidents.resolve(x.inc, Math.min(x.inc.t1, Date.now() / 1000 + x.offset));
incidentsChanged();
showToast(tr('{line}: Metro İstanbul no longer lists the fault, so its delays end here too', { line: x.name }));
}
if (guide?.active() || player?.playing() || document.activeElement?.matches('input, select, textarea')) return;
const done = tried.filter(over);
if (!done.length) return;
tried = tried.filter((x) => !done.includes(x));
keep();
try {
sessionStorage.setItem(`${STORE}.over`, JSON.stringify(done.map((x) => x.name)));
} catch {
}
setClosures(closedNowAll.filter((c) => !done.some((x) => x.key === keyOf(c))));
}
try {
const names = JSON.parse(sessionStorage.getItem(`${STORE}.over`));
sessionStorage.removeItem(`${STORE}.over`);
if (names?.length) setTimeout(() => showToast(tr('{line}: Metro İstanbul no longer lists the fault, so it is open here again', { line: names.join(', ') })), 1000);
} catch {
}
keep();
setInterval(checkFaults, CHECK);
setTimeout(checkFaults, 3000);
}
