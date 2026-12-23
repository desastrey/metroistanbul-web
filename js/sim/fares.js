import { holidayOn } from '../data/holidays.js';
export const FARES = {
full: 46.2,
transfers: [34.4, 26.42, 17.18, 17.18, 17.18],
window: 2 * 3600,
metrobus: [[1, 33.08, 1], [2, 39.57, 1], [3, 46.2, 1], [9, 52.81, 2], [15, 58.0, 2], [21, 60.69, 2], [27, 62.67, 2], [33, 64.03, 2], [43, 68.59, 2]],
metrobusNight: [1 * 3600, 6 * 3600],
marmaray: [[7, 37.4, 1], [14, 47.74, 2], [21, 55.11, 2], [28, 63.56, 3], [35, 74.24, 3], [43, 82.17, 4]],
m11: [[3, 37.4, 1], [6, 42.34, 2], [8, 47.89, 2], [10, 53.74, 2], [12, 59.9, 3], [14, 66.39, 3], [16, 73.19, 3]],
own: { T6: { full: 37.4, transfers: [26.58, 20.17, 12.75, 12.75, 12.75] } },
};
export const AIRPORT_BUSES = {
'H-1': { fare: 92.4, limits: 2 },
'H-2': { fare: 92.4, limits: 2 },
'H-3': { fare: 92.4, limits: 2 },
'H-6': { fare: 92.4, limits: 2 },
'H-8': { fare: 92.4, limits: 2 },
'E-10': { fare: 92.4, limits: 2 },
'E-3': { fare: 138.6, limits: 3 },
'SG-1': { fare: 300.3, limits: null },
'SG-2': { fare: 485.1, limits: null },
};
export const STUDENT_FARES = {
...FARES,
full: 22.55,
transfers: [11.21, 10.62, 9.26, 9.26, 9.26],
metrobus: [[1, 14.58, 1], [2, 15.87, 1], [3, 18.48, 1], [9, 21.09, 2], [15, 22.55, 2], [21, 22.55, 2], [27, 22.55, 2], [33, 22.55, 2], [43, 22.55, 2]],
marmaray: [[7, 18.13, 1], [14, 22.32, 2], [21, 26.58, 2], [28, 30.23, 3], [35, 35.53, 3], [43, 37.13, 4]],
m11: [[3, 18.13, 1], [6, 20.8, 2], [8, 23.39, 2], [10, 25.97, 2], [12, 28.55, 3], [14, 31.13, 3], [16, 33.72, 3]],
own: { T6: { full: 18.13, transfers: [7.95, 7.47, 6.38, 6.38, 6.38] } },
};
export const MONTHLY_PASS = { full: { price: 3628, limit: 180 }, student: { price: 653, limit: 200 } };
export const NEW_PASS = { from: '2027-01-01', student: { price: 200, limit: 200 } };
export const passOn = (card, day = todayInIstanbul()) => (day >= NEW_PASS.from ? NEW_PASS[card] : null) ?? MONTHLY_PASS[card] ?? MONTHLY_PASS.full;
export function monthCost(fare, back, days, card = 'full', day = todayInIstanbul()) {
const P = passOn(card, day);
const ways = back ? [fare, back] : [fare];
let limits = 0;
let covered = 0;
let extra = 0;
let multi = false;
for (const f of ways) {
for (const x of f.legs) {
if (x.limits == null) {
extra += x.fare;
continue;
}
limits += x.limits;
covered += x.fare;
if (x.limits > 1) multi = true;
}
}
const used = limits * days;
const over = Math.max(0, used - P.limit);
const pass = P.price + extra * days + (limits ? (over * covered) / limits : 0);
return { trips: days * ways.length, payEach: days * ways.reduce((sum, f) => sum + f.total, 0), pass, price: P.price, limit: P.limit, used, over, extra: extra * days, multi };
}
export const FARE_CARDS = { full: FARES, student: STUDENT_FARES };
const SAME_GATE = [['M1A', 'M1B'], ['M2', 'M2S']];
const sameGate = (a, b) => a === b || SAME_GATE.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
const band = (bands, n) => bands.find(([upTo]) => n <= upTo) ?? bands.at(-1);
const timeOfDay = (t) => ((t % 86400) + 86400) % 86400;
export function distanceFare(line) {
return line.type === 'bus' ? 'metrobus' : line.type === 'marmaray' ? 'marmaray' : line.code === 'M11' ? 'm11' : null;
}
let todaySecond = -1;
let todayText = '';
export function todayInIstanbul() {
const second = Math.floor(Date.now() / 1000);
if (second !== todaySecond) {
todaySecond = second;
todayText = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
}
return todayText;
}
export const isFree = (line, day = todayInIstanbul()) => Boolean(line?.freeUntil && day && day <= line.freeUntil);
export function fareOf(plan, card = 'full', day = undefined) {
const F = FARE_CARDS[card] ?? FARES;
const out = [];
const freeDay = Boolean(day) && holidayOn(day)?.free === true;
if (day === undefined) day = todayInIstanbul();
let windowFrom = -Infinity;
let used = 0;
let lastCode = null;
let lastTo = null;
plan.legs.forEach((leg, index) => {
if (leg.kind !== 'ride' && leg.kind !== 'bus') {
lastCode = null;
return;
}
const code = leg.kind === 'bus' ? `bus:${leg.code}` : leg.line.code;
if (lastCode && leg.from === lastTo && sameGate(lastCode, code)) {
const prev = out.at(-1);
if (prev) {
prev.last = index;
if (prev.kind === 'distance' && leg.kind === 'ride' && distanceFare(leg.line)) {
prev.n += leg.stops.length - 1;
Object.assign(prev, distancePrice(F, leg.line, prev.n, prev.board));
}
}
lastTo = leg.to;
return;
}
lastCode = code;
lastTo = leg.to;
const at = leg.board;
const name = leg.kind === 'bus' ? leg.code : leg.line.code;
if (freeDay ? !(leg.kind === 'bus' && AIRPORT_BUSES[leg.code]) : leg.kind === 'ride' && isFree(leg.line, day)) {
out.push({ index, last: index, code: name, kind: 'free', n: 0, board: at, fare: 0, limits: 0, until: freeDay ? null : leg.line.freeUntil });
return;
}
const fresh = at - windowFrom > F.window;
const airport = leg.kind === 'bus' ? AIRPORT_BUSES[leg.code] : null;
if (airport || (leg.kind === 'ride' && distanceFare(leg.line))) {
const n = airport ? 0 : leg.stops.length - 1;
const price = airport ? { fare: airport.fare, limits: airport.limits } : distancePrice(F, leg.line, n, at);
out.push({ index, last: index, code: name, kind: airport ? 'airport' : 'distance', n, board: at, noDiscount: !fresh && used < F.transfers.length, ...price });
if (fresh) {
windowFrom = at;
used = 0;
}
return;
}
const own = (leg.kind === 'ride' && F.own?.[leg.line.code]) || F;
if (fresh || used >= F.transfers.length) {
windowFrom = at;
used = 0;
out.push({ index, last: index, code: name, kind: 'full', n: 0, board: at, fare: own.full, limits: 1 });
return;
}
out.push({ index, last: index, code: name, kind: 'transfer', n: used + 1, board: at, fare: own.transfers[used], limits: 1 });
used++;
});
const total = Math.round(out.reduce((sum, x) => sum + x.fare, 0) * 100) / 100;
return { total, legs: out };
}
export function fareBack(plan, card = 'full', day = undefined) {
const mirror = plan.depart + plan.arrive;
const legs = plan.legs
.slice()
.reverse()
.map((leg) => ({
...leg,
from: leg.to,
to: leg.from,
...(leg.board !== undefined && leg.arrive !== undefined ? { board: mirror - leg.arrive, arrive: mirror - leg.board } : {}),
...(leg.stops ? { stops: leg.stops.slice().reverse() } : {}),
}));
return fareOf({ ...plan, legs }, card, day);
}
function distancePrice(F, line, n, at) {
const kind = distanceFare(line);
const bands = F[kind];
const top = bands.at(-1);
if (kind === 'metrobus') {
const s = timeOfDay(at);
const [a, b] = F.metrobusNight;
if (s >= a && s < b) return { fare: top[1], limits: top[2], charged: top[1], refund: 0, night: true };
}
const [, fare, limits] = band(bands, n);
return { fare, limits, charged: top[1], refund: Math.round((top[1] - fare) * 100) / 100, night: false };
}
