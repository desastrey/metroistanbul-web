import { isPoint } from '../../sim/points.js';
import { nightOf, NIGHT_OVER, searchLastWay } from '../../sim/lastWay.js';
import { DAY } from '../../sim/scheduler.js';
import { busNet } from '../../sim/busnet.js';
import { streetsReady } from '../../sim/walkgraph.js';
import { t } from '../i18n.js';
import { lineLabel } from '../labels.js';
import { h, hhmm, ico, signed } from './parts.js';
const EVENING = 18 * 3600;
const SOON = 30 * 60;
const LEADS = [15, 5];
const BUDGET = 25;
const KEPT = 60;
export function createLastWays(hub) {
const { badge, busBadge, ctx } = hub;
let chosen = null;
let here = null;
const found = new Map();
const homeNow = new Map();
function optsFrom(from) {
const own = isPoint(from) ? null : from;
const avoid = hub.avoiding();
return { stepFree: hub.route.stepFree, avoid: avoid && ((id, code) => id !== own && avoid(id, code)) };
}
const world = () => [Boolean(busNet()), streetsReady(), ctx.sea?.forecastAt(), hub.route.stepFree, hub.avoiding() ? hub.equipment()?.at : ''].join('|');
function lastFrom(from, home, night, until) {
const key = `${night}|${hub.endKey(from)}>${hub.endKey(home)}|${world()}`;
let x = found.get(key);
if (!x) {
if (found.size >= KEPT) found.clear();
const opts = optsFrom(from);
found.set(key, x = { search: searchLastWay((at) => ctx.plan(from, home, at, opts), night), result: null });
}
while (!x.result && performance.now() < until) {
const { done, value } = x.search.next();
if (done) x.result = value;
}
return x.result;
}
function planNow(from, home, now) {
const key = `${hub.endKey(from)}>${hub.endKey(home)}`;
const minute = Math.floor(now / 60);
if (homeNow.get(key)?.minute !== minute) homeNow.set(key, { minute, plan: ctx.plan(from, home, now, optsFrom(from)) });
return homeNow.get(key).plan;
}
function remindButton(from, name, w, now) {
if (!ctx.remind) return null;
const key = `last:${hub.endKey(from)}`;
const set = ctx.reminder(key);
if (set) {
return h('button', { type: 'button', className: 'link-button', ariaLabel: `${t('Reminder at {time}', { time: hhmm(set.at) })} · ${name}: ${t('Cancel')}`, onclick: () => ctx.unremind(key) },
signed(`🔔 ${hhmm(set.at)}`), ' · ', t('Cancel'));
}
const lead = LEADS.find((m) => w.leave - m * 60 > now + 30);
if (!lead) return null;
const first = w.plan.legs.find((l) => l.kind === 'ride' || l.kind === 'bus');
const line = first.kind === 'bus' ? first.code : lineLabel(first.line.code);
return h('button', { type: 'button', className: 'link-button', ariaLabel: `${t('Remind me')}: ${name}`, onclick: () => {
const wait = w.leave - ctx.realNow();
if (!ctx.isRealTime()) ctx.goRealTime();
ctx.remind({ key, at: ctx.now() + wait - lead * 60, title: t('Last way home: leave in {n} min', { n: lead }), body: t('From {name} at {time} ({line})', { name, time: hhmm(w.leave), line }) });
} }, signed(`🔔 ${t('Remind me')}`));
}
function row(from, home, now, until) {
const name = hub.endName(from);
const w = lastFrom(from, home, nightOf(now), until);
const line = (cls, time, ...more) => h('li', { key: hub.endKey(from), className: `last-way${cls}` }, h('span', { className: 'last-from' }, name), time, ...more);
const says = (text) => h('span', { className: 'last-says muted' }, text);
if (!w) return line('', says('…'));
if (w.kind === 'none') return line('', says(t('No way found')));
if (w.kind === 'walk') return line('', says(t('{n} on foot, at any hour', { n: hub.dur(w.plan.duration) })));
if (w.kind === 'night') return line('', says(t('All night')));
const left = w.leave - now;
if (left < 0) {
const p = planNow(from, home, now);
return line(' gone', h('span', { className: 'last-time' }, hhmm(w.leave)),
h('span', { className: 'last-more' }, `${t('Gone')}${p ? ` · ${t('leaving now, home at {time}', { time: hhmm(p.arrive) })}` : ''}`));
}
const first = w.plan.legs.find((l) => l.kind === 'ride' || l.kind === 'bus');
const later = w.after ? t('later about {n}, by night services', { n: hub.dur(w.after) }) : w.walk ? t('later {n} on foot', { n: hub.dur(w.walk) }) : null;
return line(left < SOON ? ' soon' : '',
h('span', { className: 'last-time' }, hhmm(w.leave), ' ', first.kind === 'bus' ? busBadge(first.code, false) : badge(first.line.code)),
h('span', { className: 'last-more' }, h('span', {}, h('span', { className: 'last-left' }, left < 60 ? t('Leave now') : t('{n} left', { n: hub.dur(left) })), later ? ` · ${later}` : null), remindButton(from, name, w, now)));
}
function card() {
const now = ctx.realNow?.() ?? null;
const home = ctx.savedEnd(ctx.saved.get('home'));
if (now === null || !home || !ctx.holidays) return null;
const tod = ((now % DAY) + DAY) % DAY;
const isOpen = () => chosen ?? (tod >= EVENING || tod < NIGHT_OVER);
const turn = (open) => {
if (open === isOpen()) return;
chosen = open;
hub.myPlaces.live();
};
const props = { className: 'last-ways', open: isOpen(), ontoggle: (e) => turn(e.target.open) };
const title = h('summary', { onclick: (e) => { e.preventDefault(); turn(!isOpen()); } }, ico('recent'), h('span', {}, t('Last way home tonight')), ico('chevron'));
if (!isOpen()) return h('details', props, title);
const seen = new Set([hub.endKey(home)]);
const from = [here, ctx.savedEnd(ctx.saved.get('work')), ...ctx.saved.stations().map((id) => ctx.savedEnd(id))]
.filter((x) => x && !seen.has(hub.endKey(x)) && seen.add(hub.endKey(x)));
const until = performance.now() + BUDGET;
return h('details', props, title,
from.length ? h('ul', {}, from.map((x) => row(x, home, now, until))) : null,
h('button', { type: 'button', className: 'link-button last-here', onclick: async () => {
const p = await ctx.locate();
if (p) here = p;
hub.myPlaces.live();
} }, t('From where I am now')),
h('p', { className: 'p-note muted' }, t('By the timetable and the real time, without delays: leave some time to spare. A reminder comes only while the app is open.')));
}
return { card };
}
