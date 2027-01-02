import { createCity, seasonFor } from './render/city.js';
import { createStationSites } from './render/stationSites.js';
import { createDepots } from './render/depots.js';
import { attachTracks, buildNetwork, loadBuses, loadCoastline, loadConstruction, loadDemand, loadDepots, loadLandmarks, loadLinesData, loadPlaces, loadRidership, loadMeetSpots, loadTracks, loadTraffic } from './data/loader.js';
import { carTrip } from './sim/car.js';
import { SLOT } from './sim/loads.js';
import { openProjects } from './data/scenario.js';
import { drawnIndex, drawnProjects, encodeDrawn } from './data/drawn.js';
import { applyClosures, applyServiceChanges, closureKey, encodeClosures, isTimed, moveRidership } from './data/closures.js';
import { EVENTS } from './sim/events.js';
import { SEA_WEATHER } from './sim/seaWeather.js';
import { createEstimator } from './sim/estimates.js';
import { historyYears, lineSpeeds, networkInYear } from './data/history.js';
import { createLive } from './data/live.js';
import { createForecast } from './data/weather.js';
import { loadFacilities } from './data/facilities.js';
import { createSaved } from './data/saved.js';
import { createTrips } from './data/trips.js';
import { createParkSpaces, loadParks } from './data/parks.js';
import { loadTimetables, withTimetables } from './data/timetables.js';
import { HILLSHADE, projectStations, renderMap } from './render/mapRenderer.js';
import { createViewport } from './render/viewport.js';
import { PEOPLE_COLORS, createJourneyPlayer } from './render/journeyPlayer.js';
import { createGuide } from './ui/guide.js';
import { createReminders } from './ui/reminders.js';
import { canSpeak, hush, say } from './ui/speech.js';
import { busById, busesAt } from './sim/busFleet.js';
import { busNet } from './sim/busnet.js';
import { loadWalkGraph } from './sim/walkgraph.js';
import { loadRoadGraph } from './sim/roadgraph.js';
import { configureDispatch } from './sim/dispatch.js';
import { aircraftLayer, signalLayer, flowLayer, gullLayer, shipLayer, walkerLayer } from './render/extras.js';
import { createSimulation } from './sim/simulation.js';
import { nextArrivals, buildServices, insideWindow, nightMetroAfter } from './sim/scheduler.js';
import { dateOf, dayKey, dayOf, hasDates, holidayOf, mondayOf, setCalendar, setCalendarMonth, setDaysApart } from './sim/calendar.js';
import { holidayOn, holidaysFrom } from './data/holidays.js';
import { createClock } from './sim/clock.js';
import { BASE_SPAWN_RATE, SERVICE_HOURS, SPEEDS, WARMUP_SECONDS, WEEKDAYS } from './sim/config.js';
import { useDemandCurve } from './sim/demand.js';
import { createRouter } from './sim/routing.js';
import { createPlanner, timesOf } from './sim/planner.js';
import { readAccess } from './sim/access.js';
import { distanceFare, todayInIstanbul } from './sim/fares.js';
import { isPoint } from './sim/points.js';
import { readFaults } from './sim/faultsOnWay.js';
import { createPassengers } from './sim/passengerLink.js';
import { createIncidents } from './sim/incidents.js';
import { createControls } from './ui/controls.js';
import { createSidePanel } from './ui/sidePanel.js';
import { starName } from './ui/busSearch.js';
import { firstVisit, mapText } from './ui/firstPage.js';
import { formatCount, formatEta, lineLabel, opensAt, registerLineLabels } from './ui/labels.js';
import { lang, t as tr } from './ui/i18n.js';
import { createBoard } from './ui/board.js';
import { typing } from './ui/keyboard.js';
import { incidentLabel, incidentPlace } from './ui/labels.js';
import { formatClock } from './sim/clock.js';
import { midMonthDay, sunTimes } from './sim/sun.js';
import { createColumns } from './render/columns.js';
import { createLinesMenu } from './ui/topbar.js';
import { ICONS } from './ui/icons.js';
import { h } from './ui/dom.js';
import { createSheet } from './ui/sheet.js';
import { createBasemap } from './render/basemap.js';
import { createStreets } from './render/streets.js';
import { createRider } from './app/rider.js';
import { createTimeMap } from './app/timeMap.js';
import { createReachMap } from './app/reachMap.js';
import { workspace } from './ui/workspace.js';
import { createLocator } from './app/locator.js';
import { createPoints } from './app/points.js';
import { createMenus } from './app/menus.js';
import { createSchematicMap } from './app/schematicMap.js';
import { createDayEvents } from './app/dayEvents.js';
import { createMeeting } from './app/meeting.js';
import { createBusLine } from './app/busLine.js';
import { createDrawing } from './app/drawing.js';
import { createCritical } from './app/critical.js';
import { createAccessView } from './app/accessView.js';
import { createFollow } from './app/follow.js';
import { createView3d } from './app/view3d.js';
import { createRecording } from './app/recording.js';
import { createTour } from './app/tour.js';
import { createNearMe } from './app/nearMe.js';
import { createLiveFaults } from './app/liveFaults.js';
import { createClosuresMap } from './app/closuresMap.js';
import { createLink } from './app/link.js';
import { createBack } from './app/back.js';
import { createTimelineView } from './app/timeline.js';
import { createMapKeys } from './app/mapKeys.js';
import { DAY, hideTooltip, keepForOffline, LOW, NARROW, PANEL_REFRESH_MS, PANEL_WIDTH, panelEl, panelToggle, readLink, refreshTooltip, showError, showTooltip, svg, TRAIN_HIT_PX, wrap } from './app/page.js';
async function main() {
const hub = {
berthOf, clearFocus, closureName, coveredEdges, draw, drawCity, frame, frameBox, frameLine, frameRoute, freeMiddle, goRealTime, incidentsChanged, isRealTime, jumpTo,
drawInView, plannerFor, revealPoint, selectLine, setClosures, setFollow, setPanelOpen, setScenario, showFocus, showToast, updateCrowding,
updateDaylight, updateWeatherLook, vehicles, visibleFraction, warmUp, zoomToDepot,
get linkState() { return linkState; },
get coastline() { return coastline; },
get construction() { return construction; },
get places() { return places; },
get buses() { return buses; },
get traffic() { return traffic; },
get meetSpotsData() { return meetSpotsData; },
get years() { return years; },
get pastYear() { return pastYear; },
get inYear() { return inYear; },
get drawn() { return drawn; },
get drawnName() { return drawnName; },
get drawnRun() { return drawnRun; },
get scenario() { return scenario; },
get openedCodes() { return openedCodes; },
get serviceChanges() { return serviceChanges; },
get closed() { return closed; }, set closed(v) { closed = v; },
get network() { return network; },
get colorOf() { return colorOf; },
get bounds() { return bounds; },
get scheduleUrlUpdate() { return scheduleUrlUpdate; }, set scheduleUrlUpdate(v) { scheduleUrlUpdate = v; },
get viewport() { return viewport; },
get hiddenNow() { return hiddenNow; },
get sites() { return sites; },
get panel() { return panel; },
get forecastChanged() { return forecastChanged; }, set forecastChanged(v) { forecastChanged = v; },
get forecast() { return forecast; },
get parks() { return parks; },
get parkSpaces() { return parkSpaces; },
get saved() { return saved; },
get pressedEnd() { return pressedEnd; },
get map() { return map; },
get basemap() { return basemap; },
get basemapView() { return basemapView; },
get initialView() { return initialView; }, set initialView(v) { initialView = v; },
get boundsOf() { return boundsOf; },
get geoHome() { return geoHome; },
get railIds() { return railIds; },
get homeBounds() { return homeBounds; }, set homeBounds(v) { homeBounds = v; },
get fitted() { return fitted; },
get goHome() { return goHome; },
get stillFitted() { return stillFitted; },
get sim() { return sim; },
get repairs() { return repairs; },
get orders() { return orders; },
get dwell() { return dwell; },
get dispatch() { return dispatch; },
get timed() { return timed; },
get closedNowAll() { return closedNowAll; },
get officialNow() { return officialNow; },
get planner() { return planner; },
get passengers() { return passengers; },
get extras() { return extras; },
get player() { return player; },
get guide() { return guide; },
get estimate() { return estimate; },
get minuteNow() { return minuteNow; },
get incidents() { return incidents; },
get whatIf() { return whatIf; },
get start() { return start; },
get clock() { return clock; },
get month() { return month; },
get sun() { return sun; },
get controls() { return controls; },
get warmSince() { return warmSince; },
get onPanelLayout() { return onPanelLayout; }, set onPanelLayout(v) { onPanelLayout = v; },
get focusedLine() { return focusedLine; },
get LINE_MIN_SPAN() { return LINE_MIN_SPAN; },
get columns() { return columns; },
get landmarks() { return landmarks; },
get mapStreets() { return mapStreets; },
get city() { return city; },
get lineLegend() { return lineLegend; }, set lineLegend(v) { lineLegend = v; },
get banner() { return banner; },
get vehicleById() { return vehicleById; },
};
const linkState = readLink();
let raw;
let coastline;
let tracks;
let construction;
let places;
let demand;
let landmarks;
let ridership;
let buses;
let traffic;
let meetSpotsData;
let timetables;
let depots;
try {
[raw, coastline, tracks, construction, places, demand, landmarks, ridership, buses, traffic, meetSpotsData, timetables, depots] = await Promise.all([loadLinesData(), loadCoastline(), loadTracks(), loadConstruction(), loadPlaces(), loadDemand(), loadLandmarks(), loadRidership(), loadBuses(), loadTraffic(), loadMeetSpots(), loadTimetables(), loadDepots()]);
} catch (err) {
console.error(err);
showError(err);
return;
}
performance.mark('mi:data');
raw = withTimetables(raw, timetables);
if (buses?.links) raw.busLinks = buses.links;
const years = historyYears(raw);
const todayTracks = tracks;
const pastYear = linkState.year && linkState.year < years.at(-1) ? Math.max(linkState.year, years[0]) : null;
let todaySpeeds = null;
const speedsToday = () => {
if (!todaySpeeds) {
const today = buildNetwork(raw);
attachTracks(today, todayTracks);
todaySpeeds = lineSpeeds(today);
}
return todaySpeeds;
};
const inYear = (year) => networkInYear(raw, todayTracks, year ?? Infinity, speedsToday());
const past = pastYear ? inYear(pastYear) : null;
if (past) construction = [];
const drawn = past ? null : linkState.draw;
const drawnName = (n) => (n ? tr('My line {n}', { n: n + 1 }) : tr('My line'));
const drawnRun = drawnProjects(drawn, raw, places, drawnName);
const scenario = openProjects(
past?.data ?? raw,
past?.tracks ?? tracks,
[...construction, ...drawnRun],
past ? [] : [...linkState.open, ...drawnRun.map((p) => p.code)],
);
for (const s of scenario.skipped) console.warn(`What-if: ${s.code} not opened — ${s.reason}`);
const openedCodes = new Set(scenario.opened.map((o) => o.code).filter((c) => drawnIndex(c) < 0));
const works = past ? null : applyServiceChanges(scenario.data, scenario.tracks, raw.serviceChanges, speedsToday());
if (works) {
[scenario.data, scenario.tracks] = [works.data, works.tracks];
ridership = moveRidership(ridership, works.substitutes);
}
const serviceChanges = (works?.applied ?? []).map((w) => {
const c = w.change;
const nameOf = new Map(scenario.data.lines.flatMap((l) => l.stations.map((st) => [st.id, st.name])));
const date = new Date(`${c.since}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' });
if (w.passed) {
const names = w.passed.map((st) => st.name);
const list = [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(tr(' and '));
if (c.replaced) return { line: w.line, codes: w.pieces, passed: w.passed, mark: tr('no service'), reported: true, text: tr('No trams since {date}: {why}. İETT’s electric vehicles run instead and don’t stop at {list}.', { date, list, why: tr(c.why) }) };
return { line: w.line, codes: w.pieces, passed: w.passed, mark: tr('not open yet'), text: tr('{list}: not open yet, {why}; trains pass without stopping.', { list, why: tr(c.why) }) };
}
const parts = [tr('No trains between {a} and {b} since {date}: {why}.', { a: w.from.name, b: w.to.name, date, why: tr(c.why) })];
if (c.shuttle) {
const at = [c.shuttle.from, c.shuttle.to].find((id) => !c.closed.includes(id));
parts.push(tr('{a} – {b} runs as a shuttle every {n} min; change at {at}.', { a: nameOf.get(c.shuttle.from), b: nameOf.get(c.shuttle.to), n: Math.round(c.shuttle.headway / 60), at: nameOf.get(at) }));
}
if (c.bus) parts.push(tr('Free İETT ring buses run between {a} and {b}.', { a: nameOf.get(c.bus.stops[0]), b: nameOf.get(c.bus.stops.at(-1)) }));
return { line: w.line, codes: w.pieces, from: w.from.name, to: w.to.name, stretch: w.stretch, reported: true, text: parts.join(' ') };
});
const live = scenario.opened.length || pastYear ? applyServiceChanges(raw, todayTracks, raw.serviceChanges, speedsToday()) : null;
const baseTracks = live?.tracks ?? todayTracks;
const closures = past ? [] : linkState.closed.filter((c) => !isTimed(c));
const timedClosures = past ? [] : linkState.closed.filter(isTimed);
let closure = null;
let closed = null;
if (closures.length) {
const before = buildNetwork(scenario.data);
attachTracks(before, scenario.tracks);
closure = applyClosures(scenario.data, scenario.tracks, closures, lineSpeeds(before));
for (const s of closure.skipped) console.warn(`Closure ${s.closure.station ?? `${s.closure.line}:${s.closure.a}~${s.closure.b}`} ignored — ${s.reason}`);
if (!closure.applied.length) closure = null;
}
tracks = closure?.tracks ?? scenario.tracks;
const network = buildNetwork(closure?.data ?? scenario.data);
registerLineLabels(network.lines);
const colorOf = new Map(network.lines.map((l) => [l.code, l.color]));
const bounds = projectStations(network.stations);
attachTracks(network, tracks, bounds.project);
let scheduleUrlUpdate = () => {};
let viewport;
let hiddenNow = new Set();
let sites = null;
let yards = null;
let city = null;
function drawCity() {
city?.update(viewport.visibleBox(0.15), viewport.unitsPerPixel());
}
function drawInView() {
drawSites();
drawCity();
}
function drawSites() {
sites?.draw(viewport.visibleBox(0.1), viewport.unitsPerPixel(), hiddenNow);
yards?.draw(viewport.visibleBox(0.1), viewport.unitsPerPixel(), hiddenNow);
hub.drawBusStops?.();
updateDepots();
}
function updateDepots() {
if (!yards?.inView() || svg.classList.contains('schematic')) return;
yards.choose(panel.view().depot ?? null);
yards.update(sim.fleet.stockAt(clock.time));
}
function zoomToDepot(id) {
const at = yards?.at(id);
if (!at) return;
hub.schematicWait = false;
hub.setSchematic(false, { animate: false });
const metresPerPx = viewport.unitsPerPixel() * bounds.metresPerUnit;
viewport.flyTo(at.x, at.y, viewport.getView().zoom * Math.max(1, metresPerPx / 2.5), ...freeMiddle());
}
function zoomToSite(point) {
const { lng, lat } = point;
sites?.focus(point.id ? null : point);
hub.schematicWait = false;
hub.setSchematic(false, { animate: false });
const v = viewport.getView();
const metresPerPx = viewport.unitsPerPixel() * bounds.metresPerUnit;
viewport.flyTo(...bounds.project(lng, lat), v.zoom * Math.max(1, metresPerPx / 1.25), ...freeMiddle());
}
let panel;
const officialNow = pastYear ? null : createLive(() => {
panel?.liveChanged();
hub.checkFaults?.();
});
let forecastChanged = () => {};
const forecast = pastYear ? null : createForecast(() => forecastChanged());
let facilities = null;
let parks = [];
const parkSpaces = pastYear ? null : createParkSpaces(() => panel?.parksChanged());
const saved = createSaved(() => panel?.savedChanged(), null, ({ kind, id }, undo) => {
const text = kind === 'station' ? tr('{name} taken off your stations', { name: network.stations.get(id)?.name ?? id })
: kind === 'stop' || kind === 'bus' ? tr('{name} taken off your places', { name: starName(kind, id) })
: kind === 'named' ? tr('“{name}” taken off your journeys', { name: id })
: kind === 'home' ? tr('Home taken off')
: kind === 'work' ? tr('Work taken off')
: kind === 'routes' ? tr('Last journeys cleared') : tr('Recent searches cleared');
showToast(text, { label: tr('Undo'), run: undo }, kind === 'station' && network.stations.has(id)
? () => hub.selectStation(network.stations.get(id), { open: true }) : null);
});
const trips = createTrips(() => panel?.tripsChanged());
let pressedEnd = null;
svg.addEventListener('pointerdown', () => (pressedEnd = panel?.routeFocusedEnd() ?? null), true);
const map = renderMap(svg, network, {
linkRoad: (leg) => hub.busLinkRoad(leg),
coastline,
construction: construction.filter((c) => !openedCodes.has(c.code)),
places,
landmarks,
population: demand?.districts,
onLineClick: (code, e) => {
if (viewport.didMove() || hub.fillRouteAt(e)) return;
selectLine(code);
},
onLoadHover: (seg) => panel?.hoverLoad(seg),
onLoadClick: (seg) => {
if (!viewport.didMove()) panel?.pinLoad(seg);
},
project: bounds.project,
onHover: (station, dot) => {
if (!station || viewport.isDragging()) hideTooltip();
else showTooltip(station, dot, colorOf, hub.reachNote(station) ?? hub.accessNote(station), stationPreview);
},
onClick: (station) => {
if (!viewport.didMove()) hub.selectStation(station, { end: pressedEnd });
},
});
performance.mark('mi:map');
const mapStreets = createStreets(svg);
const basemap = createBasemap({
streets: mapStreets,
svg,
...map.tileLayers,
project: bounds.project,
unproject: bounds.unproject,
metresPerUnit: bounds.metresPerUnit,
credit: document.getElementById('tile-credit'),
area: HILLSHADE,
});
const basemapView = () => ({ ...viewport.origin(), ...viewport.size() });
const redrawStreets = () => requestAnimationFrame(() => {
basemap.redraw();
hub.showHomes?.();
});
new MutationObserver(redrawStreets).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', redrawStreets);
const TILE_EVERY = 200;
const TILE_LEAD = 1500;
let tilesAt = null;
let settledUpp = null;
function updateTiles(settled) {
if (!basemap.active()) return;
const view = basemapView();
const now = performance.now();
if (settled) settledUpp = view.upp;
else if (view.upp !== settledUpp || (tilesAt && now - tilesAt.at < TILE_EVERY)) return;
let vx = 0;
let vy = 0;
if (tilesAt && now - tilesAt.at < 3 * TILE_EVERY && now > tilesAt.at) {
vx = 0.5 * tilesAt.vx + (0.5 * (view.x - tilesAt.x)) / (now - tilesAt.at);
vy = 0.5 * tilesAt.vy + (0.5 * (view.y - tilesAt.y)) / (now - tilesAt.at);
}
tilesAt = { x: view.x, y: view.y, at: now, vx, vy };
const cap = (v, span) => Math.max(-span, Math.min(span, v * TILE_LEAD));
basemap.update(view, { lead: [cap(vx, view.w * view.upp), cap(vy, view.h * view.upp)] });
}
const BERTH_APPROACH = 400;
const berths = (() => {
const out = new Map();
for (const line of network.lines) {
if (line.type !== 'ferry') continue;
const ids = line.stationIds;
ids.forEach((id, i) => {
const p = network.stations.get(id);
if (!p) return;
const b = out.get(id) ?? out.set(id, { codes: [], sx: 0, sy: 0 }).get(id);
if (!b.codes.includes(line.code)) b.codes.push(line.code);
for (const j of [i - 1, i + 1]) {
const q = network.stations.get(ids[j]);
if (!q) continue;
const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
b.sx += (q.x - p.x) / d;
b.sy += (q.y - p.y) / d;
}
});
}
for (const b of out.values()) {
b.codes.sort();
const d = Math.hypot(b.sx, b.sy);
[b.ox, b.oy] = d > 0.2 ? [b.sx / d, b.sy / d] : [0, 0];
[b.nx, b.ny] = d > 0.2 ? [-b.oy, b.ox] : [1, 0];
}
return out;
})();
function berthOf(t) {
const near = (st) => (st ? Math.hypot(t.x - st.x, t.y - st.y) * bounds.metresPerUnit : Infinity);
const da = near(t.at);
const dn = t.state === 'moving' ? near(t.next) : Infinity;
const st = da <= dn ? t.at : t.next;
const dist = Math.min(da, dn);
if (dist >= BERTH_APPROACH) return null;
const b = berths.get(st.id);
if (!b) return null;
const slot = b.codes.indexOf(t.line.code) - (b.codes.length - 1) / 2;
const x = dist / BERTH_APPROACH;
return { nx: b.nx, ny: b.ny, ox: b.ox, oy: b.oy, slot, w: 1 - x * x * (3 - 2 * x) };
}
createRider(hub);
let userMoved = false;
let initialView = null;
const [limitX0, limitY0] = bounds.project(HILLSHADE.west, HILLSHADE.north);
const [limitX1, limitY1] = bounds.project(HILLSHADE.east, HILLSHADE.south);
let routeFrame = 0;
let restoreTimer;
function restoreControls() {
if (viewport.isDragging() || viewport.isAnimating()) {
restoreTimer = setTimeout(restoreControls, 120);
} else wrap.classList.remove('navigating');
}
viewport = createViewport(svg, {
metresPerUnit: bounds.metresPerUnit,
panLimit: { minX: limitX0, minY: limitY0, maxX: limitX1, maxY: limitY1 },
onChange: (upp, zoom, settled, ended, step) => {
hub.trains.setScale(upp, zoom);
hub.updateScaleBar(upp);
hub.drawMeasure?.();
updateTiles(ended || (settled && settledUpp !== null && upp > settledUpp));
if (step) {
map.setScale(upp, zoom, true);
if (step === 'far') drawInView();
else drawCity();
}
if (!settled) return;
map.setScale(upp, zoom);
drawInView();
scheduleUrlUpdate();
},
onHome: () => goHome(true),
onResize: () => {
if (userMoved || !initialView) return false;
initialView();
return true;
},
onInteract: () => {
wrap.classList.add('navigating');
clearTimeout(restoreTimer);
restoreTimer = setTimeout(restoreControls, 400);
userMoved = true;
clearTimeout(routeFrame);
hideTooltip();
if (hub.following && viewport.isDragging()) setFollow(null);
if (hub.riderFollow && viewport.isDragging() && hub.riderShown()) {
hub.riderFollow = false;
panel.refresh?.();
}
},
});
viewport.fit(bounds);
map.setTextScale(mapText());
window.addEventListener('textsize', () => map.setTextScale(mapText()));
const boundsOf = (points, cut = [0, 0, 0, 0]) => {
const q = (arr, f) => arr[Math.round(f * (arr.length - 1))];
const xs = points.map((s) => s.x).sort((a, b) => a - b);
const ys = points.map((s) => s.y).sort((a, b) => a - b);
return { minX: q(xs, cut[3]), maxX: q(xs, 1 - cut[1]), minY: q(ys, cut[0]), maxY: q(ys, 1 - cut[2]) };
};
const geoHome = boundsOf([...network.stations.values()], [0.03, 0.05, 0.05, 0.05]);
const railIds = new Set(network.lines.filter((l) => l.type !== 'ferry').flatMap((l) => l.stationIds));
let homeBounds = geoHome;
let fitted = null;
const goHome = (animate = false) => {
clearTimeout(routeFrame);
fitted = { view: viewport.frame(homeBounds, { animate, ...coveredEdges() }), again: goHome };
};
const stillFitted = () => {
const f = fitted?.view;
const at = (v) => Math.abs(v.zoom / f.zoom - 1) < 0.01 && Math.hypot(v.cx - f.cx, v.cy - f.cy) < 4 * viewport.unitsPerPixel();
return Boolean(f) && at(viewport.getView()) && at(viewport.getNextView());
};
initialView = () => goHome();
goHome();
for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, () => (userMoved = true), { once: true, capture: true, passive: true });
const { repairs } = linkState;
if (pastYear) depots = null;
const sim = createSimulation(network, timedClosures, depots, repairs);
const simRidership = closure ? moveRidership(ridership, closure.substitutes) : ridership;
const requestedDispatch = new Set(linkState.dispatch);
const curtailed = new Set([
...serviceChanges.filter((c) => c.stretch).map((c) => c.line),
...(closure?.applied ?? []).map((c) => c.line).filter(Boolean),
]);
let orders = linkState.orders ?? [];
const dispatchable = pastYear ? new Set() : configureDispatch(sim.services, simRidership, requestedDispatch, curtailed, orders, repairs, sim.fleet);
orders = orders.filter((o) => dispatchable.has(o.code));
const dwell = new Set(linkState.dwell.filter((code) => dispatchable.has(code)));
for (const svc of sim.services) if (dwell.has(svc.line.code)) svc.boarding = new Map();
const dispatch = new Set([...requestedDispatch].filter((code) => dispatchable.has(code)));
const { timed } = sim;
setDaysApart(timed.applied.some((c) => c.days));
for (const s of timed.skipped) console.warn(`Closure ${closureKey(s.closure)} ignored — ${s.reason}`);
const closedNowAll = [...(closure?.applied ?? []), ...timed.applied];
const planOptions = { closed: timed, place: (p) => hub.stopPoint(p.stop) };
const planner = createPlanner(network, sim.services, planOptions);
const cheapPlanners = new Map();
function cheaperPlans(from, to, t = clock.time, opts = {}) {
const stepFree = Boolean(opts.stepFree);
if (!cheapPlanners.has(stepFree)) {
const flat = sim.services.filter((s) => !distanceFare(s.line));
cheapPlanners.set(stepFree, [
createPlanner(network, sim.services, { ...planOptions, transferWeight: 1200, stepFree }),
createPlanner(network, flat, { ...planOptions, stepFree }),
createPlanner(network, flat, { ...planOptions, transferWeight: 1200, stepFree }),
]);
}
return cheapPlanners.get(stepFree).map((p) => p.plan(from, to, t, opts)).filter(Boolean);
}
const planners = new Map([['0|0', planner]]);
function plannerFor(opts) {
const key = `${opts?.fewChanges ? 1 : 0}|${opts?.stepFree ? 1 : 0}`;
if (!planners.has(key)) planners.set(key, createPlanner(network, sim.services, { ...planOptions, transferWeight: opts?.fewChanges ? 1200 : undefined, stepFree: Boolean(opts?.stepFree) }));
return planners.get(key);
}
const running = { data: closure?.data ?? scenario.data, tracks, ridership: simRidership, dispatch: [...dispatch], orders, repairs, depots };
const passengers = createPassengers({
network, services: sim.services, router: () => createRouter(network, sim.services), places, demand, ridership: simRidership, timed,
setup: dwell.size ? null : { running, closures: timedClosures },
onPage: () => warmUp(clock.time),
});
const lineIndexOf = new Map(network.lines.map((l) => [l.code, new Map(l.stationIds.map((id, i) => [id, i]))]));
let crowdNow = { slot: null, byLine: new Map() };
function crowdRatios() {
if (warmSince !== null) return new Map();
const slot = Math.floor(clock.time / SLOT);
if (crowdNow.slot === slot) return crowdNow.byLine;
const byLine = new Map();
for (const line of network.lines) {
const x = passengers.loads.sum(line.code, slot * SLOT - 1800, slot * SLOT, clock.time);
if (!x || x.seconds < 600) continue;
byLine.set(line.code, Float32Array.from(x.vol, (v, k) => (x.cap[k] > 0 ? v / x.cap[k] : NaN)));
}
crowdNow = { slot, byLine };
return byLine;
}
function crowdOf(svc, i) {
const r = crowdRatios().get(svc.line.code);
if (!r) return null;
const idx = lineIndexOf.get(svc.line.code);
const stops = svc.profile.stops;
const a = idx.get(stops[i]?.station.id);
const b = idx.get(stops[i + 1]?.station.id);
if (a === undefined || b === undefined) return null;
const v = r[(svc.line.loop ? a : Math.min(a, b)) * 2 + (svc.dir === 1 ? 1 : 0)];
return Number.isFinite(v) ? v : null;
}
const CALM_WEIGHT = 1.2;
const calmPenalty = (svc, i) => CALM_WEIGHT * Math.min(1, Math.max(0, ((crowdOf(svc, i) ?? 0) - 0.35) / 0.55));
const extras = { cars: false, buildings: false, seasons: false, flow: false, ships: true, walkers: true };
let motionMs = 0;
const geoMap = () => !svg.classList.contains('schematic') && !svg.classList.contains('morphing');
sim.fleet.showOn(bounds.project, geoMap);
let player = null;
let playClosedPanel = false;
const playerLayer = { over: true, on: () => Boolean(player?.playing()), draw: (env) => player?.layer.draw(env) };
let guide = null;
let guideClosedPanel = false;
const guideLayer = { over: true, on: () => Boolean(guide?.active()), draw: (env) => guide?.layer.draw(env) };
city = createCity(svg, bounds, traffic, extras, () => ({
time: clock.time, motion: hub.reducedMotionOn ? 0 : motionMs, night: Math.max(0, hub.lastNight),
visible: geoMap() && !player?.playing() && !pastYear,
}));
hub.trains.setLayers([
city,
signalLayer(sim.services.filter((s) => s.dispatch), () => clock.time, (s) => !hiddenNow.has(s.line.code) && !player?.playing()),
flowLayer({ network, services: sim.services, passengers, scale: passengers.ridership?.scale ?? 1, time: () => clock.time, visible: () => extras.flow && !player?.playing(), motion: () => motionMs }),
shipLayer({ project: bounds.project, time: () => clock.time, visible: () => extras.ships && geoMap() && !player?.playing(), metresPerUnit: () => bounds.metresPerUnit, closed: (t) => Boolean(hub.sea.at(t)?.kind.ships) }),
walkerLayer({ network, passengers, time: () => clock.time, visible: () => extras.walkers && !player?.playing() }),
aircraftLayer(network, bounds, () => clock.time, () => extras.aircraft && geoMap() && !hub.timeOrigin && !player?.playing() && !pastYear),
gullLayer({ vehicles: () => hub.trainList, visible: () => extras.ships && !player?.playing(), motion: () => motionMs }),
hub.riderLayer,
playerLayer,
guideLayer,
]);
if (passengers.ridership) useDemandCurve((t) => passengers.ridership.rate(t) / BASE_SPAWN_RATE, passengers.ridership.peakRate() / BASE_SPAWN_RATE);
const estimator = createEstimator({
current: running,
before: closedNowAll.length ? { data: scenario.data, tracks: scenario.tracks, ridership } : null,
closures: timedClosures,
today: scenario.opened.length || pastYear ? { data: live.data, tracks: baseTracks } : null,
places,
demand,
substitutes: closure?.substitutes ?? new Map(),
});
const estimate = (kind, args, onProgress) =>
estimator.run(kind, args, onProgress).catch((err) => {
console.error(err);
return null;
});
const minuteNow = () => `${dayKey(Math.floor(clock.time / DAY))}|${Math.floor(clock.time / 60)}`;
const incidents = createIncidents(sim.services, { random: true, fleet: sim.fleet });
createSchematicMap(hub);
createTimeMap(hub);
let whatIf = null;
if (scenario.opened.length || pastYear) {
const baseNetwork = buildNetwork(live.data);
attachTracks(baseNetwork, baseTracks);
const baseServices = buildServices(baseNetwork);
const baseOptions = { ...planOptions, closed: null };
const basePlanner = createPlanner(baseNetwork, baseServices, baseOptions);
let baseFreePlanner = null;
const basePlannerFor = (opts) => (opts?.stepFree ? (baseFreePlanner ??= createPlanner(baseNetwork, baseServices, { ...baseOptions, stepFree: true })) : basePlanner);
const impacts = new Map();
const has = (id) => baseNetwork.stations.has(id);
let baseReach = null;
const baseFrom = (id) => {
const minute = minuteNow();
const stepFree = Boolean(panel?.stepFree());
const avoid = panel?.avoiding() ?? null;
if (baseReach?.id === id && baseReach.stepFree === stepFree && baseReach.avoid === avoid && baseReach.minute === minute && baseReach.all.net === busNet()) return baseReach;
const { lat, lng } = network.stations.get(id);
const all = basePlannerFor({ stepFree }).reachAll(has(id) ? id : { lat, lng }, clock.time, undefined, { avoid });
return (baseReach = { id, stepFree, avoid, minute, all, times: has(id) ? timesOf(all) : new Map() });
};
whatIf = {
names: scenario.opened.map((o) => (drawnIndex(o.code) >= 0 ? o.name : o.code)).join(' + '),
isNewLine: (code) => !pastYear && !baseNetwork.lines.some((l) => l.code === code),
impact(code) {
const dayStart = Math.floor(clock.time / DAY) * DAY;
const key = `${code}|${dayKey(Math.floor(clock.time / DAY))}`;
if (!impacts.has(key)) impacts.set(key, estimate('impact', { code, dayStart }));
return impacts.get(key);
},
past: pastYear,
reachBase: (id) => baseFrom(id).all,
baseStations: baseNetwork.stations,
plan: (from, to, t = clock.time, opts = {}) => ((isPoint(from) || has(from)) && (isPoint(to) || has(to)) ? basePlannerFor(opts).plan(from, to, t, opts) : null),
reachSaved(id) {
const now = hub.reachTimes(id);
const base = baseFrom(id).times;
const saved = new Map();
if (pastYear) {
for (const [sid, s] of base) if (network.stations.has(sid)) saved.set(sid, now.has(sid) ? Math.max(0, now.get(sid) - s) : Infinity);
return saved;
}
for (const [sid, s] of now) saved.set(sid, base.has(sid) ? Math.max(0, base.get(sid) - s) : Infinity);
return saved;
},
};
}
const opening = istanbulNow();
const startDate = pastYear ? null : (linkState.date ?? (linkState.weekday === undefined ? opening.date : null));
setCalendar(startDate && mondayOf(startDate));
let month = startDate ? Number(startDate.slice(5, 7)) : (linkState.month ?? new Date().getMonth() + 1);
setCalendarMonth(month);
const weekday = startDate ? dayOf(startDate) : (linkState.weekday ?? opening.wd);
const start = weekday * DAY + (linkState.t ?? opening.tod);
const clock = createClock({ start, speed: 1, playing: true });
player = createJourneyPlayer({
stations: network.stations,
clock,
vehicles: () => hub.trainList,
legRoad: (leg, plan) => map.legRoad(leg, plan),
busAt: (leg, t) => hub.busLegAt(leg, t),
jumpTo: (t) => jumpTo(t, true),
frame: (b) => {
const edges = coveredEdges();
const hud = wrap.querySelector('.journey-hud');
const below = hud && !hud.hidden ? wrap.getBoundingClientRect().bottom - hud.getBoundingClientRect().top + 8 : 0;
const right = wrap.clientWidth <= NARROW ? Math.max(edges.right, 56) : edges.right;
viewport.frame(b, { animate: true, ...edges, right, bottom: Math.max(edges.bottom, below) });
},
wrap,
t: tr,
lineLabel,
viewOk: () => ['route', 'meet'].includes(panel?.view().kind),
syncClock: () => controls.sync(),
onStop: (had) => {
if (playClosedPanel) setPanelOpen(true);
playClosedPanel = false;
panel?.refresh();
if (had) hub.restFocus();
},
});
const reminders = createReminders({ clock, t: tr, wrap });
let faultsRead = { of: null, list: [] };
const announcedFaults = () => {
const said = officialNow?.now()?.lines ?? null;
if (faultsRead.of !== said) faultsRead = { of: said, list: readFaults(said, network, lineLabel).filter((f) => f.closed || !serviceChanges.some((w) => w.reported && lineLabel(w.line) === f.line)) };
return faultsRead.list;
};
guide = createGuide({
stations: network.stations,
clock,
vehicles: () => hub.trainList,
legRoad: (leg, plan) => map.legRoad(leg, plan),
busAt: (leg, t) => hub.busLegAt(leg, t),
stopPoint: (id) => hub.stopPoint(id),
wrap,
t: tr,
lineLabel,
reminders,
pan: (x, y, first) => {
const [fx, fy0] = visibleFraction();
const fy = wrap.clientWidth <= NARROW && !panel?.isOpen() ? 0.38 : fy0 * 0.85;
if (first) viewport.flyTo(x, y, Math.max(viewport.getView().zoom, 6), fx, fy);
else viewport.panTo(x, y, fx, fy);
},
onPlan: (plan) => {
map.showRoute(plan);
map.showRouteEnds({ from: plan.points?.['@from'], to: plan.points?.['@to'] });
hub.trains.redraw();
panel?.guidePlan(plan);
},
onStop: (had) => {
if (guideClosedPanel) setPanelOpen(true);
guideClosedPanel = false;
panel?.guideEnded();
if (had) hub.restFocus();
},
onDone: (plan, seconds) => {
if (isRealTime()) trips.add({ date: todayInIstanbul(), seconds, fare: panel.fareTotal(plan) });
},
onTrip: (id) => {
if (!hub.trainList.some((x) => x.id === id)) return;
hub.selectTrain(id);
setPanelOpen(true);
},
locate: () => hub.locatePoint(),
isLive: () => isRealTime(),
goLive: () => goRealTime(),
point: (lat, lng) => hub.makePoint(lat, lng, 'My location'),
faults: () => announcedFaults(),
voice: { canSpeak, say, hush },
});
const metroOpen = Number(SERVICE_HOURS.metro[0].slice(0, 2)) * 60 + Number(SERVICE_HOURS.metro[0].slice(3));
let sun = sunTimes(midMonthDay(month));
const controls = createControls(document.getElementById('sim-controls'), {
clock,
month,
onMonth: (m) => {
if (hasDates() && Number(dateOf(Math.floor(clock.time / DAY)).slice(5, 7)) !== m) {
useCalendar(null);
jumpTo(clock.time, true);
}
setMonth(m);
},
speeds: SPEEDS,
closedHours: (d) => (nightMetroAfter(d - 1) ? [] : [[0, metroOpen]]),
holiday: (d) => holidayOf(d),
onJump: (t, final) => jumpTo(t, final),
onDay: (wd) => {
const d = Math.floor(clock.time / DAY);
const tod = clock.time - d * DAY;
jumpTo((d - (((d % 7) + 7) % 7) + wd) * DAY + tod, true);
},
});
function setMonth(m) {
month = m;
setCalendarMonth(m);
if (extras.seasons) svg.dataset.season = seasonFor(m);
controls.setMonth(m);
hub.sea.setMonth(m);
hub.seaChanged();
sun = sunTimes(midMonthDay(m));
hub.lastNight = -1;
hub.lastSun = '';
updateDaylight();
scheduleUrlUpdate();
}
function useCalendar(monday) {
setCalendar(monday);
incidents.newDays();
controls.redrawDay();
hub.sea.restart();
hub.reach = null;
}
const dayNow = () => {
const d = Math.floor(clock.time / DAY);
return dateOf(d) ?? d;
};
let dayWas = dayNow();
let holidayWas = holidayOf(Math.floor(start / DAY));
function watchDay() {
if (dayNow() === dayWas) return;
dayWas = dayNow();
const d = Math.floor(clock.time / DAY);
const m = hasDates() ? Number(dateOf(d).slice(5, 7)) : month;
if (m !== month) setMonth(m);
const h = holidayOf(d);
if (h) showToast(`${tr(h.name)} · ${new Date(`${h.date}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'long' })}`);
if ((h || holidayWas) && panel?.view().kind === 'overview') panel.show({ kind: 'overview' });
holidayWas = h;
}
function goToDate(date, tod) {
const d = hasDates() ? dayOf(date) : -1;
if (d < 0 || d >= 14) useCalendar(mondayOf(date));
jumpTo(dayOf(date) * DAY + tod, true);
}
let warmSince = null;
function warmUp(t) {
incidents.ensure(t);
if (hub.sea.ensure(t)) hub.boatsChanged();
passengers.start(t - WARMUP_SECONDS);
warmSince = performance.now();
}
const FAST = 100;
const clockWaits = () => clock.time - passengers.time > Math.max(60, clock.speed / 4) && (warmSince === null || clock.speed > FAST);
function runPassengers(now, soon = false) {
passengers.follow(clock.time, { now, since: warmSince, moving: now - lastInput < 300, soon: soon || clock.speed > FAST });
if (warmSince === null || passengers.behind(clock.time, Math.max(30, clock.speed / 4))) return;
warmSince = null;
performance.mark('mi:warm');
panel?.crowdKnown();
hub.sampleHistory();
}
createDayEvents(hub);
let onPanelLayout = null;
let sheet = { fraction: () => 0.45 };
function setPanelOpen(open) {
if (open) panel.open();
else panel.close();
wrap.classList.toggle('panel-open', open);
panelToggle.hidden = open;
onPanelLayout?.();
hub.screenChanged?.();
}
function visibleFraction() {
const w = wrap.clientWidth;
if (!panel?.isOpen() || document.documentElement.classList.contains('focus-map')) return [0.5, 0.5];
return w > NARROW ? [(w - PANEL_WIDTH) / 2 / w, 0.5] : [0.5, Math.max(0.1, (1 - sheet.fraction()) / 2 + 0.05)];
}
function coveredEdges(panelOpen = panel ? panel.isOpen() : wrap.clientWidth > NARROW) {
if (document.documentElement.classList.contains("focus-map")) return { top: 0, right: 0, bottom: 0 };
const w = wrap.clientWidth;
const h = wrap.clientHeight;
const wrapTop = wrap.getBoundingClientRect().top;
const ctl = document.getElementById('sim-controls')?.getBoundingClientRect();
const bar = document.querySelector('.topbar')?.getBoundingClientRect();
const top = Math.max(0, ctl?.height ? ctl.bottom - wrapTop : 0, bar?.height ? bar.bottom - wrapTop : 0);
if (w <= NARROW) return { top, right: 0, bottom: panelOpen ? h * Math.min(0.8, sheet.fraction()) : 0 };
const zoomButtons = document.querySelector('.zoom-controls')?.offsetWidth ?? 0;
return { top, right: (panelOpen ? PANEL_WIDTH + 12 : 16) + zoomButtons + 8, bottom: 24 };
}
function freeMiddle() {
const { top, right, bottom } = coveredEdges();
const w = wrap.clientWidth || 1;
const h = wrap.clientHeight || 1;
return [(w - right) / 2 / w, (top + (h - top - bottom) / 2) / h];
}
function centerOn(x, y) {
viewport.centerOn(x, y, ...freeMiddle());
}
const REVEAL_ZOOM = 5;
function revealPoint(px, py, station = false) {
if (viewport.isTilted()) return;
const [fx, fy] = freeMiddle();
const zoom = viewport.getView().zoom;
if (zoom < (station ? REVEAL_ZOOM : 3)) {
viewport.flyTo(px, py, REVEAL_ZOOM, fx, fy, zoom < 3 ? 820 : 480, { smooth: true });
return;
}
const { w, h } = viewport.size();
const { top, right, bottom } = coveredEdges();
const at = viewport.toScreen(px, py);
const m = station ? Math.max(24, Math.min(88, (w - right) / 4, (h - top - bottom) / 4)) : 48;
if (at.x < m || at.x > w - right - m || at.y < top + m || at.y > h - bottom - m) viewport.centerOn(px, py, fx, fy);
}
let focusedLine = null;
function showFocus(code) {
map.setFocusLine(code);
hub.trains.setFocusLine(code);
}
function clearFocus() {
focusedLine = null;
showFocus(null);
}
function selectLine(code, { frame = true } = {}) {
hideTooltip();
hub.clearOverlays();
map.setSelected(null);
hub.trains.setSelected(null);
focusedLine = code;
showFocus(code);
panel.show({ kind: 'line', code });
setPanelOpen(true);
if (frame) frameLine(code);
scheduleUrlUpdate();
}
const LINE_MIN_SPAN = 3000 / bounds.metresPerUnit;
function frameLine(code, animate = true) {
const line = network.lines.find((l) => l.code === code);
if (!line) return;
const pts = line.stationIds.map((id) => hub.baseGeometry().pos.get(id)).filter(Boolean);
if (!pts.length) return;
const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
for (const s of pts) {
b.minX = Math.min(b.minX, s.x);
b.maxX = Math.max(b.maxX, s.x);
b.minY = Math.min(b.minY, s.y);
b.maxY = Math.max(b.maxY, s.y);
}
fitted = { view: frameBox(grown(b), animate), again: (glide) => frameLine(code, glide) };
}
function grown(b, span = LINE_MIN_SPAN) {
for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
const grow = Math.max(0, span - (b[hi] - b[lo])) / 2;
b[lo] -= grow;
b[hi] += grow;
}
return b;
}
function frameRoute(animate = true) {
const b = map.routeBox();
if (b) fitted = { view: frameBox(grown(b), animate), again: frameRoute };
}
const STEP_MIN_SPAN = 450 / bounds.metresPerUnit;
function showStep(leg, animate = true) {
map.showLeg(leg);
if (leg === null) return frameRoute(animate);
const b = map.legBox(leg);
if (!b) return;
const view = viewport.frame(grown(b, STEP_MIN_SPAN), { animate, ...coveredEdges(), bottom: panelEl.offsetHeight });
fitted = { view, again: (glide) => showStep(leg, glide) };
}
function frameRouteSoon() {
clearTimeout(routeFrame);
routeFrame = setTimeout(() => {
if (panel.view().kind === 'route' && !hub.guide?.active() && !hub.player?.playing()) map.legShown() === null ? frameRoute() : showStep(map.legShown());
}, wrap.clientWidth > NARROW ? 0 : 600);
}
function frameBox(b, animate = true) {
return viewport.frame(b, { animate, ...coveredEdges() });
}
createReachMap(hub);
createMeeting(hub);
createBusLine(hub);
createDrawing(hub);
createCritical(hub);
createAccessView(hub);
panel = createSidePanel(
panelEl,
{
draw: hub.drawCtx,
network,
services: sim.services,
passengers,
now: () => clock.time,
trains: () => hub.trainList,
idle: () => hub.idleList,
vehicle: (id) => hub.trainList.find((x) => x.unit === id || x.id === id) ?? hub.idleList.find((x) => x.id === id) ?? null,
fleet: sim.fleet,
depots,
preview: hub.trains.preview,
lineFocused: (code) => focusedLine === code,
focusLine(code) {
focusedLine = code;
showFocus(code);
hub.trains.redraw();
},
frameLine: (code) => frameLine(code),
dispatchable, dispatch, orders, repairs, dwell,
toggleDwell(code) {
if (dwell.has(code)) dwell.delete(code);
else dwell.add(code);
hub.writeLink();
location.reload();
},
setRepair(code, trains) {
if (trains) repairs[code] = trains;
else delete repairs[code];
hub.writeLink();
location.reload();
},
passengerClock() {
controls.stopLapse();
const previous = { speed: clock.speed, playing: clock.playing };
return (speed) => {
Object.assign(clock, speed == null ? previous : { playing: !!speed, speed: speed || 1 });
controls.sync();
};
},
changeOrder(order, remove = false) {
orders = remove ? orders.filter((o) => o !== order) : [...orders, order];
hub.writeLink();
location.reload();
},
toggleDispatch(code) {
if (dispatch.has(code)) dispatch.delete(code);
else dispatch.add(code);
hub.writeLink();
location.reload();
},
busesOf: (code) => busesAt(busNet(), clock.time, bounds.project, { code }),
showBusWay: hub.showBusWay,
leaveBus: () => hub.leaveBus(),
stopPoint: hub.stopPoint,
history: () => hub.statsHistory,
plan: (from, to, t = clock.time, opts = {}) => plannerFor(opts).plan(from, to, t, { ...opts, crowd: opts.calm ? calmPenalty : null }),
place: hub.placePoint,
saved,
trips,
savedEnd: hub.savedEnd,
placeToSave: hub.placeToSave,
facilities: () => facilities,
siteOf: (id) => sites?.sites[id],
zoomToSite,
parks: () => parks,
parkSpaces,
parkRide: hub.parkRide,
cheaperPlans,
crowdOf,
playJourney: (people, opts) => {
guide.stop();
if (!player.playing() && wrap.clientWidth <= NARROW && panel.isOpen()) {
setPanelOpen(false);
playClosedPanel = true;
}
player.start(people.map((p, i) => ({ ...p, color: p.color ?? PEOPLE_COLORS[i % PEOPLE_COLORS.length] })), opts);
},
isPlaying: () => player.playing(),
startGuide: (plan, replan) => {
if (player.playing()) player.stop();
reminders.ask();
if (!guide.active() && wrap.clientWidth <= NARROW && panel.isOpen()) {
setPanelOpen(false);
guideClosedPanel = true;
}
guide.start(plan, replan);
},
stopGuide: () => guide.stop(),
isGuiding: () => guide.active(),
remind: (r) => {
reminders.ask();
reminders.add(r);
},
unremind: (key) => reminders.remove(key),
reminder: (key) => reminders.get(key),
isRealTime: () => isRealTime(),
goRealTime: () => goRealTime(),
carTrip: (a, b, t = clock.time) => carTrip(traffic, a, b, t),
showCarWay: (path) => map.showCarWay(path),
reach: (id) => hub.reachTimes(id),
access: (id) => hub.accessFrom(id),
accessMap: hub.accessMapCtl,
timeMap: {
on: () => hub.timeMapOn,
set(on) {
hub.timeMapOn = on;
hub.updateTimeMap();
},
},
meet: hub.meetCandidates,
whatIf,
holidays: pastYear ? null : {
on: (ahead = 0) => holidayOf(Math.floor(clock.time / DAY) + ahead),
at: (t) => holidayOf(Math.floor(t / DAY)),
ahead: () => holidaysFrom(todayInIstanbul()),
realDate: () => todayInIstanbul(),
isToday: () => dateOf(Math.floor(clock.time / DAY)) === todayInIstanbul(),
goTo: (date, tod) => goToDate(date, tod ?? ((clock.time % DAY) + DAY) % DAY),
realDay: () => goToDate(todayInIstanbul(), ((clock.time % DAY) + DAY) % DAY),
},
realNow() {
const { wd, tod } = istanbulNow();
const d = Math.floor(clock.time / DAY);
return (hasDates() ? dayOf(todayInIstanbul()) : d - (((d % 7) + 7) % 7) + Math.max(0, wd)) * DAY + tod;
},
workday() {
const h = holidayOn(todayInIstanbul());
return istanbulNow().wd < 5 && !(h && !h.eve);
},
dateOf: (t) => dateOf(Math.floor(t / DAY)),
events: {
list: EVENTS,
active: () => hub.eventOn,
set(id, percent, stagger) {
hub.setEvent(id, percent, stagger);
jumpTo(clock.time, true);
},
goTo(secondsIntoDay) {
const day = Math.floor(clock.time / DAY);
jumpTo(day * DAY + secondsIntoDay, true);
},
},
sea: {
kinds: SEA_WEATHER,
mode: () => hub.sea.mode,
set: (mode) => hub.setSea(mode),
today: () => hub.sea.on(Math.floor(clock.time / DAY)),
now: () => hub.sea.at(clock.time),
risks: (t = clock.time) => hub.sea.risks(Math.floor(t / DAY)),
forecastAt: () => forecast?.at() ?? null,
forecastState: () => forecast?.state() ?? 'none',
next: () => hub.sea.next(clock.time),
chance: () => hub.sea.chance(),
month: () => month,
sailings: () => hub.sea.sailings(Math.floor(clock.time / DAY)),
goTo: (t) => jumpTo(t, true),
},
critical: hub.critical,
focusMap: () => hub.focusMap(),
rider: {
start: () => hub.startRider(),
get: () => passengers.tracked(),
vehicle: (tripId) => hub.trainList.find((x) => x.id === tripId) ?? null,
fill: (v) => passengers.loadOf(v.id) / passengers.capacityOf(v.service),
following: () => hub.riderFollow,
setFollowing(on) {
hub.riderFollow = on;
if (on) hub.updateRider();
},
stop: () => passengers.untrack(),
},
crossings: hub.crossings,
showLoad: (spec) => map.showLoad(spec),
showRouteEnds: (ends) => map.showRouteEnds(ends),
locate: hub.locatePoint,
stationsNear: (here) => hub.stationsNear(here),
share: (what) => hub.shareView(what),
closures: {
can: () => !pastYear,
close: (c) => setClosures([...closedNowAll, c]),
active: () => closed,
tryNow: (c, until) => hub.tryClosure(c, until),
tryDelays: (d, until) => hub.tryDelays(d, until),
isShut: (id, t) => timed.isShut(id, t),
timed: () => timed.applied.map((c) => ({ ...c, name: closureName(c), on: insideWindow(c.window, clock.time), opens: insideWindow(c.window, clock.time) ? opensAt(c.window, clock.time) : null, lines: c.station ? network.stations.get(c.station).lines : [] })),
},
following: () => hub.following,
incidents,
serviceChanges,
live: officialNow,
breakDown(tripId, seconds) {
const tr = hub.trainList.find((x) => x.id === tripId);
const inc = tr && incidents.breakDown(tr, clock.time, seconds);
if (!inc) return;
incidentsChanged();
showToast(`⚠ ${lineLabel(inc.line.code)} · ${incidentLabel(inc.kind)} · ${incidentPlace(inc)}`, null, incidentTarget(inc));
},
resolve(id) {
const inc = incidents.byId(id);
if (!inc) return;
incidents.resolve(inc, clock.time);
incidentsChanged();
},
},
{
onRoute: hub.openRoute,
onSay: (text, action) => showToast(text, action),
onReach: hub.showReach,
onBoard: (station) => board.open(station),
onFollow: (id) => setFollow(id),
onReachMode: () => hub.updateReachMap(),
onReachSteps: () => {
hub.updateReachMap();
if (hub.timeOrigin) hub.updateTimeMap({ force: true });
scheduleUrlUpdate();
},
onMeet: hub.openMeet,
onMeetChange: hub.showMeetRoutes,
onStep: (leg) => showStep(leg),
onRouteChange: (from, to, plan, found) => {
const inView = fitted?.again === frameRoute && stillFitted();
map.showRoute(plan);
if (plan && (found || inView) && !hub.keepView) frameRouteSoon();
map.showRouteEnds({ from, to });
hub.trains.redraw();
scheduleUrlUpdate();
},
onSelectLine: selectLine,
onSelectBus: hub.selectBus,
onSelectStop: (stop) => hub.selectStop(stop),
onSelectStation: (station) => hub.selectStation(station, { open: true }),
onSelectTrain: (id) => {
hub.selectTrain(id);
const t = vehicleById(id);
if (t) centerOn(t.x, t.y);
},
onSelectDepot: (id) => hub.selectDepot(id, { reveal: true }),
onOverview: hub.showOverview,
onShow: () => hub.screenChanged?.(),
onDrawEnd: () => {
hub.drawMode.stop();
document.getElementById('draw-toggle').setAttribute('aria-pressed', 'false');
},
onMinimize: () => hub.minimize(),
onClose: () => {
hub.showOverview();
setPanelOpen(false);
},
},
);
sheet = createSheet(panelEl, {
onClose: () => {
hub.showOverview();
setPanelOpen(false);
},
onBack() {
if (history.state?.before) history.back();
else if (panel.view().kind !== 'overview') hub.showOverview();
else setPanelOpen(false);
},
onChange(snap) {
onPanelLayout?.();
const view = panel.view();
if (snap === 'full' || !panel.isOpen()) return;
if (view.kind === 'station') {
const p = hub.baseGeometry().pos.get(view.station.id) ?? view.station;
revealPoint(p.x, p.y, true);
} else if (view.kind === 'line' && stillFitted()) frameLine(view.code);
},
});
hub.showOverview();
setPanelOpen(wrap.clientWidth > NARROW && wrap.clientHeight > LOW);
if (!userMoved) initialView?.();
panelToggle.addEventListener('click', () => {
hub.showOverview();
setPanelOpen(true);
});
const trainTip = h('div', { className: 'tooltip train-tip', role: 'tooltip' });
wrap.append(trainTip);
let hoverPoint = null;
let hoverTimer;
function clearPreview() {
clearTimeout(hoverTimer);
hoverPoint = null;
trainTip.classList.remove('show');
}
function previewTrain() {
if (!hoverPoint || viewport.isDragging() || viewport.isAnimating() || hub.drawMode?.active() ||
hub.routePicking() || hub.meetPicking() || svg.classList.contains('reach-mode')) return clearPreview();
const { x, y } = hoverPoint;
const p = viewport.toWorld(x, y);
const train = hub.trains.hitTest(p.x, p.y, TRAIN_HIT_PX * viewport.unitsPerPixel());
if (!train?.service || train.idle || train.bus || !train.terminus || (focusedLine && train.line.code !== focusedLine)) return clearPreview();
hideTooltip();
const capacity = passengers.capacityOf(train.service);
const load = capacity ? Math.round(100 * passengers.loadOf(train.id) / capacity) : null;
const info = [
Number.isFinite(train.speed) ? tr('{n} km/h', { n: Math.round(train.speed * 3.6) }) : null,
load == null ? null : tr('{n}% full', { n: load }),
];
trainTip.replaceChildren(
h('strong', {}, lineLabel(train.line.code) + ' → ' + train.terminus.name),
h('div', {}, train.next ? tr('Next') + ' · ' + train.next.name : tr('Last stop')),
h('div', { className: 'muted' }, info.filter(Boolean).join(' · ')));
trainTip.style.borderLeftColor = train.line.color;
const box = wrap.getBoundingClientRect();
const right = panel.isOpen() && box.width > NARROW ? panelEl.offsetWidth + 24 : 8;
trainTip.style.left = Math.max(8, Math.min(x - box.left + 16, box.width - right - trainTip.offsetWidth)) + 'px';
const above = y - box.top - trainTip.offsetHeight - 16;
trainTip.style.top = (above > 8 ? above : y - box.top + 16) + 'px';
trainTip.classList.add('show');
}
svg.addEventListener('pointermove', (e) => {
if (e.pointerType === 'touch' || e.buttons || e.target.closest('.station, .site-gate, .depot-mark')) return clearPreview();
if (hoverPoint && Math.hypot(e.clientX - hoverPoint.x, e.clientY - hoverPoint.y) < 4) return;
clearPreview();
hoverPoint = { x: e.clientX, y: e.clientY };
hoverTimer = setTimeout(previewTrain, 140);
});
for (const type of ['pointerleave', 'pointerdown', 'wheel']) svg.addEventListener(type, clearPreview, { passive: true });
window.addEventListener('blur', clearPreview);
svg.addEventListener(
'click',
(e) => {
if (viewport.didMove() || hub.drawMode?.active() || e.target.closest('.site-gate, .depot-mark')) return;
if (svg.classList.contains('reach-mode') || hub.routePicking() || hub.meetPicking()) return;
const p = viewport.toWorld(e.clientX, e.clientY);
const hit = hub.trains.hitTest(p.x, p.y, TRAIN_HIT_PX * viewport.unitsPerPixel());
if (hit) {
e.stopPropagation();
if (hit.bus) hub.selectBus(hit.code, hit.id, { frame: false });
else hub.selectTrain(hit.id);
}
},
true,
);
svg.addEventListener('click', (e) => {
if (viewport.didMove() || hub.fillRouteAt(e)) return;
if (panel.view().kind !== 'overview') hub.showOverview();
});
hub.notify = workspace(hub);
const updateLocator = createLocator(hub);
createPoints(hub);
const board = createBoard({ services: sim.services, passengers, now: () => clock.time });
createFollow(hub);
function setFollow(id) {
const had = hub.followBanner.contains(document.activeElement);
hub.stopCamera?.();
hub.following = id;
hub.followAt = null;
hub.followBanner.hidden = !id;
if (!id) {
if (panel.view().kind === 'train' || panel.view().kind === 'bus') panel.show(panel.view());
if (had) hub.restFocus();
return;
}
const t = vehicleById(id);
if (t) {
const [fx, fy] = hub.followFraction();
viewport.flyTo(t.x, t.y, Math.max(viewport.getView().zoom, 7), fx, fy);
hub.followParts.badge.replaceChildren(t.bus ? hub.busBadgeEl(t.code) : hub.badgeEl(t.line.code));
}
hub.placeFollowBanner();
}
createRecording(hub);
const columns = createColumns({
stations: network.stations,
counts: () => passengers.waitingCount,
level: (id) => passengers.crowdLevel(id),
only: () => map.routeStarts(),
});
createView3d(hub);
createTour(hub);
function istanbulNow() {
const parts = Object.fromEntries(
new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
.formatToParts(new Date())
.map((p) => [p.type, p.value]),
);
return { date: [parts.year, parts.month, parts.day].join('-'), wd: WEEKDAYS.indexOf(parts.weekday), tod: Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second) };
}
function goRealTime() {
const { tod } = istanbulNow();
if (pastYear) jumpTo((istanbulNow().wd || 0) * DAY + tod, true);
else goToDate(todayInIstanbul(), tod);
controls.goLive();
}
function isRealTime() {
if (!clock.playing || clock.speed !== 1) return false;
const { wd, tod } = istanbulNow();
const d = Math.floor(clock.time / DAY);
if (hasDates() ? dateOf(d) !== todayInIstanbul() : wd >= 0 && ((d % 7) + 7) % 7 !== wd) return false;
const diff = Math.abs((((clock.time % DAY) + DAY) % DAY) - tod);
return Math.min(diff, DAY - diff) < 180;
}
createNearMe(hub);
createLiveFaults(hub);
let lineLegend = null;
createLinesMenu(
{
toggle: document.getElementById('lines-toggle'),
panel: document.getElementById('legend-panel'),
list: document.getElementById('legend'),
allButton: document.getElementById('lines-all'),
},
network.lines,
(hidden) => {
hiddenNow = hidden;
map.setHiddenLines(hidden);
drawSites();
hub.trains.setHiddenLines(hidden);
hub.trains.update(vehicles());
lineLegend?.setHidden(hidden);
},
(code) => selectLine(code),
(code) => showFocus(code ?? focusedLine),
);
createMenus(hub);
hub.stationPreview = stationPreview;
createMapKeys(hub);
function updateWeatherLook() {
const now = hub.sea.at(clock.time);
const spell = now?.kind.look ?? null;
const d = Math.floor(clock.time / DAY);
const real = hub.look.sky && hub.sea.risks(d) ? (forecast?.rain(dateOf(d), Math.floor((clock.time - d * DAY) / 3600)) ?? 0) : 0;
const rain = hub.look.rain || spell === 'rain' || real >= hub.RAINS;
const fog = hub.look.fog || spell === 'fog';
const key = `${rain}|${fog}|${now?.id ?? ''}`;
if (key === hub.look.shown) return;
hub.look.shown = key;
hub.weather.setRain(rain);
hub.weather.setFog(fog);
document.getElementById('fog')?.classList.toggle('sea-only', fog && !hub.look.fog);
map.setSeaWeather(now ? { kind: now.kind.id, lines: now.lines, area: galeArea(now) } : null);
}
function galeArea(spell) {
if (spell.kind.id === 'fog') return null;
const piers = new Set(spell.kind.piers ?? []);
const pts = [...piers].map((id) => network.stations.get(id)).filter(Boolean);
if (!pts.length) return null;
const xs = pts.map((p) => p.x);
const ys = pts.map((p) => p.y);
const pad = 3000 / bounds.metresPerUnit;
const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: (x1 - x0) / 2 + pad, ry: (y1 - y0) / 2 + pad };
}
function updateDaylight() {
const n = hub.daylightOn ? hub.nightness(clock.time) : 0;
const sun = hub.daylightOn ? hub.sunTint(clock.time) : { warm: 0, color: '#ffb36b', east: true };
const key = `${sun.warm.toFixed(2)}${sun.color}${n.toFixed(2)}`;
if (key !== hub.lastSun) {
hub.lastSun = key;
map.setLight({ night: n, ...sun });
}
if (Math.abs(n - hub.lastNight) < 0.01) return;
hub.lastNight = n;
hub.trains.setGlow(n);
}
function setScenario(codes, draw = drawn, line = null, keepClosed = true) {
hub.writeLink();
const p = new URLSearchParams(location.hash.slice(1));
if (!keepClosed) p.delete('closed');
if (codes.length) p.set('open', codes.join(','));
else p.delete('open');
if (draw?.length) p.set('draw', encodeDrawn(draw));
else p.delete('draw');
p.delete('year');
if (line) p.set('line', line);
else p.delete('line');
location.hash = p.toString().replaceAll('%2F', '/').replaceAll('%2C', ',');
location.reload();
}
const banner = document.getElementById('scenario-banner');
if (scenario.opened.length) {
const newCount = scenario.opened.reduce((n, o) => n + o.newStations.length, 0);
banner.querySelector('.scenario-text').textContent = tr(
`What if {names} ${scenario.opened.length === 1 ? 'were' : 'were all'} open? {n} new station${newCount === 1 ? '' : 's'} · travel times compare with today’s network`,
{ names: whatIf.names, n: newCount },
);
banner.querySelector('.scenario-exit').addEventListener('click', () => setScenario([], null, null, false));
banner.hidden = false;
wrap.classList.add('has-scenario');
}
createClosuresMap(hub);
function setClosures(list, { now = false } = {}) {
hub.writeLink();
const p = new URLSearchParams(location.hash.slice(1));
if (now) {
const { wd, tod } = istanbulNow();
p.set('t', formatClock(tod).slice(0, 5).replace(':', ''));
p.set('date', todayInIstanbul());
if (wd >= 0) p.set('day', WEEKDAYS[wd].toLowerCase());
p.delete('event');
}
if (list.length) p.set('closed', encodeClosures(list));
else p.delete('closed');
p.delete('year');
p.delete('station');
p.delete('line');
location.hash = p.toString().replaceAll('%2F', '/').replaceAll('%2C', ',').replaceAll('%3A', ':').replaceAll('%7E', '~');
location.reload();
}
function closureName(c) {
const nameOf = (id) => scenario.data.lines.flatMap((l) => l.stations).find((st) => st.id === id)?.name ?? id;
return c.station ? tr('{name} station', { name: nameOf(c.station) }) : `${lineLabel(c.line)} ${nameOf(c.a)} – ${nameOf(c.b)}`;
}
createLink(hub);
createBack(hub);
const toast = document.getElementById('toast');
let toastTimer = null;
const canHover = window.matchMedia('(hover: hover)');
function incidentTarget(inc) {
return () => {
const train = inc.tripId && hub.vehicleById(inc.tripId);
if (train) { hub.selectTrain(inc.tripId); centerOn(train.x, train.y); }
else if (inc.at) hub.selectStation(inc.at, { open: true });
else selectLine(inc.line.code);
};
}
function showToast(text, action = null, go = null) {
hub.notify?.(text, go);
if (go && !action) action = { label: tr('Details'), run: go };
const had = document.activeElement;
const warning = text.startsWith('⚠');
const icon = h('span', { className: 'toast-icon', ariaHidden: 'true', innerHTML: ICONS[action ? 'check' : 'info'] });
toast.replaceChildren(...(warning ? [] : [icon]), h('span', {}, text));
toast.classList.toggle('warning', warning);
if (action) {
const button = document.createElement('button');
button.type = 'button';
button.textContent = action.label;
button.addEventListener('mousedown', (e) => e.preventDefault());
button.addEventListener('click', () => {
const byKey = document.activeElement === button;
action.run();
hideToast(true);
if (byKey) (had?.isConnected ? had : panelEl.querySelector('.p-name'))?.focus({ preventScroll: true });
});
toast.append(button);
}
toast.style.top = '';
if (wrap.clientWidth > NARROW) {
const controls = document.getElementById('sim-controls').getBoundingClientRect();
const rect = toast.getBoundingClientRect();
if (rect.left < controls.right && rect.right > controls.left && rect.top < controls.bottom && rect.bottom > controls.top) {
toast.style.top = (controls.bottom - wrap.getBoundingClientRect().top + 8) + 'px';
}
}
if (action && wrap.clientWidth <= NARROW) requestAnimationFrame(() => {
const list = document.querySelector('.topbar .search-results:not([hidden])');
if (list) toast.style.top = `${list.getBoundingClientRect().bottom - wrap.getBoundingClientRect().top + 8}px`;
});
toast.classList.add('show');
clearTimeout(toastTimer);
const duration = action ? 8000 : Math.max(2200, text.length * 65);
toast.style.setProperty('--duration', duration + 'ms');
toast.append(h('span', { className: 'toast-progress', ariaHidden: 'true' }));
toastTimer = setTimeout(hideToast, duration);
}
function hideToast(now = false) {
clearTimeout(toastTimer);
const button = toast.querySelector('button');
if (button && now !== true && (document.activeElement === button || (canHover.matches && button.matches(':hover')))) {
toastTimer = setTimeout(hideToast, 1500);
return;
}
toast.classList.remove('show');
button?.remove();
}
function showToastAfterTyping(text) {
if (typing(document.activeElement)) document.addEventListener('focusout', () => setTimeout(showToastAfterTyping, 400, text), { once: true });
else showToast(text);
}
function jumpTo(t, final) {
clock.jump(t);
watchDay();
incidents.ensure(t);
if (hub.sea.ensure(t)) hub.boatsChanged();
warmSince = null;
if (final) warmUp(t);
else passengers.start(t);
hub.statsHistory.length = 0;
hub.sampleHistory();
const day = panel.view().kind === 'train' ? sim.fleet.day(panel.view().vehicle) : null;
if (panel.view().kind === 'train' && !(day && t >= day.from && t < day.to)) hub.showOverview();
else if (panel.view().kind === 'bus' && panel.view().busId) hub.selectBus(panel.view().code, null, { frame: false });
draw();
updateCrowding();
updateDaylight();
hub.seaWas = undefined;
hub.watchClosures(true);
updateWeatherLook();
panel.timeChanged();
hub.updateReachMap();
if (final && hub.timeOrigin) hub.updateTimeMap({ force: true });
scheduleUrlUpdate();
}
function incidentsChanged({ redraw = true } = {}) {
hub.reach = null;
hub.updateReachMap();
panel.timeChanged();
if (redraw) draw();
}
let stationServices;
function servicesAt(station) {
if (!stationServices) {
stationServices = new Map();
for (const svc of sim.services) for (const [id, i] of svc.stopIndex) {
if (i >= svc.profile.stops.length - 1) continue;
if (!stationServices.has(id)) stationServices.set(id, []);
stationServices.get(id).push([svc, i]);
}
}
return stationServices.get(station.id) || [];
}
function stationPreview(station) {
const level = passengers.crowdLevel(station.id);
const crowd = level >= 1 ? tr('Crowded') : level >= 0.5 ? tr('Busy') : tr('Quiet');
const waiting = tr('{n} waiting', { n: formatCount(passengers.waitingCount.get(station.id) ?? 0) });
const trips = new Map();
for (const [svc, i] of servicesAt(station)) {
if (hiddenNow.has(svc.line.code)) continue;
for (const a of nextArrivals(svc, i, clock.time, 3)) {
if (a.departIn <= 3600 && !trips.has(a.tripId)) trips.set(a.tripId, { svc, seconds: a.departIn });
}
}
const rows = [...trips.values()].sort((a, b) => a.seconds - b.seconds).slice(0, 3)
.map(({ svc, seconds }) => [lineLabel(svc.line.code) + ' → ' + svc.terminus.name, formatEta(seconds)]);
return { summary: crowd + ' · ' + waiting, rows };
}
function nextLabel(station) {
let first = Infinity, code;
for (const [svc, i] of servicesAt(station)) {
if (hiddenNow.has(svc.line.code)) continue;
const a = nextArrivals(svc, i, clock.time, 1)[0];
if (a && a.departIn < first) { first = a.departIn; code = svc.line.code; }
}
return first > 3600 ? '' : code + ' · ' + (first < 30 ? tr('now') : tr('{n} min', { n: Math.ceil(first / 60) }));
}
function updateCrowding() {
const levels = new Map();
for (const id of network.stations.keys()) levels.set(id, passengers.crowdLevel(id));
map.setCrowding(passengers.waitingCount, levels, nextLabel);
}
function vehicles() {
return hub.trainList.concat(hub.idleList, hub.busesNow(viewport.visibleBox(0.15)));
}
const vehicleById = (id) => hub.trainList.find((x) => x.id === id || x.unit === id) ?? hub.idleList.find((x) => x.id === id)
?? (svg.classList.contains('schematic') ? null : busById(busNet(), id, clock.time, bounds.project));
function draw() {
hub.trainList = sim.trainsAt(clock.time);
hub.idleList = sim.idleAt(clock.time, hub.trainList);
const rides = player?.playing() ? player.rides() : null;
hub.trains.update(rides ? [...rides].map(vehicleById).filter(Boolean) : vehicles());
controls.render(hub.trainList.length);
}
let last = performance.now();
let lastSlowUpdate = 0;
const INPUT_HOLD_MS = 1500;
const CALM_FPS = 30;
const PAUSED_FPS = 8;
let lastInput = performance.now();
const noteInput = () => (lastInput = performance.now());
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchmove']) window.addEventListener(ev, noteInput, { capture: true, passive: true });
function frameGap(now) {
if (now - lastInput < INPUT_HOLD_MS || warmSince !== null) return 0;
if (viewport.isAnimating() || hub.following || (hub.riderFollow && hub.riderShown()) || hub.tour || hub.rec || player?.playing()) return 0;
if (svg.classList.contains('morphing') || hub.scene?.moving()) return 0;
if (!clock.playing) return 1000 / PAUSED_FPS;
return clock.speed >= 10 ? 0 : 1000 / CALM_FPS;
}
function frame(now) {
const gap = frameGap(now);
const film = clock.playing && warmSince === null ? hub.rec?.film : null;
const waits = film && passengers.time < clock.time;
if (waits) runPassengers(now, true);
if (film ? waits || !film.due : now - last < gap - 4) {
requestAnimationFrame(frame);
return;
}
hub.scene?.setSteady(gap === 0 && !film);
if (hub.scene) viewport.flush();
const before = clock.time;
const dt = film ? film.step : Math.max(0, now - last);
if (!clockWaits()) clock.tick(dt / 1000);
if (clock.playing) motionMs += Math.min(dt, 250);
last = now;
incidents.ensure(clock.time);
const started = incidents.startedIn(before, clock.time);
if (started.length) {
for (const other of started.slice(1)) hub.notify(`⚠ ${lineLabel(other.line.code)} · ${incidentLabel(other.kind)} · ${incidentPlace(other)}`, incidentTarget(other));
const inc = started[0];
showToast(`⚠ ${lineLabel(inc.line.code)} · ${incidentLabel(inc.kind)} · ${incidentPlace(inc)}`, null, incidentTarget(inc));
incidentsChanged({ redraw: false });
}
runPassengers(now, Boolean(film));
draw();
hub.updateFollow();
hub.updateRider();
hub.runTour(performance.now());
player?.tick();
guide?.tick();
reminders.tick();
hub.weather.draw(film ? film.now : now);
if (film ? film.count % film.slowEvery === 0 : now - lastSlowUpdate > PANEL_REFRESH_MS) {
lastSlowUpdate = now;
updateLocator();
hub.drawMeasure?.();
refreshTooltip();
if (trainTip.classList.contains('show')) previewTrain();
updateCrowding();
updateDepots();
hub.sampleHistory();
updateDaylight();
watchDay();
hub.watchSea();
hub.watchClosures();
updateWeatherLook();
panel.refresh();
hub.refreshWidgets();
hub.updateReachMap();
hub.updateTimeMap();
if (board.isOpen()) board.refresh();
}
hub.placeMapKeys();
hub.scene?.draw(now);
if (hub.rec?.film) hub.filmDrawn(Boolean(film), now);
requestAnimationFrame(frame);
}
if ('serviceWorker' in navigator && window.isSecureContext) {
const firstInstall = !navigator.serviceWorker.controller;
navigator.serviceWorker.addEventListener('message', (e) => {
if (!e.data?.kept) return;
performance.mark('mi:kept');
if (firstInstall && e.data.added) showToastAfterTyping(tr('App ready to use offline'));
});
navigator.serviceWorker
.register('sw.js')
.then((reg) => {
reg.addEventListener('updatefound', () => {
const worker = reg.installing;
if (firstInstall) return;
worker?.addEventListener('statechange', () => {
if (worker.state !== 'activated') return;
showToastAfterTyping(tr('A new version is ready: reload the page to open it'));
keepForOffline();
});
});
})
.catch((err) => console.warn('Service worker not registered:', err));
}
createTimelineView(hub);
const streets = fetch('data/walkgraph.bin')
.then((r) => (r.ok ? r.arrayBuffer() : null))
.then((buf) => buf && loadWalkGraph(buf))
.then((ok) => {
if (!ok) return;
hub.parkRide?.clear();
hub.meetSpotList = null;
map.clearRoads();
panel.streetsReady();
})
.catch((err) => console.warn('No streets to walk along:', err));
const busLines = hub.loadBusNet();
const people = fetch('data/access.bin')
.then((r) => (r.ok ? r.arrayBuffer() : null))
.then((buf) => {
hub.accessCells = buf && readAccess(buf);
if (hub.accessCells) hub.accessBuf = buf;
if (hub.accessCells && panel.view().kind === 'reach') {
panel.refresh();
hub.updateReachMap();
}
})
.catch((err) => console.warn('No workplaces and people to reach:', err));
const roads = fetch('data/roadgraph.bin')
.then((r) => (r.ok ? r.arrayBuffer() : null))
.then((buf) => buf && loadRoadGraph(buf))
.then((ok) => {
if (!ok) return;
hub.parkRide?.clear();
panel.roadsReady();
})
.catch((err) => console.warn('No roads to drive along:', err));
if (depots) {
yards = createDepots(svg, depots, {
linesOf: sim.fleet.linesOf, colorOf: (code) => colorOf.get(code), bounds,
select: (id, e) => {
if (!viewport.didMove() && !hub.fillRouteAt(e)) hub.selectDepot(id);
},
});
drawSites();
}
if (!pastYear) {
fetch('data/station-sites.json')
.then((r) => r.ok ? r.json() : null)
.then((data) => {
if (!data) return;
sites = createStationSites(svg, data.sites, network, bounds, (station, e) => {
if (!viewport.didMove() && !hub.fillRouteAt(e)) hub.selectStation(station);
});
drawSites();
panel.sitesReady();
})
.catch((err) => console.warn('No station geometry:', err));
loadFacilities().then((x) => {
facilities = x;
if (x) panel.liveChanged();
});
loadParks().then((list) => {
parks = list;
if (list.length) panel.parksReady();
});
}
let tips = null;
const showTips = () => import('./ui/welcome.js')
.then(({ createWelcome }) => (tips ??= createWelcome({ wrap, t: tr, focusMap: () => hub.restFocus() })).show())
.catch((err) => console.warn('No tips:', err));
hub.showTips = showTips;
if (firstVisit) setTimeout(showTips, 1500);
setTimeout(hub.prepareSchematic, 2000);
Promise.all([streets, busLines, people, roads]).then(() => setTimeout(keepForOffline, 4000));
}
main().catch(showError);
