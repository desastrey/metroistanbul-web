import { t } from './i18n.js';
import { h, hhmm, patch, pct } from './panel/parts.js';
export function createMapCards(hub) {
const { root, ctx, handlers, lineByCode } = hub;
const wide = matchMedia('(min-width: 1050px)');
const wrap = root.parentElement;
let pinned = null;
let dismissed = null;
const body = h('div');
const title = h('strong');
const pin = h('button', { type: 'button', className: 'pin-view', onclick: () => {
pinned = same() ? null : hub.view;
sync();
refresh();
} });
const compare = h('aside', { className: 'compare-card', hidden: true },
h('header', {}, title, h('button', { type: 'button', ariaLabel: t('Unpin from map'), onclick: () => {
pinned = null;
sync();
if (pin.isConnected) pin.focus();
} }, '×')), body);
body.addEventListener('click', (e) => {
const trip = e.target.closest('[data-trip]');
if (trip) handlers.onSelectTrain?.(trip.dataset.trip);
});
const summary = h('button', { type: 'button', title: t('Trip details'), onclick: () => handlers.onRoute?.() });
const tripCard = h('div', { className: 'trip-card', hidden: true }, summary,
h('button', { type: 'button', ariaLabel: t('Close'), onclick: () => {
dismissed = hub.route.plan;
tripCard.hidden = true;
} }, '×'));
wrap.append(compare, tripCard);
const codeOf = (view) => view.code ?? view.station?.lines[0];
const same = () => pinned && pinned.kind === hub.view.kind &&
(pinned.kind === 'station' ? pinned.station === hub.view.station : pinned.code === hub.view.code);
function sync() {
pin.textContent = same() ? t('Unpin from map') : t('Pin to map');
pin.setAttribute('aria-pressed', String(!!same()));
compare.hidden = !pinned || !wide.matches;
if (!pinned) return;
const line = lineByCode.get(codeOf(pinned));
title.textContent = pinned.station?.name ?? (line.code + ' · ' + line.name);
compare.style.setProperty('--route-color', line.color);
}
function show() {
const canPin = ['line', 'station'].includes(hub.view.kind);
const line = hub.view.kind === 'train' ? ctx.vehicle(hub.view.vehicle)?.line : canPin && lineByCode.get(codeOf(hub.view));
root.classList.toggle('tinted', !!line);
if (line) root.style.setProperty('--route-color', line.color);
else root.style.removeProperty('--route-color');
if (canPin) root.querySelector('.p-head-main')?.append(pin);
sync();
refresh();
}
function refresh() {
const { plan, from, to } = hub.route;
tripCard.hidden = !plan || plan === dismissed || hub.view.kind === 'route' && root.classList.contains('open') ||
!!ctx.isPlaying?.() || !!ctx.isGuiding?.() || (hub.route.when.mode === 'now' && ctx.now() > plan.leaveBy);
if (!tripCard.hidden) {
patch(summary, [h('strong', {}, hub.endName(from) + ' → ' + hub.endName(to)),
h('span', {}, hhmm(plan.arrive) + ' · ' + t('{n} min', { n: Math.max(1, Math.round(plan.duration / 60)) }))]);
}
if (compare.hidden) return;
if (pinned.station) patch(body, [hub.renderNext(pinned.station)]);
else {
const line = lineByCode.get(pinned.code);
const { trains, load, cap, ratio, waiting } = hub.lineStats(line);
patch(body, [h('div', { className: 'stats-grid' },
hub.stat(t('Vehicles in service'), hub.count('pin.' + line.code + '.trains', trains.length)),
hub.stat(t('On board'), hub.count('pin.' + line.code + '.load', load)), hub.stat(t('Average occupancy'), pct(ratio * 100)),
hub.stat(t('Waiting at its stations'), hub.count('pin.' + line.code + '.waiting', waiting))),
hub.forecast(line, ctx.now(), load, cap)]);
}
}
wide.addEventListener('change', () => { sync(); refresh(); });
return { show, refresh };
}
