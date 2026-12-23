const LATE_DROP = 10 * 60;
const BANNER_MS = 60_000;
export function createReminders({ clock, t: tr, wrap }) {
const list = new Map();
let timer = null;
const banner = document.createElement('div');
banner.className = 'reminder-pop';
banner.hidden = true;
banner.setAttribute('role', 'alert');
wrap.append(banner);
let bannerTimer = null;
banner.addEventListener('click', (e) => {
if (e.target.closest('[data-act="close"]')) banner.hidden = true;
});
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function notify(title, body = '') {
banner.innerHTML = `<span class="rp-icon" aria-hidden="true">🔔</span><div class="rp-text"><strong>${esc(title)}</strong>${body ? `<span>${esc(body)}</span>` : ''}</div><button type="button" data-act="close" aria-label="${esc(tr('Close'))}">✕</button>`;
banner.hidden = false;
clearTimeout(bannerTimer);
bannerTimer = setTimeout(() => (banner.hidden = true), BANNER_MS);
navigator.vibrate?.([200, 100, 200]);
if ('Notification' in window && Notification.permission === 'granted') {
try {
new Notification(title, { body, tag: title, icon: 'icons/icon-192.png' });
} catch {
}
}
}
function ask() {
if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}
function fire(r) {
list.delete(r.key);
notify(r.title, r.body);
r.fired?.();
}
function tick() {
const now = clock.time;
for (const r of [...list.values()]) {
if (now < r.at) continue;
if (now - r.at > LATE_DROP) list.delete(r.key);
else fire(r);
}
arm();
}
let armedFor = null;
function arm() {
const next = [...list.values()].sort((a, b) => a.at - b.at)[0];
const live = clock.playing && clock.speed === 1;
const want = next && live ? `${next.key}@${Math.round(next.at - clock.time)}` : null;
if (want && armedFor && armedFor.key === next.key && Math.abs(armedFor.due - (performance.now() + (next.at - clock.time) * 1000)) < 5000) return;
clearTimeout(timer);
timer = null;
armedFor = null;
if (!want) return;
const ms = Math.max(0, (next.at - clock.time) * 1000);
armedFor = { key: next.key, due: performance.now() + ms };
timer = setTimeout(() => {
armedFor = null;
if (list.get(next.key) === next) fire(next);
arm();
}, ms);
}
return {
add(r) {
list.set(r.key, r);
arm();
},
remove(key) {
list.delete(key);
arm();
},
removeWhere(prefix) {
for (const key of [...list.keys()]) if (key.startsWith(prefix)) list.delete(key);
arm();
},
get: (key) => list.get(key) ?? null,
notify,
tick,
ask,
};
}
