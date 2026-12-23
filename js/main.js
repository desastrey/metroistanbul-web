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
import { signalLayer, flowLayer, gullLayer, shipLayer, walkerLayer } from './render/extras.js';
import { createSimulation } from './sim/simulation.js';
import { buildServices, insideWindow, nightMetroAfter } from './sim/scheduler.js';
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
import { createPassengerSim } from './sim/passengers.js';
import { createIncidents } from './sim/incidents.js';
import { createControls } from './ui/controls.js';
import { createSidePanel } from './ui/sidePanel.js';
import { lineLabel, opensAt, registerLineLabels } from './ui/labels.js';
import { lang, t as tr } from './ui/i18n.js';
import { createBoard } from './ui/board.js';
import { typing } from './ui/keyboard.js';
import { incidentLabel, incidentPlace } from './ui/labels.js';
import { formatClock } from './sim/clock.js';
import { midMonthDay, sunTimes } from './sim/sun.js';
import { createColumns } from './render/columns.js';
import { createLinesMenu } from './ui/topbar.js';
import { createSheet } from './ui/sheet.js';
import { createBasemap } from './render/basemap.js';
import { createStreets } from './render/streets.js';
import { createRider } from './app/rider.js';
import { createTimeMap } from './app/timeMap.js';
import { createReachMap } from './app/reachMap.js';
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
import { createTimelineView } from './app/timeline.js';
import { createMapKeys } from './app/mapKeys.js';
import { DAY, hideTooltip, keepForOffline, LOW, NARROW, PANEL_REFRESH_MS, PANEL_WIDTH, panelEl, panelToggle, readLink, showError, showTooltip, svg, TRAIN_HIT_PX, wrap } from './app/page.js';

