import { PEOPLE_COLORS } from '../../render/journeyPlayer.js';
import { carCount } from '../../render/trainRenderer.js';
import { PARK_HOURS } from '../../sim/car.js';
import { busNet } from '../../sim/busnet.js';
import { BUS } from '../../sim/config.js';
import { fareBack, fareOf, monthCost, NEW_PASS, todayInIstanbul } from '../../sim/fares.js';
import { sameRoute } from '../../data/saved.js';
import { emptiestCars } from '../../model/train.js';
import { fromPark, PARK } from '../../sim/parkRide.js';
import { END, START } from '../../sim/planner.js';
import { isPoint, onOwn, walkLinks } from '../../sim/points.js';
import { DAY, nextArrivals } from '../../sim/scheduler.js';
import { busStopId, stopOfId } from '../../sim/search.js';
import { lang, t, tn, tp } from '../i18n.js';
import { formatTL, lineLabel } from '../labels.js';
import { findLines, findStops } from '../busSearch.js';
import { announce } from '../keyboard.js';
import { createSearch } from '../topbar.js';
import { createLeaveWhen } from './leaveWhen.js';
import { h, hhmm, ico, loadColor, patch, pct, signed } from './parts.js';
import { expose } from '../../share.js';
export function createRouteView(hub) {
Object.assign(hub, {
crowdOn, endName, patchLast, planArriveBy, renderRouteLive, replan, setEndpoint, sharedRoute: () => (route.plan ? shared() : null), showRoute, showSteps, stepsOn: cards, whenTime,
});
expose(hub, {
get ROUTE_BIKE_KEY() { return ROUTE_BIKE_KEY; },
get ROUTE_STEP_FREE_KEY() { return ROUTE_STEP_FREE_KEY; },
get PARK_HOURS_KEY() { return PARK_HOURS_KEY; },
get route() { return route; },
get viaIds() { return viaIds; },
get routeEndFor() { return routeEndFor; },
get fareDay() { return fareDay; },
get fareOn() { return fareOn; },
get endKey() { return endKey; },
get fareCard() { return fareCard; },
get tl() { return tl; },
get dayAndMonth() { return dayAndMonth; },
get dayOff() { return dayOff; },
get mins() { return mins; },
get whenShow() { return whenShow; },
});
const {
badge, busBadge, ctx, equipment, handlers, header, holidayPanel, liveNotice, reducedMotion, root, seaRiskOf, setRoot, shutNotice, simNote,
stationLink, stations,
} = hub;
const ROUTE_BIKE_KEY = 'metroistanbul.routeBike';
const ROUTE_STEP_FREE_KEY = 'metroistanbul.routeStepFree';
const PARK_HOURS_KEY = 'metroistanbul.parkHours';
const route = {
from: null, to: null, plan: null, base: undefined, inputs: null, when: { mode: 'now', at: null },
bike: (() => {
try {
return localStorage.getItem(ROUTE_BIKE_KEY) === '1';
} catch {
return false;
}
})(),
flight: { at: null, intl: false },
stepFree: (() => {
try {
return localStorage.getItem(ROUTE_STEP_FREE_KEY) === '1';
} catch {
return false;
}
})(),
withSteps: null,
park: false,
byTrain: null,
noPark: false,
parkWay: null,
avoidLifts: false,
avoidAt: null,
around: null,
noWayRound: false,
vias: [],
carWay: false,
carPath: null,
parkHours: (() => {
try {
const n = Number(localStorage.getItem(PARK_HOURS_KEY));
return PARK_HOURS.includes(n) ? n : 2;
} catch {
return 2;
}
})(),
};
const MAX_VIAS = 3;
const LAST_ROUTES = 5;
const PICKUP = 60;
const viaIds = () => route.vias.filter(Boolean);
function chainPlan(ends, t0, opts) {
const parts = [];
let t = t0;
for (let k = 0; k + 1 < ends.length; k++) {
if (endKey(ends[k]) === endKey(ends[k + 1])) continue;
const p = ctx.plan(ends[k], ends[k + 1], t, opts);
if (!p) return null;
parts.push({ p, to: ends[k + 1] });
t = p.arrive + PICKUP;
}
if (!parts.length) return null;
const legs = [];
const vias = [];
parts.forEach(({ p, to }, k) => {
legs.push(...p.legs);
if (k < parts.length - 1) vias.push({ id: to, at: p.arrive, index: legs.length });
});
const first = parts[0].p;
const last = parts.at(-1).p;
return {
legs, vias,
depart: first.depart, firstBoard: first.firstBoard, leaveBy: first.leaveBy, arrive: last.arrive, duration: last.arrive - first.depart,
transfers: parts.reduce((a, { p }) => a + p.transfers, 0) + parts.length - 1,
points: { ...Object.assign({}, ...parts.map(({ p }) => p.points)), [START]: first.points?.[START] ?? null, [END]: last.points?.[END] ?? null },
stepFree: first.stepFree,
lift: last.lift,
};
}
function endName(end) {
if (!end) return '';
if (!isPoint(end)) return stations.get(end).name;
const mine = ctx.saved?.kindOf(end);
return mine === 'home' ? t('Home') : mine === 'work' ? t('Work') : t(end.label ?? 'Point on the map');
}
const nameAt = (plan, id) => (id === START ? endName(route.from) : id === END ? endName(route.to) : plan.points?.[id]?.label ?? stations.get(id)?.name ?? '');
const placeLink = (plan, id) => (plan.points?.[id]?.stop !== undefined ? hub.stopLink(plan.points[id].stop) : stations.has(id) ? stationLink(stations.get(id)) : nameAt(plan, id));
function stationField(label, key) {
const input = h('input', { type: 'search', className: 'route-input', placeholder: t('A station or a place'), autocomplete: 'off', spellcheck: false, ariaLabel: label });
const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
createSearch({ input, results }, [...stations.values()], badge, (st) => setEndpoint(key, st.id), { keepValue: true, shortcut: false, saved: ctx.saved, buses: { findLines, findStops }, onPlace: (p) => setEndpoint(key, ctx.place(p)), chosen: () => endName(route[key]), clear: () => setEndpoint(key, null) });
input.value = endName(route[key]);
const box = h('label', { className: `route-field route-${key}` }, h('span', { className: 'route-dot', ariaHidden: 'true' }), h('span', { className: 'route-label' }, label), h('div', { className: 'search' }, input, results));
return { box, input };
}
const routeEndFor = (focused) => (!route.from ? 'from' : !route.to ? 'to' : focused ?? 'to');
function setEndpoint(key, end) {
route[key] = end;
if (route.inputs) route.inputs[key].value = endName(end);
replan();
}
const isHere = (end) => isPoint(end) && end.label === 'My location';
function noteRoute() {
if (!ctx.saved || isHere(route.to)) return;
ctx.saved.noteRoute(isHere(route.from) ? null : ctx.placeToSave(route.from), ctx.placeToSave(route.to));
}
function lastRoutes() {
if (!ctx.saved || route.from || route.to || viaIds().length) return null;
const [home, work] = ['home', 'work'].map((k) => ctx.saved.get(k));
const daily = home && work ? [{ from: home, to: work, icon: 'work' }, { from: work, to: home, icon: 'home' }] : [];
const named = ctx.saved.named().map((x) => ({ ...x, icon: 'star' }));
const own = [...daily, ...named];
const last = ctx.saved.routes().filter((x) => !own.some((y) => sameRoute(x, y))).slice(0, LAST_ROUTES);
const end = (x) => (x === null ? null : ctx.savedEnd(x) ?? undefined);
const rows = [...own, ...last].map((x) => ({ icon: x.icon ?? 'recent', name: x.name, from: end(x.from), to: end(x.to) })).filter((x) => x.from !== undefined && x.to);
if (!rows.length) return null;
const mine = { home: t('Home'), work: t('Work') };
const name = (x) => (mine[ctx.saved.kindOf(x)] ? mine[ctx.saved.kindOf(x)] : x === null ? t('My location') : isPoint(x) && !x.named && x.near ? t('Near {name}', { name: stations.get(x.near).name }) : endName(x));
return h('section', { className: 'last-routes' },
h('div', { className: 'my-head' }, h('h3', {}, t('Last journeys')),
last.length ? h('button', { type: 'button', className: 'link-button', onclick: () => ctx.saved.forgetRoutes() }, t('Clear')) : null),
h('ul', {}, rows.map((x) => h('li', { key: `${x.name ?? ''}|${endKey(x.from)}>${endKey(x.to)}` },
h('button', { type: 'button', className: 'last-route', onclick: () => takeRoute(x.from, x.to) }, ico(x.icon),
h('span', {}, x.name ? h('strong', {}, `${x.name} `) : null, name(x.from), h('span', { className: 'muted' }, ' → '), name(x.to)))))));
}
let naming = null;
const namedEnds = () => [isHere(route.from) ? null : ctx.placeToSave(route.from), ctx.placeToSave(route.to)];
function nameBox() {
if (!ctx.saved || !route.from || !route.to || viaIds().length || isHere(route.to) || ctx.isGuiding?.()) return null;
const redraw = () => patch(hub.liveEl, renderRouteLive());
const name = ctx.saved.nameOf(...namedEnds());
const open = () => {
naming = name ?? (isPoint(route.to) && !route.to.named ? '' : endName(route.to).slice(0, 40));
redraw();
const input = hub.liveEl.querySelector('.name-input');
input?.focus({ preventScroll: true });
input?.select();
};
const close = () => {
naming = null;
redraw();
hub.liveEl.querySelector('.route-name .link-button')?.focus({ preventScroll: true });
};
if (naming === null) {
return h('div', { className: `route-name${name ? ' on' : ''}` }, ico('star'),
name ? h('strong', {}, name) : null,
h('button', { type: 'button', className: 'link-button', onclick: open }, name ? t('Rename') : t('Save this route with a name')),
name ? h('button', { type: 'button', className: 'link-button', onclick: () => ctx.saved.unnameRoute(name) }, t('Remove')) : null);
}
return h('form', {
className: 'route-name',
onsubmit: (e) => {
e.preventDefault();
if (!naming.trim()) return hub.liveEl.querySelector('.name-input')?.focus();
const said = naming.trim();
ctx.saved.nameRoute(naming, ...namedEnds());
close();
handlers.onSay?.(t('“{name}” is in My places', { name: said }));
},
onkeydown: (e) => {
if (e.key !== 'Escape') return;
e.stopPropagation();
close();
},
},
h('input', { type: 'text', className: 'route-input name-input', maxLength: 40, value: naming, placeholder: t('Mom’s, Gym…'), autocomplete: 'off', ariaLabel: t('A name for this route'), oninput: (e) => { naming = e.target.value; } }),
h('button', { type: 'submit', className: 'btn btn-primary' }, t('Save')),
h('button', { type: 'button', className: 'btn', onclick: close }, t('Cancel')));
}
let lastEl = null;
function patchLast() {
if (lastEl) patch(lastEl, [lastRoutes()]);
}
async function takeRoute(from, to) {
showRoute({ from, to, vias: [], quiet: true });
if (from) return;
const here = await ctx.locate();
if (hub.view.kind !== 'route' || route.from || endKey(route.to) !== endKey(to)) return;
if (here) setEndpoint('from', here);
else route.inputs.from.focus();
}
const onSheet = window.matchMedia('(max-width: 700px)');
const onTouch = window.matchMedia('(hover: none)');
function showResult() {
if (!onSheet.matches) return;
setTimeout(() => {
if (hub.view.kind === 'route' && !root.contains(document.activeElement)) root.querySelector('.route-summary')?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
}, 550);
}
const CHEAP_SLOWER = 45 * 60;
function whenTime() {
const now0 = ctx.now();
const { mode, at } = route.when;
if (mode === 'now' || at === null) return now0;
const t0 = Math.floor(now0 / DAY) * DAY + at;
return t0 < now0 - 60 ? t0 + DAY : t0;
}
const ARRIVE_LOOKBACK = 4 * 3600;
function planArriveBy(plan, by) {
const inTime = (t) => {
const p = plan(t);
return p && p.arrive <= by ? p : null;
};
let best = inTime(by - ARRIVE_LOOKBACK);
if (!best) return null;
let lo = Math.max(by - ARRIVE_LOOKBACK, Math.min(best.leaveBy ?? best.depart, by));
let hi = by;
if (lo > by - ARRIVE_LOOKBACK) {
const p = inTime(lo);
if (p) best = p;
else lo = by - ARRIVE_LOOKBACK;
}
while (hi - lo > 60) {
const mid = Math.floor((lo + hi) / 120) * 60;
if (mid <= lo) break;
const p = inTime(mid);
if (p) {
best = p;
lo = mid;
} else hi = mid;
}
return best;
}
const leaveWhen = createLeaveWhen(hub);
const CROWD_LEVELS = [[0.35, 'seats', 'Seats free'], [0.7, 'standing', 'Standing room'], [0.95, 'crowded', 'Crowded'], [Infinity, 'packed', 'Packed']];
const crowdKnown = (plan) => Boolean(ctx.crowdOf) && Math.abs(plan.depart - ctx.now()) <= 3600;
function rideStretches(leg) {
const out = [];
for (let k = 0; k + 1 < leg.stops.length; k++) {
const svc = leg.svc;
const i = svc.stopIndex.get(leg.stops[k]);
const stops = svc.profile.stops;
if (i === undefined || stops[i + 1]?.station.id !== leg.stops[k + 1]) continue;
out.push({ seconds: Math.max(0, stops[i + 1].arrive - stops[i].depart), ratio: ctx.crowdOf(svc, i) });
}
return out;
}
function rideCrowd(leg, scale = 1) {
const known = rideStretches(leg).filter((s) => s.ratio !== null);
const secs = known.reduce((a, s) => a + s.seconds, 0);
if (!secs) return null;
const mean = (known.reduce((a, s) => a + s.seconds * s.ratio, 0) / secs) * scale;
const [limit, id, label] = CROWD_LEVELS.find(([top]) => mean < top);
return Object.assign([limit, id, label], { ratio: mean });
}
function crowdOn(plan, scale) {
if (!ctx.crowdOf) return null;
let most = null;
for (const leg of plan.legs) {
const x = leg.kind === 'ride' ? rideCrowd(leg, scale(leg)) : null;
if (x && !(most?.ratio >= x.ratio)) most = { ratio: x.ratio, id: x[1], label: x[2] };
}
return most;
}
function carTip(leg) {
const ratio = rideStretches(leg)[0]?.ratio ?? null;
const count = carCount(leg.line);
const best = ratio === null || leg.line.type === 'ferry' ? null : emptiestCars(ratio, hub.passengers.capacityOf(leg.svc), count);
if (!best) return null;
const ends = best.cars.length === 2 && best.cars[0] === 1 && best.cars[1] === count;
const values = { low: pct(best.low * 100), high: pct(best.high * 100) };
return h('div', { className: 'step-cars', title: t('Estimate: most people board near the middle of the platform') },
h('span', { className: 'step-cars-strip', ariaHidden: 'true' }, best.loads.map((r) => h('i', { className: r < best.low + 0.02 ? 'best' : '', style: { background: loadColor(r) } }))),
h('span', {}, ends
? t('Emptiest, by estimate: the first and the last car ({low}; {high} in the middle)', values)
: t('Emptiest, by estimate: cars {cars} from the front ({low}; {high} in the fullest)', { ...values, cars: best.cars.join(', ') })));
}
const crowdedSeconds = (plan) =>
plan.legs.filter((l) => l.kind === 'ride').flatMap(rideStretches).reduce((a, s) => a + (s.ratio !== null && s.ratio >= 0.7 ? s.seconds : 0), 0);
const CALM_SLOWER = 20 * 60;
function calmerPlan(fast, planFrom, opts) {
if (!fast || !crowdKnown(fast) || !fast.legs.some((l) => l.kind === 'ride')) return null;
const calm = planFrom((t0) => ctx.plan(route.from, route.to, t0, { ...opts, calm: true }));
if (!calm || calm.duration - fast.duration > CALM_SLOWER) return null;
const a = crowdedSeconds(fast);
const b = crowdedSeconds(calm);
if (a - b < 120) return null;
calm.crowded = b;
fast.crowded = a;
return calm;
}
function takeWay(id) {
route.useCheap = id === 'cheap';
route.useCalm = id === 'calm';
route.carWay = false;
replan();
}
function waysRow(plan) {
if (ctx.isGuiding?.() || route.park || viaIds().length || plan.legs.every(onOwn)) return null;
const car = hub.carWay(plan);
const ways = [
{ id: 'fast', name: t('Fast'), way: route.fast },
{ id: 'cheap', name: t('Cheap'), way: route.cheap },
{ id: 'calm', name: t('Calm'), way: route.calm },
].filter((x) => x.way);
if (ways.length + (car ? 1 : 0) < 2) return null;
const card = ({ on, name, time, fare, more, onclick, title = '' }) =>
h('button', { type: 'button', className: `way-card${on ? ' on' : ''}`, ...(on === null ? {} : { ariaPressed: String(on) }), title, onclick },
h('span', { className: 'way-card-name' }, name), h('strong', {}, time), h('span', {}, fare), h('span', { className: 'muted' }, more));
return h('div', { className: 'way-cards', role: 'group', ariaLabel: t('Ways to go') },
ways.map(({ id, name, way }) => card({
on: way === plan, name, time: t('{n} min', { n: mins(way.duration) }), fare: way.fare ? tl(way.fare.total) : t('free of charge'), more: changes(way),
title: id === 'calm' ? crowdText() : '', onclick: () => takeWay(id),
})),
car ? card({ on: null, name: t('By car'), time: t('{n} min', { n: mins(car.seconds) }), fare: `~${tl0(car.cost)}`, more: t('+ parking'), title: t('Show on the map'), onclick: () => hub.toCar() }) : null);
}
const crowdText = () => t('{m} min in a crowd, {k} on the fast way', { m: route.calm.crowded >= 60 ? mins(route.calm.crowded) : 0, k: mins(route.fast.crowded) });
const crowdNote = () => (route.useCalm ? h('div', { className: 'muted' }, crowdText()) : null);
const fareDay = (plan) => ctx.dateOf?.(plan.depart) ?? undefined;
const fareOn = (plan) => fareOf(plan, fareCard, fareDay(plan));
function replan(auto = false) {
if (ctx.isGuiding?.()) {
if (guideKey === routeKey()) {
if (route.plan) route.plan.fare = route.plan.legs.some((l) => !onOwn(l)) ? fareOn(route.plan) : null;
if (hub.liveEl && hub.view.kind === 'route') patch(hub.liveEl, renderRouteLive());
handlers.onRouteChange?.(route.from, route.to, route.plan, false);
return;
}
ctx.stopGuide();
}
const key = `${endKey(route.from)}>${endKey(route.to)}`;
const newEnds = key !== route.key;
if (newEnds) route.useCheap = route.useCalm = route.carWay = false;
if (newEnds) naming = null;
route.key = key;
const at = whenTime();
const arriving = route.when.mode === 'arrive';
const planFrom = (fn) => (arriving ? planArriveBy(fn, at) : fn(at));
const opts = { bike: route.bike, stepFree: route.stepFree };
const vias = viaIds();
const parked = route.park && hub.parkable();
const byTrain = (more) => planFrom((t0) => ctx.plan(route.from, route.to, t0, { ...opts, ...more }));
const fastest = (more) => (!route.from || !route.to ? null
: parked ? planFrom((t0) => ctx.parkRide(route.from, route.to, t0, { ...opts, ...more }))
: vias.length ? planFrom((t0) => chainPlan([route.from, ...vias, route.to], t0, { ...opts, ...more }))
: route.from !== route.to ? byTrain(more) : null);
patchLast();
route.around = null;
route.noWayRound = false;
route.avoidAt = equipment()?.at ?? null;
const avoid = hub.avoiding();
if (avoid) {
route.around = fastest({});
route.fast = fastest({ avoid });
if (route.fast) opts.avoid = avoid;
else {
route.fast = route.around;
route.noWayRound = Boolean(route.around);
}
} else route.fast = fastest({});
route.byTrain = parked ? byTrain(opts.avoid ? { avoid } : {}) : null;
route.noPark = parked && !route.fast;
if (route.noPark) route.fast = route.byTrain;
route.parkWay = null;
if (!parked && route.fast && hub.parkable()) {
const p = ctx.parkRide(route.from, route.to, arriving ? route.fast.depart : at, { stepFree: opts.stepFree, avoid: opts.avoid });
if (p && p.duration - route.fast.duration <= hub.PARK_SLOWER) route.parkWay = p;
}
const only = vias.length > 0 || Boolean(hub.carLeg(route.fast));
route.cheap = null;
if (only && route.fast) route.fast.fare = route.fast.legs.some((l) => !onOwn(l)) ? fareOn(route.fast) : null;
if (only) route.useCheap = route.useCalm = false;
else if (route.fast && ctx.cheaperPlans && route.fast.legs.some((l) => !onOwn(l))) {
route.fast.fare = fareOn(route.fast);
for (const p of ctx.cheaperPlans(route.from, route.to, arriving ? route.fast.depart : at, opts)) {
p.fare = fareOn(p);
if (arriving && p.arrive > at) continue;
if (p.fare.total > route.fast.fare.total - 0.5 || p.duration - route.fast.duration > CHEAP_SLOWER) continue;
if (!route.cheap || p.fare.total < route.cheap.fare.total || (p.fare.total === route.cheap.fare.total && p.duration < route.cheap.duration)) route.cheap = p;
}
} else if (route.fast) route.fast.fare = null;
if (!route.cheap) route.useCheap = false;
route.calm = only ? null : calmerPlan(route.fast, planFrom, opts);
if (route.calm && route.cheap && wayOf(route.calm) === wayOf(route.cheap)) route.calm = null;
if (!route.calm) route.useCalm = false;
route.plan = route.useCalm ? route.calm : route.useCheap ? route.cheap : route.fast;
if (route.calm) route.calm.fare = route.calm.legs.some((l) => !onOwn(l)) ? fareOn(route.calm) : null;
route.base = route.plan && ctx.whatIf && !only ? ctx.whatIf.plan(route.from, route.to, route.plan.depart, opts) : undefined;
route.withSteps = route.stepFree && route.fast && !only ? ctx.plan(route.from, route.to, arriving ? route.fast.depart : at, { bike: route.bike }) : null;
if (hub.liveEl && hub.view.kind === 'route') patch(hub.liveEl, renderRouteLive());
if (newEnds && route.plan) {
showResult();
if (!vias.length) noteRoute();
}
if (!auto && hub.view.kind === 'route') sayRoute();
const way = route.plan && `${endKey(route.from)}|${endKey(route.to)}|${wayOf(route.plan)}`;
const was = route.way;
const found = !auto && way !== was;
if (found || !way) route.way = way;
handlers.onRouteChange?.(route.from, route.to, route.plan, found);
if (cards() && way !== was) stepShown();
hub.showCarWay();
}
const wayOf = (plan) => plan.legs.map((l) => `${l.kind}:${l.line?.code ?? l.code ?? ''}:${l.from}>${l.to}`).join('|');
const endKey = (end) => (isPoint(end) ? `${end.lat},${end.lng}` : (end ?? ''));
const FARE_CARD_KEY = 'metroistanbul.fareCard';
let fareCard = (() => {
try {
return localStorage.getItem(FARE_CARD_KEY) === 'student' ? 'student' : 'full';
} catch {
return 'full';
}
})();
function setFareCard(id) {
if (id === fareCard) return;
fareCard = id;
try {
localStorage.setItem(FARE_CARD_KEY, id);
} catch {}
replan();
}
const MONTH_KEY = 'metroistanbul.month';
const month = (() => {
try {
const m = JSON.parse(localStorage.getItem(MONTH_KEY) ?? 'null');
if (m && m.days >= 1 && m.days <= 31) return { days: Math.round(m.days), both: m.both !== false, open: false };
} catch {}
return { days: 22, both: true, open: false };
})();
const saveMonth = () => {
try {
localStorage.setItem(MONTH_KEY, JSON.stringify({ days: month.days, both: month.both }));
} catch {}
};
const tl0 = (x) => `${Math.round(x).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')} TL`;
function monthBox(plan) {
if (!plan.fare || !plan.fare.legs.length) return null;
const there = fareOf(plan, fareCard, null);
const back = month.both ? fareBack(plan, fareCard, null) : null;
const day = fareDay(plan) ?? todayInIstanbul();
const m = monthCost(there, back, month.days, fareCard, day);
const soon = day < NEW_PASS.from ? NEW_PASS[fareCard] : null;
const free = [...new Set(plan.fare.legs.filter((x) => x.kind === 'free').map((x) => lineLabel(x.code)))];
const trips = m.trips;
const days = h('input', {
type: 'number', min: 1, max: 31, step: 1, value: month.days, className: 'month-days', ariaLabel: t('Days a month'),
onchange: (e) => {
const v = Math.round(Number(e.target.value));
if (v >= 1 && v <= 31) {
month.days = v;
saveMonth();
}
patch(hub.liveEl, renderRouteLive());
},
});
const both = h('input', { type: 'checkbox', checked: month.both, onchange: (e) => { month.both = e.target.checked; saveMonth(); patch(hub.liveEl, renderRouteLive()); } });
const passWins = m.pass < m.payEach;
const diff = Math.abs(m.payEach - m.pass);
const breakEven = m.payEach > 0 ? Math.ceil(m.price / (m.payEach / m.trips)) : null;
const paid = [...there.legs, ...(back?.legs ?? [])];
const notCovered = [...new Set(paid.filter((x) => x.limits == null).map((x) => lineLabel(x.code)))];
const heavy = [...new Map(paid.filter((x) => x.limits > 1).map((x) => [`${x.code}:${x.limits}`, t('{line} counts as {n} boardings', { line: lineLabel(x.code), n: x.limits })])).values()];
return h('details', { className: 'route-month', open: month.open, ontoggle: (e) => (month.open = e.target.open) },
h('summary', {}, t('Every day? Monthly cost')),
h('div', { className: 'month-form' },
h('label', {}, days, ' ', t('days a month')),
h('label', {}, both, ' ', t('there and back'))),
h('ul', { className: 'month-rows' },
h('li', { className: passWins ? '' : 'best' }, h('span', {}, t('Paying each time ({n} journeys)', { n: trips })), h('strong', { className: 'num' }, tl0(m.payEach))),
h('li', { className: passWins ? 'best' : '' }, h('span', {}, fareCard === 'student' ? t('Student monthly pass') : t('Monthly pass (Mavi Kart)')), h('strong', { className: 'num' }, tl0(m.pass)))),
h('p', { className: 'month-verdict' }, diff < 1 ? t('Both cost the same.') : passWins ? t('The pass saves {x} a month.', { x: tl0(diff) }) : t('Paying each time saves {x} a month.', { x: tl0(diff) })),
h('p', { className: 'p-note muted' }, [
breakEven ? t('The pass pays from {n} journeys a month.', { n: breakEven }) : null,
m.over
? t('This way takes {used} of the pass’s boardings a month, {over} past its {limit}: those are paid as usual.', { used: m.used, over: m.over, limit: m.limit })
: t('This way takes {used} of the pass’s {limit} boardings a month.', { used: m.used, limit: m.limit }),
heavy.length ? `${heavy.join('; ')}.` : null,
m.extra ? t('The pass isn’t valid on {lines}: {x} a month on top.', { lines: notCovered.join(', '), x: tl0(m.extra) }) : null,
back ? t('The way back is the same way the other way round: {fare}.', { fare: tl(back.total) }) : null,
free.length ? t('{lines} is counted at its usual fare.', { lines: free.join(', ') }) : null,
soon ? t('From {date} the pass is {x} a month.', { date: hub.dayAndMonth(NEW_PASS.from), x: tl0(soon.price) }) : null,
t('Prices: İBB tariff of 20 July 2026.'),
fareCard === 'student' && !soon ? t('The pass: from {date}, by the Assembly’s decision of December 2026.', { date: hub.dayAndMonth(NEW_PASS.from) }) : null,
].filter(Boolean).join(' ')),
);
}
const tl = (x) => (x === 0 ? t('free of charge') : formatTL(x));
const dayAndMonth = (date) => new Date(`${date}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'long' });
function fareChip(paid) {
if (!paid) return null;
if (paid.kind === 'free') return h('span', { className: 'fare-chip' }, t('free of charge'), paid.until ? h('small', {}, ` · ${t('last day {date}', { date: dayAndMonth(paid.until) })}`) : null);
const what = paid.kind === 'transfer' ? t('transfer {n}', { n: paid.n }) : paid.kind === 'distance' ? tn(paid.n, '{n} stop', '{n} stops') : paid.kind === 'airport' ? t('airport bus fare') : fareCard === 'student' ? t('student fare') : t('full fare');
return h('span', { className: 'fare-chip', title: what }, `${tl(paid.fare)}`, h('small', {}, ` · ${what}`));
}
function fareBox(plan) {
if (!plan.fare) return null;
const cards = h('div', { className: 'fare-cards', role: 'group', ariaLabel: t('İstanbulkart') },
[['full', t('Full fare')], ['student', t('Student')]].map(([id, label]) =>
h('button', { type: 'button', className: fareCard === id ? 'on' : '', ariaPressed: String(fareCard === id), onclick: () => setFareCard(id) }, label)));
return h('div', { className: 'route-fare' },
h('div', { className: 'fare-head' },
h('div', {}, h('strong', {}, tl(plan.fare.total)), ' ', h('span', { className: 'muted' }, route.useCheap ? t('· the cheapest way found') : fareCard === 'student' ? t('· student İstanbulkart') : t('· full-fare İstanbulkart'))),
cards),
holidayPanel.fareNote(plan.depart) ? h('p', { className: 'fare-back muted' }, holidayPanel.fareNote(plan.depart)) : null,
);
}
function backNote(plan) {
const back = fareBack(plan, fareCard, fareDay(plan));
if (Math.abs(back.total - plan.fare.total) < 0.01) return null;
const lines = [...new Set([...plan.fare.legs, ...back.legs].filter((x) => x.noDiscount).map((x) => lineLabel(x.code)))];
return h('p', { className: 'fare-back muted' }, lines.length
? t('The same way back costs {fare}: {lines} gives no transfer discount when boarded, but does to the boarding after it.', { fare: tl(back.total), lines: lines.join(', ') })
: t('The same way back costs {fare}.', { fare: tl(back.total) }));
}
function refundNote(paid) {
if (paid?.kind !== 'distance') return null;
const parts = [
paid.night
? t('No refund between 01:00 and 06:00: the gate takes {charged}.', { charged: tl(paid.charged) })
: paid.refund > 0
? t('The gate takes {charged}; tap your card on the refund reader on the way out and {refund} comes back.', { charged: tl(paid.charged), refund: tl(paid.refund) })
: null,
paid.noDiscount ? t('No transfer discount on this boarding.') : null,
].filter(Boolean);
return parts.length ? h('div', { className: 'step-fare' }, parts.join(' ')) : null;
}
const mins = (s) => Math.max(1, Math.round(s / 60));
function inShort(plan) {
const onFoot = plan.legs.every((l) => l.kind === 'walk');
const onBike = !onFoot && plan.legs.every((l) => l.kind === 'walk' || l.kind === 'bike') && plan.legs.length === 1;
const car = hub.carLeg(plan);
return [
`${hhmm(plan.depart)} → ${hhmm(plan.arrive)}`,
car ? t('{n} min by car', { n: mins(car.end - car.start) }) : null,
onFoot ? t('on foot') : onBike ? t('by bicycle') : changes(plan),
].filter(Boolean).join(' · ');
}
const changes = (plan) => (plan.transfers === 0 ? t('no transfers') : tn(plan.transfers, '{n} transfer', '{n} transfers'));
function sayRoute() {
const { from, to, plan } = route;
if (!from || !to) return announce(from ? `${t('From')}: ${endName(from)}` : to && `${t('To')}: ${endName(to)}`);
if (!plan) return announce(hub.liveEl.querySelector('.route-hint')?.textContent);
const lines = plan.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus').map((l) => (l.kind === 'bus' ? l.code : lineLabel(l.line.code)));
announce([t('{n} min', { n: mins(plan.duration) }), inShort(plan), lines.join(', ')].filter(Boolean).join(' · '));
}
function renderRouteLive() {
if (cards()) return renderRouteResult();
return [hub.flightRow(), hub.stepFreeRow(), hub.accessRow(), ...renderRouteResult()];
}
const farOut = (end) => isPoint(end) && !walkLinks(stations, end).length && !busNet()?.near(end.lat, end.lng, 2500).length;
function renderRouteResult() {
if (!route.from || !route.to) {
return [h('p', { className: 'muted route-hint' }, t('Pick a start and a destination — type a name, click a station, or click anywhere on the map (right-click or press and hold works too).'))];
}
if (route.from === route.to && !viaIds().length) return [h('p', { className: 'muted route-hint' }, t('Start and destination are the same station.'))];
const plan = route.plan;
if (!plan && route.when.mode === 'arrive' && route.when.at !== null) {
const far0 = [route.from, route.to].some(farOut);
if (!far0) return [h('p', { className: 'muted route-hint' }, t('Nothing gets there by {time} (setting off up to 4 hours before).', { time: hub.hm(route.when.at) }))];
}
if (!plan) {
const far = [route.from, route.to].find(farOut);
if (far) return [h('p', { className: 'muted route-hint' }, t(far === route.from ? 'No station or bus stop within walking distance of the start.' : 'No station or bus stop within walking distance of the destination.'))];
if (route.stepFree) return [h('p', { className: 'muted route-hint' }, t('No step-free route found.'))];
return [h('p', { className: 'muted route-hint' }, t(isPoint(route.from) || isPoint(route.to) ? 'No route found.' : 'No route found between these stations.'))];
}
if (cards()) return [stepsNav(plan), h('ol', { className: 'steps cards', onscroll: stepScrolled }, stepsOf(plan)), goDock(), h('div', { className: 'p-dock-room', ariaHidden: 'true' })];
const dock = goDock();
return [
h('div', { className: 'route-summary' },
h('div', { className: 'route-top' }, h('div', { className: 'route-total', role: 'heading', ariaLevel: '3' }, t('{n} min', { n: mins(plan.duration) })), hub.shareButton(shared)),
h('div', { className: 'muted' }, inShort(plan)),
hub.whenNote(plan),
hub.stepFreeNote(plan),
hub.compareNote(plan, route.base),
fareBox(plan),
crowdNote(),
waysRow(plan),
hub.parkNote(plan),
),
dock,
shutNotice(plan),
seaRiskOf(plan),
liveNotice(plan.legs.filter((l) => l.line).map((l) => l.line.code)),
hub.liftNotice(plan),
h('ol', { className: 'steps' }, stepsOf(plan)),
h('div', { className: 'route-more' }, leaveWhen.box(plan), plan.fare ? backNote(plan) : null, routeActions(plan), hub.carLeg(plan) ? hub.parkCostBox(plan) : monthBox(plan)),
hub.stepFreeAbout(plan),
hub.otherWays(plan),
plan.legs.some((l) => l.kind === 'bus')
? h('p', { className: 'p-note muted' }, t('İETT bus times are from İETT’s schedule (GTFS): the next bus, and its running time stretched by İBB’s traffic for the hour it sets off (April 2024, as for the car). Buses keep to their schedule less well than trains: you are at the stop {k} min early, and each bus counts as {n} minutes slower when choosing.', { n: Math.round(BUS.late / 60), k: Math.round(BUS.early / 60) }))
: null,
dock ? h('div', { className: 'p-dock-room', ariaHidden: 'true' }) : null,
];
}
function connection(leg) {
if (leg.spare == null) return null;
const i = leg.svc.stopIndex.get(leg.from);
if (i == null) return null;
const next = nextArrivals(leg.svc, i, leg.board + .01, 2).find((a) => a.tripId !== leg.trip);
const chance = Math.floor(100 * Math.min(1, leg.spare / 120));
return h('details', { className: 'connection' },
h('summary', {}, t('Connection estimate'), ' · ', t('{p}% chance · {s} s spare', { p: chance, s: Math.floor(leg.spare) })),
h('b', {}, next ? t('Next departure at {time}', { time: hhmm(leg.board + .01 + next.departIn) }) : t('No later departure found')),
h('p', {}, t('Assumes an extra delay uniformly distributed from 0 to 120 seconds. Not a live prediction.')));
}
function stepsOf(plan) {
const byLift = (s) => (s ? ` · ${t('about {n} min in elevators', { n: (s / 60).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 1 }) })}` : '');
const steps = [];
const add = (leg, li) => {
li.dataset.leg = leg;
steps.push(li);
};
const paidAt = new Map((plan.fare?.legs ?? []).map((x) => [x.index, x]));
const paidTo = new Map((plan.fare?.legs ?? []).map((x) => [x.last, x]));
const viaAt = new Map((plan.vias ?? []).map((v, k) => [v.index, { ...v, k }]));
plan.legs.forEach((leg, index) => {
const via = viaAt.get(index);
if (via) {
add(index, h('li', { className: 'step via' },
h('div', { className: 'step-title' }, h('span', { className: 'meet-tag small', style: { background: PEOPLE_COLORS[via.k + 1], color: '#fff' } }, hub.PEOPLE[via.k + 1]), ' ', t('Pick up your friend at {name}', { name: stations.get(via.id).name })),
h('div', { className: 'step-meta num' }, t('{time} · {n} min to meet', { time: hhmm(via.at), n: Math.round(PICKUP / 60) }))));
}
if (leg.kind === 'car') {
add(index, hub.carStep(leg));
return;
}
if (leg.kind === 'bike') {
add(index,
h('li', { className: 'step bike' },
h('div', { className: 'step-title' }, leg.to === END ? t('Cycle to your destination') : t('Cycle to {name}', { name: nameAt(plan, leg.to) })),
h('div', { className: 'step-meta' }, leg.from === START || leg.to === END
? t('about {n} min, unlocking and locking the bike included', { n: mins(leg.end - leg.start) })
: t('about {n} min', { n: mins(leg.end - leg.start) })),
),
);
return;
}
if (leg.kind === 'walk') {
add(index,
h('li', { className: 'step walk' },
h('div', { className: 'step-title' }, leg.to === END ? t('Walk to your destination') : t(stopOfId(leg.to) !== null ? 'Walk to the {name} bus stop' : 'Walk to {name}', { name: nameAt(plan, leg.to) })),
h('div', { className: 'step-meta' }, t('about {n} min', { n: mins(leg.end - leg.start) }) + byLift(leg.lift)),
),
);
return;
}
if (leg.kind === 'bus') {
const between = Boolean(leg.link);
add(index,
h('li', { className: 'step bus' },
h('div', { className: 'step-title' }, busBadge(leg.code), h('span', {}, ` ${leg.head ? t('toward {to}', { to: leg.head }) : t('İETT bus')}`), fareChip(paidAt.get(index))),
h('div', { className: 'step-row' },
h('span', {}, ...tp(between ? 'Get on near {station}' : 'Board at {station}', { station: placeLink(plan, leg.from) })),
h('span', { className: 'num' }, `~${hhmm(leg.board)}`),
),
h('div', { className: 'step-meta' },
between ? t('{m} min on the bus · one about every {n} min', { m: mins(leg.ride), n: mins(leg.every) })
: `${tn(leg.stops.length - 1, '{n} stop · {m} min', '{n} stops · {m} min', { m: mins(leg.ride) })} · ${t('one about every {n} min', { n: mins(leg.every) })}`,
leg.wait >= 60 ? t(' · wait {n} min', { n: mins(leg.wait) }) : '',
),
h('div', { className: 'step-row' },
h('span', {}, ...tp(between ? 'Get off near {station}' : 'Get off at {station}', { station: placeLink(plan, leg.to) })),
h('span', { className: 'num' }, `~${hhmm(leg.arrive)}`),
),
),
);
return;
}
const end = leg.svc.loop ? null : leg.svc.terminus;
const crowd = crowdKnown(plan) ? rideCrowd(leg) : null;
add(index,
h('li', { className: 'step ride', style: { color: leg.line.color } },
h('div', { className: 'step-title' }, badge(leg.line.code), h('span', {}, leg.svc.loop ? t(' Loop') : t(' toward {to}', { to: end.name })), fareChip(paidAt.get(index))),
h('div', { className: 'step-row' },
h('span', {}, ...tp('Board at {station}', { station: stationLink(stations.get(leg.from)) })),
h('span', { className: 'num' }, hhmm(leg.board)),
),
h('div', { className: 'step-meta' },
tn(leg.stops.length - 1, '{n} stop · {m} min', '{n} stops · {m} min', { m: mins(leg.arrive - leg.board) }) + (leg.wait >= 60 ? t(' · wait {n} min', { n: mins(leg.wait) }) : '') + byLift(leg.lift),
crowd ? h('span', { className: `crowd-chip ${crowd[1]}`, title: t('How full it has been over the last half hour') }, t(crowd[2])) : null,
),
connection(leg),
crowd ? carTip(leg) : null,
leg.late >= 60 ? h('div', { className: 'step-late' }, signed(t('⚠ {n} min late (breakdown on the line)', { n: mins(leg.late) }))) : null,
h('div', { className: 'step-row' },
h('span', {}, ...tp('Get off at {station}', { station: stationLink(stations.get(leg.to)) })),
h('span', { className: 'num' }, hhmm(leg.arrive)),
),
refundNote(paidTo.get(index)),
),
);
});
add(plan.legs.length, h('li', { className: 'step arrive' }, h('div', { className: 'step-title' }, t('Arrive at {name}', { name: endName(route.to) })), h('div', { className: 'step-meta num' }, hhmm(plan.arrive) + byLift(plan.lift))));
return steps;
}
function guideReplan(origin, t0, vias, more = {}) {
const opts = { ...more, bike: route.bike, calm: route.useCalm, stepFree: route.stepFree, avoid: route.noWayRound ? null : hub.avoiding() };
if (hub.carLeg(route.plan)) {
const lot = route.plan.points?.[PARK];
if (lot && endKey(origin) === endKey(lot)) return fromPark(ctx.plan(origin, route.to, t0, { ...opts, bike: false }));
if (endKey(origin) === endKey(route.from)) return ctx.parkRide(origin, route.to, t0, opts);
}
const plan = vias.length ? chainPlan([origin, ...vias, route.to], t0, opts) : ctx.plan(origin, route.to, t0, opts);
return origin?.stop !== undefined && endKey(origin) !== endKey(route.from) ? fromPark(plan, busStopId(origin.stop)) : plan;
}
function dayOff(time) {
const date = ctx.dateOf?.(time);
return date && date !== ctx.holidays?.realDate() ? ` · ${dayAndMonth(date)}` : '';
}
function shared() {
const { plan } = route;
const title = `${endName(route.from)} → ${endName(route.to)}`;
const lines = plan.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus').map((l) => (l.kind === 'bus' ? l.code : lineLabel(l.line.code)));
return { title, text: [title + dayOff(plan.depart), `${inShort(plan)} · ${t('{n} min', { n: mins(plan.duration) })}`, lines.join(', ')].filter(Boolean).join('\n') };
}
const LEAVE_KEY = 'route:leave';
const routeKey = () => `${endKey(route.from)}>${endKey(route.to)}|${viaIds().join(',')}|${route.bike}|${route.stepFree}|${route.stepFree && route.avoidLifts}|${route.park}`;
let guideKey = null;
function goDock() {
const guiding = ctx.isGuiding?.();
const byStep = onSheet.matches && !guiding
? h('button', { type: 'button', className: 'btn by-step', ariaPressed: String(stepping), onclick: () => showSteps(!stepping) }, stepping ? t('All steps') : t('Step by step'))
: null;
if (!ctx.startGuide) return byStep && h('div', { className: 'p-dock' }, byStep);
return h('div', { className: `p-dock${byStep ? ' p-routes' : ''}` }, byStep, guiding
? h('button', { type: 'button', className: 'btn guide-start on', onclick: () => ctx.stopGuide() }, t('End the live journey'))
: h('button', { type: 'button', className: 'btn btn-primary guide-start', onclick: () => {
guideKey = routeKey();
if (stepping) showSteps(false);
ctx.startGuide(route.plan, guideReplan);
} }, signed(t('🧭 Start the journey'))));
}
let stepping = false;
let stepAt = 0;
function cards() {
return stepping && onSheet.matches && hub.view.kind === 'route' && Boolean(route.plan) && !ctx.isGuiding?.();
}
const stepList = () => hub.liveEl?.querySelector('.steps.cards');
onSheet.addEventListener('change', () => {
if (!stepping || hub.view.kind !== 'route') return;
patch(hub.liveEl, renderRouteLive());
if (cards()) toStep(stepAt, false);
else handlers.onStep?.(null);
});
function showSteps(on, at = 0) {
stepping = on;
stepAt = at;
if (on) route.carWay = false;
hub.showCarWay();
if (hub.view.kind !== 'route' || !hub.liveEl) return;
patch(hub.liveEl, renderRouteLive());
root.scrollTop = 0;
if (cards()) {
toStep(stepAt, false);
stepShown();
} else {
handlers.onStep?.(null);
root.querySelector('.route-summary')?.scrollIntoView({ block: 'start' });
}
handlers.onShow?.();
}
function stepsNav(plan) {
const n = plan.legs.length + (plan.vias?.length ?? 0) + 1;
stepAt = Math.min(stepAt, n - 1);
const go = (by, label, sign) => h('button', { type: 'button', className: 'btn', ariaLabel: label, title: label, disabled: by < 0 ? stepAt === 0 : stepAt === n - 1, onclick: () => toStep(stepAt + by) }, sign);
return h('div', { className: 'steps-nav' }, go(-1, t('Previous step'), '‹'), h('span', { className: 'num' }, t('Step {i} of {n}', { i: stepAt + 1, n })), go(1, t('Next step'), '›'));
}
function toStep(i, glide = true) {
const list = stepList();
const card = list?.children[i];
if (card) list.scrollTo({ left: card.offsetLeft - (list.clientWidth - card.offsetWidth) / 2, behavior: glide && !reducedMotion() ? 'smooth' : 'instant' });
}
let resting = 0;
function stepScrolled() {
clearTimeout(resting);
resting = setTimeout(() => {
const list = stepList();
if (!list) return;
const middle = list.scrollLeft + list.clientWidth / 2;
const off = [...list.children].map((x) => Math.abs(x.offsetLeft + x.offsetWidth / 2 - middle));
const i = off.indexOf(Math.min(...off));
if (i === stepAt) return;
stepAt = i;
patch(hub.liveEl, renderRouteLive());
stepShown();
announce(`${t('Step {i} of {n}', { i: i + 1, n: list.children.length })} · ${list.children[i].querySelector('.step-title')?.textContent ?? ''}`);
}, 90);
}
const stepShown = () => handlers.onStep?.(Number(stepList()?.children[stepAt]?.dataset.leg ?? 0));
function routeActions(plan) {
const guiding = ctx.isGuiding?.();
const buttons = ctx.playJourney && !guiding
? h('div', { className: 'route-actions' }, h('button', { type: 'button', className: 'btn play-journey', onclick: () => playRoute(plan) }, signed(t('▶ Play the journey'))))
: null;
let remind = null;
if (ctx.remind && !guiding) {
const leave = plan.leaveBy ?? plan.depart;
const set = ctx.reminder(LEAVE_KEY);
const redraw = () => patch(hub.liveEl, renderRouteLive());
if (set) {
remind = h('div', { className: 'route-remind on' }, h('span', {}, signed(`🔔 ${t('Reminder at {time}', { time: hhmm(set.at) })}`)),
h('button', { type: 'button', className: 'link-button', onclick: () => { ctx.unremind(LEAVE_KEY); redraw(); } }, t('Cancel')));
} else {
const lead = [5, 10, 15].filter((m) => leave - m * 60 > ctx.now() + 30);
const first = plan.legs.find((l) => l.kind === 'ride' || l.kind === 'bus');
const body = first
? t('{line} from {name} at {time}', { line: first.kind === 'bus' ? first.code : lineLabel(first.line.code), name: nameAt(plan, first.from), time: hhmm(first.board) })
: t('To {name}', { name: endName(route.to) });
if (lead.length) {
remind = h('div', { className: 'route-remind' }, h('span', {}, signed(`🔔 ${t('Remind me before leaving:')}`)),
h('div', { className: 'event-picker', role: 'group', ariaLabel: t('Remind me before leaving:') }, lead.map((m) => h('button', {
type: 'button', className: 'btn',
onclick: () => {
ctx.remind({ key: LEAVE_KEY, at: leave - m * 60, title: t('Leave in {n} min', { n: m }), body });
redraw();
},
}, t('{n} min', { n: m })))));
}
}
}
return h('div', {}, buttons, nameBox(), remind, simNote());
}
function playRoute(plan) {
if (!plan.vias?.length) return ctx.playJourney([{ plan, label: '' }]);
const people = [{ plan, label: hub.PEOPLE[0], color: PEOPLE_COLORS[0] }];
plan.vias.forEach((v, k) => {
const legs = plan.legs.slice(v.index);
people.push({ label: hub.PEOPLE[k + 1], color: PEOPLE_COLORS[k + 1], pickup: v.id, plan: { ...plan, legs, vias: [], depart: v.at + PICKUP, firstBoard: v.at + PICKUP, leaveBy: v.at + PICKUP, duration: plan.arrive - v.at } });
});
ctx.playJourney(people);
}
function whenRow() {
const input = h('input', {
type: 'time',
className: 'route-time',
step: 300,
ariaLabel: t('Time'),
onchange: () => {
const [hh, mm] = input.value.split(':').map(Number);
if (Number.isFinite(hh) && Number.isFinite(mm)) {
route.when.at = hh * 3600 + mm * 60;
replan();
}
},
});
const buttons = [];
const show = () => {
for (const b of buttons) {
const on = b.dataset.mode === route.when.mode;
b.classList.toggle('on', on);
b.ariaPressed = String(on);
}
input.hidden = route.when.mode === 'now';
if (route.when.at !== null) input.value = hub.hm(route.when.at);
};
for (const [mode, label] of [['now', 'Leave now'], ['leave', 'Leave at'], ['arrive', 'Arrive by']]) {
buttons.push(
h('button', {
type: 'button',
className: 'btn',
dataset: { mode },
onclick: () => {
route.when.mode = mode;
route.flight.at = null;
if (mode !== 'now' && route.when.at === null) {
const tod = ((ctx.now() % DAY) + DAY) % DAY;
route.when.at = (Math.ceil((tod + (mode === 'arrive' ? 3600 : 1800)) / 900) * 900) % DAY;
}
show();
replan();
},
}, t(label)),
);
}
show();
whenShow = show;
return h('div', { className: 'route-when' }, h('div', { className: 'event-picker', role: 'group', ariaLabel: t('When') }, buttons), input);
}
let whenShow = null;
function showRoute(next) {
if (next.from !== undefined) route.from = next.from;
if (next.to !== undefined) route.to = next.to;
if (next.vias !== undefined) route.vias = next.vias.slice(0, MAX_VIAS);
if (next.stepFree) route.stepFree = true;
if (next.park) route.park = true;
if (next.now) route.when = { mode: 'now', at: null };
if (next.when) route.when = { ...next.when };
const from = stationField(t('From'), 'from');
const to = stationField(t('To'), 'to');
route.inputs = { from: from.input, to: to.input };
stepping = false;
const viaBoxes = route.vias.map((id, i) => {
const input = h('input', { type: 'search', className: 'route-input', placeholder: t('Choose a station'), autocomplete: 'off', spellcheck: false, ariaLabel: t('Stop {n}', { n: i + 1 }) });
const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
const chosen = () => stations.get(route.vias[i])?.name ?? '';
const set = (via) => {
route.vias[i] = via;
input.value = chosen();
replan();
};
createSearch({ input, results }, [...stations.values()], badge, (st) => set(st.id), { keepValue: true, shortcut: false, saved: ctx.saved, chosen, clear: () => set(null) });
input.value = chosen();
const remove = h('button', { type: 'button', className: 'meet-remove', title: t('Remove'), ariaLabel: t('Remove stop {n}', { n: i + 1 }), onclick: () => { route.vias.splice(i, 1); showRoute({}); } }, '×');
return h('label', { className: 'route-field route-via' }, h('span', { className: 'meet-tag small', ariaHidden: 'true', style: { background: PEOPLE_COLORS[i + 1], color: '#fff' } }, hub.PEOPLE[i + 1]), h('span', { className: 'route-label' }, t('Stop')), h('div', { className: 'search' }, input, results), remove);
});
const addVia = route.vias.length < MAX_VIAS
? h('button', { type: 'button', className: 'link-button route-add-via', onclick: () => {
route.vias.push(null);
showRoute({});
setTimeout(() => document.querySelector('.route-via:last-of-type .route-input')?.focus(), 50);
} }, signed(t('+ Pick up a friend on the way')))
: null;
const swap = h('button', {
type: 'button', className: 'route-swap', title: t('Swap start and destination'), ariaLabel: t('Swap start and destination'),
onclick: () => {
[route.from, route.to] = [route.to, route.from];
if (route.vias.length) {
route.vias.reverse();
showRoute({});
return;
}
route.inputs.from.value = endName(route.from);
route.inputs.to.value = endName(route.to);
replan();
},
});
const here = ctx.locate
? h('button', {
type: 'button',
className: 'link-button route-here',
onclick: async () => {
const point = await ctx.locate();
if (point) setEndpoint('from', point);
},
}, t('Start from my location'))
: null;
const airports = hub.AIRPORTS.filter((id) => stations.has(id));
const fly = airports.length
? h('div', { className: 'route-airports' },
airports.map((id) =>
h('button', { type: 'button', className: 'link-button', onclick: () => setEndpoint('to', id) },
signed(t('✈ To {name}', { name: stations.get(id).name })))))
: null;
swap.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4"/></svg>';
hub.liveEl = h('div', { className: 'p-live' });
lastEl = h('div', { className: 'route-last' });
setRoot(
header({ title: t('Plan a route'), sub: t('Simulation time {time}', { time: hhmm(ctx.now()) }), back: true }),
h('div', { className: 'route-form' }, h('div', { className: 'route-fields' }, from.box, ...viaBoxes, to.box), swap),
lastEl,
h('div', { className: 'route-quick' }, addVia, here, fly),
whenRow(),
hub.liveEl,
);
replan();
if (next.steps) showSteps(true, next.stepAt);
if (next.quiet) return;
if (!route.from) {
const rows = lastRoutes() !== null;
if (rows && (onSheet.matches || onTouch.matches)) return;
if (rows) from.input.dataset.quiet = '1';
setTimeout(() => from.input.focus(), 50);
}
else if (!route.to) setTimeout(() => to.input.focus(), 50);
}
}
