import { onboardScreen, tap } from './travelKit.js';
import { carCount } from '../render/trainRenderer.js';
import { architecture } from '../render/stationWalls.js';
import { nextArrivals } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { t, tn } from './i18n.js';
import { announce } from './keyboard.js';
import { changeSeconds } from '../data/loader.js';
import { fareOf } from '../sim/fares.js';
import { formatTL, formatEta } from './labels.js';
const el = (tag, cls, text = '') => {
const node = document.createElement(tag);
node.className = cls;
node.textContent = text;
return node;
};
function button(cls, title, click) {
const node = el('button', cls, title);
node.type = 'button';
node.onclick = click;
return node;
}
function view(title, subtitle) {
const dialog = el('dialog', 'rail-view');
dialog.setAttribute('aria-label', title);
const header = el('header', 'rv-head');
header.append(el('strong', '', title), button('rv-exit', t('Close'), () => dialog.close()));
const canvas = el('canvas', 'rv-scene');
canvas.width = 1600;
canvas.height = 640;
const ctx = canvas.getContext('2d');
ctx.scale(2, 2);
dialog.append(header, el('div', 'rv-note', subtitle), canvas);
document.body.append(dialog);
dialog.onkeydown = (e) => e.stopPropagation();
dialog.onclose = async () => {
await Promise.allSettled(dialog.getAnimations().map((a) => a.finished));
dialog.remove();
};
let told = ['', ''];
function says(text, where = '') {
const words = text.replace(/(^|\s)\d[\d.,:]*(%| (min|s|dk|sn)(?=\s|$))?(?=\s|$)/g, '$1');
if (words === told[0] && where === told[1]) return;
announce(where === told[1] ? text : where + ' · ' + text);
told = [words, where];
}
function start(draw) {
dialog.showModal();
let last = performance.now();
function frame(now) {
if (!dialog.open) return;
draw(Math.min(0.15, Math.max(0, now - last) / 1000));
last = now;
requestAnimationFrame(frame);
}
frame(last);
}
return { dialog, ctx, canvas, start, says };
}
function rect(c, color, x, y, w, h) {
c.fillStyle = color;
c.fillRect(x, y, w, h);
}
function label(c, text, x, y, size = 18) {
c.fillStyle = '#fff';
c.font = 'bold ' + size + 'px system-ui';
c.fillText(text, x, y, 740);
}
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const jackets = ['#d35435','#2d6cb0','#94518c','#088675','#da942b','#465064','#905637'];
const skin = ['#b77955','#f1be97','#82513b','#d99d73'];
function person(c, x, y, i, phase = 0, walking = false, scale = 1) {
const moving = walking && !reducedMotion.matches;
const step = moving ? Math.sin(phase+i) : 0;
const lift = moving ? Math.abs(Math.cos(phase+i)) : 0;
c.save();
c.translate(x,y);
c.scale(scale,scale*(.92+(i%5)*.035));
c.fillStyle = '#101c3040';
c.beginPath(); c.ellipse(0,0,6,1.4,0,0,Math.PI*2); c.fill();
c.translate(0,-Math.abs(step)*.65);
c.lineCap = 'round';
function limb(color,w,x1,y1,x2,y2,x3,y3) {
c.strokeStyle = color; c.lineWidth = w;
c.beginPath(); c.moveTo(x1,y1); c.lineTo(x2,y2); c.lineTo(x3,y3); c.stroke();
}
const jacket = jackets[i%jackets.length];
for (const d of [-1,1]) {
const foot = d*(1.45+step*3.6);
const h = d*step < 0 ? lift*2 : 0;
limb('#263347',2.6,d*1.4,-10,foot*.6+h,-6,foot,-1.3-h);
rect(c,'#101823',foot-1.2,-1.7-h,3.4,1.6);
limb(jacket,2.35,3*d,-17,4.5*d-step*d,-13,4*d-step*d*3,-10);
}
c.fillStyle = jacket;
c.beginPath(); c.roundRect(-4,-19,8,11,2); c.fill();
if (i%3 === 0) {
rect(c,'#303a4b',-3,-17,6,7);
rect(c,'#65798a',-2,-14,4,1);
}
c.fillStyle = skin[i%4]; c.beginPath(); c.arc(0,-22,3.65,0,Math.PI*2); c.fill();
c.fillStyle = ['#362621','#1e222b','#724124','#54535a'][i%4];
c.beginPath(); c.arc(0,-22,3.95,Math.PI*.93,Math.PI*2.08); c.fill();
if (i%4 === 1) rect(c,c.fillStyle,-3.8,-22,2.2,5);
c.restore();
}
export function boardingProgress(arrival, rank, rows) {
if (!arrival || arrival.arriveIn >= -1.5) return 0;
const window = arrival.departIn - arrival.arriveIn - 4;
if (window <= 0) return 0;
const duration = Math.min(window, 2.6);
const delay = rank * (window-duration)/Math.max(1,rows-1);
return Math.max(0,Math.min(1,(-arrival.arriveIn-1.5-delay)/duration));
}
function cardholder(c,x,y,time,moving) {
c.save();
c.beginPath();
c.arc(x, y - 13, 19, 0, Math.PI * 2);
c.fillStyle = '#ffc343'; c.fill();
c.strokeStyle = '#15283f'; c.lineWidth = 3; c.stroke();
person(c, x, y, 1, time*8, moving);
c.restore();
}
function platformCrowd(c,time,n,arrival,room) {
const boarding = Math.min(n,Math.max(0,room));
const rows = Math.ceil(boarding/4);
for (let i=0; i<n; i++) {
const row = Math.floor(i/4);
const center = 98 + 200*(i%4);
const progress = i < boarding ? boardingProgress(arrival,row,rows) : 0;
if (progress >= 1) continue;
const p = reducedMotion.matches ? 0 : progress*progress*(3-2*progress);
const side = row%2 ? -1 : 1;
const x = center + side*(18+Math.floor(row/2)*9)*(1-p);
const y = 299 + row%3*7 - p*(15+row%3*7);
c.save();
c.globalAlpha = Math.min(1,(1-p)*5);
person(c,x,y,i,time*8,p>0,1.18-.25*p);
c.restore();
}
}
function cutaway(c, station, svc, time, count, arrival, sinceDeparture, room) {
const color = svc.line.color;
rect(c, '#acccd9', 0, 0, 800, 320);
for (let i = 0; i < 28; i++) {
const h = 14 + (i * 13 % 30);
rect(c, '#829fb1', i * 30, 46 - h, 28, h);
for (let j = 0; j < 3; j++) rect(c, '#c8dce2', i * 30 + 4 + 8 * j, 51 - h, 4, 5);
}
rect(c, '#29384d', 0, 46, 800, 274);
rect(c, '#e4e6df', 0, 58, 800, 80);
rect(c, '#ccd7da', 0, 151, 800, 135);
architecture(c, station, color);
rect(c, color, 0, 167, 800, 8);
rect(c, '#11263c', 0, 7, 420, 38);
label(c, svc.line.code + '   ' + station.name, 16, 34, 23);
rect(c, '#152e42', 254, 65, 196, 30);
label(c, t('Turnstiles'), 268, 87);
for (let x = 280; x < 440; x += 36) {
rect(c, '#4a6373', x, 114, 11, 24);
rect(c, '#0bbc80', x, 110, 11, 5);
rect(c, '#647986', x + 11, 120, 18, 3);
}
for (let i = 0; i < 22; i++) rect(c, '#526576', 507 + i * 11, 138 + i * 6, 12, 16);
rect(c, '#14283a', 18, 183, 440, 34);
label(c, '→ ' + svc.terminus.name, 32, 207, 21);
const n = Math.min(60, count);
for (let i = 0; i < Math.min(10, n); i++) {
const x = (time * 26 + i * 79) % 750;
person(c, x, 138 + Math.max(0, x - 507) * 6 / 11, i, time*7, true);
}
rect(c, '#ffbc39', 0, 278, 800, 6);
for (let i = 0; i < 800; i += 26) rect(c, '#0e1623', i, 300, 18, 20);
rect(c, '#93a2aa', 0, 304, 800, 5);
const departing = sinceDeparture >= 0 && sinceDeparture < 8;
const trainVisible = departing || (arrival && arrival.arriveIn <= 10);
const offset = departing ? 800 * (sinceDeparture / 8) ** 2 : -800 * (Math.max(0, arrival?.arriveIn ?? 10) / 10) ** 2;
const door = departing || !arrival ? 0 : Math.max(0, Math.min(1, -arrival.arriveIn / 1.5, (arrival.departIn - 1) / 1.5));
if (trainVisible) for (let i = 0; i < 4; i++) {
const x = offset + i * 200;
rect(c, '#172331', x + 14, 289, 164, 14);
rect(c, '#eef2f3', x, 224, 196, 70);
rect(c, color, x, 264, 196, 9);
for (let j = 0; j < 4; j++) {
const windowX = x + 10 + j * 29 + (j > 1 ? 60 : 0);
rect(c,'#263b4a',windowX,233,24,23);
c.save();
c.beginPath(); c.rect(windowX+1,234,22,21); c.clip();
rect(c,'#f2dfba',windowX+1,234,22,21);
person(c,windowX+8,262,i*4+j);
person(c,windowX+18,266,i*4+j+1);
rect(c,'#30455b55',windowX,233,24,23);
c.restore();
}
rect(c, color, x + 75, 230, 46, 62);
rect(c, '#162633', x + 97 - door * 19, 230, 2 + door * 38, 62);
rect(c, door > .9 ? '#51efa2' : '#ffc568', x+91,225,14,3);
if (door > .2) rect(c,'#d4d1bf',x+98-19*door,282,38*door,8);
}
rect(c,'#68777e',0,291,800,29);
rect(c,'#ffcc58',0,294,800,3);
for (let i=0;i<800;i+=18) rect(c,'#c7942d',i,294,3,3);
platformCrowd(c,time,n,departing ? null : arrival,room);
}
function availableRoom(ctx, svc, station, arrival) {
if (!arrival || arrival.arriveIn > 0) return 0;
const p = ctx.passengers;
return p.capacityOf(svc) - p.loadOf(arrival.tripId) + p.alightingAt(arrival.tripId, station.id);
}
export function railWays(services, station) {
return services.filter((svc) => {
const i = svc.stopIndex.get(station.id);
return i !== undefined && svc.profile.stops[i].meters > 0;
});
}
function overhead(c, svc, time, count, arrival, since, room) {
rect(c, '#273743', 0, 0, 800, 320);
for (let x = 0; x < 800; x += 28) rect(c, '#13202a', x, 10, 12, 85);
for (const y of [23, 79]) rect(c, '#7d919f', 0, y, 800, 5);
for (let x = 0; x < 800; x += 40) {
for (let y = 104; y < 320; y += 40) rect(c, '#a4b4bb', x, y, 39, 39);
}
rect(c, '#efbb45', 0, 113, 800, 9);
const leaving = since >= 0 && since < 8;
if (leaving || arrival?.arriveIn <= 10) {
const offset = leaving ? 800 * (since / 8) ** 2 : -800 * (Math.max(0, arrival.arriveIn) / 10) ** 2;
for (let i = 0; i < 4; i++) {
const x = offset + i * 200;
rect(c, '#e3e9ed', x, 8, 196, 90);
rect(c, svc.line.color, x, 87, 196, 10);
for (const dx of [17, 128]) {
rect(c, '#8296a6', x + dx, 24, 50, 48);
for (let j = 4; j < 46; j += 6) rect(c, '#546774', x + dx + j, 28, 3, 40);
}
if (!leaving && arrival.arriveIn < 0 && arrival.departIn > 1) rect(c, '#13343b', x + 79, 65, 38, 34);
}
}
const size = Math.min(count, 60);
const boarding = Math.min(size, Math.max(0, room));
for (let i = 0; i < size; i++) {
const row = Math.floor(i / 4);
const p = i < boarding && !leaving ? boardingProgress(arrival, row, Math.ceil(boarding / 4)) : 0;
if (p >= 1) continue;
const f = reducedMotion.matches ? 0 : p * p * (3 - 2 * p);
const x = 98 + 200 * (i % 4) + (row % 3 - 1) * 32 * (1 - f);
const y = 150 + Math.floor(row / 3) * 31;
c.save();
c.translate(x, y + (79 - y) * f);
c.rotate(.12 * Math.sin(i + (reducedMotion.matches ? 0 : time * 8 * f)));
c.fillStyle = '#10252f45';
c.beginPath(); c.ellipse(3, 5, 14, 9, 0, 0, Math.PI * 2); c.fill();
c.fillStyle = jackets[i % jackets.length];
c.beginPath(); c.roundRect(-13, -6, 26, 14, 6); c.fill();
c.fillStyle = i % 2 ? '#422d24' : '#222733';
c.beginPath(); c.arc(0, -3, 7, 0, Math.PI * 2); c.fill();
c.restore();
}
}
export function insideStation(station, ways, ctx, camera = 0) {
const v = view(station.name, t('Illustrative layout · counts and arrivals from the simulation'));
const select = el('select', 'rv-select');
select.setAttribute('aria-label', t('Direction'));
const groups = new Map();
for (const svc of ways) {
if (!groups.has(svc.dirKey)) groups.set(svc.dirKey, []);
groups.get(svc.dirKey).push(svc);
}
for (const [key, group] of groups) {
const names = [...new Set(group.map((s) => s.terminus.name))];
select.add(new Option(group[0].line.code + ' → ' + names.join(' / '), key));
}
const board = el('div', 'rv-board');
const gates = el('div', 'rv-note');
let current;
const angles = el('div', 'rv-switches rv-cameras');
const labels = [t('Platform overview'), t('Platform entrance'), t('Platform exit'), t('Overhead view')];
function switchTo(i) {
camera = i;
last = null;
[...angles.children].forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
}
labels.forEach((text, i) => angles.append(button('', text, () => switchTo(i))));
v.canvas.before(select);
if (camera) v.canvas.before(angles);
const ride = button('rv-ride', t('Passenger mode'), () => {
v.dialog.close();
passengerMode(station, ctx, select.value);
});
v.dialog.append(board, gates, ride);
let last, departure, direction;
switchTo(camera);
v.start(() => {
const now = ctx.now();
if (last === now && current?.dirKey === select.value) return;
last = now;
const group = groups.get(select.value);
const first = group.flatMap((svc) => nextArrivals(svc, svc.stopIndex.get(station.id), now, 1).map((a) => ({ ...a, svc })))
.sort((a, b) => a.departIn - b.departIn)[0];
current = first?.svc ?? group[0];
const count = ctx.passengers.waitingByService(station.id).find((q) => q.svcId === select.value)?.count ?? 0;
if (direction !== select.value) departure = undefined;
direction = select.value;
if (first?.arriveIn <= 0) departure = now + first.departIn;
const c = v.ctx;
const room = availableRoom(ctx, current, station, first);
if (camera === 3) overhead(c, current, now, count, first, now - departure, room);
else {
c.save();
if (camera) {
c.scale(2, 2);
c.translate(camera === 1 ? 0 : -400, -160);
}
cutaway(c, station, current, now, count, first, now - departure, room);
c.restore();
}
if (camera) {
rect(c, '#061320e6', 12, 10, 260, 34);
label(c, 'CAM 0' + camera + '   ·   ' + formatClock(now), 25, 34, 20);
rect(c, '#ff615e', 250, 21, 10, 10);
}
const status = !first ? t('No departures') : first.arriveIn > 0 ? t('Arrives in {eta}', { eta: formatEta(first.arriveIn) })
: t('Departs in {eta}', { eta: formatEta(first.departIn) });
board.textContent = formatClock(now) + '   ·   ' + t('{n} waiting', { n: count }) + '   ·   ' + status;
v.says(t('{n} waiting', { n: count }) + ' · ' + status, select.selectedOptions[0].text);
const names = ctx.siteOf(station.id)?.entrances.map(([, , ref, name]) => name || ref).filter(Boolean);
gates.textContent = names?.length ? t('Nearby entrances') + ' · ' + names.join(' · ') : '';
});
}
function carriage(c, tr, time, ratio) {
const color = tr.line.color;
rect(c, '#dbe5e9', 0, 0, 800, 320);
rect(c, color, 0, 42, 800, 8);
rect(c, '#354454', 0, 257, 800, 63);
for (const x of [20, 530]) {
rect(c, '#44576a', x, 68, 250, 120);
rect(c, '#162638', x + 7, 75, 236, 106);
const motion = (tr.elapsed * 90) % 230;
if (tr.state === 'moving') rect(c, '#fce7a1', x + 7 + motion, 85, 5, 65);
else label(c, tr.at.name.slice(0, 18), x + 15, 136, 18);
rect(c, color, x, 197, 250, 44);
rect(c, '#98aab8', x, 240, 250, 15);
}
rect(c, '#152b3f', 290, 55, 220, 203);
for (const i of [-1, 1]) {
const x = 400 + (i < 0 ? -108 : 0) + i * 66 * tr.doors;
rect(c, '#9eafb8', x, 60, 106, 196);
rect(c, '#35536a', x + 10, 77, 86, 98);
}
for (const x of [140, 275, 520, 650]) {
rect(c, '#8499a8', x, 55, 8, 238);
rect(c, '#f3f7fa', x, 55, 3, 238);
}
for (let i = 0; i < Math.round(26 * ratio); i++) {
c.save();
c.translate(38 + i * 137 % 724 + Math.sin(time + i) * 2, 269 + (i * 7 % 45));
c.scale(4.3, 4.3);
person(c, 0, 0, i);
c.restore();
}
rect(c, '#152a3c', 0, 0, 800, 42);
label(c, tr.line.code + '   ' + tr.at.name + (tr.next ? '   →   ' + tr.next.name : ''), 20, 30, 23);
}
export function exitCar(site, previous, stop, cars) {
if (cars < 2 || site?.platforms.length !== 1 || !site.entrances.length) return null;
const local = ([lng, lat]) => [(lng - stop.lng) * 84000, (lat - stop.lat) * 111000];
const [x, y] = local([previous.lng, previous.lat]);
const length = Math.hypot(x, y);
if (!(length > 0)) return null;
const along = ([a, b]) => -(a*x + b*y) / length;
const across = ([a, b]) => (a*y - b*x) / length;
const points = site.platforms[0].map(local);
const lo = Math.min(...points.map(along)), hi = Math.max(...points.map(along));
const side = points.map(across);
if (hi - lo < cars * 10 || hi - lo > cars * 38 || Math.max(...side) - Math.min(...side) > (hi - lo) * 0.6) return null;
let best;
for (const gate of site.entrances) {
const p = local(gate);
const at = Math.max(lo, Math.min(hi, along(p)));
const distance = Math.hypot(at - along(p), across(p));
if (distance > 120 || (best && best.distance <= distance)) continue;
const car = Math.min(cars, 1 + Math.floor(cars * (hi - at) / (hi - lo)));
best = { car, gate: gate[2] || gate[3], distance };
}
return best;
}
export function passengerMode(origin, ctx, preferred) {
const v = view(t('Passenger mode'), t('Simulated İstanbulkart · follows the network clock'));
const clock = ctx.passengerClock();
const legs = [];
const choose = el('select', 'rv-select');
const dest = el('select', 'rv-select');
choose.setAttribute('aria-label', t('Direction'));
dest.setAttribute('aria-label', t('Get off at'));
const ticket = el('div', 'rv-note');
const board = el('div', 'rv-board');
const action = button('rv-action', '', act);
const speeds = el('div', 'rv-switches');
function rate(n) {
clock(n);
for (const b of speeds.children) b.setAttribute('aria-pressed', String(+b.value === n));
}
for (const n of [0, 1, 10, 60]) {
const b = button('rv-rate', n ? n + '×' : t('Pause'), () => rate(n));
b.value = n;
speeds.append(b);
}
rate(1);
v.dialog.addEventListener('close', () => clock(), { once: true });
const tip = el('div', 'rv-note exit-car');
v.canvas.before(choose, dest, tip);
function suggest() {
const stops = svc.profile.stops;
const stop = stops[target].station;
const result = exitCar(ctx.siteOf(stop.id), stops[target - 1].station, stop, carCount(svc.line));
tip.hidden = !result;
tip.textContent = result ? t('Exit estimate · car {n} from the front', { n: result.car }) +
(result.gate ? ' · ' + result.gate : '') : '';
}
const display = onboardScreen();
v.dialog.append(display.box, board, ticket, action, speeds);
let settle;
let station = origin, options, svc, index, target, trip, ready, phase, boarded, walkStart;
let boardingView = null;
function destinations() {
const option = options[+choose.value];
svc = option.svc;
index = svc.stopIndex.get(option.st.id);
dest.replaceChildren();
svc.profile.stops.forEach((s, i) => {
if (i > index) dest.add(new Option('↓ ' + s.station.name, String(i)));
});
target = index + 1;
suggest();
}
function platform() {
phase = 'gate';
display.box.hidden = true;
choose.disabled = dest.disabled = false;
choose.replaceChildren();
const locations = [{ st: station, seconds: 0 }];
for (const w of ctx.network.walks ?? []) {
if (!w.between.includes(station.id)) continue;
const st = ctx.network.stations.get(w.between.find((id) => id !== station.id));
if (st) locations.push({ st, seconds: w.seconds });
}
options = locations.flatMap(({ st, seconds }) => railWays(ctx.services, st).map((s) => ({ svc: s, st, seconds })));
options.forEach((o, i) => choose.add(new Option((o.seconds ? '↗ ' + o.st.name + ' · ' : '') + o.svc.line.code + ' → ' + o.svc.terminus.name, String(i))));
if (preferred) choose.selectedIndex = Math.max(0, options.findIndex((o) => o.svc.dirKey === preferred));
preferred = null;
tip.hidden = true;
if (options.length) destinations();
action.textContent = legs.length ? t('Transfer · tap card') : t('Tap İstanbulkart');
action.disabled = !options.length;
const total = fareOf({ legs }, 'full', ctx.dateOf?.(legs[0]?.board ?? ctx.now()) ?? undefined).total;
ticket.textContent = origin.name + '   ·   ' + tn(legs.length, '{n} ride', '{n} rides') + '   ·   ' + formatTL(total);
}
function alight(i) {
const stops = svc.profile.stops.slice(index, i + 1);
station = stops.at(-1).station;
const leg = { kind: 'ride', line: svc.line, from: stops[0].station.id, to: station.id, stops, board: boarded };
settle(leg);
legs.push(leg);
rate(1);
platform();
}
function act() {
if (phase === 'gate') {
const o = options[+choose.value];
const last = legs.at(-1);
const walk = o.seconds || (last ? changeSeconds(station, last.line.code, svc.line.code) : 12);
station = o.st;
walkStart = ctx.now();
ready = walkStart + walk;
choose.disabled = dest.disabled = true;
phase = 'wait';
action.textContent = t('Cancel boarding');
} else if (phase === 'wait') {
station = legs.length ? ctx.network.stations.get(legs.at(-1).to) : origin;
platform();
} else if (phase === 'ride') {
const tr = ctx.trains().find((x) => x.id === trip);
if (tr?.doors && tr.stopIndex > index) alight(tr.stopIndex);
else if (tr?.next) {
target = tr.stopIndex + 1;
dest.value = String(target);
suggest();
}
}
}
choose.onchange = destinations;
dest.onchange = () => { target = +dest.value; suggest(); };
platform();
v.start(() => {
const now = ctx.now();
let status;
if (phase === 'ride') {
const tr = ctx.trains().find((x) => x.id === trip);
if (!tr || tr.stopIndex > target || (tr.stopIndex === target && tr.doors > 0)) {
alight(target);
return;
}
display.update(tr, svc);
const ratio = ctx.passengers.loadOf(tr.id) / ctx.passengers.capacityOf(svc);
const progress = boardingView ? (now-boarded)/boardingView.duration : 1;
if (progress < 1 && tr.doors > 0 && !reducedMotion.matches) {
const { st, count, first, room } = boardingView;
const elapsed = now-boarded;
cutaway(v.ctx, st, svc, now, count, { arriveIn: first.arriveIn-elapsed, departIn: first.departIn-elapsed }, NaN, room);
cardholder(v.ctx,498,305-23*progress,now,true);
} else {
boardingView = null;
carriage(v.ctx, tr, now, ratio);
}
status = tr.at.name + ' · ' + tn(target - tr.stopIndex, '{n} stop left', '{n} stops left') + ' · ' + Math.round(ratio * 100) + '%';
action.textContent = tr.doors && tr.stopIndex > index ? t('Get off here') : t('Get off at next stop');
} else if (options.length) {
const st = options[+choose.value].st;
const first = nextArrivals(svc, index, now, 1)[0];
const count = ctx.passengers.waitingByService(st.id).find((q) => q.svcId === svc.dirKey)?.count ?? 0;
cutaway(v.ctx, st, svc, now, count, first, NaN, availableRoom(ctx,svc,st,first));
status = station.name;
if (phase === 'wait') {
const f = Math.min(1, (now - walkStart) / Math.max(1, ready - walkStart));
const x = f < 0.75 ? 250 + f * 660 : 745 - (f - 0.75) * 988;
const y = f < 0.75 ? 138 + Math.max(0, x - 507) * 6 / 11 : 268 + (f-.75)*148;
cardholder(v.ctx,x,y,now,f<1);
status = ready > now ? t('Walking to platform · {eta}', { eta: formatEta(ready - now) })
: !first ? t('No departures') : t('Arrives in {eta}', { eta: formatEta(first.arriveIn) });
const tr = first && ctx.trains().find((x) => x.id === first.tripId);
if (ready <= now && tr?.stopIndex === index && tr.doors > 0) {
const room = ctx.passengers.capacityOf(svc) - ctx.passengers.loadOf(tr.id) + ctx.passengers.alightingAt(tr.id, st.id);
if (room <= count) status = t('Full train · waiting for the next one');
else {
const stops = svc.profile.stops.slice(index, target + 1);
settle = tap(legs, { kind: 'ride', line: svc.line, from: st.id, to: stops.at(-1).station.id, stops, board: now }, ctx);
if (!settle) {
platform();
ticket.textContent = t('Insufficient balance. Top up in the İstanbulkart menu.');
return;
}
phase = 'ride';
trip = tr.id;
boarded = now;
boardingView = { st, count, first, room, duration: Math.max(.1,Math.min(1.6,first.departIn-1)) };
}
}
}
} else status = t('No departures');
const text = formatClock(now) + ' · ' + status;
if (board.textContent !== text) board.textContent = text;
v.says(status);
});
}
export function underground(line, ctx) {
const v = view(t('Underground view') + ' · ' + line.code, t('Illustrative tunnel and depths · train positions from the simulation'));
const ids = line.stationIds;
const select = el('select', 'rv-select');
select.setAttribute('aria-label', t('Station'));
const depth = ids.map((id, i) => {
const st = ctx.network.stations.get(id);
select.add(new Option(st.name, String(i)));
return 14 + 5 * (st.lines.length > 1 ? 1 : 0) + Math.round(8 * (1 + Math.sin(i * 0.91)));
});
const controls = el('div', 'rv-profile');
const prev = button('', '←', () => { select.selectedIndex--; });
const next = button('', '→', () => { select.selectedIndex++; });
prev.setAttribute('aria-label', t('Previous station'));
next.setAttribute('aria-label', t('Next station'));
controls.append(prev, select, next);
const profile = el('canvas', 'rv-line-profile');
profile.width = 1600;
profile.height = 160;
profile.setAttribute('aria-label', t('Full line profile'));
profile.title = t('Full line profile');
const g = profile.getContext('2d');
g.scale(2, 2);
const dx = 750 / Math.max(1, ids.length - 1);
const X = (i) => 25 + dx * i;
const Y = (i) => 10 + depth[i] * 1.55;
profile.onclick = (e) => {
const x = e.offsetX * 800 / profile.clientWidth;
select.selectedIndex = Math.max(0, Math.min(ids.length - 1, Math.round((x - 25) / dx)));
};
v.canvas.before(controls, profile);
const board = el('div', 'rv-board');
v.dialog.append(board);
const c = v.ctx;
let last = -1;
v.start(() => {
const index = select.selectedIndex;
if (last !== index) {
last = index;
prev.disabled = !index;
next.disabled = index === ids.length - 1;
}
const x = (i) => 400 + (i - index) * 255;
const y = (i) => 95 + depth[i] * 4;
rect(c, '#94cbdc', 0, 0, 800, 72);
for (let i = 0; i < 32; i++) {
const height = 18 + ((i * 17 + index * 19) % 45);
rect(c, '#536d83', i * 25, 72 - height, 23, height);
for (let j = 0; j < 3; j++) rect(c, '#d7e3e4', i * 25 + 3 + j * 6, 79 - height, 4, 6);
}
rect(c, '#443e3d', 0, 72, 800, 248);
for (let i = 0; i < 5; i++) rect(c, i % 2 ? '#36353b' : '#302e34', 0, 92 + 50 * i, 800, 50);
const lo = Math.max(0, index - 2), hi = Math.min(ids.length - 1, index + 2);
for (let i = lo; i <= hi; i++) {
rect(c, '#89959f', x(i) - 10, 68, 20, y(i) - 68);
for (let j = 80; j < y(i); j += 8) rect(c, '#516070', x(i) - 6, j, 12, 4);
if (i < hi) {
for (const [width, color] of [[42, '#67717b'], [35, '#091727'], [3, line.color]]) {
c.beginPath(); c.moveTo(x(i), y(i)); c.lineTo(x(i + 1), y(i + 1));
c.strokeStyle = color; c.lineWidth = width; c.stroke();
}
}
rect(c, i === index ? '#fbc469' : '#b8c7ce', x(i) - 74, y(i) - 29, 148, 58);
rect(c, '#101d2b', x(i) - 72, y(i) - 23, 144, 46);
rect(c, line.color, x(i) - 70, y(i) - 2, 140, 4);
c.save();
c.textAlign = 'center';
rect(c, '#0d2133', x(i) - 115, 8, 230, 39);
c.fillStyle = '#fff'; c.font = 'bold 22px system-ui';
c.fillText(select.options[i].text, x(i), 35, 218);
label(c, '−' + depth[i] + ' m', x(i), y(i) + 56, 21);
c.restore();
}
const trains = ctx.trains().filter((tr) => tr.line === line);
rect(g, '#101d2b', 0, 0, 800, 80);
rect(g, '#ffffff1a', X(index) - dx / 2, 0, dx, 80);
g.strokeStyle = line.color;
g.lineWidth = 4;
g.beginPath();
ids.forEach((id, i) => g.lineTo(X(i), Y(i)));
g.stroke();
ids.forEach((id, i) => {
g.fillStyle = i === index ? '#ffce68' : '#e1edf5';
g.beginPath(); g.arc(X(i), Y(i), i === index ? 7 : 4, 0, Math.PI * 2); g.fill();
});
for (const tr of trains) {
const a = ids.indexOf(tr.at.id), b = tr.next ? ids.indexOf(tr.next.id) : a;
if (a < 0 || b < 0) continue;
const f = tr.fraction ?? 0;
const pos = X(a) + (X(b) - X(a)) * f;
const level = Y(a) + (Y(b) - Y(a)) * f;
rect(g, tr.dir ? '#55e5cc' : '#ff9757', pos - 5, level + (tr.dir ? -12 : 6), 10, 6);
if (Math.max(a, b) < lo || Math.min(a, b) > hi) continue;
const px = x(a) + (x(b) - x(a)) * f;
const py = y(a) + (y(b) - y(a)) * f + (tr.dir ? -10 : 10);
for (let j = -1; j <= 1; j++) rect(c, '#eef7fb', px + j * 15 - 7, py - 5, 13, 10);
rect(c, '#ff674c', px + (tr.dir ? 18 : -22), py - 5, 4, 10);
}
board.textContent = formatClock(ctx.now()) + ' · ' + t('{n} trains', { n: trains.length }) + ' · ' + t('Simulated depth {n} m', { n: depth[index] });
v.says(t('Simulated depth {n} m', { n: depth[index] }), select.options[index].text);
});
}
