import { forEachTrip, realTime, shiftsOf } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { chartKeys } from './chartKeys.js';
import { h, patch } from './dom.js';
import { t } from './i18n.js';
import { vehicleName, vehicleOf } from './labels.js';
const SVG_NS = 'http://www.w3.org/2000/svg';
const hhmm = (s) => formatClock(s).slice(0, 5);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const MAREY_SPANS = [900, 1800, 3600, 7200, 10800];
const SPAN_KEY = 'metroistanbul.mareySpan';
let span = (() => {
try {
const v = Number(localStorage.getItem(SPAN_KEY));
return MAREY_SPANS.includes(v) ? v : 3600;
} catch {
return 3600;
}
})();
const W = 288;
const GUTTER = 76;
const TURN = 9;
const PAD = { r: 4, t: 8, b: 19 };
const LABEL_GAP = 11;
export function createMarey({ line, services, stations, fleet = null }) {
const ids = line.stationIds;
const n = ids.length;
const loop = Boolean(line.loop);
const rows = loop ? n + 1 : n;
const at = (i) => stations.get(ids[i % n]);
const H = Math.round(Math.min(340, Math.max(170, rows * 8))) + PAD.t + PAD.b;
const plotTop = PAD.t;
const plotBottom = H - PAD.b;
const plotLeft = GUTTER;
const plotRight = W - PAD.r;
const dist = [0];
for (let i = 1; i < rows; i++) {
const a = at(i - 1);
const b = at(i);
dist.push(dist[i - 1] + Math.max(1e-9, Math.hypot(b.x - a.x, b.y - a.y)));
}
const total = dist[rows - 1] || 1;
const rowY = dist.map((d) => plotTop + (d / total) * (plotBottom - plotTop));
const index = new Map(ids.map((id, i) => [id, i]));
const svcs = services.map((svc) => {
let prev = -1;
const ys = svc.profile.stops.map((s) => {
let i = index.get(s.station.id);
if (i === undefined) return null;
if (loop && i < prev) i += n;
prev = i;
return rowY[Math.min(i, rows - 1)];
});
return { svc, ys };
});
const bySvc = new Map(svcs.map((s) => [s.svc, s]));
function yAt({ svc, ys }, e) {
const { stops } = svc.profile;
let a = 0;
while (a < stops.length - 1 && stops[a + 1].arrive <= e) a++;
if (a === stops.length - 1 || e <= stops[a].depart) return ys[a];
const f = (e - stops[a].depart) / Math.max(1e-9, stops[a + 1].arrive - stops[a].depart);
return ys[a] === null || ys[a + 1] === null ? null : ys[a] + f * (ys[a + 1] - ys[a]);
}
function tripShape(s, start, shifts) {
const { stops } = s.svc.profile;
const own = shifts ? shifts.filter((x) => !x.depot) : [];
if (shifts) for (const x of shifts) if (x.depot) start += x.delay;
const es = [];
for (const st of stops) es.push(st.arrive, st.depart);
for (const x of own) es.push(x.from);
es.sort((a, b) => a - b);
const pts = [];
const held = [];
let last = -1;
for (const e of es) {
if (e === last) continue;
last = e;
const y = yAt(s, e);
if (y === null) continue;
let before = start + e;
let broken = false;
for (const x of own) if (x.from < e) before += x.delay;
let after = before;
for (const x of own) {
if (x.from === e) {
after += x.delay;
broken ||= Boolean(x.broken);
}
}
pts.push([before, y]);
if (after > before) {
pts.push([after, y]);
held.push([before, after, y, broken]);
}
}
return { pts, held };
}
const select = document.createElement('select');
select.className = 'lp-period';
select.setAttribute('aria-label', t('Time shown'));
for (const s of MAREY_SPANS) {
const o = document.createElement('option');
o.value = String(s);
o.textContent = s < 3600 ? t('{n} min', { n: s / 60 }) : t('{n} h', { n: s / 3600 });
select.append(o);
}
select.value = String(span);
select.addEventListener('change', () => {
span = Number(select.value);
try {
localStorage.setItem(SPAN_KEY, String(span));
} catch {}
built = null;
update(lastNow, lastTrains, true);
});
const svg = document.createElementNS(SVG_NS, 'svg');
svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
svg.setAttribute('class', 'marey');
svg.setAttribute('role', 'img');
const [r, g, b] = [1, 3, 5].map((i) => parseInt(line.color.slice(i, i + 2), 16) / 255);
const pale = /^#[0-9a-f]{6}$/i.test(line.color) && 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
svg.style.color = pale ? `color-mix(in srgb, ${line.color} 60%, var(--ink))` : line.color;
const read = document.createElement('div');
read.className = 'marey-read';
const keys = h('div', { className: 'marey-keys' });
let byStart = [];
const order = [...Array(rows).keys()].sort((a, b) => rank(a) - rank(b) || a - b);
function rank(i) {
if (i === 0 || i === rows - 1) return 0;
const st = at(i);
return st.lines.length > 1 || st.transfers?.size ? 1 : 2;
}
const labelled = [];
for (const i of order) {
if (labelled.some((j) => Math.abs(rowY[j] - rowY[i]) < LABEL_GAP)) continue;
labelled.push(i);
}
const short = (name) => (name.length > 14 ? `${name.slice(0, 13).trimEnd()}…` : name);
const frame = [
`<defs><clipPath id="marey-clip-${esc(line.code)}"><rect x="${plotLeft}" y="0" width="${plotRight - plotLeft}" height="${H}"/></clipPath></defs>`,
...rowY.map((y, i) => `<line class="row${labelled.includes(i) ? ' named' : ''}" x1="${plotLeft}" x2="${plotRight}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`),
...labelled.map((i) => `<text class="st${rank(i) < 2 ? ' major' : ''}" x="${plotLeft - 5}" y="${(rowY[i] + 3.2).toFixed(1)}" data-station="${esc(at(i).id)}"><title>${esc(at(i).name)}</title>${esc(short(at(i).name))}</text>`),
].join('');
let built = null;
let trips = new Map();
let hover = null;
let lastNow = 0;
let lastTrains = [];
function update(now, trainsNow, force = false) {
lastNow = now;
lastTrains = trainsNow;
if (!svg.isConnected && !force) return;
const plotW = plotRight - plotLeft;
const a0 = now - (span * 2) / 3;
const b0 = now + span / 3;
const key = Math.floor(now / (span / plotW));
const wall = performance.now();
if (!force && built && built.key === key && wall - built.wall < 1000) return;
built = { key, wall };
const X = (time) => plotLeft + ((time - a0) / span) * plotW;
const running = new Set(trainsNow.map((tr) => tr.id));
trips = new Map();
const paths = [];
const turns = [];
const holds = [];
for (const s of svcs) {
const { svc } = s;
const back = svc.profile.duration + (svc.maxDelay ?? 0);
forEachTrip(svc, a0 - back, b0, (k, start) => {
const id = `${svc.id}-${k}`;
const shifts = svc.maxDelay ? shiftsOf(svc, k, now) : null;
if (start + realTime(shifts, svc.profile.duration) < a0) return;
const { pts, held } = tripShape(s, start, shifts);
if (pts.length < 2 || pts[0][0] > b0) return;
const d = `M${pts.map(([tm, y]) => `${X(tm).toFixed(1)},${y.toFixed(1)}`).join('L')}`;
const live = running.has(id);
trips.set(id, { s, k, start, shifts, live });
paths.push(`<g class="trip${live ? ' live' : ''}${id === hover ? ' on' : ''}" data-key="${id}"${live ? ` data-trip="${id}"` : ''}><path class="hit" d="${d}"/><path class="tr" d="${d}"/></g>`);
const next = fleet?.after(svc, k, start);
if (next && !loop) {
const [x0, y0] = [X(pts.at(-1)[0]), pts.at(-1)[1]];
const x1 = X(next.start);
if (x1 > plotLeft && x0 < plotRight && x1 >= x0) turns.push(`M${x0.toFixed(1)},${y0.toFixed(1)}q${((x1 - x0) / 2).toFixed(1)},${y0 < (plotTop + plotBottom) / 2 ? -TURN : TURN} ${(x1 - x0).toFixed(1)},0`);
}
for (const [t0, t1, y, broken] of held) {
if (t1 < a0 || t0 > b0) continue;
holds.push(`<line class="held${broken ? ' broken' : ''}" x1="${X(t0).toFixed(1)}" x2="${X(t1).toFixed(1)}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`);
}
});
}
const xn = X(now);
const dots = [];
for (const tr of trainsNow) {
const s = bySvc.get(tr.service);
if (!s) continue;
const y = yAt(s, tr.elapsed);
if (y === null) continue;
const cls = tr.held ? (tr.held.broken ? ' broken' : ' held') : '';
dots.push(`<circle class="now-dot${cls}" cx="${xn.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/>`);
}
const dens = trainsNow.length / (plotBottom - plotTop);
const f = dens > 0.2 ? 0.2 / dens : 1;
svg.style.setProperty('--trip-w', `${Math.max(0.5, 1.3 * Math.sqrt(f)).toFixed(2)}px`);
svg.style.setProperty('--trip-o', Math.max(0.45, Math.sqrt(f)).toFixed(2));
const step = span <= 900 ? 300 : span <= 1800 ? 600 : span <= 3600 ? 900 : span <= 7200 ? 1800 : 3600;
const ticks = [];
for (let tm = Math.ceil(a0 / step) * step; tm <= b0; tm += step) {
const x = X(tm);
ticks.push(`<line class="grid" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${plotTop}" y2="${plotBottom}"/>`);
if (x > plotLeft + 14 && x < plotRight - 14 && Math.abs(x - xn) > 22) ticks.push(`<text class="tick" x="${x.toFixed(1)}" y="${H - 3}">${hhmm(tm)}</text>`);
}
svg.innerHTML =
frame +
ticks.join('') +
`<g clip-path="url(#marey-clip-${esc(line.code)})"><path class="turns" d="${turns.join('')}"/>${paths.join('')}` +
`<rect class="future" x="${xn.toFixed(1)}" y="${plotTop - 2}" width="${(plotRight - xn).toFixed(1)}" height="${plotBottom - plotTop + 4}"/>${holds.join('')}</g>` +
`<line class="now-line" x1="${xn.toFixed(1)}" x2="${xn.toFixed(1)}" y1="${plotTop - 2}" y2="${plotBottom}"/>` +
dots.join('') +
`<text class="tick now" x="${xn.toFixed(1)}" y="${H - 3}">${hhmm(now)}</text>`;
const label = t('Time–distance graph of {line}: {n} trips between {from} and {to}', { line: line.name, n: trips.size, from: hhmm(a0), to: hhmm(b0) });
svg.setAttribute('aria-label', label);
byStart = [...trips.keys()].sort((a, b) => trips.get(a).start - trips.get(b).start);
patch(keys, byStart.length ? [chartKeys({
name: 'marey', label, count: byStart.length, start: byStart.findLastIndex((id) => trips.get(id).start <= now), idAt: (i) => byStart[i],
textAt: (i) => {
const { head, way, late, live } = aboutTrip(trips.get(byStart[i]));
return [head.replace(/^(.*?)[→↻] /, '$1'), way, late, live ? t('Enter opens the vehicle') : null].filter(Boolean).join(' · ');
},
onRead: (i) => pointAt(i === null ? null : byStart[i]),
onPick: (i) => svg.querySelector(`[data-trip="${CSS.escape(byStart[i])}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
})] : []);
showRead();
}
function aboutTrip(tr) {
const { svc } = tr.s;
const { stops, duration } = svc.profile;
const dep = tr.start + realTime(tr.shifts, stops[0].depart);
const arr = tr.start + realTime(tr.shifts, duration);
const late = Math.round((arr - (tr.start + duration)) / 60);
const n = fleet?.ofTrip(svc, tr.k, tr.start)?.n;
return {
head: (n ? `${t('{vehicle} {n}', { vehicle: vehicleName(vehicleOf(line)), n })} ` : '') + (svc.loop ? t('↻ loop') : `→ ${svc.terminus.name}`),
way: `${stops[0].station.name} ${hhmm(dep)} – ${stops.at(-1).station.name} ${hhmm(arr)}`,
late: late > 0 ? t('{n} min late', { n: late }) : null,
live: tr.live,
};
}
function showRead() {
const tr = hover && trips.get(hover);
if (!tr) return patch(read, [h('span', { className: 'muted' }, t('Point at a line to see its trip.'))]);
const { head, way, late, live } = aboutTrip(tr);
patch(read, [
h('b', {}, head),
h('span', {}, ` · ${way}`),
late ? h('span', { className: 'late' }, ` · ${late}`) : null,
live ? h('span', { className: 'muted' }, ` · ${keys.contains(document.activeElement) ? t('Enter opens the vehicle') : t('click for the vehicle')}`) : null,
]);
}
function pointAt(id) {
if (id === hover) return;
svg.querySelector('.trip.on')?.classList.remove('on');
hover = id;
if (id) svg.querySelector(`[data-key="${CSS.escape(id)}"]`)?.classList.add('on');
showRead();
}
svg.addEventListener('pointerover', (e) => pointAt(e.target.closest?.('[data-key]')?.dataset.key ?? null));
svg.addEventListener('pointerleave', () => pointAt(null));
const section = document.createElement('section');
section.className = 'marey-sec';
const top = document.createElement('div');
top.className = 'lp-top';
const h3 = document.createElement('h3');
h3.textContent = t('Time–distance graph');
top.append(h3, select);
const note = document.createElement('p');
note.className = 'p-note muted';
note.textContent = t('Each line is one vehicle going down the stations as time goes on: steep while it runs, level while it stands; a bow at an end is one turning round for its next trip. Red where one has broken down, amber where one is held behind it. Right of the clock, the schedule still to come.');
svg.setAttribute('aria-hidden', 'true');
section.append(top, h('div', { className: 'chart-read' }, svg, keys), read, note);
return { el: section, update };
}
