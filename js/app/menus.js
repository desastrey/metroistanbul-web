import { seasonFor } from '../render/city.js';
import { createWeather } from '../render/weather.js';
import { findLines, findStops } from '../ui/busSearch.js';
import { t as tr } from '../ui/i18n.js';
import { lineLabel, textOn } from '../ui/labels.js';
import { createLineLegend } from '../ui/lineLegend.js';
import { createConstructionMenu, createHelp, createMapStyleSwitch, createSearch, createViewMenu } from '../ui/topbar.js';
import { NARROW, panelToggle, svg, wrap } from './page.js';
import { expose } from '../share.js';
export function createMenus(hub) {
Object.assign(hub, {
busBadgeEl, nightness, sunTint,
});
expose(hub, {
get weather() { return weather; },
get look() { return look; },
get RAINS() { return RAINS; },
get daylightOn() { return daylightOn; },
get lastNight() { return lastNight; }, set lastNight(v) { lastNight = v; },
get lastSun() { return lastSun; }, set lastSun(v) { lastSun = v; },
get mapStyle() { return mapStyle; },
get badgeEl() { return badgeEl; },
});
const {
basemap, basemapView, clock, colorOf, columns, drawCity, extras, freeMiddle, incidents, incidentsChanged, linkState, map, nearMe, network,
openedCodes, openMenuAt, pastYear, placePoint, saved, scenario, selectBus, selectLine, selectStation, setScenario, showFocus, trains,
updateDaylight, updateWeatherLook,
} = hub;
const weather = createWeather(document.getElementById('weather'), document.getElementById('fog'));
const look = { rain: false, fog: false, sky: true, shown: '' };
const RAINS = 0.3;
const occupancyLegend = document.getElementById('occupancy-legend');
let daylightOn = true;
let lastNight = -1;
let lastSun = '';
let mapStyle = 'standard';
createMapStyleSwitch(
document.getElementById('view-panel'),
(style) => {
mapStyle = style;
basemap.setStyle(style);
basemap.update(basemapView());
hub.scheduleUrlUpdate();
},
linkState.style,
);
createViewMenu(
{ toggle: document.getElementById('view-toggle'), panel: document.getElementById('view-panel') },
[
{ id: 'occupancy', label: 'Color vehicles by occupancy', hint: 'Gray when empty, yellow → red as they fill up', on: false },
{ id: 'heat', label: 'Crowd heat map', hint: 'A glow around stations with people waiting', on: false },
{ id: 'daylight', label: 'Day and night', hint: 'Sunrise and sunset light; at night the map darkens and vehicles light up', on: true },
{ id: 'seasons', label: 'Seasons', hint: 'Vegetation and winter frost change with the selected month', on: true },
{ id: 'cars', label: 'Road traffic', hint: 'Simulated cars on major roads when zoomed in', on: true },
{ id: 'buildings', label: '3D buildings', hint: 'Zoom in on the city in 3D view. Many heights are estimated.', on: true },
{ id: 'places', label: 'Place names', hint: 'Districts and the sea', on: true },
{ id: 'landmarks', label: 'Landmarks', hint: 'Towers, mosques, palaces and bridges', on: true },
{ id: 'pulses', label: 'Departure pulses', hint: 'Close up, a ring spreads from a station as each vehicle leaves', on: true },
{ id: 'columns', label: 'Crowd columns (3D)', hint: 'In the 3D view, a column on each station as tall as the crowd waiting', on: true },
{ id: 'sky', label: 'Real rain', hint: 'Rain over the city when the forecast has it, today and the next two days', on: true },
{ id: 'rain', label: 'Rain', hint: 'Rain falling over the city', on: false },
{ id: 'fog', label: 'Fog', hint: 'A mist that fades the far districts, strongest in the 3D view', on: false },
{ id: 'flow', label: 'Passenger flow', hint: 'Close up, dots running along the busy stretches each way, closer together and quicker the more people ride there', on: extras.flow },
{ id: 'walkers', label: 'People changing on foot', hint: 'Close up, a dot for each passenger walking from one station to another', on: true },
{ id: 'aircraft', label: 'Airport traffic', hint: 'Simulated approaches to IST and SAW', on: true },
{ id: 'ships', label: 'Ships and gulls', hint: 'Close up, tankers and cargo ships passing through the Bosphorus, and gulls over the ferries', on: true },
{ id: 'busStops', label: 'Bus stops', hint: 'İETT’s bus stops, close up; click one for its next buses', on: true },
{ id: 'buses', label: 'Bus routes', hint: 'Every street İETT’s buses take, stronger the more of them go there, and the buses on their way now, by its schedule', on: false },
{ id: 'incidents', label: 'Breakdowns', hint: 'A few vehicles break down each day; the ones behind them wait and the delays spread', on: true },
],
(id, on) => {
if (id === 'occupancy') {
trains.setColorByLoad(on);
occupancyLegend.hidden = !on;
} else if (id === 'heat') map.setHeatMap(on);
else if (id === 'daylight') {
daylightOn = on;
updateDaylight();
} else if (id === 'seasons') {
extras.seasons = on;
if (on) svg.dataset.season = seasonFor(hub.month);
else delete svg.dataset.season;
} else if (id === 'cars' || id === 'buildings') {
extras[id] = on && !pastYear;
drawCity();
trains.redraw();
} else if (id === 'places') {
map.setPlacesVisible(on);
basemap.setNames(on);
}
else if (id === 'aircraft') { extras.aircraft = on; trains.redraw(); }
else if (id === 'landmarks') map.setLandmarksVisible(on);
else if (id === 'pulses') trains.setPulses(on);
else if (id === 'columns') columns?.setVisible(on);
else if (id === 'buses') hub.showBusRoutes(on);
else if (id === 'busStops') hub.showBusStops(on);
else if (id === 'flow' || id === 'walkers' || id === 'ships') {
extras[id] = on;
trains.redraw();
}
else if (id === 'rain' || id === 'fog' || id === 'sky') {
look[id] = on;
updateWeatherLook();
}
else if (id === 'incidents') {
incidents.setRandom(on);
incidents.ensure(clock.time);
incidentsChanged();
}
},
);
const badgeEl = (code) => {
const b = document.createElement('span');
b.className = 'badge';
b.style.background = colorOf.get(code);
b.style.color = textOn(colorOf.get(code));
b.textContent = lineLabel(code);
return b;
};
function busBadgeEl(code) {
const b = document.createElement('span');
b.className = 'badge badge-bus';
b.textContent = code;
return b;
}
const bar = document.getElementById('phone-bar');
const linesButton = bar.querySelector('[data-does="lines"]');
const phone = window.matchMedia(`(max-width: ${NARROW}px)`);
const showLines = (open) => {
hub.lineLegend.setOpen(open, false);
linesButton.setAttribute('aria-expanded', String(open));
};
hub.lineLegend = createLineLegend(document.getElementById('line-legend'), network.lines, {
badge: badgeEl,
onSelect: (code) => {
if (phone.matches) showLines(false);
selectLine(code);
},
onHover: (code) => showFocus(code ?? hub.focusedLine),
});
hub.lineLegend.setHidden(hub.hiddenNow);
const tileCredit = document.getElementById('tile-credit');
const noteCredit = () => wrap.classList.toggle('tile-credited', !tileCredit.hidden);
new MutationObserver(noteCredit).observe(tileCredit, { attributes: true, attributeFilter: ['hidden'] });
noteCredit();
(function phoneBar() {
const more = bar.querySelector('[data-does="more"]');
const extra = bar.querySelector('#phone-more');
const expand = (open) => {
extra.hidden = !open;
more.setAttribute('aria-expanded', String(open));
};
document.addEventListener('pointerdown', (e) => {
if (!extra.hidden && !bar.contains(e.target)) expand(false);
});
bar.addEventListener('keydown', (e) => {
if (e.key === 'Escape' && !extra.hidden) {
e.stopPropagation();
expand(false);
more.focus();
}
});
let desktopOpen = hub.lineLegend.isOpen();
const resize = () => {
if (phone.matches) desktopOpen = hub.lineLegend.isOpen();
showLines(phone.matches ? false : desktopOpen);
};
if (phone.matches) showLines(false);
phone.addEventListener?.('change', resize);
bar.addEventListener('click', (e) => {
const does = e.target.closest('button')?.dataset.does;
if (!does) return;
showLines(does === 'lines' && !hub.lineLegend.isOpen());
expand(does === 'more' && extra.hidden);
if (does === 'map') document.getElementById('focus-map').click();
if (does === 'favorites') {
panelToggle.click();
const places = document.querySelector('#side-panel .my-places');
if (places?.querySelector(':scope > details:not([open])')) document.querySelector('#side-panel .tile-home')?.click();
places?.scrollIntoView({ block: 'start' });
}
if (does === 'route') document.getElementById('route-toggle').click();
if (does === 'near') nearMe();
if (does === 'overview') panelToggle.click();
});
document.getElementById('stage').addEventListener('pointerdown', () => phone.matches && hub.lineLegend.isOpen() && showLines(false));
})();
let travel;
function stationTimes() {
const view = hub.panel.view();
const route = view.kind === 'route' ? hub.panel.route() : null;
let from = route?.from ?? view.station?.id ?? hub.savedEnd(saved?.get('home'));
if (!from) {
const [fx, fy] = freeMiddle();
const { w, h, left, top } = hub.viewport.size();
const p = hub.viewport.toWorld(left + w * fx, top + h * fy);
let best = Infinity;
for (const s of network.stations.values()) {
const at = hub.baseGeometry().pos.get(s.id) ?? s;
const d = Math.hypot(at.x - p.x, at.y - p.y);
if (d < best) { best = d; from = s.id; }
}
}
const origin = network.stations.get(from)?.name ?? from?.label;
if (!origin) return null;
const key = [from.lat ?? from, from.lng, Math.floor(clock.time / 60), route?.stepFree].join('|');
if (travel?.key !== key) {
const times = hub.plannerFor({ stepFree: route?.stepFree }).reach(from, clock.time);
travel = { key, times };
}
return (s) => {
const seconds = travel.times.get(s.id);
return Number.isFinite(seconds) && seconds > 0 ? tr('From {origin} · {n} min', { origin, n: Math.ceil(seconds / 60) }) : '';
};
}
createSearch(
{ input: document.getElementById('search'), results: document.getElementById('search-results') },
[...network.stations.values()],
badgeEl,
(station) => {
selectStation(station, { reveal: false });
hub.viewport.flyTo(station.x, station.y, 8, ...freeMiddle());
},
{
button: document.getElementById('search-go'),
stationTimes, railLines: network.lines, onRail: selectLine,
onNothing: () => hub.showToast(tr('Nothing found')),
buses: { findLines, findStops },
onBus: (code) => selectBus(code),
onStop: (stop) => {
if (hub.panel.view().kind === 'route') hub.panel.setRouteEnd(hub.panel.routeEndFor(null), hub.stopPoint(stop));
else hub.selectStop(stop);
},
saved,
onPlace: (place) => {
const point = placePoint(place);
if (hub.panel.view().kind === 'route') hub.panel.setRouteEnd(hub.panel.routeEndFor(null), point);
const [fx, fy] = freeMiddle();
hub.viewport.flyTo(point.x, point.y, 9, fx, fy);
if (hub.panel.view().kind !== 'route') setTimeout(() => openMenuAt(point), 600);
},
},
);
createHelp({ button: document.getElementById('help-toggle'), dialog: document.getElementById('help'), about: document.getElementById('about-link') });
function nightness(t) {
const h = (((t % 86400) + 86400) % 86400) / 3600;
const { sunrise, sunset } = hub.sun;
const clamp01 = (v) => Math.min(1, Math.max(0, v));
if (h < 12) return clamp01((sunrise + 0.5 - h) / 1.2);
return clamp01((h - (sunset - 0.2)) / 1.2);
}
function gauss(h, mu, sigma) {
return Math.exp(-0.5 * ((h - mu) / sigma) ** 2);
}
function sunTint(t) {
const h = (((t % 86400) + 86400) % 86400) / 3600;
const dawn = gauss(h, hub.sun.sunrise + 0.15, 0.55);
const dusk = gauss(h, hub.sun.sunset - 0.05, 0.6);
return dawn >= dusk ? { warm: dawn, color: '#ffb36b', east: true } : { warm: dusk, color: '#ff6a4d', east: false };
}
createConstructionMenu(
{ list: document.getElementById('legend-construction'), allButton: document.getElementById('construction-all') },
hub.construction,
(hidden) => map.setHiddenConstruction(hidden),
{
opened: openedCodes,
unavailable: new Set(scenario.skipped.map((s) => s.code)),
onToggleOpen: (code) => {
const next = new Set(openedCodes);
if (next.has(code)) next.delete(code);
else next.add(code);
setScenario([...next]);
},
},
);
}
