import { fareOf, passOn, todayInIstanbul } from '../sim/fares.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { formatTL, formatEta } from './labels.js';
const key = 'metroistanbul.passengerKit';
let data = { balance: 50000, entries: [], visited: {}, pass: null };
try {
const saved = JSON.parse(localStorage.getItem(key));
if (saved && Number.isFinite(saved.balance) && Array.isArray(saved.entries) && saved.visited) data = saved;
} catch {}
const btn = (label, onclick) => h('button', { type: 'button', onclick }, label);
const money = (amount) => formatTL(amount / 100);
const save = () => { try { localStorage.setItem(key, JSON.stringify(data)); } catch {} };
const valid = () => data.pass?.until > Date.now() && data.pass.left > 0;
function entry(label, amount, units = 0) {
data.balance += amount;
data.entries.unshift({ label, amount, units });
data.entries.length = Math.min(100, data.entries.length);
save();
}
export function wallet(box) {
const plan = passOn('full');
function render(message = '') {
const add = (amount) => btn('+ ' + formatTL(amount), () => {
entry(t('Top up'), amount * 100);
render();
});
box.replaceChildren(
h('div', { className: 'kit-card' }, h('small', {}, t('Simulated İstanbulkart')), h('strong', {}, money(data.balance)),
valid() ? t('{n} credits left · {date}', { n: data.pass.left, date: new Date(data.pass.until).toLocaleDateString() }) : t('Pay per ride')),
h('div', { className: 'kit-add' }, add(100), add(500), add(5000)),
valid() ? btn(t('Cancel pass without refund'), () => {
data.pass = null;
entry(t('Pass canceled'), 0);
render();
}) : btn(t('30-day pass · {n} credits · {cost}', { n: plan.limit, cost: formatTL(plan.price) }), () => {
if (data.balance < plan.price * 100) return render(t('Insufficient balance'));
data.pass = { until: Date.now() + 30 * 86400000, left: plan.limit };
entry(t('Monthly pass'), -Math.round(plan.price * 100));
render();
}),
h('p', { role: 'status' }, message || t('Only for passenger mode. No real payments.')),
h('h3', {}, t('Card history')),
data.entries.map(({ label, amount, units }) => h('div', { className: 'kit-row' },
h('span', {}, label), h('b', {}, units ? t('{n} credits', { n: units }) : money(amount)))));
}
render();
}
export function visit(station, ctx) {
data.visited[station.id] = { name: station.name, district: ctx.passengers.areaOf?.(station.id)?.district };
save();
}
export function tap(legs, leg, ctx) {
const date = ctx.dateOf?.(legs[0]?.board ?? leg.board) ?? todayInIstanbul();
const base = fareOf({ legs }, 'full', date);
const price = (ride) => {
const fare = fareOf({ legs: [...legs, ride] }, 'full', date);
const last = fare.legs.at(-1);
const prior = last?.index < legs.length ? base.legs.at(-1)?.limits ?? 0 : 0;
return { cost: Math.round((fare.total - base.total) * 100), units: last?.limits == null ? null : Math.max(0, last.limits - prior) };
};
const { cost, units } = price(leg);
const use = valid() && units && data.pass.left >= units;
if (!use && data.balance < cost) return null;
if (use) data.pass.left -= units;
const origin = leg.stops[0].station;
visit(origin, ctx);
entry(leg.line.code + ' · ' + origin.name, use ? 0 : -cost, use ? -units : 0);
return (actual) => {
const final = price(actual);
const refund = use ? units - final.units : cost - final.cost;
if (refund > 0) {
if (use) data.pass.left += refund;
entry(t('Fare refund'), use ? 0 : refund, use ? refund : 0);
}
visit(actual.stops.at(-1).station, ctx);
};
}
export function passport(box) {
const stops = Object.values(data.visited);
const districts = [...new Set(stops.map((s) => s.district).filter(Boolean))];
box.append(h('div', { className: 'kit-card passport' }, h('small', {}, t('Discovery passport')),
h('strong', {}, t('{n} stations visited', { n: stops.length })), districts.join(' · ')),
h('p', {}, t('Board and get off in passenger mode to collect stamps.')),
h('div', { className: 'kit-add' }, [1, 5, 15, 50].map((n) =>
h('span', { className: stops.length >= n ? 'earned' : '' }, (stops.length >= n ? '★ ' : '☆ ') + n))),
...stops.reverse().map((s) => h('div', { className: 'kit-row' }, s.name, h('b', {}, s.district))));
}
export function onboardScreen() {
const head = h('strong');
const strip = h('div', { className: 'kit-strip' });
const transfers = h('span');
const box = h('div', { className: 'kit-screen', hidden: true }, head, strip, transfers);
let previous;
function update(tr, svc) {
box.hidden = !tr.next;
if (!tr.next) return;
const next = tr.next;
const text = t('Next: {name} · {eta}', { name: next.name, eta: formatEta(tr.nextIn) });
if (head.textContent !== text) head.textContent = text;
if (next !== previous) {
previous = next;
box.style.setProperty('--route-color', svc.line.color);
transfers.textContent = next.lines.filter((code) => code !== svc.line.code).join(' · ');
strip.replaceChildren(...svc.profile.stops.slice(tr.stopIndex, tr.stopIndex + 4).map(({ station }) =>
h('span', { className: station === next ? 'upcoming' : '' }, station.name)));
}
strip.style.setProperty('--progress', (tr.fraction ?? 0) * 100 + '%');
}
return { box, update };
}
function stationDrawing(station, site, level, zoom) {
const ns = 'http://www.w3.org/2000/svg';
const svg = (parent, name, props) => {
const el = document.createElementNS(ns, name);
for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);
parent?.append(el);
return el;
};
const map = svg(null, 'svg', { viewBox: '0 0 360 175', class: 'kit-drawing', 'aria-hidden': true });
const local = ([lng, lat]) => [(lng - station.lng) * .755, station.lat - lat];
const gates = site?.entrances ?? [];
const paths = site?.platforms ?? [];
const points = [...gates, ...paths.flat()].map(local);
const scale = Math.min(...points.map(([x,y]) => Math.min(152 / Math.abs(x), 66 / Math.abs(y))), 120000);
const project = (p) => {
const [x,y] = local(p);
return [180 + x * scale, 88 + y * scale];
};
function path(points, color, width) {
svg(map, 'polyline', { points: points.map((p) => p.join(',')).join(' '), stroke: color,
'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', fill: 'none' });
}
if (level === 1) {
svg(map, 'rect', { x: 18, y: 14, width: 324, height: 148, rx: 18, fill: '#798fa430', stroke: '#808e99' });
for (let x = 92; x <= 276; x += 23) {
svg(map, 'rect', { x, y: 62, width: 11, height: 49, rx: 4, fill: '#728398' });
svg(map, 'circle', { cx: x + 5, cy: 101, r: 3, fill: '#62facf' });
}
path([[51, 138],[81, 138],[81, 41],[285,41]], '#14b8a6', 4);
path([[275,34],[285,41],[275,48]], '#14b8a6', 4);
} else {
paths.forEach((line) => path(line.map(project), level === 2 ? '#1fa99c' : '#8394a880', level === 2 ? 7 : 3));
if (level === 2 && !paths.length) {
path([[20, 55],[340, 55]], '#1fa99c', 9);
path([[20, 121],[340, 121]], '#1fa99c', 9);
}
svg(map, 'circle', { cx: 180, cy: 88, r: 6, stroke: 'currentColor', fill: '#15aa91', 'stroke-width': 2 });
const labels = [];
if (!level) gates.forEach((gate, i) => {
const [x, y] = project(gate);
let cx = x, cy = y;
for (let n = 1; n <= 180 && labels.some(([a,b]) => Math.hypot(a - cx, b - cy) < 27); n++) {
const r = 27 * Math.ceil(n / 16);
cx = Math.max(14, Math.min(346, x + r * Math.cos(n * 2.4)));
cy = Math.max(14, Math.min(161, y + r * Math.sin(n * 2.4)));
}
labels.push([cx, cy]);
if (cx !== x || cy !== y) {
path([[x,y],[cx,cy]], 'currentColor', 1);
svg(map, 'circle', { cx: x, cy: y, r: 2, fill: 'currentColor' });
}
const group = svg(map, 'g', { cursor: 'pointer' });
svg(group, 'circle', { cx, cy, r: 12, fill: '#1461ab', stroke: '#fff' });
svg(group, 'text', { x: cx, y: cy + 4, 'text-anchor': 'middle', fill: 'white' }).textContent = i + 1;
group.onclick = () => zoom(gate);
});
}
return map;
}
export function floorPlan(station, ctx, selectLine) {
const dialog = h('dialog', { className: 'workspace', ariaLabel: station.name });
const box = h('div', { className: 'ws-content' });
const site = ctx.siteOf(station.id);
const levels = [t('Street level'), t('Ticket hall'), t('Platforms')];
const plan = h('div', { className: 'kit-floor' });
const status = h('p', { role: 'status' });
const tabs = h('div', { className: 'kit-add' });
const move = (i, via = '') => {
[...tabs.children].forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
status.textContent = [via, levels[i]].filter(Boolean).join(' → ');
const zoom = ([lng, lat]) => { dialog.close(); ctx.zoomToSite({ lng, lat }); };
plan.replaceChildren(stationDrawing(station, site, i, zoom));
if (i === 0) {
(site?.entrances ?? []).forEach((gate, j) => {
const [, , ref, name] = gate;
plan.append(btn((j + 1) + ' · ' + (name || [t('Entrance'), ref].join(' ')), () => zoom(gate)));
});
if (!site?.entrances.length) plan.append(t('No mapped entrance'));
} else if (i === 1) plan.append(h('strong', {}, t('Turnstiles')));
else for (const code of station.lines) plan.append(btn(code, () => {
dialog.close();
selectLine(code);
}));
const links = h('div', { className: 'floor-links' });
for (const next of [i - 1, i + 1].filter((j) => levels[j])) {
for (const link of [t('Elevator'), t('Escalator')]) links.append(btn((next > i ? '↓ ' : '↑ ') + link, () => move(next, link)));
}
plan.append(links);
};
levels.forEach((s, i) => tabs.append(btn(s, () => move(i))));
move(1);
box.append(tabs, plan, status, h('p', {}, t('Illustrative floors and connections. Select a mapped entrance to see it outside.')));
dialog.append(h('header', {}, h('h2', {}, station.name), btn(t('Close'), () => dialog.close())), box);
document.body.append(dialog);
dialog.onclose = () => dialog.remove();
dialog.showModal();
}
