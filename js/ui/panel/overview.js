import { liftsOnTheWay } from '../../data/facilities.js';
import { crowdColor } from '../../render/mapRenderer.js';
import { commuteOf, waysOn } from '../../sim/commute.js';
import { demandFactor } from '../../sim/demand.js';
import { DAY } from '../../sim/scheduler.js';
import { readable } from '../chartKeys.js';
import { createHolidayPanel } from '../holidayPanel.js';
import { monthName, t, tp } from '../i18n.js';
import { ICONS } from '../icons.js';
import { formatCount, lineLabel } from '../labels.js';
import { starName } from '../busSearch.js';
import { createMyPlaces } from '../myPlaces.js';
import { createMyTrips } from '../myTrips.js';
import { createLastWays } from './lastWays.js';
import { SVG_NS, dayWords, h, hhmm, ico, loadColor, patch, pct, rankBar, rowSummary, signed } from './parts.js';
import { expose } from '../../share.js';
export function createOverview(hub) {
Object.assign(hub, {
goNamed, goTo, patchOverview, renderCharts, ridershipSection, showOverview,
});
expose(hub, {
get syncTiles() { return syncTiles; },
get holidayPanel() { return holidayPanel; },
get myPlaces() { return myPlaces; },
get myTrips() { return myTrips; },
get simNote() { return simNote; },
});
const {
badge, busBadge, ctx, dirLabel, disruptions, equipment, facilities, fillLiveTile, handlers, header, lineByCode, liveBadge, liveNow,
liveSection, passengers, root, seaRiskOf, setRoot, spark, stat, stationLink, stations,
} = hub;
function demandLabel(time) {
const f = demandFactor(time);
const hour = (((time % 86400) + 86400) % 86400) / 3600;
if (f >= 2) return `${t(hour < 13 ? 'Morning peak' : 'Evening peak')} · ×${f.toFixed(1)}`;
if (f >= 0.7) return `${t('Normal')} · ×${f.toFixed(1)}`;
return `${t('Quiet')} · ×${f.toFixed(1)}`;
}
function tripMixNote(time) {
const m = passengers.tripMix?.(time);
if (!m) return null;
const toWork = m.toWork >= m.toHome;
const share = toWork ? m.toWork : m.toHome;
if (share < 0.1) return null;
const text = toWork
? '{p}% of trips starting now go from home to work: from residential districts to business districts.'
: '{p}% of trips starting now go from work back home: from business districts to residential districts.';
return h('p', { className: 'p-note muted' }, t(text, { p: Math.round(share * 100) }));
}
const monthLabel = ({ year, month }) => (month ? `${monthName(month)} ${year}` : String(year ?? ''));
function fullBusNote() {
const full = passengers.fullBuses?.() ?? [];
if (!full.length) return null;
const n = full.reduce((a, x) => a + x.n, 0);
const names = full.slice(0, 5).flatMap((x, i) => [i ? ' ' : null, busBadge(x.code)]).filter(Boolean);
if (full.length > 5) names.push(' …');
return h('p', { className: 'p-note muted' }, tp('{n} people found an İETT bus full this hour and went another way: {lines}', { lines: h('span', { className: 'bus-badges' }, names), n: formatCount(n) }));
}
function ridershipNote(time) {
const r = passengers.ridership;
if (!r) return null;
const perHour = Math.round(r.realRate(time) / 1000) * 1000;
return h(
'p',
{ className: 'p-note muted' },
t('From real İstanbulkart boardings (İBB open data, {month}): about {n} people start a journey per hour at this time of day.', {
month: monthLabel(r.from(time)),
n: formatCount(perHour),
}),
);
}
function ridershipChart(station, real, now0, color) {
const r = passengers.ridership;
const W = 288;
const H = 92;
const pad = { l: 2, r: 2, t: 8, b: 16 };
const dayStart = Math.floor(now0 / 86400) * 86400;
const nowH = (now0 - dayStart) / 3600;
const starts = passengers.startsOn(station.id, now0);
const sim = [];
if (starts) {
for (let hr = 0; hr < 24; hr++) {
const from = dayStart + hr * 3600;
if (from < starts.from) continue;
const done = Math.min(1, nowH - hr);
if (done >= 1) sim.push([hr, starts.hours[hr] * r.scale]);
else if (done >= 1 / 6) sim.push([hr, (starts.hours[hr] * r.scale) / done]);
}
}
const max = Math.max(1, ...real.hours, ...sim.map((p) => p[1])) * 1.08;
const bw = (W - pad.l - pad.r) / 24;
const X = (hr) => pad.l + hr * bw;
const Y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
const tipAt = (hr) => {
const simV = sim.find((p) => p[0] === hr)?.[1];
return t('{from}–{to}: {real} from the real entries', { from: String(hr).padStart(2, '0'), to: String((hr + 1) % 24).padStart(2, '0'), real: formatCount(Math.round(real.hours[hr])) }) + (simV !== undefined ? t(', {sim} simulated', { sim: formatCount(Math.round(simV)) }) : '');
};
const bars = real.hours
.map((v, hr) => {
const tip = tipAt(hr);
return `<rect class="hbar${hr === Math.floor(nowH) ? ' now' : ''}" x="${(X(hr) + 1).toFixed(1)}" y="${Y(v).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(Y(0) - Y(v)).toFixed(1)}"><title>${tip}</title></rect>`;
})
.join('');
let d = '';
sim.forEach(([hr, v], i) => {
const gap = i === 0 || sim[i - 1][0] !== hr - 1;
d += `${gap ? 'M' : 'L'}${(X(hr) + bw / 2).toFixed(1)},${Y(v).toFixed(1)}`;
});
const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${String(hr).padStart(2, '0')}</text>`).join('');
const svg = document.createElementNS(SVG_NS, 'svg');
svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
svg.setAttribute('class', 'chart-svg ride-chart');
svg.setAttribute('role', 'img');
const label = t('Boardings per hour at {name}: real and simulated', { name: station.name });
svg.setAttribute('aria-label', label);
svg.innerHTML = `
      ${bars}
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0)}" y2="${Y(0)}"/>
      <line class="now-line" x1="${(pad.l + nowH * bw).toFixed(1)}" x2="${(pad.l + nowH * bw).toFixed(1)}" y1="${pad.t}" y2="${Y(0)}"/>
      ${d ? `<path class="series" d="${d}" style="stroke:${color}"/>` : ''}
      ${sim.map(([hr, v]) => `<circle class="sim-dot" cx="${(X(hr) + bw / 2).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="2.2" style="fill:${color}"/>`).join('')}
      ${ticks}`;
return readable(svg, { name: `boardings ${station.id}`, label, count: 24, textAt: tipAt, xAt: (hr) => (X(hr) + bw / 2) / W, start: Math.floor(nowH) });
}
function ridershipSection(station, now0) {
const r = passengers.ridership;
const real = r?.station(station.id, now0);
if (!real) return null;
const days = dayWords(now0);
const color = lineByCode.get(station.lines[0])?.color ?? 'var(--ink)';
return h(
'section',
{},
h('h3', {}, t('Real passengers')),
real.estimated
? h('p', { className: 'p-note muted' }, t('Not in the data (opened later or not counted): estimated from the size of the station.'))
: h('div', { className: 'ride-total' }, h('strong', {}, formatCount(Math.round(real.entries / 100) * 100)), ' ', t('entries {days} (İBB, {month})', { days, month: monthLabel(r.from(now0)) })),
ridershipChart(station, real, now0, color),
h(
'div',
{ className: 'ride-legend' },
h('span', {}, h('i', { className: 'sw-bar' }), real.estimated ? t('Estimate') : t('Trips begun, from the real entries')),
h('span', {}, h('i', { className: 'sw-line', style: { background: color } }), t('Simulation')),
),
);
}
const cardLabels = {
spawned: t('Passengers total'), arrived: t('Arrived'), onBoard: t('On board'),
waiting: t('Waiting'), travel: t('Avg trip time'), trains: t('Trains running'),
};
const ids = Object.keys(cardLabels);
const storageKey = 'metroistanbul.overviewCards';
let saved;
try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch {}
const known = (list) => Array.isArray(list) ? list.filter((id) => ids.includes(id)) : [];
const layout = {
order: [...new Set([...known(saved?.order), ...ids])],
pinned: known(saved?.pinned), hidden: known(saved?.hidden),
};
const pinned = (id) => layout.pinned.includes(id);
const ordered = () => [...layout.order].sort((a, b) => Number(pinned(b)) - Number(pinned(a)));
let editing = false;
let editor;
function editCards() {
const list = h('div', { className: 'card-list' });
function update(focus) {
const order = ordered();
list.replaceChildren(...order.map((id, i) => {
const label = cardLabels[id];
const toggle = (group) => {
layout[group] = layout[group].includes(id) ? layout[group].filter((x) => x !== id) : [...layout[group], id];
};
const action = (name, content, title, run, pressed, disabled = false) =>
h('button', { type: 'button', className: 'card-' + name, title, ariaLabel: title + ' · ' + label,
ariaPressed: pressed == null ? null : String(pressed), disabled,
onclick: () => { run(); save(id, name); } }, content);
const canMove = (j) => Boolean(order[j]) && pinned(id) === pinned(order[j]);
return h('div', { className: 'card-row', dataset: { card: id } },
h('span', { className: 'card-grip', title: t('Drag to reorder'), ariaHidden: 'true' }, '⠿'),
h('label', {}, h('input', { type: 'checkbox', checked: !layout.hidden.includes(id),
onchange: () => { toggle('hidden'); save(id); } }), label),
action('pin', ico('star'), pinned(id) ? t('Unpin card') : t('Pin to top'), () => toggle('pinned'), pinned(id)),
action('up', '↑', t('Move up'), () => move(id, order[i - 1]), null, !canMove(i - 1)),
action('down', '↓', t('Move down'), () => move(id, order[i + 1]), null, !canMove(i + 1)));
}));
if (focus) {
const row = list.querySelector('[data-card="' + focus.id + '"]');
const button = row.querySelector('.card-' + focus.name + ':enabled') ?? row.querySelector('input');
button.focus({ preventScroll: true });
}
}
function move(id, target) {
const order = ordered();
const index = order.indexOf(target);
order.splice(order.indexOf(id), 1);
order.splice(index, 0, id);
layout.order = order;
}
function save(id, name) {
try { localStorage.setItem(storageKey, JSON.stringify(layout)); } catch {}
update(id && { id, name });
patchOverview();
}
let drag;
list.onpointerdown = (e) => {
if (!e.target.closest('.card-grip') || e.button || drag) return;
list.setPointerCapture(e.pointerId);
drag = { pointer: e.pointerId, row: e.target.closest('.card-row') };
drag.row.classList.add('dragging');
};
list.onpointermove = (e) => {
if (drag?.pointer !== e.pointerId) return;
const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card-row');
drag.target?.classList.remove('drop');
drag.target = target && list.contains(target) && pinned(target.dataset.card) === pinned(drag.row.dataset.card) ? target : null;
drag.target?.classList.add('drop');
};
list.onlostpointercapture = (e) => {
if (drag?.pointer !== e.pointerId) return;
drag.row.classList.remove('dragging');
drag.target?.classList.remove('drop');
drag = null;
};
list.onpointerup = (e) => {
if (drag?.pointer !== e.pointerId || !drag.target) return;
move(drag.row.dataset.card, drag.target.dataset.card);
save();
};
update();
return h('section', { className: 'card-editor', hidden: !editing }, h('h3', {}, t('Customize cards')), list,
h('div', { className: 'card-actions' },
h('button', { className: 'btn', type: 'button', onclick: () => {
Object.assign(layout, { order: ids.slice(), pinned: [], hidden: [] });
save();
} }, t('Restore defaults')),
h('button', { className: 'btn primary', type: 'button', onclick: () => {
toggleEditor();
hub.liveEl.querySelector('.edit-cards')?.focus();
} }, t('Done'))));
}
function toggleEditor() {
editing = !editing;
editor.hidden = !editing;
patchOverview();
if (editing) {
editor.scrollIntoView({ block: 'nearest' });
editor.querySelector('input').focus({ preventScroll: true });
}
}
let counterFrame;
function animateCounts(previous) {
cancelAnimationFrame(counterFrame);
if (!root.classList.contains('open') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
const changes = [];
for (const card of hub.liveEl.querySelectorAll('[data-total]')) {
const start = previous.get(card.dataset.metric);
const end = Number(card.dataset.total);
if (start != null && start !== end) changes.push({ node: card.querySelector('.stat-value'), start, end });
}
if (!changes.length) return;
const began = performance.now();
function step(now) {
const progress = Math.min(1, Math.max(0, (now - began) / 210));
for (const { node, start, end } of changes) {
if (!node.isConnected) return;
const value = Math.round(end + (start - end) * (1 - progress) ** 2);
const text = formatCount(value);
if (node.textContent !== text) node.textContent = text;
}
if (progress < 1) counterFrame = requestAnimationFrame(step);
}
step(began);
}
function renderOverviewLive() {
const s = passengers.stats;
const now0 = ctx.now();
const trains = ctx.trains();
const busiest = [...passengers.waitingCount]
.filter(([, n]) => n > 0)
.sort((a, b) => b[1] - a[1])
.slice(0, 5)
.map(([id, n]) => ({ st: stations.get(id), n, level: passengers.crowdLevel(id) }));
const fullest = trains
.map((tr) => ({ tr, ratio: passengers.loadOf(tr.id) / passengers.capacityOf(tr.service) }))
.filter((x) => x.ratio > 0)
.sort((a, b) => b.ratio - a.ratio)
.slice(0, 3);
const perLine = new Map();
for (const tr of trains) {
const e = perLine.get(tr.line) ?? { load: 0, cap: 0 };
e.load += passengers.loadOf(tr.id);
e.cap += passengers.capacityOf(tr.service);
perLine.set(tr.line, e);
}
const occupancy = [...perLine]
.map(([line, e]) => ({ line, ratio: e.cap ? e.load / e.cap : 0, load: e.load }))
.sort((a, b) => b.ratio - a.ratio)
.slice(0, 8);
const activeEvent = ctx.events?.active();
const top = [
activeEvent ? h('div', { className: 'rv-event-live' },
h('strong', {}, t('Leaving in the next 15 min · {n}', { n: formatCount(activeEvent.gen.leavingIn(now0)) })),
activeEvent.gen.stations.map(([id]) => h('button', { type: 'button', className: 'link', dataset: { station: id } },
stations.get(id).name + ' · ' + t('{n} waiting', { n: formatCount(passengers.waitingCount.get(id) ?? 0) })))) : null,
ctx.dispatch.size ? h('div', { className: 'dispatch-active' }, t('Adaptive service'), ' ',
[...ctx.dispatch].map((line) => h('button', { type: 'button', className: 'bar-label', dataset: { line } }, badge(line)))) : null,
disruptions(ctx.incidents?.affectingAt(now0) ?? [], now0),
ctx.events?.active() && s.event
? h('p', { className: 'p-event' }, '★ ', t('{n} on their way to or from {name}, {m} there or home', { n: formatCount(s.event - s.eventArrived), name: t(ctx.events.active().event.name), m: formatCount(s.eventArrived) }))
: null,
h(
'div',
{ className: 'p-demand' },
h('span', {}, t('Demand: '), h('strong', {}, demandLabel(now0))),
h('button', { type: 'button', className: 'edit-cards', title: t('Customize cards'), ariaLabel: t('Customize cards'),
ariaExpanded: String(editing), onclick: toggleEditor }, ico('sliders')),
h('button', { type: 'button', className: 'p-info', dataset: { notes: '' }, ariaExpanded: String(hub.notesOpen), ariaLabel: t('About these figures'), title: t('About these figures'), innerHTML: ICONS.info }),
),
ctx.history?.().length >= 3 ? h('div', { className: 'trend-caption' }, t('Last 30 min')) : null,
tripMixNote(now0),
hub.notesOpen ? ridershipNote(now0) : null,
h(
'div',
{ className: 'stats-grid overview-stats' },
ordered().filter((id) => !layout.hidden.includes(id)).map((id) => {
const n = id === 'trains' ? trains.length : s[id];
const value = id === 'travel' ? (s.arrived ? t('{n} min', { n: Math.round(s.travelTimeSum / s.arrived / 60) }) : '–') : formatCount(n);
const icons = { spawned: 'passengers', arrived: 'check', onBoard: 'rail', waiting: 'clock', travel: 'recent', trains: 'board' };
const kind = { spawned: 'rate', arrived: 'rate', travel: 'trip' }[id];
const card = stat(cardLabels[id], value, spark(id, kind), icons[id], id);
card.dataset.metric = id;
if (id !== 'travel') card.dataset.total = n;
card.classList.toggle('pinned', pinned(id));
return card;
}),
ids.every((id) => layout.hidden.includes(id)) ? h('button', { type: 'button', className: 'btn cards-empty', onclick: toggleEditor }, t('All cards hidden')) : null,
),
s.gaveUp
? h('p', { className: 'p-note muted' }, t('{n} gave up waiting after the last train (counted in the total).', { n: formatCount(s.gaveUp) }))
: null,
s.rerouted ? h('p', { className: 'p-note muted' }, t('{n} found their boat canceled by the weather and went another way.', { n: formatCount(s.rerouted) })) : null,
s.onBus ? h('p', { className: 'p-note muted' }, t('{n} on an İETT bus between two stations, where it’s quicker than the train.', { n: formatCount(s.onBus) })) : null,
fullBusNote(),
hub.notesOpen && passengers.crowded?.() ? h('p', { className: 'p-note muted' }, t('{n} stretches of line have been more than half full lately: people choosing a route count a minute on them as up to 1.6 minutes.', { n: formatCount(passengers.crowded()) })) : null,
];
const ranks = [
h(
'section',
{},
h('h3', {}, t('Most crowded stations')),
busiest.length
? h(
'ol',
{ className: 'rank' },
busiest.map(({ st, n, level }) =>
h(
'li',
{ style: rankBar(n, busiest[0].n, crowdColor(level)) },
h('span', { className: 'dot', style: { background: crowdColor(level) ?? 'var(--border)' } }),
h('button', { type: 'button', className: 'link', dataset: { station: st.id } }, st.name),
h('span', { className: 'num' }, formatCount(n)),
),
),
)
: h('p', { className: 'muted' }, t('Nobody is waiting.')),
),
h(
'section',
{},
h('h3', {}, t('Fullest trains')),
fullest.length
? h(
'ol',
{ className: 'rank' },
fullest.map(({ tr, ratio }) =>
h(
'li',
{ style: rankBar(ratio, 1, loadColor(ratio)) },
badge(tr.line.code),
h('button', { type: 'button', className: 'link', dataset: { trip: tr.id } }, signed(dirLabel(tr.service))),
h('span', { className: 'num', style: { color: loadColor(ratio) } }, pct(ratio * 100)),
),
),
)
: h('p', { className: 'muted' }, t('All trains are empty.')),
),
h(
'section',
{},
h('h3', {}, t('Busiest lines now')),
h('p', { className: 'chart-sub' }, t('Average occupancy of running vehicles')),
h(
'ul',
{ className: 'bars' },
occupancy.map(({ line, ratio, load }) =>
h(
'li',
{ title: t('{line}: {p}% · {n} on board', { line: `${lineLabel(line.code)} ${line.name}`, p: Math.round(ratio * 100), n: formatCount(load) }) },
h('button', { type: 'button', className: 'bar-label', dataset: { line: line.code } }, badge(line.code)),
h('span', { className: 'bar-track' }, h('span', { className: 'bar-value', style: { width: `${Math.max(2, Math.min(100, ratio * 100))}%` } })),
h('span', { className: 'num' }, pct(ratio * 100)),
),
),
),
),
];
return { top, ranks };
}
let ranksEl = null;
let controlRows;
function updateControl() {
if (!controlRows?.parentNode?.open) return;
const trains = ctx.trains();
const totals = { active: 0, late: 0, load: 0, capacity: 0 };
const rows = [...ctx.dispatchable].map((code) => {
const active = trains.filter((tr) => tr.line.code === code);
const load = active.reduce((n, tr) => n + passengers.loadOf(tr.id), 0);
const capacity = active.reduce((n, tr) => n + passengers.capacityOf(tr.service), 0);
const late = active.filter((tr) => tr.late >= 60).length;
totals.active += active.length;
totals.late += late;
totals.load += load;
totals.capacity += capacity;
const occupancy = capacity ? load * 100 / capacity : 0;
return h('button', { className: 'control-row', type: 'button', dataset: { line: code },
style: { '--line': lineByCode.get(code).color, '--occupied': Math.min(100, occupancy) + '%' } },
badge(code), h('span', {}, t('{n} trains', { n: active.length })),
h('span', {}, t('{n} late', { n: late })), h('b', {}, capacity ? pct(occupancy) : '–'),
h('span', { className: 'control-meter', ariaHidden: 'true' }));
});
patch(controlRows, [h('div', { className: 'stats-grid control-stats' },
stat(t('Active trains'), totals.active),
stat(t('Late trains'), totals.late),
stat(t('Average occupancy'), totals.capacity ? pct(totals.load * 100 / totals.capacity) : '–')), ...rows]);
}
function patchOverview() {
updateControl();
const { top, ranks } = renderOverviewLive();
const previous = new Map();
for (const card of hub.liveEl.querySelectorAll('[data-total]')) {
previous.set(card.dataset.metric, Number(card.querySelector('.stat-value').textContent.replace(/\D/g, '')));
}
patch(hub.liveEl, top);
animateCounts(previous);
patch(ranksEl, ranks);
}
let syncTiles = () => {};
function toolGrid(parts) {
const detailsOf = (el) => (el.matches('details') ? el : el.matches('.my-places') ? el.querySelector(':scope > details') : null);
const tiles = parts.filter((p) => p.el).map(({ icon, label, el }) => ({
el,
node: h('button', { type: 'button', className: `tool tile-${icon}`, onclick: () => {
const own = detailsOf(el);
if (!own) return;
const open = !own.open;
for (const p of tiles) {
const d = detailsOf(p.el);
if (d) d.open = p.el === el && open;
}
syncTiles();
if (open) own.querySelector('summary').scrollIntoView({ block: 'nearest' });
} }, ico(icon), h('span', {}, label)),
}));
const follow = ctx.rider ? h('button', { type: 'button', className: 'tool', onclick: () => ctx.rider.start() }, ico('follow'), h('span', {}, t('Follow a passenger'))) : null;
const box = h('div', { className: 'ov-tools' }, h('div', { className: 'tool-grid' }, ...[follow, ...tiles.map((x) => x.node)].filter(Boolean)), ...tiles.map((x) => x.el));
syncTiles = () => {
for (const { el, node } of tiles) {
const d = detailsOf(el);
node.hidden = !d || el.hidden;
node.ariaExpanded = String(Boolean(d?.open));
}
};
box.addEventListener('toggle', () => syncTiles(), true);
syncTiles();
return box;
}
let chartsEl = null;
let chartsLen = -1;
function lineChart(title, points, color = 'var(--ink)') {
const W = 288;
const H = 84;
const pad = { l: 4, r: 4, t: 18, b: 16 };
const wrap = h('div', { className: 'chart' }, h('div', { className: 'chart-title' }, title));
if (points.length < 2) {
wrap.append(h('p', { className: 'muted chart-empty' }, t('Collecting data…')));
return wrap;
}
const t0 = points[0][0];
const t1 = points.at(-1)[0];
const max = Math.max(1, ...points.map((p) => p[1])) * 1.1;
const X = (t) => pad.l + ((t - t0) / (t1 - t0 || 1)) * (W - pad.l - pad.r);
const Y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
const svg = document.createElementNS(SVG_NS, 'svg');
svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
svg.setAttribute('class', 'chart-svg');
svg.setAttribute('role', 'img');
svg.setAttribute('aria-label', t('{title}: {n} at {time}', { title, n: formatCount(points.at(-1)[1]), time: hhmm(t1) }));
svg.dataset.points = JSON.stringify(points.map((p) => [Math.round(p[0]), Math.round(p[1])]));
svg.dataset.geom = JSON.stringify({ W, H, pad, t0, t1, max });
svg.innerHTML = `
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${H - pad.b}" y2="${H - pad.b}"/>
      <path class="area" d="${d}L${X(t1).toFixed(1)},${H - pad.b}L${X(t0).toFixed(1)},${H - pad.b}Z"/>
      <path class="series" d="${d}" style="stroke:${color}"/>
      <circle class="end" cx="${X(t1).toFixed(1)}" cy="${Y(points.at(-1)[1]).toFixed(1)}" r="3"/>
      <text class="tick" x="${pad.l}" y="${H - 3}">${hhmm(t0)}</text>
      <text class="tick" x="${W - pad.r}" y="${H - 3}" text-anchor="end">${hhmm(t1)}</text>
      <text class="value" x="${W - pad.r}" y="12" text-anchor="end">${formatCount(points.at(-1)[1])}</text>
      <line class="hover-line" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>
      <circle class="hover-dot" r="4" visibility="hidden"/>`;
wrap.append(
readable(svg, { name: title, label: title, count: points.length, textAt: (i) => `${hhmm(points[i][0])} · ${formatCount(points[i][1])}`, xAt: (i) => X(points[i][0]) / W, idAt: (i) => points[i][0], start: points.length - 1 }),
h('div', { className: 'chart-tip', hidden: true }),
);
return wrap;
}
function renderCharts() {
if (!chartsEl || !ctx.history) return;
const hist = ctx.history();
if (!hist.length || hist.length === chartsLen) return;
chartsLen = hist.length;
patch(chartsEl, [
h('h3', {}, t('Today so far')),
lineChart(t('Waiting passengers'), hist.map((p) => [p.t, p.waiting])),
lineChart(t('Passengers on board'), hist.map((p) => [p.t, p.onBoard])),
]);
}
root.addEventListener('pointermove', (e) => {
const svg = e.target.closest?.('.chart-svg');
if (svg?.dataset.access) return accessHover(svg, e);
if (!svg?.dataset.points) return;
const pts = JSON.parse(svg.dataset.points);
const g = JSON.parse(svg.dataset.geom);
const box = svg.getBoundingClientRect();
const fx = ((e.clientX - box.left) / box.width) * g.W;
const t = g.t0 + ((fx - g.pad.l) / (g.W - g.pad.l - g.pad.r)) * (g.t1 - g.t0);
let best = pts[0];
for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
const x = g.pad.l + ((best[0] - g.t0) / (g.t1 - g.t0 || 1)) * (g.W - g.pad.l - g.pad.r);
const y = g.pad.t + (1 - best[1] / g.max) * (g.H - g.pad.t - g.pad.b);
const line = svg.querySelector('.hover-line');
const dot = svg.querySelector('.hover-dot');
line.setAttribute('x1', x);
line.setAttribute('x2', x);
line.setAttribute('visibility', 'visible');
dot.setAttribute('cx', x);
dot.setAttribute('cy', y);
dot.setAttribute('visibility', 'visible');
const tip = svg.closest('.chart').querySelector('.chart-tip');
tip.hidden = false;
tip.textContent = `${hhmm(best[0])} · ${formatCount(best[1])}`;
tip.style.left = `${Math.min(Math.max((x / g.W) * box.width, 30), box.width - 30)}px`;
});
function accessHover(svg, e) {
const g = JSON.parse(svg.dataset.access);
const box = svg.getBoundingClientRect();
const fx = ((e.clientX - box.left) / box.width) * g.W;
const m = Math.round(Math.min(1, Math.max(0, (fx - g.pad.l) / (g.W - g.pad.l - g.pad.r))) * g.last);
const x = g.pad.l + (m / g.last) * (g.W - g.pad.l - g.pad.r);
const H = svg.viewBox.baseVal.height;
const line = svg.querySelector('.hover-line');
const dot = svg.querySelector('.hover-dot');
line.setAttribute('x1', x);
line.setAttribute('x2', x);
line.setAttribute('visibility', 'visible');
dot.setAttribute('cx', x);
dot.setAttribute('cy', g.pad.t + (1 - g.jobs[m] / g.top) * (H - g.pad.t - g.pad.b));
dot.setAttribute('visibility', 'visible');
const tip = svg.closest('.chart').querySelector('.chart-tip');
tip.hidden = false;
tip.textContent = t('{n} min', { n: m }) + ' · ' + hub.share(g.jobs[m]) + (g.base ? ' · ' + t('today {p}', { p: hub.share(g.base[m]) }) : '');
tip.style.left = `${Math.min(Math.max((x / g.W) * box.width, 60), box.width - 60)}px`;
}
root.addEventListener('pointerout', (e) => {
const svg = e.target.closest?.('.chart-svg');
if (!svg || svg.contains(e.relatedTarget)) return;
svg.querySelector('.hover-line')?.setAttribute('visibility', 'hidden');
svg.querySelector('.hover-dot')?.setAttribute('visibility', 'hidden');
const tip = svg.closest('.chart')?.querySelector('.chart-tip');
if (tip) tip.hidden = true;
});
function showOverview() {
hub.liveEl = h('div', { className: 'p-live' });
chartsEl = h('section', { className: 'charts' });
chartsLen = -1;
ranksEl = h('div', { className: 'p-live' });
const tools = toolGrid([
{ icon: 'home', label: t('My places'), el: myPlaces?.section() },
{ icon: 'live', label: t('Lines right now'), el: liveSection() },
{ icon: 'trips', label: t('My journeys'), el: myTrips.section() },
{ icon: 'holiday', label: t('Public holidays'), el: holidayPanel.section() },
{ icon: 'event', label: t('Event day'), el: hub.eventSection() },
{ icon: 'sea', label: t('Weather at sea'), el: hub.seaSection() },
{ icon: 'cross', label: t('Bosphorus crossings'), el: hub.crossingSection() },
{ icon: 'crit', label: t('Critical stretches'), el: hub.criticalSection() },
{ icon: 'access', label: t('Access to work'), el: hub.accessMapSection() },
]);
const controlOpen = controlRows?.isConnected && controlRows.parentNode.open;
controlRows = h('div');
const control = ctx.dispatchable.size ? h('details', { className: 'metro-control', open: controlOpen, ontoggle: updateControl },
h('summary', {}, ico('sliders'), t('Control Center'), ico('chevron')),
h('p', { className: 'muted' }, t('Running trains, delays of 1 min or more and occupancy. Select a line to add trips.')), controlRows) : null;
editor = editCards();
setRoot(header({ title: t('Overview'), sub: t('Whole network') }), editor, hub.liveEl, control, hub.closuresSection(), tools, ranksEl, chartsEl);
fillLiveTile();
patchOverview();
renderCharts();
}
const holidayPanel = createHolidayPanel({ h, rowSummary, holidays: ctx.holidays ?? null });
const myTrips = createMyTrips({ h, rowSummary, trips: ctx.trips, money: (x) => `${formatCount(Math.round(x))} TL`, say: (text, action) => handlers.onSay?.(text, action) });
const lastWays = createLastWays(hub);
const myPlaces = ctx.saved
? createMyPlaces({
h, ico, rowSummary, patch, badge, stationLink: (st) => stationLink(st), stations,
saved: ctx.saved, endOf: ctx.savedEnd, toSave: ctx.placeToSave, place: ctx.place, locate: ctx.locate,
go: (kind) => goTo(kind), goNamed: (x) => goNamed(x),
nextOfStar: (kind, id) => hub.nextOfStar(kind, id), starName,
departures: (st) => hub.departureRows(hub.departuresFrom(st, ctx.now(), 2), ctx.now()),
commute: () => commuteCard(),
lastWays: () => lastWays.card(),
say: (text) => handlers.onSay?.(text),
simNote: () => simNote(),
})
: null;
let commuteKept = null;
function commuteCard() {
const now = ctx.realNow?.() ?? null;
const kind = now === null ? null : commuteOf(((now % DAY) + DAY) % DAY, ctx.workday());
if (!kind) return null;
const [from, to] = [kind === 'work' ? 'home' : 'work', kind].map((k) => ctx.savedEnd(ctx.saved.get(k)));
if (!from || !to || hub.endKey(from) === hub.endKey(to)) return null;
const key = `${kind}|${hub.endKey(from)}>${hub.endKey(to)}|${Math.floor(now / 60)}|${ctx.sea?.forecastAt()}`;
if (commuteKept?.key !== key) commuteKept = { key, kind, ways: waysOn((x) => ctx.plan(from, to, x), now) };
const [first, ...rest] = commuteKept.ways;
const title = h('div', { className: 'commute-title' }, ico(kind), h('strong', {}, kind === 'work' ? t('To work') : t('Going home')),
ctx.isRealTime() ? null : h('span', { className: 'muted' }, t('by the real time, {time}', { time: hhmm(now) })));
if (!first) return h('div', { className: 'commute' }, title, h('p', { className: 'p-note' }, t('No way found now.')));
const { plan } = first;
const codes = [...new Set(plan.legs.filter((l) => l.line).map((l) => l.line.code))];
const names = new Set(codes.map(lineLabel));
const wrong = (liveNow()?.lines ?? []).filter((x) => names.has(x.line));
const lifts = liftsOnTheWay(plan, facilities(), equipment(), lineLabel);
const wait = Math.floor((first.leave - now) / 60);
return h('div', { className: 'commute' }, title,
h('div', { className: 'commute-leave' }, wait < 1 ? t('Leave now') : t('Leave at {time}', { time: hhmm(first.leave) }),
wait < 1 ? null : h('span', { className: 'muted' }, t('in {n} min', { n: wait }))),
h('div', { className: 'commute-sum' }, t('There at {time}', { time: hhmm(first.arrive) }), ' · ', t('{n} min', { n: hub.mins(first.arrive - first.leave) }), ' ',
plan.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus').flatMap((l) => [l.kind === 'bus' ? busBadge(l.code, false) : badge(l.line.code), ' '])),
rest.length ? h('div', { className: 'muted commute-next' }, `${t('Or:')} ${rest.map((w) => `${hhmm(w.leave)} → ${hhmm(w.arrive)}`).join(' · ')}`) : null,
wrong.length ? h('ul', { className: 'live-list commute-wrong' }, wrong.map((x) => h('li', { className: 'live-item' }, liveBadge(x.line), h('span', { lang: 'tr' }, x.text)))) : null,
lifts.length ? h('p', { className: 'p-note' }, t('An elevator is out of order at {names}.', { names: lifts.map((x) => stations.get(x.id).name).join(', ') })) : null,
seaRiskOf(plan),
h('button', { type: 'button', className: 'btn', onclick: () => {
if (!ctx.isRealTime()) ctx.goRealTime();
handlers.onRoute?.({ from, to, vias: [], now: true, quiet: true });
} }, t('Show the way')));
}
async function goTo(kind) {
const to = ctx.savedEnd(ctx.saved.get(kind));
if (!to) return;
handlers.onRoute?.({ from: null, to, vias: [], now: true, quiet: true });
const here = await ctx.locate();
if (hub.view.kind !== 'route' || hub.route.from || hub.endKey(hub.route.to) !== hub.endKey(to)) return;
const other = ctx.savedEnd(ctx.saved.get(kind === 'home' ? 'work' : 'home'));
if (here ?? other) hub.setEndpoint('from', here ?? other);
else hub.route.inputs?.from.focus();
}
async function goNamed(x) {
const [from, to] = [x.from === null ? null : ctx.savedEnd(x.from), ctx.savedEnd(x.to)];
if (!to || (x.from !== null && !from)) return handlers.onSay?.(t('{name} isn’t on this network', { name: x.name }));
handlers.onRoute?.({ from, to, vias: [], now: true, quiet: true });
if (from) return;
const here = await ctx.locate();
if (hub.view.kind !== 'route' || hub.route.from || hub.endKey(hub.route.to) !== hub.endKey(to)) return;
if (here) hub.setEndpoint('from', here);
else hub.route.inputs?.from.focus();
}
const simNote = () => (ctx.isRealTime && !ctx.isRealTime()
? h('p', { className: 'p-note muted route-sim' }, t('Times follow the simulation clock ({time}).', { time: hhmm(ctx.now()) }), ' ',
h('button', { type: 'button', className: 'link-button', onclick: () => ctx.goRealTime() }, t('Use the real time')))
: null);
}