async function main() {
  // What the parts in js/app/ share: each takes this, and adds what the others use of it.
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
  performance.mark('mi:data'); // (startup timings: data loaded, map drawn, running)

  // Metro İstanbul's own timetable on its lines (data/timetables.js).
  raw = withTimetables(raw, timetables);

  // İETT buses between rail stations (data/buses.json): passengers can take one where it's
  // quicker, or where a line is closed (routing.js). Today's network only.
  if (buses?.links) raw.busLinks = buses.links;

  // Timeline: the network of a past year (js/data/history.js). A year from the last
  // opening on is today's network.
  const years = historyYears(raw);
  const todayTracks = tracks; // `tracks` becomes the tracks of the network shown, below
  const pastYear = linkState.year && linkState.year < years.at(-1) ? Math.max(linkState.year, years[0]) : null;
  let todaySpeeds = null; // running speeds on today's network, for lines that were shorter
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
  if (past) construction = []; // nothing was under construction in the past, as far as the map knows

  // What-if: run the chosen lines under construction as if they were open.
  // Lines drawn on the map run the same way, as more projects (data/drawn.js).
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
  // Lines under construction that were opened (the drawn ones are kept in &draw=, not &open=).
  const openedCodes = new Set(scenario.opened.map((o) => o.code).filter((c) => drawnIndex(c) < 0));
  // Service changes in force today (lines.json serviceChanges: a stretch shut for repairs,
  // a shuttle, a replacement bus; data/closures.js), on today's network, not a past year's.
  const works = past ? null : applyServiceChanges(scenario.data, scenario.tracks, raw.serviceChanges, speedsToday());
  if (works) {
    [scenario.data, scenario.tracks] = [works.data, works.tracks];
    ridership = moveRidership(ridership, works.substitutes);
  }
  // (reported: one the service of Metro İstanbul lists too, data/live.js)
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
  // Today's network, for what-if and past-year comparisons (with today's service changes).
  const live = scenario.opened.length || pastYear ? applyServiceChanges(raw, todayTracks, raw.serviceChanges, speedsToday()) : null;
  const baseTracks = live?.tracks ?? todayTracks;

  // Closures: stations and stretches out of service, on top of any what-if lines. Lines
  // split there run as separate lines; passengers of a closed station walk to the nearest
  // open one (their boardings move there too).
  // Those for part of the day or of the week leave the network whole: the timetable changes (sim/timedClosures.js).
  const closures = past ? [] : linkState.closed.filter((c) => !isTimed(c));
  const timedClosures = past ? [] : linkState.closed.filter(isTimed);
  let closure = null;
  let closed = null; // the panel's view of them (filled in once the simulation is set up)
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

  // ---- Map, trains, viewport ----
  let scheduleUrlUpdate = () => {}; // replaced once the link code below is set up
  let viewport;
  let hiddenNow = new Set(); // lines hidden in the lines menu
  let sites = null;
  let yards = null; // the depots
  let city = null;
  function drawCity() {
    city?.update(viewport.visibleBox(0.15), viewport.unitsPerPixel());
  }
  // What is drawn for the part of the map in view only.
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
  // How many vehicles are in each depot now.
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
  // Metro İstanbul's lines right now, real (data/live.js): the overview, line, station and route
  // panels show what is wrong on them. On today's network only.
  const officialNow = pastYear ? null : createLive(() => {
    panel?.liveChanged();
    hub.checkFaults?.();
  });
  // The weather forecast, real (data/weather.js): for the ferries and the rain over the map on the
  // days it covers.
  let forecastChanged = () => {}; // (set with the weather at sea)
  const forecast = pastYear ? null : createForecast(() => forecastChanged());
  // What its stations have, and the car parks near one (data/facilities.js, data/parks.js): read
  // once the map is up, below; also today's only.
  let facilities = null;
  let parks = [];
  const parkSpaces = pastYear ? null : createParkSpaces(() => panel?.parksChanged());
  // Home, work, the favourite stations and the last searches, in this browser (data/saved.js).
  const saved = createSaved(() => panel?.savedChanged());
  // The route end whose box had the cursor when the map was pressed (the press takes it away):
  // a station or place clicked then goes there (routePicking, below).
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
    // The load bands of the line panel's profile: pointing at one shows its stretch there.
    onLoadHover: (seg) => panel?.hoverLoad(seg),
    onLoadClick: (seg) => {
      if (!viewport.didMove()) panel?.pinLoad(seg);
    },
    project: bounds.project,
    onHover: (station, dot) => {
      if (!station || viewport.isDragging()) hideTooltip();
      else showTooltip(station, dot, colorOf, hub.reachNote(station) ?? hub.accessNote(station));
    },
    onClick: (station) => {
      if (!viewport.didMove()) hub.selectStation(station, { end: pressedEnd });
    },
  });
  performance.mark('mi:map');

  // Map tiles under the network, loaded for the view each time the map settles (below,
  // onChange): terrain and satellite from the web, the standard and clean maps' streets
  // drawn by the app (render/streets.js), again in the new colours when the theme changes.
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
  // The viewport's own measured size: reading the map's size here, just after the map was
  // redrawn, made the browser lay the whole page out again on every settle (~130 ms in a
  // pan-and-zoom profile).
  const basemapView = () => ({ ...viewport.origin(), ...viewport.size() });
  // (the theme picked, or the system's when it is on Auto)
  const redrawStreets = () => requestAnimationFrame(() => {
    basemap.redraw();
    hub.showHomes?.();
  });
  new MutationObserver(redrawStreets).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', redrawStreets);
  // Map tiles: when the map settles, and every TILE_EVERY ms while it only pans (following a
  // vehicle, dragging), loading ahead by where it will be in TILE_LEAD ms at its speed now
  // (at most a screen). While it zooms in they wait for the gesture to end: the sharp
  // redraws along the way (viewport.js) asked for every zoom level passed through, up to
  // ~1000 tiles coming in at once, and zooming juddered while they did.
  const TILE_EVERY = 200;
  const TILE_LEAD = 1500;
  let tilesAt = null; // { x, y, at, vx, vy } at the last update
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

  // Ferry berths: at a pier every ferry line calling there has its own place along the shore,
  // in the order of their codes, centred on the pier, and the boats lie out on the water with
  // their bow at the pier (not half on land). The way out is the mean direction to the next
  // piers and the shore runs across it; boats glide into place over the last BERTH_APPROACH m.
  const BERTH_APPROACH = 400;
  const berths = (() => {
    const out = new Map(); // pier id -> { codes: [], sx, sy (way out, summed) }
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
      // Out to sea, and along the shore across it (east–west and none if the ways out cancel).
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
    return { nx: b.nx, ny: b.ny, ox: b.ox, oy: b.oy, slot, w: 1 - x * x * (3 - 2 * x) }; // (eased)
  }

  createRider(hub); // js/app/rider.js

  let userMoved = false; // the user has panned or zoomed the map
  let initialView = null; // puts back the view the page opened with
  // Panning stops at the edges of the map's own data (relief and land cover): Istanbul and
  // a little around it, so nothing blank shows and no tiles are loaded far away.
  const [limitX0, limitY0] = bounds.project(HILLSHADE.west, HILLSHADE.north);
  const [limitX1, limitY1] = bounds.project(HILLSHADE.east, HILLSHADE.south);
  viewport = createViewport(svg, {
    metresPerUnit: bounds.metresPerUnit,
    panLimit: { minX: limitX0, minY: limitY0, maxX: limitX1, maxY: limitY1 },
    // While a gesture runs (settled false) the map is only moved and scaled as a picture;
    // stations, names and line offsets are laid out again once it settles. Vehicles are
    // drawn on their own canvas every frame anyway, so they follow at once.
    // (step: 'near' or 'far' from the last one, on the way: for the 3D view, which draws the map itself.)
    onChange: (upp, zoom, settled, ended, step) => {
      hub.trains.setScale(upp, zoom);
      hub.updateScaleBar(upp);
      // (Tiles of a closer zoom level once the gesture ends; of a farther one at once, or
      // hundreds of fine tiles would be drawn tiny meanwhile.)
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
    // The map changed size before anyone touched it (still laying out): show the opening view again.
    onResize: () => {
      if (userMoved || !initialView) return false;
      initialView();
      return true;
    },
    onInteract: () => {
      userMoved = true;
      hideTooltip();
      // Dragging the map stops following a vehicle (zooming doesn't).
      if (hub.following && viewport.isDragging()) setFollow(null);
      // (and keeping the passenger followed in view: the panel's button turns it back on)
      if (hub.riderFollow && viewport.isDragging() && hub.riderShown()) {
        hub.riderFollow = false;
        panel.refresh?.();
      }
    },
  });
  viewport.fit(bounds); // zoom 1 = the whole network
  // Where the map opens: the city itself. The whole network reaches Gebze (Kocaeli), the
  // airport and the Black Sea, which would put the middle of the view in the east; the
  // central 90% of the stations is the part people look at.
  // (A little more of the north: M2's end at Hacıosman was under the clock.) The schematic map
  // is compact: all its rail lines.
  const boundsOf = (points, cut = [0, 0, 0, 0]) => {
    const q = (arr, f) => arr[Math.round(f * (arr.length - 1))];
    const xs = points.map((s) => s.x).sort((a, b) => a - b);
    const ys = points.map((s) => s.y).sort((a, b) => a - b);
    return { minX: q(xs, cut[3]), maxX: q(xs, 1 - cut[1]), minY: q(ys, cut[0]), maxY: q(ys, 1 - cut[2]) };
  };
  const geoHome = boundsOf([...network.stations.values()], [0.03, 0.05, 0.05, 0.05]);
  const railIds = new Set(network.lines.filter((l) => l.type !== 'ferry').flatMap((l) => l.stationIds));
  let homeBounds = geoHome;
  // What the map was last fitted to (all of it, or a line): { view, again() }, to fit it again
  // when the map changes shape, unless the view has moved since.
  let fitted = null;
  // In the part of the map nothing floats over (the side panel starts open on wide screens).
  const goHome = (animate = false) => {
    fitted = { view: viewport.frame(homeBounds, { animate, ...coveredEdges() }), again: goHome };
  };
  const stillFitted = () => {
    const v = viewport.getView();
    const f = fitted?.view;
    return Boolean(f) && Math.abs(v.zoom / f.zoom - 1) < 0.01 && Math.hypot(v.cx - f.cx, v.cy - f.cy) < 4 * viewport.unitsPerPixel();
  };
  initialView = () => goHome();
  goHome();
  // Any click, tap or key (a station, a zoom button, a shortcut) ends the opening phase too.
  for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, () => (userMoved = true), { once: true, capture: true, passive: true });

  // ---- Simulation ----
  const { repairs } = linkState; // trains in maintenance, by line
  // (Where the trains of a past year were kept, and how many there were, isn't known.)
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
  const { timed } = sim; // the closures for part of the day
  setDaysApart(timed.applied.some((c) => c.days));
  for (const s of timed.skipped) console.warn(`Closure ${closureKey(s.closure)} ignored — ${s.reason}`);
  const closedNowAll = [...(closure?.applied ?? []), ...timed.applied]; // every closure in effect, all day or not
  const router = createRouter(network, sim.services); // passengers' route choice
  // Timetable journeys: route planner, travel times.
  const planOptions = { closed: timed, place: (p) => hub.stopPoint(p.stop) };
  const planner = createPlanner(network, sim.services, planOptions);
  // Other ways that may cost less (sim/fares.js), for the route planner: fewer changes, and
  // without the distance-priced Marmaray and Metrobüs; made the first time they're asked for
  // (step-free ones for a step-free journey).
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
  // Journeys with as few changes as can be (a change counts as 20 minutes when comparing): the
  // meeting point's "Fewer changes"; step-free ones (the route planner's "Step-free"). Made the
  // first time they're asked for.
  const planners = new Map([['0|0', planner]]);
  function plannerFor(opts) {
    const key = `${opts?.fewChanges ? 1 : 0}|${opts?.stepFree ? 1 : 0}`;
    if (!planners.has(key)) planners.set(key, createPlanner(network, sim.services, { ...planOptions, transferWeight: opts?.fewChanges ? 1200 : undefined, stepFree: Boolean(opts?.stepFree) }));
    return planners.get(key);
  }
  // (Passengers of a closed station board at the open one they walk to.)
  const passengers = createPassengerSim(network, sim.services, router, { places, demand, ridership: simRidership, timed });
  // How full each stretch of each line has been, each way, over the last half hour of the
  // simulation (loads.js): passengers on board / room, for the route planner's crowding (and
  // "Less crowded"). Worked out once a slot; null where too little has been counted yet.
  const lineIndexOf = new Map(network.lines.map((l) => [l.code, new Map(l.stationIds.map((id, i) => [id, i]))]));
  let crowdNow = { slot: null, byLine: new Map() };
  function crowdRatios() {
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
  // How full a vehicle of svc is from its stop i to the next (0–1+), or null: not known.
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
  // "Less crowded": standing in a full vehicle counts up to 1.2 times as long again, from
  // about a third full (seats taken) to nine tenths (packed).
  const CALM_WEIGHT = 1.2;
  const calmPenalty = (svc, i) => CALM_WEIGHT * Math.min(1, Math.max(0, ((crowdOf(svc, i) ?? 0) - 0.35) / 0.55));
  // Drawn with the vehicles (render/extras.js): passenger flow along busy stretches, ships in
  // the Bosphorus and gulls over the ferries, people walking to change; View menu options.
  const extras = { cars: false, buildings: false, seasons: false, flow: false, ships: true, walkers: true };
  // Real ms gone by with the clock running: moves the flow dashes and the gulls, which stand
  // still while it's paused (the vehicles follow the clock itself).
  let motionMs = 0;
  const geoMap = () => !svg.classList.contains('schematic') && !svg.classList.contains('morphing');
  sim.fleet.showOn(bounds.project, geoMap); // (the way to a depot, where it is)
  // Journeys played on the map (created with the clock, below): its layer over the vehicles.
  let player = null;
  let playClosedPanel = false; // on a phone the panel (a bottom sheet) makes room while it plays
  const playerLayer = { over: true, on: () => Boolean(player?.playing()), draw: (env) => player?.layer.draw(env) };
  // The live journey (ui/guide.js, made with the clock): you on the map, over the vehicles.
  let guide = null;
  let guideClosedPanel = false;
  const guideLayer = { over: true, on: () => Boolean(guide?.active()), draw: (env) => guide?.layer.draw(env) };
  city = createCity(svg, bounds, traffic, extras, () => ({
    time: clock.time, motion: hub.reducedMotionOn ? 0 : motionMs, night: Math.max(0, hub.lastNight),
    visible: geoMap() && !player?.playing() && !pastYear,
  }));
  hub.trains.setLayers([
    city,
    // (none of them while a journey plays: only its people and their vehicles then)
    signalLayer(sim.services.filter((s) => s.dispatch), () => clock.time, (s) => !hiddenNow.has(s.line.code) && !player?.playing()),
    flowLayer({ network, services: sim.services, passengers, scale: passengers.ridership?.scale ?? 1, time: () => clock.time, visible: () => extras.flow && !player?.playing(), motion: () => motionMs }),
    shipLayer({ project: bounds.project, time: () => clock.time, visible: () => extras.ships && geoMap() && !player?.playing(), metresPerUnit: () => bounds.metresPerUnit, closed: (t) => Boolean(hub.sea.at(t)?.kind.ships) }),
    walkerLayer({ network, passengers, time: () => clock.time, visible: () => extras.walkers && !player?.playing() }),
    gullLayer({ vehicles: () => hub.trainList, visible: () => extras.ships && !player?.playing(), motion: () => motionMs }),
    hub.riderLayer,
    playerLayer,
    guideLayer,
  ]);
  // Real boardings set how many trips start when (the clock's demand curve, overview).
  if (passengers.ridership) useDemandCurve((t) => passengers.ridership.rate(t) / BASE_SPAWN_RATE, passengers.ridership.peakRate() / BASE_SPAWN_RATE);
  // Estimates that route thousands of trips (a new line's riders, what closures cost,
  // suggested lines) run in a worker on copies of these networks (sim/estimates.js).
  const estimator = createEstimator({
    current: { data: closure?.data ?? scenario.data, tracks, ridership: simRidership, dispatch: [...dispatch], orders, repairs, depots },
    before: closedNowAll.length ? { data: scenario.data, tracks: scenario.tracks, ridership } : null,
    closures: timedClosures,
    today: scenario.opened.length || pastYear ? { data: live.data, tracks: baseTracks } : null,
    places,
    demand,
    substitutes: closure?.substitutes ?? new Map(),
  });
  // A promise of the estimate, or of null when it failed.
  const estimate = (kind, args, onProgress) =>
    estimator.run(kind, args, onProgress).catch((err) => {
      console.error(err);
      return null;
    });
  // This minute, of this kind of day: for what is worked out once and kept (another date can be
  // the same minute of the week).
  const minuteNow = () => `${dayKey(Math.floor(clock.time / DAY))}|${Math.floor(clock.time / 60)}`;
  // Breakdowns and the delays behind them (random ones each day, or set off from a train panel).
  // One reaches the next trips of the vehicles it delays (sim/fleet.js).
  const incidents = createIncidents(sim.services, { random: true, fleet: sim.fleet });

  createSchematicMap(hub); // js/app/schematicMap.js

  createTimeMap(hub); // js/app/timeMap.js

  // In a what-if scenario, the same searches on today's network, for comparison.
  let whatIf = null;
  if (scenario.opened.length || pastYear) {
    const baseNetwork = buildNetwork(live.data);
    attachTracks(baseNetwork, baseTracks); // running times along the track, as in the main network
    const baseServices = buildServices(baseNetwork);
    const baseOptions = { ...planOptions, closed: null };
    const basePlanner = createPlanner(baseNetwork, baseServices, baseOptions);
    let baseFreePlanner = null; // (step-free journeys, made when first asked for)
    const basePlannerFor = (opts) => (opts?.stepFree ? (baseFreePlanner ??= createPlanner(baseNetwork, baseServices, { ...baseOptions, stepFree: true })) : basePlanner);
    const impacts = new Map(); // line code -> estimate (a promise) for the day type it was made for
    const has = (id) => baseNetwork.stations.has(id);
    // Today's from a station (planner.reachAll); one today's network hasn't got: from its place,
    // walking to today's stations.
    let baseReach = null; // { id, stepFree, avoid, minute, all, times }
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
      // A line that isn't in today's network at all (not an extension), whose use can be estimated.
      isNewLine: (code) => !pastYear && !baseNetwork.lines.some((l) => l.code === code),
      // Rough use of a new line on the simulated day of the week (sim/impact.js, in the
      // estimates worker): a promise of it, or of null; cached.
      impact(code) {
        const dayStart = Math.floor(clock.time / DAY) * DAY;
        const key = `${code}|${dayKey(Math.floor(clock.time / DAY))}`;
        if (!impacts.has(key)) impacts.set(key, estimate('impact', { code, dayStart }));
        return impacts.get(key);
      },
      past: pastYear, // timeline: today's network is the faster one
      // Today's travel times from a station (planner.reachAll), and its stations (sim/access.js).
      reachBase: (id) => baseFrom(id).all,
      baseStations: baseNetwork.stations,
      // Today's journey ({ duration }) or null when it isn't possible today.
      plan: (from, to, t = clock.time, opts = {}) => ((isPoint(from) || has(from)) && (isPoint(to) || has(to)) ? basePlannerFor(opts).plan(from, to, t, opts) : null),
      // Map(stationId -> seconds saved; Infinity: not reachable within 2 h today).
      // In a past year: Map(stationId -> seconds faster today; Infinity: out of reach then).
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
  // Simulation time counts from Monday 00:00: day d is weekday d mod 7. Without a day in
  // the link the simulation starts today, and its days have dates (sim/calendar.js): a public
  // holiday runs as one. A link with a day of the week only, or a past year, has none.
  const opening = istanbulNow();
  const startDate = pastYear ? null : (linkState.date ?? (linkState.weekday === undefined ? opening.date : null));
  setCalendar(startDate && mondayOf(startDate));
  // Month of the year: the light (sunrise and sunset) and how many people travel depend on it.
  let month = startDate ? Number(startDate.slice(5, 7)) : (linkState.month ?? new Date().getMonth() + 1);
  setCalendarMonth(month);
  const weekday = startDate ? dayOf(startDate) : (linkState.weekday ?? opening.wd);
  const start = weekday * DAY + (linkState.t ?? opening.tod);
  const clock = createClock({ start, speed: 1, playing: true });
  // Journeys played on the map (route planner, meeting point): people riding the real vehicles.
  player = createJourneyPlayer({
    stations: network.stations,
    clock,
    vehicles: () => hub.trainList,
    legRoad: (leg, plan) => map.legRoad(leg, plan),
    busAt: (leg, t) => hub.busLegAt(leg, t),
    jumpTo: (t) => jumpTo(t, true),
    // (in the part of the map nothing floats over: the panels, and the player's own box)
    frame: (b) => {
      const edges = coveredEdges();
      const hud = wrap.querySelector('.journey-hud');
      const below = hud && !hud.hidden ? wrap.getBoundingClientRect().bottom - hud.getBoundingClientRect().top + 8 : 0;
      // (on a phone the zoom buttons stand over the right edge)
      const right = wrap.clientWidth <= NARROW ? Math.max(edges.right, 56) : edges.right;
      viewport.frame(b, { animate: true, ...edges, right, bottom: Math.max(edges.bottom, below) });
    },
    wrap,
    t: tr,
    lineLabel,
    viewOk: () => ['route', 'meet'].includes(panel?.view().kind),
    syncClock: () => controls.sync(),
    // (had: the focus was in its display, which has gone)
    onStop: (had) => {
      if (playClosedPanel) setPanelOpen(true);
      playClosedPanel = false;
      panel?.refresh();
      if (had) hub.restFocus();
    },
  });
  // Reminders on the simulation clock (ui/reminders.js), and the live journey that sets them.
  const reminders = createReminders({ clock, t: tr, wrap });
  // What Metro İstanbul announces of its lines now, as places here (read again with each answer).
  // (Works the network runs by already, lines.json serviceChanges, are no news.)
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
      // (above the card: a bit higher than the middle of the free part)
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

  // Night hours without metro, shaded on the time slider (none after a night-metro night).
  const metroOpen = Number(SERVICE_HOURS.metro[0].slice(0, 2)) * 60 + Number(SERVICE_HOURS.metro[0].slice(3));
  let sun = sunTimes(midMonthDay(month));
  const controls = createControls(document.getElementById('sim-controls'), {
    clock,
    month,
    onMonth: (m) => {
      // (Another month than the date's: an ordinary week of it, without dates.)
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
    // Another day of the week: the same time of day on that day.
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
    hub.sea.setMonth(m); // the month's chances of fog and gales
    hub.seaChanged();
    sun = sunTimes(midMonthDay(m));
    hub.lastNight = -1;
    hub.lastSun = '';
    updateDaylight();
    scheduleUrlUpdate();
  }
  // Other dates for the days of the simulation (a Monday's, or null: none).
  function useCalendar(monday) {
    setCalendar(monday);
    incidents.newDays();
    controls.redrawDay();
    hub.sea.restart();
    hub.reach = null;
  }
  // A new day on the clock: the month goes with its date.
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
    if ((h || holidayWas) && panel?.view().kind === 'overview') panel.show({ kind: 'overview' }); // (what the day is)
    holidayWas = h;
  }
  // To a date at a time of day: in the week the simulation is in or the next one its day numbers
  // carry on (a live journey's times stay right), else the weeks start over from that date's.
  function goToDate(date, tod) {
    const d = hasDates() ? dayOf(date) : -1;
    if (d < 0 || d >= 14) useCalendar(mondayOf(date));
    jumpTo(dayOf(date) * DAY + tod, true);
  }

  // Run the passenger model for a while before time t so the network isn't empty: about 200 000
  // people in the morning peak, a second's work on a computer and four on a phone. It is done a
  // little in each frame (runPassengers), so the map moves and answers meanwhile and people fill
  // it within seconds; in one go it stopped the page that long at the start and after every jump.
  let paxTime = start; // the passengers are worked out up to here; behind the clock while they fill up
  let warmSince = null; // when the filling up started (performance.now()), or null: up to the clock
  const WARM_STEP = 5; // s simulated at a time
  function warmUp(t) {
    incidents.ensure(t);
    if (hub.sea.ensure(t)) hub.boatsChanged();
    paxTime = t - WARMUP_SECONDS;
    warmSince = performance.now();
  }
  // The passengers on to the clock: all the way, or while they fill up as far as fits in this
  // frame: less while the map is being moved, more the longer it takes (a fast clock on a slow
  // phone is caught up with too).
  function runPassengers(now) {
    if (warmSince === null) {
      passengers.advance(paxTime, clock.time);
      paxTime = Math.max(paxTime, clock.time);
      return;
    }
    const end = performance.now() + (now - lastInput < 300 ? 5 : 12) + (now - warmSince) / 400;
    while (paxTime < clock.time) {
      const to = Math.min(clock.time, paxTime + WARM_STEP);
      passengers.advance(paxTime, to);
      paxTime = to;
      if (performance.now() >= end) break;
    }
    if (paxTime < clock.time) return;
    warmSince = null;
    performance.mark('mi:warm');
    hub.sampleHistory();
  }

  createDayEvents(hub); // js/app/dayEvents.js

  // ---- Side panel ----
  let onPanelLayout = null; // the follow banner moves with the panel (set below)
  let sheet = { fraction: () => 0.45 }; // (the phone's bottom sheet: set with the panel)
  function setPanelOpen(open) {
    if (open) panel.open();
    else panel.close();
    wrap.classList.toggle('panel-open', open);
    panelToggle.hidden = open;
    onPanelLayout?.();
  }

  // Where the middle of the visible map is, as a fraction of the map's box: left of the side
  // panel on wide screens, above the bottom sheet on phones.
  function visibleFraction() {
    const w = wrap.clientWidth;
    if (!panel?.isOpen() || document.documentElement.classList.contains('focus-map')) return [0.5, 0.5];
    return w > NARROW ? [(w - PANEL_WIDTH) / 2 / w, 0.5] : [0.5, Math.max(0.1, (1 - sheet.fraction()) / 2 + 0.05)];
  }

  // What floats over the map, in pixels from each edge of its box: the time controls at the
  // top left; on wide screens the side panel and the zoom buttons beside it (or at the edge
  // with the panel closed); on phones the bottom sheet. panelOpen: as it is or will be.
  function coveredEdges(panelOpen = panel ? panel.isOpen() : wrap.clientWidth > NARROW) {
    if (document.documentElement.classList.contains("focus-map")) return { top: 0, right: 0, bottom: 0 };
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    // The top bar floats over the map too (its pills), and the time controls sit below it.
    const wrapTop = wrap.getBoundingClientRect().top;
    const ctl = document.getElementById('sim-controls')?.getBoundingClientRect();
    const bar = document.querySelector('.topbar')?.getBoundingClientRect();
    const top = Math.max(0, ctl?.height ? ctl.bottom - wrapTop : 0, bar?.height ? bar.bottom - wrapTop : 0);
    if (w <= NARROW) return { top, right: 0, bottom: panelOpen ? h * Math.min(0.8, sheet.fraction()) : 0 };
    const zoomButtons = document.querySelector('.zoom-controls')?.offsetWidth ?? 0;
    return { top, right: (panelOpen ? PANEL_WIDTH + 12 : 16) + zoomButtons + 8, bottom: 24 }; // (the credits along the bottom)
  }
  // The middle of that free part, as a fraction of the map's box.
  function freeMiddle() {
    const { top, right, bottom } = coveredEdges();
    const w = wrap.clientWidth || 1;
    const h = wrap.clientHeight || 1;
    return [(w - right) / 2 / w, (top + (h - top - bottom) / 2) / h];
  }

  function centerOn(x, y) {
    viewport.centerOn(x, y, ...freeMiddle());
  }

  // Bring a selected point into view: zoomed far out, glide in to it (REVEAL_ZOOM); closer,
  // move the map only if the point is under a panel or near the edge.
  const REVEAL_FROM = 3; // below this zoom the whole network is in view and stations are specks
  const REVEAL_ZOOM = 5;
  function revealPoint(px, py) {
    if (viewport.isTilted()) return;
    const [fx, fy] = freeMiddle();
    if (viewport.getView().zoom < REVEAL_FROM) {
      viewport.flyTo(px, py, REVEAL_ZOOM, fx, fy, 900, { smooth: true });
      return;
    }
    const { w, h } = viewport.size();
    const { top, right, bottom } = coveredEdges();
    const at = viewport.toScreen(px, py);
    const m = 48; // keep this far from the panels and the edges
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

  // frame: glide the map to show the whole line beside the panel (not when restoring a
  // shared link, which brings its own view).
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

  // Show a whole line in the part of the map the panel leaves free. Short lines (a
  // funicular) get at least ~3 km around them, so the map doesn't dive in to street level.
  const LINE_MIN_SPAN = 3000 / bounds.metresPerUnit;
  function frameLine(code, animate = true) {
    const line = network.lines.find((l) => l.code === code);
    if (!line) return;
    // (Where the stations are, or are moving to: the map may be changing shape.)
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
  // An area, no smaller than what a short line is shown in.
  function grown(b) {
    for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
      const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
      b[lo] -= grow;
      b[hi] += grow;
    }
    return b;
  }
  // The whole of the journey the route planner shows.
  function frameRoute(animate = true) {
    const b = map.routeBox();
    if (b) fitted = { view: frameBox(grown(b), animate), again: frameRoute };
  }
  // … once the panel is where it will be: on a phone the sheet goes down after typing (ui/sheet.js).
  let routeFrame = 0;
  function frameRouteSoon() {
    clearTimeout(routeFrame);
    routeFrame = setTimeout(() => {
      if (panel.view().kind === 'route' && !hub.guide?.active() && !hub.player?.playing()) frameRoute();
    }, wrap.clientWidth > NARROW ? 0 : 600);
  }
  // Show area b (world bounds) in the part of the map the panels and controls leave free.
  function frameBox(b, animate = true) {
    return viewport.frame(b, { animate, ...coveredEdges() });
  }

  createReachMap(hub); // js/app/reachMap.js

  createMeeting(hub); // js/app/meeting.js

  createBusLine(hub); // js/app/busLine.js

  createDrawing(hub); // js/app/drawing.js

  createCritical(hub); // js/app/critical.js

  createAccessView(hub); // js/app/accessView.js

  panel = createSidePanel(
    panelEl,
    {
      draw: hub.drawCtx,
      network,
      services: sim.services,
      passengers,
      now: () => clock.time,
      trains: () => hub.trainList,
      // Between two trips, or on their way from or to the depot (sim/fleet.js).
      idle: () => hub.idleList,
      vehicle: (id) => hub.trainList.find((x) => x.unit === id || x.id === id) ?? hub.idleList.find((x) => x.id === id) ?? null,
      fleet: sim.fleet,
      depots,
      preview: hub.trains.preview,
      dispatchable, dispatch, orders, repairs, dwell,
      toggleDwell(code) {
        if (dwell.has(code)) dwell.delete(code);
        else dwell.add(code);
        hub.writeLink();
        location.reload();
      },
      cabConditions() {
        const hour = (clock.time / 3600 % 24 + 24) % 24;
        const [rain, fog] = hub.look.shown.split('|');
        return { night: hour < sun.sunrise || hour >= sun.sunset,
          weather: fog === 'true' ? 'fog' : rain === 'true' ? 'rain' : 'clear' };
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
        // The live panel can still redraw with the old timetable before reload.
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
      // İETT buses (ui/busPanel.js): one line's on the way now (ids as on the map), another way of it
      // on the map, and the panel left (its way and buses off the map); a stop as a point.
      busesOf: (code) => busesAt(busNet(), clock.time, bounds.project, { code }),
      showBusWay: hub.showBusWay,
      leaveBus: () => hub.leaveBus(),
      stopPoint: hub.stopPoint,
      history: () => hub.statsHistory,
      // Setting off at t (simulation time; now when left out).
      plan: (from, to, t = clock.time, opts = {}) => plannerFor(opts).plan(from, to, t, { ...opts, crowd: opts.calm ? calmPenalty : null }),
      // A place found by name (search boxes): a point with its name.
      place: hub.placePoint,
      saved,
      savedEnd: hub.savedEnd,
      placeToSave: hub.placeToSave,
      facilities: () => facilities,
      siteOf: (id) => sites?.sites[id],
      zoomToSite,
      // Car parks near a station, how full they are now, and a journey by car to one and on by
      // train (from, to, t, opts: the planner's).
      parks: () => parks,
      parkSpaces,
      parkRide: hub.parkRide,
      cheaperPlans,
      crowdOf,
      // Play journeys on the map: [{ plan, label, at }] (colours in order), { meetAt }.
      playJourney: (people, opts) => {
        guide.stop(); // (playing runs the clock: not with a live journey)
        if (!player.playing() && wrap.clientWidth <= NARROW && panel.isOpen()) {
          setPanelOpen(false);
          playClosedPanel = true;
        }
        player.start(people.map((p, i) => ({ ...p, color: p.color ?? PEOPLE_COLORS[i % PEOPLE_COLORS.length] })), opts);
      },
      isPlaying: () => player.playing(),
      // The live journey: plan (planner), replan(origin, t, viaIds) -> plan.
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
      // Reminders: { key, at (simulation time), title, body }.
      remind: (r) => {
        reminders.ask();
        reminders.add(r);
      },
      unremind: (key) => reminders.remove(key),
      reminder: (key) => reminders.get(key),
      isRealTime: () => isRealTime(),
      goRealTime: () => goRealTime(),
      // The same journey by car (sim/car.js, İBB's traffic speeds): a, b { lat, lng }.
      carTrip: (a, b, t = clock.time) => carTrip(traffic, a, b, t),
      // Its way along the roads on the map ([[lat, lng]]; null hides it).
      showCarWay: (path) => map.showCarWay(path),
      reach: (id) => hub.reachTimes(id),
      // Workplaces and people within reach of a station leaving now, and on today's network in a
      // what-if or a past year: { now, base } curves (sim/access.js), or null before they load.
      access: (id) => hub.accessFrom(id),
      accessMap: hub.accessMapCtl,
      // Travel-time map on/off (the map bent by journey times from the start station).
      timeMap: {
        on: () => hub.timeMapOn,
        set(on) {
          hub.timeMapOn = on;
          hub.updateTimeMap();
        },
      },
      meet: hub.meetCandidates,
      whatIf,
      // Closures: close a station or stretch (rebuilds the page), and the ones in effect.
      // Public holidays (data/holidays.js): today's, those to come, the one on a day of the
      // simulation, and going to one at a time of day. Not in a past year.
      holidays: pastYear ? null : {
        on: (ahead = 0) => holidayOf(Math.floor(clock.time / DAY) + ahead),
        at: (t) => holidayOf(Math.floor(t / DAY)),
        ahead: () => holidaysFrom(todayInIstanbul()),
        realDate: () => todayInIstanbul(),
        isToday: () => dateOf(Math.floor(clock.time / DAY)) === todayInIstanbul(),
        goTo: (date, tod) => goToDate(date, tod ?? ((clock.time % DAY) + DAY) % DAY),
        realDay: () => goToDate(todayInIstanbul(), ((clock.time % DAY) + DAY) % DAY),
      },
      // The real time in Istanbul as a time of the simulation's days, and whether today is a working day
      // (the way to work and home).
      realNow() {
        const { wd, tod } = istanbulNow();
        const d = Math.floor(clock.time / DAY);
        return (hasDates() ? dayOf(todayInIstanbul()) : d - (((d % 7) + 7) % 7) + Math.max(0, wd)) * DAY + tod;
      },
      workday() {
        const h = holidayOn(todayInIstanbul());
        return istanbulNow().wd < 5 && !(h && !h.eve);
      },
      // The date of a time, or null in a week without dates.
      dateOf: (t) => dateOf(Math.floor(t / DAY)),
      // Event day: the events to choose from, the one on, and jumping to its start or end.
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
      // Weather at sea: the mode (season, off or a kind every day), today's spells, the one on
      // now, the next one, the month's chance, the sailings cancelled today.
      sea: {
        kinds: SEA_WEATHER,
        mode: () => hub.sea.mode,
        set: (mode) => hub.setSea(mode),
        today: () => hub.sea.on(Math.floor(clock.time / DAY)),
        now: () => hub.sea.at(clock.time),
        // By the forecast: the hours boats may be cancelled today (null: not a day it covers), when
        // it was asked, and whether it could be.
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
      // Following a passenger: start (pick someone), the one followed, their vehicle now,
      // whether the map keeps them in view.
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
        // A fault announced now, closed here too: at the real time and day.
        // until: the line's name, to take it back when Metro İstanbul no longer lists it.
        tryNow: (c, until) => hub.tryClosure(c, until),
        tryDelays: (d, until) => hub.tryDelays(d, until),
        isShut: (id, t) => timed.isShut(id, t),
        // Those for part of the time: { name, hours, days, on (shut now), opens (when, then), station, line, lines (a station's) }.
        timed: () => timed.applied.map((c) => ({ ...c, name: closureName(c), on: insideWindow(c.window, clock.time), opens: insideWindow(c.window, clock.time) ? opensAt(c.window, clock.time) : null, lines: c.station ? network.stations.get(c.station).lines : [] })),
      },
      following: () => hub.following,
      incidents,
      serviceChanges, // today's (data/closures.js): { line, codes, text, reported }
      live: officialNow, // Metro İstanbul's lines right now (data/live.js), or null
      // Train panel: break this vehicle down for `seconds`, or clear an incident now.
      breakDown(tripId, seconds) {
        const tr = hub.trainList.find((x) => x.id === tripId);
        const inc = tr && incidents.breakDown(tr, clock.time, seconds);
        if (!inc) return;
        incidentsChanged();
        showToast(`⚠ ${lineLabel(inc.line.code)} · ${incidentLabel(inc.kind)} · ${incidentPlace(inc)}`);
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
      // found: another way than the one before, looked for just now (not time gone on).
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
      onSelectStation: hub.selectStation,
      onSelectTrain: (id) => {
        hub.selectTrain(id);
        const t = vehicleById(id);
        if (t) centerOn(t.x, t.y);
      },
      onSelectDepot: (id) => hub.selectDepot(id, { reveal: true }),
      onOverview: hub.showOverview,
      onDrawEnd: () => {
        hub.drawMode.stop();
        document.getElementById('draw-toggle').setAttribute('aria-pressed', 'false');
      },
      onClose: () => {
        hub.showOverview();
        setPanelOpen(false);
      },
    },
  );
  // Phones: the panel is a bottom sheet to drag (ui/sheet.js); the follow banner and what the
  // map keeps clear of follow its height.
  sheet = createSheet(panelEl, {
    onClose: () => {
      hub.showOverview();
      setPanelOpen(false);
    },
    onChange: () => onPanelLayout?.(),
  });
  hub.showOverview();
  setPanelOpen(wrap.clientWidth > NARROW && wrap.clientHeight > LOW); // closed by default on phones, held either way
  if (!userMoved) initialView?.(); // again, now that the time controls take their room

  panelToggle.addEventListener('click', () => {
    hub.showOverview();
    setPanelOpen(true);
  });

  // Trains are small and moving: pick the nearest one near the click. Runs in the
  // capture phase so a train standing at a station wins over the station.
  svg.addEventListener(
    'click',
    (e) => {
      if (viewport.didMove() || hub.drawMode?.active() || e.target.closest('.site-gate, .depot-mark')) return;
      // In the travel-time view vehicles are faded and clicks pick stations; in the route
      // planner with an end to choose, a click picks the point.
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

  // Clicking empty map goes back to the overview (but not at the end of a drag); in the
  // route planner it puts the point clicked at an end (routePicking).
  svg.addEventListener('click', (e) => {
    if (viewport.didMove() || hub.fillRouteAt(e)) return;
    if (panel.view().kind !== 'overview') hub.showOverview();
  });

  createPoints(hub); // js/app/points.js

  // ---- Departure board (station panel → "Departure board") ----
  const board = createBoard({ services: sim.services, passengers, now: () => clock.time });

  createFollow(hub); // js/app/follow.js
  function setFollow(id) {
    const had = hub.followBanner.contains(document.activeElement);
    hub.following = id;
    hub.followAt = null;
    hub.followBanner.hidden = !id;
    if (!id) {
      if (panel.view().kind === 'train' || panel.view().kind === 'bus') panel.show(panel.view()); // update its Follow button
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

  createRecording(hub); // js/app/recording.js

  // ---- Crowd columns over the stations (3D view only) ----
  const columns = createColumns({
    stations: network.stations,
    counts: () => passengers.waitingCount,
    level: (id) => passengers.crowdLevel(id),
    only: () => map.routeStarts(),
  });

  createView3d(hub); // js/app/view3d.js
  createTour(hub); // js/app/tour.js

  // ---- Near me: the stations closest to where you are and their next trains ----
  // By the simulated timetable at the real time in Istanbul (not live data). The position
  // stays in the page: it isn't put in the link or sent anywhere.
  function istanbulNow() {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date())
        .map((p) => [p.type, p.value]),
    );
    return { date: [parts.year, parts.month, parts.day].join('-'), wd: WEEKDAYS.indexOf(parts.weekday), tod: Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second) };
  }
  // The clock set to the real time in Istanbul, today, at 1×.
  function goRealTime() {
    const { tod } = istanbulNow();
    if (pastYear) jumpTo((istanbulNow().wd || 0) * DAY + tod, true);
    else goToDate(todayInIstanbul(), tod);
    controls.goLive();
  }
  // Is the clock running at the real time (to within three minutes, at 1×)?
  function isRealTime() {
    if (!clock.playing || clock.speed !== 1) return false;
    const { wd, tod } = istanbulNow();
    const d = Math.floor(clock.time / DAY);
    if (hasDates() ? dateOf(d) !== todayInIstanbul() : wd >= 0 && ((d % 7) + 7) % 7 !== wd) return false;
    const diff = Math.abs((((clock.time % DAY) + DAY) % DAY) - tod);
    return Math.min(diff, DAY - diff) < 180;
  }

  createNearMe(hub); // js/app/nearMe.js
  createLiveFaults(hub); // js/app/liveFaults.js

  // ---- Top bar: lines menu ----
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
    // Hovering a row previews that line; leaving restores the selected one (if any).
    (code) => showFocus(code ?? focusedLine),
  );

  createMenus(hub); // js/app/menus.js
  createMapKeys(hub); // js/app/mapKeys.js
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
    // Fog from the sea alone lies lighter on the land (thickest on the water, drawn by the map).
    document.getElementById('fog')?.classList.toggle('sea-only', fog && !hub.look.fog);
    map.setSeaWeather(now ? { kind: now.kind.id, lines: now.lines, area: galeArea(now) } : null);
  }
  // Where a gale's whitecaps show: an ellipse round the piers of the lines it stops, 3 km wider.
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
      // The ground's light, the city's, and the sun or moon on the water.
      map.setLight({ night: n, ...sun });
    }
    if (Math.abs(n - hub.lastNight) < 0.01) return;
    hub.lastNight = n;
    hub.trains.setGlow(n);
  }

  // ---- What-if banner ----
  // codes: lines under construction to open; draw: the drawn lines (data/drawn.js, or
  // null for none; left out: keep those in the link); line: a line to show after.
  function setScenario(codes, draw = drawn, line = null, keepClosed = true) {
    hub.writeLink();
    const p = new URLSearchParams(location.hash.slice(1));
    if (!keepClosed) p.delete('closed');
    if (codes.length) p.set('open', codes.join(','));
    else p.delete('open');
    if (draw?.length) p.set('draw', encodeDrawn(draw));
    else p.delete('draw');
    p.delete('year'); // what-if scenarios open lines on today's network
    // A route, travel-time map or meeting point is kept to compare; a line may not exist after.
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

  createClosuresMap(hub); // js/app/closuresMap.js
  // list: the closures to have (data/closures.js); the page is rebuilt with them.
  // now: at the real time and day.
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
    // The station or line shown may not be there after: start from the overview.
    p.delete('station');
    p.delete('line');
    location.hash = p.toString().replaceAll('%2F', '/').replaceAll('%2C', ',').replaceAll('%3A', ':').replaceAll('%7E', '~');
    location.reload();
  }
  // What a closure is called: "Taksim station", "M2 Taksim – Osmanbey"; its hours after it.
  function closureName(c) {
    const nameOf = (id) => scenario.data.lines.flatMap((l) => l.stations).find((st) => st.id === id)?.name ?? id;
    return c.station ? tr('{name} station', { name: nameOf(c.station) }) : `${lineLabel(c.line)} ${nameOf(c.a)} – ${nameOf(c.b)}`;
  }

  createLink(hub); // js/app/link.js

  const toast = document.getElementById('toast');
  let toastTimer = null;
  function showToast(text) {
    toast.textContent = text;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), Math.max(2200, text.length * 65)); // (time to read it)
  }
  // A message that can wait, while someone is typing: on a phone it lay over what the search found.
  function showToastAfterTyping(text) {
    if (typing(document.activeElement)) document.addEventListener('focusout', () => setTimeout(showToastAfterTyping, 400, text), { once: true });
    else showToast(text);
  }

  // ---- Time slider: jump to another time of day ----
  // Trains follow from the timetable at once. Passengers start over: cleared while
  // dragging, and warmed up from the new time when the slider is released.
  function jumpTo(t, final) {
    clock.jump(t);
    watchDay();
    incidents.ensure(t);
    if (hub.sea.ensure(t)) hub.boatsChanged();
    passengers.reset();
    paxTime = t;
    warmSince = null;
    if (final) warmUp(t);
    hub.statsHistory.length = 0;
    hub.sampleHistory();
    // (A vehicle's view goes with it through its day.)
    const day = panel.view().kind === 'train' ? sim.fleet.day(panel.view().vehicle) : null;
    if (panel.view().kind === 'train' && !(day && t >= day.from && t < day.to)) hub.showOverview();
    else if (panel.view().kind === 'bus' && panel.view().busId) hub.selectBus(panel.view().code, null, { frame: false }); // (that bus isn't on the way now)
    draw();
    updateCrowding();
    updateDaylight();
    hub.seaWas = undefined; // no toast for weather jumped into or out of
    hub.watchClosures(true);
    updateWeatherLook();
    panel.timeChanged();
    hub.updateReachMap();
    if (final && hub.timeOrigin) hub.updateTimeMap({ force: true }); // journey times changed with the hour
    scheduleUrlUpdate();
  }

  // Breakdowns changed: journeys and travel times are worked out again with the delays.
  function incidentsChanged({ redraw = true } = {}) {
    hub.reach = null;
    hub.updateReachMap();
    panel.timeChanged();
    if (redraw) draw();
  }

  // ---- Loop ----
  function updateCrowding() {
    const levels = new Map();
    for (const id of network.stations.keys()) levels.set(id, passengers.crowdLevel(id));
    map.setCrowding(passengers.waitingCount, levels);
  }

  // The trains, and the İETT buses to draw with them (app/busLine.js).
  function vehicles() {
    return hub.trainList.concat(hub.idleList, hub.busesNow(viewport.visibleBox(0.15)));
  }
  // By its trip, or by itself (fleet.js), on a trip or between two.
  const vehicleById = (id) => hub.trainList.find((x) => x.id === id || x.unit === id) ?? hub.idleList.find((x) => x.id === id)
    ?? (svg.classList.contains('schematic') ? null : busById(busNet(), id, clock.time, bounds.project));

  function draw() {
    hub.trainList = sim.trainsAt(clock.time);
    hub.idleList = sim.idleAt(clock.time, hub.trainList);
    // A journey playing: only the vehicles its people ride.
    const rides = player?.playing() ? player.rides() : null;
    hub.trains.update(rides ? [...rides].map(vehicleById).filter(Boolean) : vehicles());
    controls.render(hub.trainList.length);
  }

  let last = performance.now();
  let lastSlowUpdate = 0;
  // Saving energy: the loop ran every frame (60 a second, 120 on some screens) even with the
  // clock paused, redrawing hundreds of vehicles to the same picture, and a laptop's battery
  // ran down with the page open. A frame is now drawn only as often as what moves needs:
  // - every frame while someone is using the page (a pointer, the wheel or a key in the last
  //   INPUT_HOLD_MS: the vehicles have to keep up with a map being dragged or zoomed), while
  //   the camera flies, follows a vehicle or a passenger, a tour or a journey is played, the
  //   map changes to or from the schematic, a video is recorded, or the clock runs at 10× or
  //   more (the vehicles move fast);
  // - CALM_FPS at 1× (a train crosses less than a pixel a frame then, close up);
  // - PAUSED_FPS while the clock is paused (only rings, halos and fades still move).
  // Skipped frames do nothing: the clock moves on by the whole time since the last drawn one.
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
    // (A few ms early still counts: frames don't come exactly on time.)
    const gap = frameGap(now);
    // A film's pictures (app/recording.js) are the same time apart, however long each takes: the page
    // waits until the last one is taken. Not while the clock is paused or people fill the network.
    const film = clock.playing && warmSince === null ? hub.rec?.film : null;
    if (film ? !film.due : now - last < gap - 4) {
      requestAnimationFrame(frame);
      return;
    }
    hub.scene?.setSteady(gap === 0 && !film);
    if (hub.scene) viewport.flush();
    const before = clock.time;
    // The first rAF timestamp can precede `last`; never run the clock backwards.
    const dt = film ? film.step : Math.max(0, now - last);
    clock.tick(dt / 1000);
    if (clock.playing) motionMs += Math.min(dt, 250);
    last = now;
    incidents.ensure(clock.time);
    const started = incidents.startedIn(before, clock.time);
    if (started.length) {
      const inc = started[0];
      showToast(`⚠ ${lineLabel(inc.line.code)} · ${incidentLabel(inc.kind)} · ${incidentPlace(inc)}`);
      incidentsChanged({ redraw: false });
    }
    runPassengers(now);
    draw();
    hub.updateFollow();
    hub.updateRider();
    hub.runTour(performance.now());
    player?.tick();
    guide?.tick();
    reminders.tick();
    hub.weather.draw(film ? film.now : now);
    // Station colors, labels and the panel don't need 60 fps.
    if (film ? film.count % film.slowEvery === 0 : now - lastSlowUpdate > PANEL_REFRESH_MS) {
      lastSlowUpdate = now;
      updateCrowding();
      updateDepots();
      hub.sampleHistory();
      updateDaylight();
      watchDay();
      hub.watchSea();
      hub.watchClosures();
      updateWeatherLook();
      panel.refresh();
      hub.updateReachMap();
      hub.updateTimeMap();
      if (board.isOpen()) board.refresh();
    }
    hub.placeMapKeys();
    hub.scene?.draw(now);
    if (hub.rec?.film) hub.filmDrawn(Boolean(film), now);
    requestAnimationFrame(frame);
  }

  // Installable app / offline use (sw.js). Service workers need https or localhost.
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
        // A new version came while this one runs: the next visit opens it.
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

  createTimelineView(hub); // js/app/timeline.js

  // The streets to walk along (sim/walkgraph.js), fetched once the map is up: then walks to,
  // from and between stations go along them (journeys planned again), drawn that way too.
  const streets = fetch('data/walkgraph.bin')
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => buf && loadWalkGraph(buf)) // (read in a worker)
    .then((ok) => {
      if (!ok) return;
      hub.parkRide?.clear();
      hub.meetSpotList = null;
      map.clearRoads();
      panel.streetsReady();
    })
    .catch((err) => console.warn('No streets to walk along:', err));
  // İETT's bus lines (sim/busnet.js), stop by stop: journeys by bus, their panels, the bus stops.
  const busLines = hub.loadBusNet();
  // Where people live and work (sim/access.js): the travel-time view's workplaces and people
  // within reach.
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
  // The roads to drive along (sim/roadgraph.js), after the streets: the car and the taxi in a
  // journey's "Other ways" go along them.
  const roads = fetch('data/roadgraph.bin')
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => buf && loadRoadGraph(buf)) // (read in a worker)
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
  // What the stations have, and the car parks near them.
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

  // The schematic map, laid out in the background once the map has been up a moment.
  setTimeout(hub.prepareSchematic, 2000);
  Promise.all([streets, busLines, people, roads]).then(() => setTimeout(keepForOffline, 4000));
}

main().catch(showError);
