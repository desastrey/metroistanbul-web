import { crowdScale, waysAhead } from '../../sim/commute.js';
import { onOwn } from '../../sim/points.js';
import { DAY } from '../../sim/scheduler.js';
import { t } from '../i18n.js';
import { h, hhmm, patch } from './parts.js';
const STALE = 5 * 60;
const ALIKE = 2 * 60;
export function createLeaveWhen(hub) {
const { ctx } = hub;
let open = false;
let job = null;
const secs = (w) => w.arrive - w.leave;
const keyNow = () => [hub.endKey(hub.route.from), hub.endKey(hub.route.to), hub.route.stepFree, hub.route.bike, hub.avoiding() ? hub.equipment()?.at : ''].join('|');
const draw = () => hub.view.kind === 'route' && hub.liveEl && patch(hub.liveEl, hub.renderRouteLive());
async function work(mine) {
const { from, to, stepFree, bike } = hub.route;
const opts = { stepFree, bike, avoid: hub.avoiding() };
const now = mine.base;
for (const ways of waysAhead((at) => ctx.plan(from, to, at, opts), now)) {
mine.ways = ways;
draw();
await new Promise((r) => setTimeout(r, 0));
if (job !== mine || !open || hub.view.kind !== 'route') return;
}
mine.done = true;
draw();
}
function begin() {
const [key, now] = [keyNow(), ctx.now()];
if (job?.key === key && Math.abs(now - job.base) <= STALE) return;
const mine = { key, base: now, ways: job?.key === key ? job.ways : [], done: false };
job = mine;
setTimeout(() => job === mine && work(mine), 0);
}
function take(w) {
const { route } = hub;
route.when.mode = w.leave - ctx.now() < 60 ? 'now' : 'leave';
route.when.at = Math.floor((((w.leave % DAY) + DAY) % DAY) / 60) * 60;
route.flight.at = null;
hub.whenShow?.();
hub.replan();
}
function inShort(ways) {
const quick = ways.reduce((a, w) => (secs(w) < secs(a) ? w : a));
const known = ways.filter((w) => w.crowd);
const calm = known.length ? known.reduce((a, w) => (w.crowd.ratio < a.crowd.ratio - 0.02 ? w : a)) : null;
const same = Math.max(...ways.map(secs)) - secs(quick) < ALIKE;
return [
same ? t('It takes about as long all along') : t('Quickest: {time} ({n} min)', { time: hhmm(quick.leave), n: hub.mins(secs(quick)) }),
!calm ? null : known.every((w) => w.crowd.id === calm.crowd.id) ? t('as crowded all along') : t('Least crowded: {time}', { time: hhmm(calm.leave) }),
].filter(Boolean).join(' · ');
}
function rows() {
const ways = job?.ways ?? [];
if (!ways.length) return h('p', { className: job?.done ? 'muted' : 'muted skeleton', ariaBusy: String(!job?.done) }, job?.done ? t('No way found in the next two hours.') : t('Working it out…'));
for (const w of ways) w.crowd ??= hub.crowdOn(w.plan, (leg) => crowdScale(leg.svc, job.base, leg.board));
const longest = Math.max(...ways.map(secs));
const { when, plan } = hub.route;
const shown = plan && Math.floor(Math.max(plan.depart, plan.leaveBy ?? 0) / 60);
return [
h('p', { className: 'lw-short' }, job.done ? inShort(ways) : t('Working it out…')),
h('ul', { className: 'lw-list' }, ways.map((w) => {
const on = when.mode !== 'arrive' && Math.floor(w.leave / 60) === shown;
return h('li', { key: String(w.asked) }, h('button', { type: 'button', className: `lw-row${on ? ' on' : ''}`, ariaPressed: String(on), onclick: () => take(w) },
h('strong', { className: 'num' }, hhmm(w.leave)),
h('span', { className: 'lw-bar' }, h('i', { ariaHidden: 'true', style: { width: `${Math.round((secs(w) / longest) * 100)}%` } }), h('span', {}, t('{n} min', { n: hub.mins(secs(w)) }))),
w.crowd ? h('span', { className: `crowd-chip ${w.crowd.id}` }, t(w.crowd.label)) : h('span', { className: 'muted lw-none' }, h('span', { ariaHidden: 'true' }, '—'), h('span', { className: 'sr-only' }, t('Crowding not known')))));
})),
h('p', { className: 'p-note muted' }, t('The fullest train on the way. An estimate: how full trains have been over the last half hour, by how many people travel and how often trains run at each hour.')),
];
}
function box(plan) {
if (ctx.isGuiding?.() || hub.viaIds().length || hub.route.park || plan.legs.every(onOwn)) return null;
if (open) begin();
return h('details', {
className: 'route-month leave-when', open,
ontoggle: (e) => {
if (e.currentTarget.open === open) return;
open = !open;
draw();
},
}, h('summary', {}, t('When should I leave?')), open ? rows() : null);
}
return { box };
}
