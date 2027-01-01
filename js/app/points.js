import { h } from '../ui/dom.js';
import { metresBetween } from '../sim/points.js';
import { lang, t as tr } from '../ui/i18n.js';
import { byKeys, typing } from '../ui/keyboard.js';
import { hideTooltip, svg, wrap } from './page.js';
import { expose } from '../share.js';
export function createPoints(hub) {
Object.assign(hub, {
openMenuAt,
});
expose(hub, {
get pointsHere() { return pointsHere; },
});
const {
drawMode, openRoute, placeToSave, pointAt, saved, showToast,
} = hub;
const mapMenu = document.getElementById('map-menu');
const menuBox = mapMenu.querySelector('.map-menu-box');
let menuEnd = null;
let menuFrom = null;
const pointsHere = () => !svg.classList.contains('schematic') && !svg.classList.contains('morphing') && !drawMode?.active();
function openMapMenu(clientX, clientY, target) {
const station = target?.closest?.('.station')?.dataset.id;
if (drawMode?.active() || (!station && !pointsHere())) return false;
return showMapMenu(clientX, clientY, station ?? pointAt(clientX, clientY), !!station);
}
function openMenuAt(point, end = point) {
const box = wrap.getBoundingClientRect();
const s = hub.viewport.toScreen(point.x, point.y);
showMapMenu(box.left + s.x, box.top + s.y, end);
}
const more = h('button', { type: 'button', role: 'menuitem', className: 'point-more', hidden: true }, tr('More'));
const details = h('button', { type: 'button', role: 'menuitem', className: 'point-details', hidden: true }, tr('Details'));
const name = h('strong', { className: 'wheel-title' });
menuBox.append(details, more, name);
function radial(on) {
mapMenu.classList.toggle('radial', on);
details.hidden = more.hidden = !on;
}
more.onclick = () => {
radial(false);
fitMenu();
menuBox.querySelector('button').focus();
};
details.onclick = () => {
const station = hub.network.stations.get(menuEnd);
closeMapMenu();
hub.selectStation(station, { open: true });
};
function showMapMenu(clientX, clientY, end, wheel = false) {
name.textContent = wheel ? hub.network.stations.get(end)?.name ?? '' : '';
radial(wheel && Math.min(innerWidth, innerHeight) >= 320);
menuEnd = end;
if (!menuEnd) return false;
menuFrom = document.activeElement;
hideTooltip();
mapMenu.style.left = `${clientX}px`;
mapMenu.style.top = `${clientY}px`;
clearMeasure();
nearby.hidden = true;
nearby.replaceChildren();
nearButton.ariaExpanded = 'false';
menuBox.querySelector('[data-point="measure"]').hidden = !pointsHere() || !!hub.timeOrigin;
mapMenu.hidden = false;
menuBox.scrollTop = 0;
fitMenu();
menuBox.querySelector('button').focus({ preventScroll: true });
return true;
}
function closeMapMenu() {
if (mapMenu.hidden) return;
const had = mapMenu.contains(document.activeElement);
mapMenu.hidden = true;
menuEnd = null;
if (had && byKeys() && menuFrom?.isConnected) menuFrom.focus({ preventScroll: true });
}
menuBox.addEventListener('click', (e) => {
const action = e.target.closest('[data-point]')?.dataset.point;
if (action && menuEnd) return pointAction(action, menuEnd);
const mine = e.target.closest('button[data-save]')?.dataset.save;
if (mine && menuEnd) {
saved.set(mine, placeToSave(menuEnd));
closeMapMenu();
showToast(mine === 'home' ? tr('Home saved, in this browser only') : tr('Work saved, in this browser only'));
return;
}
const b = e.target.closest('button[data-end]');
if (!b || !menuEnd) return;
const end = menuEnd;
closeMapMenu();
if (hub.panel.view().kind === 'route') hub.panel.setRouteEnd(b.dataset.end, end);
else openRoute({ [b.dataset.end]: end });
});
menuBox.addEventListener('keydown', (e) => {
const items = [...menuBox.querySelectorAll('button')].filter((b) => b.offsetWidth);
const i = items.indexOf(document.activeElement);
const to = { ArrowDown: (i + 1) % items.length, ArrowUp: (i + items.length - 1) % items.length, Home: 0, End: items.length - 1 }[e.key];
if (to === undefined) return;
e.preventDefault();
items[to].focus();
});
window.addEventListener(
'keydown',
(e) => {
if ((e.key !== 'Escape' && e.key !== 'Tab') || mapMenu.hidden) return;
e.preventDefault();
e.stopPropagation();
closeMapMenu();
},
true,
);
const LONG_PRESS = 550;
let press = null;
let pressedAt = 0;
let swallowClick = false;
const endPress = () => {
clearTimeout(press?.timer);
press = null;
};
window.addEventListener(
'pointerdown',
(e) => {
swallowClick = false;
if (!mapMenu.contains(e.target)) closeMapMenu();
},
true,
);
svg.addEventListener('pointerdown', (e) => {
endPress();
if (e.pointerType === 'mouse' || !e.isPrimary) return;
const { clientX, clientY, target } = e;
press = {
id: e.pointerId,
x: clientX,
y: clientY,
timer: setTimeout(() => {
press = null;
if (!openMapMenu(clientX, clientY, target)) return;
pressedAt = Date.now();
swallowClick = true;
navigator.vibrate?.(10);
}, LONG_PRESS),
};
});
window.addEventListener('pointermove', (e) => {
if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress();
});
window.addEventListener('pointerup', endPress);
window.addEventListener('pointercancel', endPress);
window.addEventListener(
'click',
(e) => {
if (!swallowClick) return;
swallowClick = false;
e.stopPropagation();
e.preventDefault();
},
true,
);
function fitMenu() {
mapMenu.classList.remove('flip-x', 'flip-y');
menuBox.style.translate = '';
if (mapMenu.classList.contains('radial')) {
const x = parseFloat(mapMenu.style.left), y = parseFloat(mapMenu.style.top);
const r = menuBox.offsetWidth / 2;
const center = (v, edge) => Math.min(edge - r - 6, Math.max(r + 6, v)) - v - r;
menuBox.style.translate = center(x, innerWidth) + 'px ' + center(y, innerHeight) + 'px';
return;
}
if (innerWidth <= 540) {
menuBox.style.translate = (innerWidth / 2 - parseFloat(mapMenu.style.left) - menuBox.offsetWidth / 2 - 14) + 'px ' +
(innerHeight - menuBox.offsetHeight - parseFloat(mapMenu.style.top) - 30) + 'px';
return;
}
const r = menuBox.getBoundingClientRect();
mapMenu.classList.toggle('flip-x', r.right > innerWidth - 8);
mapMenu.classList.toggle('flip-y', r.bottom > innerHeight - 8);
const b = menuBox.getBoundingClientRect();
menuBox.style.translate = Math.max(8 - b.left, Math.min(0, innerWidth - 8 - b.right)) + 'px ' +
Math.max(8 - b.top, Math.min(0, innerHeight - 8 - b.bottom)) + 'px';
}
const nearby = h('div', { className: 'point-stations', hidden: true });
const nearButton = menuBox.querySelector('[data-point="near"]');
nearButton.after(nearby);
async function pointAction(action, end) {
const station = typeof end === 'string';
const point = station ? hub.network.stations.get(end) : end;
if (action === 'near') {
radial(false);
nearby.hidden = !nearby.hidden;
nearButton.ariaExpanded = String(!nearby.hidden);
if (!nearby.hidden) {
nearby.replaceChildren(...hub.stationsNear(point).filter(({ station: s }) => s.id !== end).map(({ station: s, seconds }) =>
h('button', { type: 'button', role: 'menuitem', onclick: () => {
closeMapMenu();
hub.selectStation(s, { open: true });
} }, s.name, h('small', {}, tr('{n} min', { n: Math.ceil(seconds / 60) })))));
if (!nearby.childElementCount) nearby.textContent = tr('Nothing found');
}
fitMenu();
if (!nearby.hidden) nearby.querySelector('button')?.focus();
return;
}
closeMapMenu();
if (action === 'measure') return startMeasure(point);
const coords = point.lat.toFixed(5) + ',' + point.lng.toFixed(5);
const share = action === 'share';
const url = new URL(location.href);
url.search = '';
url.hash = 'map=12/' + coords.replace(',', '/') + (station ? '&station=' + encodeURIComponent(end) : '&to=' + coords);
if (share && navigator.share) {
try {
await navigator.share({ title: point.name ?? point.label, url: url.href });
return;
} catch (err) { if (err.name === 'AbortError') return; }
}
const value = share ? url.href : coords;
try {
await navigator.clipboard.writeText(value);
showToast(tr(share ? 'Location link copied' : 'Coordinates copied'));
} catch {
window.prompt(tr(share ? 'Share location' : 'Copy coordinates'), value);
}
}
const ruler = h('div', { className: 'map-ruler', hidden: true });
const readout = h('output');
const finish = h('button', { type: 'button', onclick: clearMeasure, ariaLabel: tr('Close') }, '×');
const strip = h('div', { className: 'measure-strip', hidden: true }, readout, finish);
wrap.append(ruler, strip);
let start, target;
function clearMeasure() {
start = target = null;
strip.hidden = ruler.hidden = true;
wrap.classList.remove('measuring');
}
function startMeasure(point) {
if (hub.following) hub.setFollow(null);
start = point;
target = null;
strip.hidden = ruler.hidden = false;
wrap.classList.add('measuring');
drawMeasure();
if (byKeys()) finish.focus();
}
function drawMeasure() {
if (!start) return;
if (!pointsHere() || hub.timeOrigin || hub.tour || hub.following) return clearMeasure();
const a = hub.viewport.toScreen(start.x, start.y);
const b = target ? hub.viewport.toScreen(target.x, target.y) : a;
ruler.style.left = a.x + 'px';
ruler.style.top = a.y + 'px';
ruler.style.width = Math.hypot(b.x - a.x, b.y - a.y) + 'px';
ruler.style.transform = 'rotate(' + Math.atan2(b.y - a.y, b.x - a.x) + 'rad)';
const m = target ? metresBetween(start, target) : 0;
const distance = m < 1000 ? tr('{n} m', { n: Math.round(m) }) : tr('{n} km', { n: (m / 1000).toLocaleString(lang, { maximumFractionDigits: 2 }) });
const text = target ? tr('Straight line') + ' · ' + distance : tr('Pick a second point');
if (readout.textContent !== text) readout.textContent = text;
}
hub.drawMeasure = drawMeasure;
window.addEventListener('click', (e) => {
if (!start || !svg.contains(e.target) || hub.viewport.didMove()) return;
e.stopPropagation();
const station = hub.network.stations.get(e.target.closest('.station')?.dataset.id);
const p = hub.viewport.toWorld(e.clientX, e.clientY);
const [lng, lat] = hub.bounds.unproject(p.x, p.y);
target = station ?? { ...p, lat, lng };
drawMeasure();
}, true);
svg.addEventListener('contextmenu', (e) => {
e.preventDefault();
if (Date.now() - pressedAt < 1000) return;
openMapMenu(e.clientX, e.clientY, e.target);
});
svg.addEventListener('wheel', closeMapMenu, { passive: true });
window.addEventListener('resize', closeMapMenu);
window.addEventListener('keydown', (e) => {
if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
if (typing(e.target) && e.target.role !== 'combobox') return;
if (start) return clearMeasure();
hub.panel.escape();
});
}
