import { createCity, seasonFor } from './render/city.js';
import { createStationSites } from './render/stationSites.js';
import { attachTracks, buildNetwork, loadBuses, loadBusStops, loadCoastline, loadConstruction, loadDemand, loadLandmarks, loadLinesData, loadPlaces, loadRidership, loadMeetSpots, loadTracks, loadTraffic } from './data/loader.js';
import { carTrip } from './sim/car.js';
import { createParkRide } from './sim/parkRide.js';
import { sideOf } from './sim/crossings.js';
import { SLOT } from './sim/loads.js';
import { openProjects } from './data/scenario.js';
import { decodeDrawn, DRAWN_COLORS, drawnCode, drawnCost, drawnIndex, drawnLength, drawnProjects, encodeDrawn, MAX_DRAWN, nameLines } from './data/drawn.js';
import { createDrawMode } from './ui/draw.js';
import { applyClosures, applyServiceChanges, closureKey, decodeClosures, encodeClosures, moveRidership } from './data/closures.js';
import { EVENTS, audience, eventTrips } from './sim/events.js';
import { createSeaWeather, SEA_WEATHER } from './sim/seaWeather.js';
import { createEstimator } from './sim/estimates.js';
import { historyYears, lineSpeeds, networkInYear } from './data/history.js';
import { createLive } from './data/live.js';
import { createForecast } from './data/weather.js';
import { loadFacilities } from './data/facilities.js';
import { createSaved } from './data/saved.js';
import { createParkSpaces, loadParks } from './data/parks.js';
import { loadTimetables, withTimetables } from './data/timetables.js';
import { createHistoryLayer } from './render/historyLayer.js';
import { createTimeline } from './ui/timeline.js';
import { HILLSHADE, ON_PHONE, projectStations, renderMap, SAVED_BANDS, savedBand } from './render/mapRenderer.js';
import { createViewport } from './render/viewport.js';
import { schematicInput, schematicLayout, schematicLayoutAsync } from './render/schematic.js';
import { createTrainRenderer } from './render/trainRenderer.js';
import { PEOPLE_COLORS, createJourneyPlayer } from './render/journeyPlayer.js';
import { createGuide } from './ui/guide.js';
import { createReminders } from './ui/reminders.js';
import { busesAt } from './sim/busFleet.js';
import { busLinks, busTitle } from './ui/busPanel.js';
import { loadWalkGraph } from './sim/walkgraph.js';
import { loadRoadGraph } from './sim/roadgraph.js';
import { carLoads } from './model/train.js';
import { configureDispatch } from './sim/dispatch.js';
import { signalLayer, flowLayer, gullLayer, shipLayer, walkerLayer } from './render/extras.js';
import { createSimulation } from './sim/simulation.js';
import { buildServices, insideWindow, nightMetroAfter, refreshGeometry } from './sim/scheduler.js';
import { dateOf, dayKey, dayOf, hasDates, holidayOf, mondayOf, setCalendar } from './sim/calendar.js';
import { holidayOn, holidaysFrom } from './data/holidays.js';
import { createClock } from './sim/clock.js';
import { BASE_SPAWN_RATE, SERVICE_HOURS, SPEEDS, WARMUP_SECONDS, WEEKDAYS } from './sim/config.js';
import { useDemandCurve } from './sim/demand.js';
import { createRouter } from './sim/routing.js';
import { createPlanner } from './sim/planner.js';
import { accessCurve, linkCells, readAccess } from './sim/access.js';
import { ACCESS_CUT } from './sim/accessMap.js';
import { distanceFare, todayInIstanbul } from './sim/fares.js';
import { WALK_FAR, allTheWay, formatPoint, isPoint, metresBetween as pointMetres, onWater, parsePoint, sameSide, walkLinks, walkSeconds } from './sim/points.js';
import { createPassengerSim } from './sim/passengers.js';
import { createIncidents } from './sim/incidents.js';
import { createControls } from './ui/controls.js';
import { createSidePanel } from './ui/sidePanel.js';
import { lineLabel, registerLineLabels, textOn, transferLabel, uniqueByLabel } from './ui/labels.js';
import { setLang, lang, t as tr, translatePage, weekdayShort } from './ui/i18n.js';
import { playIntro } from './ui/intro.js';
import { createBoard } from './ui/board.js';
import { formatCount, formatEta, incidentLabel, incidentPlace } from './ui/labels.js';
import { formatClock } from './sim/clock.js';
import { midMonthDay, sunTimes } from './sim/sun.js';
import { createWeather } from './render/weather.js';
import { createColumns } from './render/columns.js';
import { createLineLegend } from './ui/lineLegend.js';
import { createConstructionMenu, createHelp, createLinesMenu, createMapStyleSwitch, createSearch, createThemeToggle, createViewMenu } from './ui/topbar.js';
import { createPalette, PALETTE_KEYS } from './ui/palette.js';
import { createSheet } from './ui/sheet.js';
import { smoothSegs } from './model/path.js';
import { createBasemap } from './render/basemap.js';
import { createStreets } from './render/streets.js';

const svg = document.getElementById('map');
const wrap = document.getElementById('map-wrap');
const tooltip = document.getElementById('tooltip');
const errorBox = document.getElementById('error');
const panelEl = document.getElementById('side-panel');
const panelToggle = document.getElementById('panel-toggle');

const TRAIN_HIT_PX = 10; // click radius around a train, in screen pixels
const PANEL_REFRESH_MS = 250;

const PANEL_WIDTH = 340; // keep in sync with .side-panel width + margin in style.css
const NARROW = 700; // below this the panel is a bottom sheet
const LOW = 500; // a phone held sideways (css: max-height 500px)

// note: optional extra line (e.g. travel time in the travel-time view).
function showTooltip(station, dot, colorOf, note) {
  const name = document.createElement('div');
  name.className = 't-name';
  name.textContent = station.name;

  const badges = document.createElement('div');
  badges.className = 't-lines';
  for (const code of uniqueByLabel(station.lines)) {
    const b = document.createElement('span');
    b.className = 'badge';
    b.style.background = colorOf.get(code);
    b.style.color = textOn(colorOf.get(code));
    b.textContent = lineLabel(code);
    badges.append(b);
  }

  tooltip.replaceChildren(name, badges);

  if (note) {
    const n = document.createElement('div');
    n.className = 't-note';
    n.textContent = note;
    tooltip.append(n);
  }

  if (station.transfers.size) {
    const transfers = document.createElement('div');
    transfers.className = 't-transfers';
    transfers.textContent = tr('Transfers: ') + [...station.transfers].map(transferLabel).join(', ');
    tooltip.append(transfers);
  }

  // Place above the dot, flip below if there is no room, clamp horizontally.
  const box = wrap.getBoundingClientRect();
  const d = dot.getBoundingClientRect();
  const cx = d.left + d.width / 2 - box.left;
  const tw = tooltip.offsetWidth;
  const th = tooltip.offsetHeight;
  const gap = 10;
  let top = d.top - box.top - th - gap;
  if (top < 8) top = d.bottom - box.top + gap;
  const left = Math.min(Math.max(cx - tw / 2, 8), box.width - tw - 8);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
  tooltip.classList.add('show');
}

function hideTooltip() {
  tooltip.classList.remove('show');
}

const launch = document.getElementById('launch');
function showError(err) {
  launch.remove();
  const isFile = location.protocol === 'file:';
  errorBox.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = tr('Could not load the network data.');
  const msg = document.createElement('p');
  if (isFile) {
    msg.append(tr('Browsers block loading JSON from file://. Start a local server in the project folder, for example '));
    const code = document.createElement('code');
    code.textContent = 'python3 -m http.server 8000';
    msg.append(code, tr(', then open http://localhost:8000.'));
  } else {
    msg.textContent = String(err?.message ?? err);
  }
  errorBox.append(title, msg);
  errorBox.hidden = false;
}

const DAY = 86400;
// Where the schematic map has these names, [lng, lat]: clear of its lines and of the top bar.
const DIAGRAM_NAMES = { Boğaziçi: [29.072, 41.15], Karadeniz: [29.36, 41.245] };

// Parse the shareable link (#map=zoom/lat/lng&t=HHMM&day=fri&station=id|line=code).
function readLink() {
  const p = new URLSearchParams(location.hash.slice(1));
  const out = {};
  const m = /^([\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)$/.exec(p.get('map') ?? '');
  if (m) out.map = { zoom: Number(m[1]), lat: Number(m[2]), lng: Number(m[3]) };
  const t = /^(\d{2})(\d{2})$/.exec(p.get('t') ?? '');
  if (t && Number(t[1]) < 24 && Number(t[2]) < 60) out.t = Number(t[1]) * 3600 + Number(t[2]) * 60;
  const day = WEEKDAYS.findIndex((d) => d.toLowerCase() === (p.get('day') ?? '').toLowerCase());
  if (day >= 0) out.weekday = day;
  // A date (sim/calendar.js): its day of the week and its month go before day and month.
  const date = p.get('date') ?? '';
  if (/^20\d\d-\d\d-\d\d$/.test(date) && !Number.isNaN(Date.parse(date))) out.date = date;
  const month = Number(p.get('month'));
  if (month >= 1 && month <= 12) out.month = month;
  if (p.get('station')) out.station = p.get('station');
  if (p.get('line')) out.line = p.get('line');
  if (p.get('bus')) out.bus = p.get('bus');
  if (p.get('from')) out.from = p.get('from');
  if (p.get('to')) out.to = p.get('to');
  if (p.get('via')) out.via = p.get('via').split(',').filter(Boolean);
  out.stepFree = p.get('stepfree') === '1';
  out.park = p.get('park') === '1'; // (park and ride: sim/parkRide.js)
  if (p.get('reach')) out.reach = p.get('reach');
  if (p.get('meet')) out.meet = p.get('meet').split(',').filter(Boolean);
  out.schematic = p.get('view') === 'schematic';
  // Map style (View menu): clean, terrain or satellite; standard when left out.
  if (['standard', 'clean', 'terrain', 'satellite'].includes(p.get('style'))) out.style = p.get('style');
  // What-if: lines under construction to run as if open (codes from construction.json).
  out.fleets = {};
  for (const spec of (p.get('fleet') ?? '').split(',')) {
    if (!/^M(?:[2-9]|1[0-2])-[0-9]{1,2}-[0-9]{1,2}$/.test(spec)) continue;
    const [code, total, maintenance] = spec.split('-');
    if (+maintenance <= +total && +total <= 24) out.fleets[code] = { total: +total, maintenance: +maintenance };
  }
  out.orders = (p.get('orders') ?? '').split(',').filter((v) => /^M(?:[2-9]|1[0-2])-[01]-[0-6]-[0-9]{1,5}$/.test(v)).map((v) => {
    const [code, dir, day, start] = v.split('-');
    return { code, dir: +dir, day: +day, start: +start };
  });
  out.dispatch = (p.get('dispatch') ?? '').split(',').filter(Boolean);
  out.open = (p.get('open') ?? '').split(',').filter(Boolean);
  // Lines drawn on the map (data/drawn.js).
  out.draw = decodeDrawn(p.get('draw'));
  // Stations and stretches of line taken out of service (data/closures.js).
  out.closed = decodeClosures(p.get('closed'));
  // An event day (sim/events.js).
  out.attendance = [25, 50, 75, 100].includes(+p.get('attendance')) ? +p.get('attendance') : 100;
  out.stagger = p.get('stagger') === '1';
  out.dwell = (p.get('dwell') ?? '').split(',');
  if (p.get('event')) out.event = p.get('event');
  // Weather at sea that stops the ferries (sim/seaWeather.js): off, or one kind every day;
  // by the month's chances when left out.
  if (p.get('sea')) out.sea = p.get('sea');
  // Timeline: the network as it was in this year.
  if (/^\d{4}$/.test(p.get('year') ?? '')) out.year = Number(p.get('year'));
  return out;
}

// Language and theme first, so the page doesn't flash English or the wrong colors while data loads.
translatePage();
createThemeToggle(document.getElementById('theme-toggle'));
(function languageToggle() {
  const button = document.getElementById('lang-toggle');
  const other = lang === 'tr' ? 'en' : 'tr';
  button.querySelector('.label').textContent = other === 'en' ? 'English (US)' : 'Türkçe';
  button.title = tr('Change language');
  button.addEventListener('click', () => setLang(other));
})();

// Phones: the top bar's buttons sit in one menu (css: max-width 700px). Route, Meet and
// the link close it; Lines and View open inside it.
(function topbarMenu() {
  const toggle = document.getElementById('menu-toggle');
  const menu = document.getElementById('topbar-actions');
  // Compact (one menu button) whenever the buttons don't fit in a row: try the full
  // bar, and fold it if anything sticks out or the search box gets too narrow.
  const bar = menu.closest('.topbar');
  const fit = () => {
    const wasOpen = menu.classList.contains('open');
    bar.classList.remove('compact');
    const search = bar.querySelector('.search');
    const overflows =
      window.innerWidth <= 700 ||
      bar.scrollWidth > bar.clientWidth + 1 ||
      menu.getBoundingClientRect().right > window.innerWidth ||
      search.getBoundingClientRect().width < 220; // the search box squeezed to nothing
    bar.classList.toggle('compact', overflows);
    if (!overflows && wasOpen) setOpen(false);
  };
  new ResizeObserver(fit).observe(bar);
  window.addEventListener('resize', fit);
  document.fonts?.ready.then(fit);
  const setOpen = (open) => {
    menu.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!menu.classList.contains('open'));
  });
  document.addEventListener('click', (e) => {
    if (menu.classList.contains('open') && !menu.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
  });
  for (const id of ['route-toggle', 'meet-toggle', 'draw-toggle', 'history-toggle', 'share-link', 'help-toggle', 'palette-toggle']) document.getElementById(id).addEventListener('click', () => setOpen(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
  });

  // The "⋯" menu on the bar (language, theme, the link, help; css .more-menu): the link and
  // help close it, the theme stays open to be clicked again.
  const more = document.getElementById('more-toggle');
  const moreBox = more.closest('.more-menu');
  const setMore = (open) => {
    moreBox.classList.toggle('open', open);
    more.setAttribute('aria-expanded', String(open));
  };
  more.addEventListener('click', (e) => {
    e.stopPropagation();
    setMore(!moreBox.classList.contains('open'));
  });
  document.addEventListener('click', (e) => {
    if (moreBox.classList.contains('open') && !moreBox.contains(e.target)) setMore(false);
  });
  for (const id of ['share-link', 'help-toggle', 'palette-toggle']) document.getElementById(id).addEventListener('click', () => setMore(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setMore(false);
  });
})();

// The map's tools (schematic, 3D, tour, video, picture) in a menu beside the zoom buttons
// (index.html .tools-panel): it closes when one is picked, on Esc or a click elsewhere. Its
// button has a dot while one of them is on (the schematic map, 3D, a recording).
(function mapToolsMenu() {
  const toggle = document.getElementById('tools-toggle');
  const panel = document.getElementById('tools-panel');
  const setOpen = (open) => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.closest('.zoom-controls').classList.toggle('tools-open', open); // above the panel button, the legend
  };
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(panel.hidden);
  });
  panel.addEventListener('click', (e) => {
    if (e.target.closest('button')) setOpen(false);
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) setOpen(false);
  });
  const items = [...panel.querySelectorAll('[aria-pressed]')];
  const mark = () => toggle.classList.toggle('has-on', items.some((b) => b.getAttribute('aria-pressed') === 'true'));
  const watch = new MutationObserver(mark);
  for (const b of items) watch.observe(b, { attributes: true, attributeFilter: ['aria-pressed'] });
  mark();
})();

// Keep an exit button even where browser fullscreen is unavailable (mobile
// Safari, embedded previews). Native Escape and switching tabs also restore UI.
(function mapFocus() {
  const button = document.getElementById('focus-map');
  const root = document.documentElement;
  let native = false;
  const active = () => root.classList.contains('focus-map');
  const show = (on) => {
    root.classList.toggle('focus-map', on);
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? tr('Exit full screen') : tr('Full screen');
    button.setAttribute('aria-label', button.title);
    if (on) button.focus({ preventScroll: true });
  };
  const toggle = async () => {
    if (active()) {
      show(false);
      if (native && document.fullscreenElement === root) await document.exitFullscreen().catch(() => {});
      return;
    }
    show(true);
    if (!document.fullscreenEnabled || document.fullscreenElement) return;
    try {
      await root.requestFullscreen();
      native = true;
      if (!active() && document.fullscreenElement === root) await document.exitFullscreen();
    } catch { native = false; }
  };
  button.addEventListener('click', toggle);
  document.addEventListener('fullscreenchange', () => {
    if (native && !document.fullscreenElement) {
      native = false;
      show(false);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.target.closest?.('input,textarea,select,[contenteditable=true]') || document.querySelector('dialog[open]')) return;
    if (e.key.toLowerCase() === 'f' || (active() && e.key === 'Escape')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggle();
    }
  }, true);
})();

// The big files for offline use, fetched once the page has settled (sw.js LATER); not for
// someone saving data.
function keepForOffline() {
  if (!('serviceWorker' in navigator) || navigator.connection?.saveData) return;
  navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ keep: ON_PHONE ? 'phone' : 'computer' }));
}

async function main() {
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
  try {
    [raw, coastline, tracks, construction, places, demand, landmarks, ridership, buses, traffic, meetSpotsData, timetables] = await Promise.all([loadLinesData(), loadCoastline(), loadTracks(), loadConstruction(), loadPlaces(), loadDemand(), loadLandmarks(), loadRidership(), loadBuses(), loadTraffic(), loadMeetSpots(), loadTimetables()]);
  } catch (err) {
    console.error(err);
    showError(err);
    return;
  }
  launch.querySelector('progress').value = 1;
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
  // Those for part of the day leave the network whole: the timetable changes (sim/timedClosures.js).
  const closures = past ? [] : linkState.closed.filter((c) => !c.hours);
  const timedClosures = past ? [] : linkState.closed.filter((c) => c.hours);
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
  let city = null;
  function drawCity() {
    city?.update(viewport.visibleBox(0.15), viewport.unitsPerPixel(), wrap.classList.contains('tilt'));
  }
  function drawSites() {
    sites?.draw(viewport.visibleBox(0.1), viewport.unitsPerPixel(), hiddenNow);
  }
  function zoomToSite(point) {
    const { lng, lat } = point;
    sites?.focus(point.id ? null : point);
    schematicWait = false;
    setSchematic(false, { animate: false });
    const v = viewport.getView();
    const metresPerPx = viewport.unitsPerPixel() * bounds.metresPerUnit;
    viewport.flyTo(...bounds.project(lng, lat), v.zoom * Math.max(1, metresPerPx / 1.25), ...freeMiddle());
  }
  let panel;
  // Metro İstanbul's lines right now, real (data/live.js): the overview, line, station and route
  // panels show what is wrong on them. On today's network only.
  const officialNow = pastYear ? null : createLive(() => panel?.liveChanged());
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
    coastline,
    construction: construction.filter((c) => !openedCodes.has(c.code)),
    places,
    landmarks,
    population: demand?.districts,
    onLineClick: (code, e) => {
      if (viewport.didMove() || fillRouteAt(e)) return;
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
      else showTooltip(station, dot, colorOf, reachNote(station) ?? accessNote(station));
    },
    onClick: (station) => {
      if (!viewport.didMove()) selectStation(station, { end: pressedEnd });
    },
  });
  launch.querySelector('progress').value = 2;
  performance.mark('mi:map');

  // Map tiles under the network, loaded for the view each time the map settles (below,
  // onChange): terrain and satellite from the web, the standard and clean maps' streets
  // drawn by the app (render/streets.js), again in the new colours when the theme changes.
  const basemap = createBasemap({
    streets: createStreets(svg),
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
  const redrawStreets = () => requestAnimationFrame(() => basemap.redraw());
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

  // ---- Following a passenger (the rider panel): where they are, a marker, the camera ----
  // Where the passenger followed is at time t: on their vehicle, along a walk or a bus ride
  // (straight between the stations), or at a station. null when there is nobody.
  function riderPoint(t) {
    const p = passengers.tracked();
    if (!p) return null;
    const last = p.log.at(-1);
    if (last.kind === 'board') {
      const v = trainList.find((x) => x.id === last.trip);
      if (v) return { x: v.x, y: v.y };
    }
    if ((last.kind === 'walk' || last.kind === 'bus') && last.until > last.t) {
      const a = network.stations.get(last.from);
      const b = network.stations.get(last.to);
      const f = Math.min(1, Math.max(0, (t - last.t) / (last.until - last.t)));
      if (a && b) return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    const st = network.stations.get(last.at ?? p.dest);
    return st ? { x: st.x, y: st.y } : null;
  }
  let riderFollow = true; // the map keeps the passenger in view
  const riderShown = () => panel?.view().kind === 'rider' && passengers.tracked();
  // On the vehicle canvas, over the vehicles: a pin with a person in it, and rings spreading.
  const riderLayer = {
    over: true,
    draw({ ctx, toScreen, now }) {
      if (!riderShown()) return;
      const at = riderPoint(clock.time);
      if (!at) return;
      const [x, y] = toScreen(at.x, at.y);
      const phase = reducedMotionOn ? 0.5 : (now % 1600) / 1600;
      ctx.strokeStyle = RIDER_COLOR;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.7 * (1 - phase);
      ctx.beginPath();
      ctx.arc(x, y, 9 + 16 * phase, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = RIDER_COLOR;
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      // (the person: a head and shoulders)
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y - 2.6, 2.4, 0, 2 * Math.PI);
      ctx.moveTo(x + 4.6, y + 5);
      ctx.arc(x, y + 5, 4.6, 0, Math.PI, true);
      ctx.fill();
    },
  };
  const RIDER_COLOR = '#e5336b';
  const reducedMotionOn = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  function startRider() {
    const p = passengers.track(clock.time);
    if (!p) {
      showToast(tr('Nobody is waiting for a train right now.'));
      return;
    }
    setFollow(null);
    clearFocus();
    clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
    riderFollow = true;
    panel.show({ kind: 'rider' });
    setPanelOpen(true);
    const at = riderPoint(clock.time);
    if (at) viewport.flyTo(at.x, at.y, Math.max(viewport.getView().zoom, 7), ...freeMiddle(), 900, { smooth: true });
  }
  function updateRider() {
    if (!riderFollow || !riderShown()) return;
    const at = riderPoint(clock.time);
    if (at) viewport.panTo(at.x, at.y, ...freeMiddle());
  }

  // `passengers` is created below; these callbacks only run once the loop starts.
  // Vehicles are drawn on a canvas over the map (see trainRenderer.js).
  const trains = createTrainRenderer(document.getElementById('trains'), {
    view: () => viewport.origin(),
    // Vehicles fade while a route or the travel-time map is shown.
    isRouteMode: () => svg.classList.contains('route-mode') || svg.classList.contains('reach-mode'),
    sideOffset: map.sideOffset,
    stationMark: map.stationMark,
    berth: berthOf,
    loadsByCar: (t, n) => carLoads(passengers.loadOf(t.id), passengers.capacityOf(t.service), n),
    loadOf: (t) => (t.bus ? passengers.busFill(t.link, clock.time) : passengers.loadOf(t.id) / passengers.capacityOf(t.service)),
  });

  const scaleBar = document.getElementById('scale-bar');
  const scaleLine = scaleBar.querySelector('.scale-line');
  const scaleLabel = scaleBar.querySelector('.scale-label');
  // Longest "nice" distance (1, 2 or 5 × 10^n m) that fits in ~110 px.
  function updateScaleBar(upp) {
    const metresPerPx = upp * bounds.metresPerUnit;
    const max = metresPerPx * 110;
    const pow = 10 ** Math.floor(Math.log10(max));
    const nice = [5, 2, 1].map((m) => m * pow).find((v) => v <= max) ?? pow;
    scaleLine.style.width = `${Math.round(nice / metresPerPx)}px`;
    scaleLabel.textContent = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
  }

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
    onChange: (upp, zoom, settled, ended) => {
      trains.setScale(upp, zoom);
      updateScaleBar(upp);
      // (Tiles of a closer zoom level once the gesture ends; of a farther one at once, or
      // hundreds of fine tiles would be drawn tiny meanwhile.)
      updateTiles(ended || (settled && settledUpp !== null && upp > settledUpp));
      if (!settled) return;
      map.setScale(upp, zoom);
      drawSites();
      drawCity();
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
      if (following && viewport.isDragging()) setFollow(null);
      // (and keeping the passenger followed in view: the panel's button turns it back on)
      if (riderFollow && viewport.isDragging() && riderShown()) {
        riderFollow = false;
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
  const sim = createSimulation(network, timedClosures);
  const simRidership = closure ? moveRidership(ridership, closure.substitutes) : ridership;
  const requestedDispatch = new Set(linkState.dispatch);
  const curtailed = new Set([
    ...serviceChanges.filter((c) => c.stretch).map((c) => c.line),
    ...(closure?.applied ?? []).map((c) => c.line).filter(Boolean),
  ]);
  const fleets = linkState.fleets;
  let orders = linkState.orders ?? [];
  const dispatchable = pastYear ? new Set() : configureDispatch(sim.services, simRidership, requestedDispatch, curtailed, orders, fleets);
  orders = orders.filter((o) => dispatchable.has(o.code));
  const dwell = new Set(linkState.dwell.filter((code) => dispatchable.has(code)));
  for (const svc of sim.services) if (dwell.has(svc.line.code)) svc.boarding = new Map();
  const dispatch = new Set([...requestedDispatch].filter((code) => dispatchable.has(code)));
  const { timed } = sim; // the closures for part of the day
  for (const s of timed.skipped) console.warn(`Closure ${closureKey(s.closure)} ignored — ${s.reason}`);
  const closedNowAll = [...(closure?.applied ?? []), ...timed.applied]; // every closure in effect, all day or not
  const router = createRouter(network, sim.services); // passengers' route choice
  const planner = createPlanner(network, sim.services, { closed: timed }); // timetable journeys: route planner, travel times
  // Other ways that may cost less (sim/fares.js), for the route planner: fewer changes, and
  // without the distance-priced Marmaray and Metrobüs; made the first time they're asked for
  // (step-free ones for a step-free journey).
  const cheapPlanners = new Map();
  function cheaperPlans(from, to, t = clock.time, opts = {}) {
    const stepFree = Boolean(opts.stepFree);
    if (!cheapPlanners.has(stepFree)) {
      const flat = sim.services.filter((s) => !distanceFare(s.line));
      cheapPlanners.set(stepFree, [
        createPlanner(network, sim.services, { transferWeight: 1200, stepFree, closed: timed }),
        createPlanner(network, flat, { stepFree, closed: timed }),
        createPlanner(network, flat, { transferWeight: 1200, stepFree, closed: timed }),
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
    if (!planners.has(key)) planners.set(key, createPlanner(network, sim.services, { transferWeight: opts?.fewChanges ? 1200 : undefined, stepFree: Boolean(opts?.stepFree), closed: timed }));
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
  // Journeys played on the map (created with the clock, below): its layer over the vehicles.
  let player = null;
  let playClosedPanel = false; // on a phone the panel (a bottom sheet) makes room while it plays
  const playerLayer = { over: true, draw: (env) => player?.layer.draw(env) };
  // The live journey (ui/guide.js, made with the clock): you on the map, over the vehicles.
  let guide = null;
  let guideClosedPanel = false;
  const guideLayer = { over: true, draw: (env) => guide?.layer.draw(env) };
  city = createCity(svg, bounds, traffic, extras, () => ({
    time: clock.time, motion: reducedMotionOn ? 0 : motionMs, night: Math.max(0, lastNight),
    visible: geoMap() && !player?.playing() && !pastYear,
  }));
  trains.setLayers([
    city,
    // (none of them while a journey plays: only its people and their vehicles then)
    signalLayer(sim.services.filter((s) => s.dispatch), () => clock.time, (s) => !hiddenNow.has(s.line.code) && !player?.playing()),
    flowLayer({ network, services: sim.services, passengers, scale: passengers.ridership?.scale ?? 1, time: () => clock.time, visible: () => extras.flow && !player?.playing(), motion: () => motionMs }),
    shipLayer({ project: bounds.project, time: () => clock.time, visible: () => extras.ships && geoMap() && !player?.playing(), metresPerUnit: () => bounds.metresPerUnit, closed: (t) => Boolean(sea.at(t)?.kind.ships) }),
    walkerLayer({ network, passengers, time: () => clock.time, visible: () => extras.walkers && !player?.playing() }),
    gullLayer({ vehicles: () => trainList, visible: () => extras.ships && !player?.playing(), motion: () => motionMs }),
    riderLayer,
    playerLayer,
    guideLayer,
  ]);
  // Real boardings set how many trips start when (the clock's demand curve, overview).
  if (passengers.ridership) useDemandCurve((t) => passengers.ridership.rate(t) / BASE_SPAWN_RATE);
  // Estimates that route thousands of trips (a new line's riders, what closures cost,
  // suggested lines) run in a worker on copies of these networks (sim/estimates.js).
  const estimator = createEstimator({
    current: { data: closure?.data ?? scenario.data, tracks, ridership: simRidership, dispatch: [...dispatch], orders, fleets },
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
  const incidents = createIncidents(sim.services, { random: true });

  // ---- Schematic map: the same network drawn as a diagram (render/schematic.js) ----
  // Both geometries are kept; switching moves stations and tracks from one to the other
  // (animated), and trains follow (refreshGeometry).
  const geometry = {
    geo: { pos: new Map([...network.stations].map(([id, st]) => [id, { x: st.x, y: st.y }])), track: new Map(network.lines.map((l) => [l, l.track ?? null])) },
    schematic: null, // computed the first time it is shown
  };
  const segIds = (l) => (l.loop ? [...l.stationIds, l.stationIds[0]] : l.stationIds);
  // The diagram as laid out (schematic.js): each line's stretches along its paths.
  const schematicFrom = ({ pos, paths, sea }) => ({
    pos,
    sea,
    track: new Map(
      network.lines.map((l) => {
        const ids = segIds(l);
        return [l, ids.slice(1).map((b, i) => {
          const a = ids[i];
          const pts = paths.get(a < b ? `${a}|${b}` : `${b}|${a}`);
          return a < b ? pts : [...pts].reverse();
        })];
      }),
    ),
  });
  // Laid out from the geographic map, whatever the map shows now (mid-morph, or on the
  // travel-time map, the stations are elsewhere).
  const geoInput = () => schematicInput(network, geometry.geo.pos, new Map(network.lines.map((l) => [l, l.rawTrack ?? null])), coastline?.rings.map((r) => r.map(([lng, lat]) => bounds.project(lng, lat))),
    // (The Golden Horn is too narrow there for its name; see DIAGRAM_NAMES.)
    (places?.water ?? []).filter((p) => p.name !== 'Haliç').map((p) => {
      const [x, y] = bounds.project(...(DIAGRAM_NAMES[p.name] ?? [p.lng, p.lat]));
      return { name: p.name, x, y, angle: p.angle ?? 0 };
    }));
  function schematicGeometry() {
    geometry.schematic ??= schematicFrom(schematicLayout(geoInput()));
    return geometry.schematic;
  }
  // The layout takes a while (~1 s): it is worked out in a worker (schematic.worker.js),
  // a little after start-up, so the first switch to the diagram is instant and the map
  // never stops meanwhile.
  let schematicJob = null;
  function prepareSchematic() {
    schematicJob ??= schematicLayoutAsync(geoInput()).then((laid) => {
      geometry.schematic ??= schematicFrom(laid);
    });
    return schematicJob;
  }
  // A polyline resampled to k points evenly along its length (for the animation).
  function resample(pts, k) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const total = cum.at(-1) || 1;
    const out = [];
    let j = 1;
    for (let q = 0; q < k; q++) {
      const target = (q / (k - 1)) * total;
      while (j < pts.length - 1 && cum[j] < target) j++;
      const f = (target - cum[j - 1]) / (cum[j] - cum[j - 1] || 1);
      out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * f, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * f]);
    }
    return out;
  }
  const MORPH_MS = 650;
  const MORPH_POINTS = 24;
  let schematicOn = false;
  let schematicWait = false; // switched on before its layout was ready
  let morphId = 0;
  // What the map shows now: 'geo' | 'schematic' | 'time' (travel-time map, see below).
  let shape = 'geo';
  const hidesSea = (kind) => kind !== 'geo';
  function applyGeometry(g, kind) {
    for (const [id, p] of g.pos) Object.assign(network.stations.get(id), p);
    for (const l of network.lines) l.track = g.track.get(l) ?? undefined;
    map.setGeometry(hidesSea(kind));
    if (kind === 'schematic') map.setDiagramSea(g.sea);
    svg.classList.toggle('diagram', kind === 'schematic');
    refreshGeometry(sim.services);
  }
  // Where stations and tracks are right now (also halfway through a morph).
  const snapshot = () => ({
    pos: new Map([...network.stations].map(([id, st]) => [id, { x: st.x, y: st.y }])),
    track: new Map(network.lines.map((l) => [l, l.track ?? null])),
  });
  // Move stations, tracks and trains to geometry `to` (kind: 'geo' | 'schematic' | 'time').
  function morphTo(to, kind, { animate = true } = {}) {
    shape = kind;
    basemap.setPaused(hidesSea(kind)); // no terrain or satellite tiles under a diagram
    document.getElementById('scale-bar').hidden = kind !== 'geo';
    const from = snapshot();
    const id = ++morphId;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reduced) {
      svg.classList.remove('morphing');
      applyGeometry(to, kind);
      scheduleUrlUpdate();
      return;
    }
    // Each track segment of both geometries as the same number of points, to blend.
    const straight = (g, l, i) => {
      const ids = segIds(l);
      return [[g.pos.get(ids[i]).x, g.pos.get(ids[i]).y], [g.pos.get(ids[i + 1]).x, g.pos.get(ids[i + 1]).y]];
    };
    const pairs = network.lines.map((l) =>
      segIds(l)
        .slice(1)
        .map((_, i) => [resample(from.track.get(l)?.[i] ?? straight(from, l, i), MORPH_POINTS), resample(to.track.get(l)?.[i] ?? straight(to, l, i), MORPH_POINTS)]),
    );
    const t0 = performance.now();
    svg.classList.add('morphing');
    svg.classList.remove('diagram');
    const step = () => {
      if (id !== morphId) return;
      // performance.now(), not the frame's timestamp: that can be earlier than t0, which
      // would run the blend backwards and throw stations far off the map.
      const p = Math.min(1, Math.max(0, (performance.now() - t0) / MORPH_MS));
      const e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2; // ease in-out
      if (p >= 1) {
        svg.classList.remove('morphing');
        applyGeometry(to, kind);
        scheduleUrlUpdate();
        return;
      }
      const lerp = (a, b) => a + (b - a) * e;
      for (const [sid, a] of from.pos) {
        const b = to.pos.get(sid);
        Object.assign(network.stations.get(sid), { x: lerp(a.x, b.x), y: lerp(a.y, b.y) });
      }
      network.lines.forEach((l, li) => {
        l.track = pairs[li].map(([a, b]) => a.map((pa, q) => [lerp(pa[0], b[q][0]), lerp(pa[1], b[q][1])]));
      });
      map.setGeometry(hidesSea(kind));
      refreshGeometry(sim.services);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  // The map's own shape (geographic or schematic), what the travel-time map returns to.
  const baseGeometry = () => (schematicOn ? schematicGeometry() : geometry.geo);
  function setSchematic(on, { animate = true } = {}) {
    if (on === schematicOn) return;
    schematicOn = on;
    document.getElementById('schematic-toggle').setAttribute('aria-pressed', String(on));
    // What *Fit* shows on this map; what was fitted to the screen on the other is on this one too.
    const refit = stillFitted() ? fitted.again : null;
    homeBounds = on ? boundsOf([...railIds].map((id) => schematicGeometry().pos.get(id))) : geoHome;
    if (shape === 'time') return; // stays on the travel-time map; returns to this later
    morphTo(baseGeometry(), on ? 'schematic' : 'geo', { animate });
    refit?.(animate);
  }

  // ---- Travel-time map: the map bent so distance from a station is travel time ----
  // Every station keeps its direction from the start station but moves to a distance
  // proportional to the fastest journey there (planner.reach); tracks bend with it, each
  // point by the time interpolated between its two stations. Rings show 15, 30, 45, 60 and
  // 90 minutes. Shown from the travel-time view (panel), animated like the schematic map.
  const TIME_RINGS = [15, 30, 45, 60, 90];
  const UNREACHED_S = 125 * 60; // stations over 2 h away sit just outside the last ring
  let timeMapOn = false;
  let timeOrigin = null; // station the current travel-time map is drawn from
  function timeGeometry(originId, times) {
    const g = geometry.geo;
    const o = g.pos.get(originId);
    // Scale: the median station keeps its median real distance (so the map stays a similar size).
    const ds = [];
    const ts = [];
    for (const [id, p] of g.pos) {
      if (id === originId || !times.has(id)) continue;
      ds.push(Math.hypot(p.x - o.x, p.y - o.y));
      ts.push(times.get(id));
    }
    const median = (a) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)] ?? 1;
    const k = median(ds) / Math.max(60, median(ts)); // world units per second
    const timeOf = (id) => (id === originId ? 0 : (times.get(id) ?? UNREACHED_S));
    const warp = (px, py, sec) => {
      const dx = px - o.x;
      const dy = py - o.y;
      const d = Math.hypot(dx, dy);
      if (d < 1e-6) return [o.x, o.y];
      return [o.x + (dx / d) * k * sec, o.y + (dy / d) * k * sec];
    };
    const pos = new Map();
    for (const [id, p] of g.pos) {
      const [x, y] = warp(p.x, p.y, timeOf(id));
      pos.set(id, { x, y });
    }
    const track = new Map(
      network.lines.map((l) => {
        const ids = segIds(l);
        return [
          l,
          ids.slice(1).map((b, i) => {
            const a = ids[i];
            const pts = g.track.get(l)?.[i] ?? [[g.pos.get(a).x, g.pos.get(a).y], [g.pos.get(b).x, g.pos.get(b).y]];
            const ta = timeOf(a);
            const tb = timeOf(b);
            const cum = [0];
            for (let q = 1; q < pts.length; q++) cum.push(cum[q - 1] + Math.hypot(pts[q][0] - pts[q - 1][0], pts[q][1] - pts[q - 1][1]));
            const total = cum.at(-1) || 1;
            return pts.map(([px, py], q) => warp(px, py, ta + (tb - ta) * (cum[q] / total)));
          }),
        ];
      }),
    );
    return { pos, track, rings: TIME_RINGS.map((m) => ({ r: k * m * 60, label: tr('{n} min', { n: m }) })), center: o };
  }
  // Show or leave the travel-time map to match the panel (called a few times a second).
  function updateTimeMap({ force = false } = {}) {
    const v = panel?.view();
    const want = timeMapOn && v?.kind === 'reach' ? v.station.id : null;
    if (want === timeOrigin && !force) return;
    timeOrigin = want;
    if (want) {
      const g = timeGeometry(want, reachTimes(want));
      morphTo(g, 'time');
      map.showRings(g.center, g.rings);
    } else if (shape === 'time') {
      morphTo(baseGeometry(), schematicOn ? 'schematic' : 'geo');
      map.showRings(null);
    }
  }

  // In a what-if scenario, the same searches on today's network, for comparison.
  let whatIf = null;
  if (scenario.opened.length || pastYear) {
    const baseNetwork = buildNetwork(live.data);
    attachTracks(baseNetwork, baseTracks); // running times along the track, as in the main network
    const baseServices = buildServices(baseNetwork);
    const basePlanner = createPlanner(baseNetwork, baseServices);
    let baseFreePlanner = null; // (step-free journeys, made when first asked for)
    const basePlannerFor = (opts) => (opts?.stepFree ? (baseFreePlanner ??= createPlanner(baseNetwork, baseServices, { stepFree: true })) : basePlanner);
    const impacts = new Map(); // line code -> estimate (a promise) for the day type it was made for
    const has = (id) => baseNetwork.stations.has(id);
    let baseReach = null; // { id, minute, times }
    let basePointReach = null; // the same from a station's place, for one today's network hasn't got
    const baseTimes = (id) => {
      const minute = minuteNow();
      if (!baseReach || baseReach.id !== id || baseReach.minute !== minute) baseReach = { id, minute, times: has(id) ? basePlanner.reach(id, clock.time) : new Map() };
      return baseReach.times;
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
      // Today's travel times from a station (planner.reach), and its stations (sim/access.js); a
      // station today's network hasn't got: from its place, walking to today's stations.
      reachBase(id) {
        if (has(id)) return baseTimes(id);
        const minute = minuteNow();
        const st = network.stations.get(id);
        if (!st) return new Map();
        if (!basePointReach || basePointReach.id !== id || basePointReach.minute !== minute) basePointReach = { id, minute, times: basePlanner.reach({ lat: st.lat, lng: st.lng }, clock.time) };
        return basePointReach.times;
      },
      baseStations: baseNetwork.stations,
      // Today's journey ({ duration }) or null when it isn't possible today.
      plan: (from, to, t = clock.time, opts = {}) => ((isPoint(from) || has(from)) && (isPoint(to) || has(to)) ? basePlannerFor(opts).plan(from, to, t, opts) : null),
      // Map(stationId -> seconds saved; Infinity: not reachable within 2 h today).
      // In a past year: Map(stationId -> seconds faster today; Infinity: out of reach then).
      reachSaved(id) {
        const now = reachTimes(id);
        const base = baseTimes(id);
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
  const weekday = startDate ? dayOf(startDate) : (linkState.weekday ?? opening.wd);
  const start = weekday * DAY + (linkState.t ?? opening.tod);
  const clock = createClock({ start, speed: 1, playing: true });
  // Journeys played on the map (route planner, meeting point): people riding the real vehicles.
  player = createJourneyPlayer({
    stations: network.stations,
    clock,
    vehicles: () => trainList,
    legRoad: (leg, plan) => map.legRoad(leg, plan),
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
    onStop: () => {
      if (playClosedPanel) setPanelOpen(true);
      playClosedPanel = false;
      panel?.refresh();
    },
  });
  // Reminders on the simulation clock (ui/reminders.js), and the live journey that sets them.
  const reminders = createReminders({ clock, t: tr, wrap });
  guide = createGuide({
    stations: network.stations,
    clock,
    vehicles: () => trainList,
    legRoad: (leg, plan) => map.legRoad(leg, plan),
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
      trains.redraw();
      panel?.guidePlan(plan);
    },
    onStop: () => {
      if (guideClosedPanel) setPanelOpen(true);
      guideClosedPanel = false;
      panel?.guideEnded();
    },
    onTrip: (id) => {
      if (!trainList.some((x) => x.id === id)) return;
      selectTrain(id);
      setPanelOpen(true);
    },
    locate: () => locatePoint(),
    isLive: () => isRealTime(),
    goLive: () => goRealTime(),
    point: (lat, lng) => makePoint(lat, lng, 'My location'),
  });

  // Night hours without metro, shaded on the time slider (none after a night-metro night).
  const metroOpen = Number(SERVICE_HOURS.metro[0].slice(0, 2)) * 60 + Number(SERVICE_HOURS.metro[0].slice(3));
  // Month of the year: only the light (sunrise and sunset) depends on it.
  let month = startDate ? Number(startDate.slice(5, 7)) : (linkState.month ?? new Date().getMonth() + 1);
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
    if (extras.seasons) svg.dataset.season = seasonFor(m);
    controls.setMonth(m);
    sea.setMonth(m); // the month's chances of fog and gales
    seaChanged();
    sun = sunTimes(midMonthDay(m));
    lastNight = -1;
    lastSun = '';
    updateDaylight();
    scheduleUrlUpdate();
  }
  // Other dates for the days of the simulation (a Monday's, or null: none).
  function useCalendar(monday) {
    setCalendar(monday);
    controls.redrawDay();
    sea.restart();
    reach = null;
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
    if (sea.ensure(t)) passengers.weatherChanged();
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
    sampleHistory();
  }
  // ---- Event day: a match or concert adds its crowd before the start and after the end ----
  let eventOn = null; // { event, gen (events.js eventTrips) }
  function setEvent(id, percent = 100, stagger = false) {
    const preset = EVENTS.find((e) => e.id === id);
    const event = preset ? audience(preset, percent, stagger) : null;
    const gen =
      event &&
      eventTrips(event, {
        // Where people live: where trips start at 08:00 that day.
        homeOf: (dayStart) => passengers.sampleTrip(dayStart + 8 * 3600)?.origin ?? null,
        has: (sid) => network.stations.has(sid),
        scale: passengers.ridership?.scale ?? 1,
      });
    if (event && !gen) showToast(tr('That event’s stations aren’t on this network.'));
    eventOn = gen ? { event, gen } : null;
    passengers.setExtraTrips(eventOn ? (t0, t1) => eventOn.gen.trips(t0, t1) : null);
    if (eventOn) {
      const [x, y] = bounds.project(event.venue.lng, event.venue.lat);
      map.showEvent({ name: tr(event.name), x, y });
    } else map.showEvent(null);
    scheduleUrlUpdate();
    if (panel?.view().kind === 'overview') panel.show({ kind: 'overview' });
  }
  if (linkState.event) setEvent(linkState.event, linkState.attendance, linkState.stagger);

  // ---- Weather at sea: fog or a gale keeps the ferries (and cable cars) still ----
  // By the month's chances unless the link says otherwise (sim/seaWeather.js).
  const sea = createSeaWeather(sim.services, network.lines, {
    mode: linkState.sea ?? 'season',
    month,
    // (A real day whose forecast hasn't come, or won't: a calm one, rather than a storm made up.)
    forecast: (d) => (forecast?.covers(dateOf(d)) ? (forecast.risks(dateOf(d)) ?? []) : null),
  });
  forecastChanged = () => {
    sea.restart();
    sea.ensure(clock.time);
    passengers.weatherChanged();
    seaWas = undefined;
    updateWeatherLook();
    incidentsChanged({ redraw: false });
    panel?.forecastChanged();
  };
  let watchClosures = () => {}; // closures for part of the day starting and ending (set where they are drawn)
  let seaWas; // the spell on at the last look (undefined: no look yet): toasts when one starts and clears
  // The weather changed (mode, month): passengers, journeys and travel times follow.
  function seaChanged() {
    sea.ensure(clock.time);
    passengers.weatherChanged();
    seaWas = undefined;
    updateWeatherLook();
    incidentsChanged(); // journeys and travel times are worked out again
    if (panel?.view().kind === 'overview') panel.show({ kind: 'overview' });
  }
  function setSea(mode) {
    sea.setMode(mode);
    seaChanged();
    // (A kind every day that stops nothing here: say so.)
    if (mode !== 'off' && mode !== 'season' && !sea.on(Math.floor(clock.time / DAY)).some((x) => x.lines.length)) showToast(tr('No ferry line on this network is affected.'));
    scheduleUrlUpdate();
  }
  // Every few frames: the days around the clock, and a toast when a spell starts or clears.
  function watchSea() {
    if (sea.ensure(clock.time)) {
      passengers.weatherChanged();
      incidentsChanged({ redraw: false });
    }
    const now = sea.at(clock.time);
    if (seaWas !== undefined && now?.id !== seaWas?.id) {
      if (now) showToast(`⚠ ${tr(now.kind.name)} · ${tr(now.peak === undefined ? 'ferries canceled until {time}' : 'ferries likely canceled until {time}', { time: formatClock(now.t1).slice(0, 5) })}`);
      else showToast(`${tr(seaWas.kind.name)} · ${tr('the ferries run again')}`);
      incidentsChanged({ redraw: false });
    }
    seaWas = now;
  }

  warmUp(start);

  let trainList = sim.trainsAt(clock.time);
  let showBusVehicles = false; // İETT buses drawn with the bus routes layer (View menu)

  // Network totals every 5 simulated minutes, for the overview charts.
  const HISTORY_STEP = 60; // (a simulated minute: the overview's small charts fill within minutes at 1×)
  // (Not called `history`: that would hide window.history, which the shareable link uses.)
  const statsHistory = [];
  function sampleHistory() {
    if (warmSince !== null) return; // (the numbers still filling up aren't the day's)
    const t = clock.time;
    if (statsHistory.length && t - statsHistory.at(-1).t < HISTORY_STEP) return;
    const s = passengers.stats;
    statsHistory.push({ t, waiting: s.waiting, onBoard: s.onBoard, spawned: s.spawned, arrived: s.arrived, travel: s.travelTimeSum, trains: trainList.length });
    if (statsHistory.length > 1440) statsHistory.shift(); // keep one simulated day
  }
  sampleHistory();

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
    trains.setFocusLine(code);
  }
  function clearFocus() {
    focusedLine = null;
    showFocus(null);
  }

  // frame: glide the map to show the whole line beside the panel (not when restoring a
  // shared link, which brings its own view).
  function selectLine(code, { frame = true } = {}) {
    hideTooltip();
    clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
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
    const pts = line.stationIds.map((id) => baseGeometry().pos.get(id)).filter(Boolean);
    if (!pts.length) return;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const s of pts) {
      b.minX = Math.min(b.minX, s.x);
      b.maxX = Math.max(b.maxX, s.x);
      b.minY = Math.min(b.minY, s.y);
      b.maxY = Math.max(b.maxY, s.y);
    }
    for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
      const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
      b[lo] -= grow;
      b[hi] += grow;
    }
    fitted = { view: frameBox(b, animate), again: (glide) => frameLine(code, glide) };
  }
  // Show area b (world bounds) in the part of the map the panels and controls leave free.
  function frameBox(b, animate = true) {
    return viewport.frame(b, { animate, ...coveredEdges() });
  }

  // ---- Travel-time map from a station (recomputed each simulated minute) ----
  let reach = null; // { id, minute, times: Map(stationId -> seconds) }
  function reachTimes(id) {
    const minute = minuteNow();
    if (!reach || reach.id !== id || reach.minute !== minute) reach = { id, minute, times: planner.reach(id, clock.time) };
    return reach.times;
  }
  function reachNote(station) {
    if (panel?.view().kind !== 'reach' || !reach) return null;
    if (station.id === reach.id) return tr('Start');
    const s = reach.times.get(station.id);
    if (s === undefined) return tr('Over 2 hours away');
    let note = tr('{n} min from {name}', { n: Math.max(1, Math.round(s / 60)), name: network.stations.get(reach.id).name });
    if (whatIf) {
      const saved = whatIf.reachSaved(reach.id).get(station.id);
      if (pastYear) {
        if (saved >= 60 && saved !== Infinity) note += tr(' · {n} min faster today', { n: Math.round(saved / 60) });
      } else if (saved === Infinity) note += tr(' · not possible today');
      else if (saved >= 60) note += tr(' · {n} min faster than today', { n: Math.round(saved / 60) });
    }
    return note;
  }
  // ---- Workplaces and people within reach of the travel-time view's start (sim/access.js;
  // data/access.bin, fetched once the map is up) ----
  let accessCells = null;
  let accessBuf = null; // its bytes, for the access map in the worker
  let accessMemo = null; // { id, minute, value: { now, base } }
  function accessFrom(id) {
    if (!accessCells) return null;
    const minute = minuteNow();
    if (accessMemo?.id === id && accessMemo.minute === minute) return accessMemo.value;
    const now = accessCurve(accessCells, linkCells(accessCells, network.stations), reachTimes(id), { origin: id });
    let base = null;
    if (whatIf) {
      const st = network.stations.get(id);
      const opts = whatIf.baseStations.has(id) ? { origin: id } : { from: st }; // (a new station: walking from its place)
      base = accessCurve(accessCells, linkCells(accessCells, whatIf.baseStations), whatIf.reachBase(id), opts);
    }
    accessMemo = { id, minute, value: { now, base } };
    return accessMemo.value;
  }
  // A station's share on the access map, for its name on the map.
  function accessNote(station) {
    const a = accessMapCtl.of(station.id);
    if (!a) return null;
    const pc = (x) => tr('{p}%', { p: Math.round(x * 100) });
    let note = tr('{p} of the workplaces within {n} min', { p: pc(a.share), n: ACCESS_CUT });
    if (a.other !== null) note += ' · ' + tr('today {p}', { p: pc(a.other) });
    return note;
  }
  function updateReachMap() {
    const v = panel.view();
    if (v.kind !== 'reach') return;
    if (panel.reachMode() === 'saved') map.showReach(v.station.id, whatIf.reachSaved(v.station.id), { bands: SAVED_BANDS, band: savedBand });
    else map.showReach(v.station.id, reachTimes(v.station.id));
  }

  // ---- Meeting point: the place where the slowest of 2–4 people arrives first ----
  // A station, or one of the places people meet (data/meetspots.json: squares, landmarks,
  // shopping centres, parks, the seaside), walked to from the stations around it.
  const MEET_RESULTS = 6;
  const meetFair = (a, b) => a.worst - b.worst || a.total - b.total;
  // The places, as points ({ lat, lng, label, x, y…, spot: { id, kind }, links }), with the
  // stations within walking distance (made when first asked for: makePoint needs the map).
  let meetSpotList = null;
  function meetSpots() {
    meetSpotList ??= (meetSpotsData?.spots ?? []).map((s) => ({ ...makePoint(s.lat, s.lng, s.name), spot: { id: `spot:${s.id}`, kind: s.kind }, links: walkLinks(network.stations, s) })).filter((p) => p.links.length);
    return meetSpotList;
  }
  // A meeting place by the id the panel keeps: a station id as it is, a place's point.
  const meetPlace = (id) => (typeof id === 'string' && id.startsWith('spot:') ? meetSpots().find((p) => p.spot.id === id) ?? null : id);
  const SHORT_WALK = 6 * 60; // s from the station: "Little walking"
  // ids: where each person starts, a station id or a point (sim/points.js).
  // opts: { t (setting off, default now), fewChanges, side (EUROPE / ASIA, or null: either),
  //   kinds (Set of place kinds, or null: all), shortWalk (places near a station only) }.
  // -> { all (the best stations and places together), stations, places }: [{ id, times, worst,
  //    total, place? (a place's point), walk? ({ id, seconds }: from its nearest station) }].
  function meetCandidates(ids, { t = clock.time, fewChanges = false, side = null, kinds = null, shortWalk = false } = {}) {
    const plan = plannerFor({ fewChanges });
    const all = ids.map((id) => (!fewChanges && t === clock.time && !isPoint(id) && id === reach?.id ? reachTimes(id) : plan.reach(id, t)));
    const onSide = (p) => side === null || sideOf(p.lat, p.lng) === side;
    const out = [];
    for (const [sid, first] of all[0]) {
      const times = [first, ...all.slice(1).map((m) => m.get(sid))];
      if (times.some((x) => x === undefined)) continue;
      if (!onSide(network.stations.get(sid))) continue;
      out.push({ id: sid, times, worst: Math.max(...times), total: times.reduce((a, b) => a + b, 0) });
    }
    out.sort(meetFair);
    // Stations with the same name (Sirkeci on Marmaray, T1 and the pier) count once.
    const seen = new Set();
    const stations = out.filter((c) => {
      const name = network.stations.get(c.id).name;
      return !seen.has(name) && seen.add(name);
    }).slice(0, MEET_RESULTS);
    // A place: by train to a station near it and the walk from there, or on foot all the way.
    const places = [];
    for (const p of meetSpots()) {
      if (!onSide(p) || (kinds && !kinds.has(p.spot.kind)) || (shortWalk && p.links[0].seconds > SHORT_WALK)) continue;
      const times = all.map((m, i) => {
        let best = Infinity;
        for (const l of p.links) if (m.has(l.id)) best = Math.min(best, m.get(l.id) + l.seconds);
        const from = isPoint(ids[i]) ? ids[i] : network.stations.get(ids[i]);
        const metres = from && sameSide(from, p) ? pointMetres(from, p) : Infinity;
        if (metres <= WALK_FAR) best = Math.min(best, allTheWay(from, p, 'walk')?.seconds ?? walkSeconds(metres));
        return best;
      });
      if (times.some((x) => x === Infinity)) continue;
      places.push({ id: p.spot.id, place: p, walk: p.links[0], times, worst: Math.max(...times), total: times.reduce((a, b) => a + b, 0) });
    }
    places.sort(meetFair);
    const half = MEET_RESULTS / 2;
    return { all: [...stations.slice(0, half), ...places.slice(0, half)].sort(meetFair), stations, places: places.slice(0, MEET_RESULTS) };
  }
  // plans: everyone's journey there (the panel's, set off now or arriving by a time).
  function showMeetRoutes(ids, focus, plans = null) {
    const place = meetPlace(focus);
    plans ??= place ? ids.filter((id) => id !== place).map((id) => planner.plan(id, place, clock.time)) : [];
    plans = plans.filter(Boolean);
    map.showRoute(plans);
    map.showRouteEnds({ starts: ids.filter(isPoint), to: isPoint(place) ? place : null });
    map.setSelected(isPoint(place) ? null : focus);
    trains.redraw();
    scheduleUrlUpdate();
  }
  function openMeet(next = {}) {
    hideTooltip();
    map.showReach(null);
    reach = null;
    clearFocus();
    trains.setSelected(null);
    map.setSelected(null);
    panel.show({ kind: 'meet', ...next });
    setPanelOpen(true);
  }
  function clearOverlays() {
    sites?.focus(null);
    setTimeout(() => updateTimeMap(), 0); // leaving the travel-time view: back to the map's own shape
    map.showRoute(null);
    map.showRouteEnds(null);
    map.showReach(null);
    reach = null;
    trains.redraw();
  }
  function showReach(station) {
    setTimeout(() => updateTimeMap(), 0); // after the panel shows the new start station
    if (accessShown) accessMapCtl.show(null); // (one or the other: both colour the stations)
    hideTooltip();
    clearFocus();
    trains.setSelected(null);
    map.setSelected(null);
    map.showRoute(null);
    panel.show({ kind: 'reach', station });
    updateReachMap();
    trains.redraw();
    setPanelOpen(true);
    scheduleUrlUpdate();
  }

  // A point off the network as a route's start or end (sim/points.js): where it is on the
  // real map, and its nearest station and how far from it, to place it on other shapes.
  // named: a place found by name (its label is its name, kept in links: points.js formatPoint).
  function makePoint(lat, lng, label = 'Point on the map', { named = false } = {}) {
    const [x, y] = bounds.project(lng, lat);
    let near = null;
    let best = Infinity;
    for (const s of network.stations.values()) {
      const m = pointMetres({ lat, lng }, s);
      if (m < best) [best, near] = [m, s.id];
    }
    const g = near && geometry.geo.pos.get(near);
    return { lat, lng, label, named, x, y, near: g ? near : null, dx: g ? x - g.x : 0, dy: g ? y - g.y : 0 };
  }
  // A place found by name, or one of one's own without a name, as a point.
  const placePoint = (p) => (p.name ? makePoint(p.lat, p.lng, p.name, { named: true }) : makePoint(p.lat, p.lng));
  // One of one's own places (data/saved.js) as an end of a journey (null: a station this network
  // hasn't got), and an end as a place to save.
  const savedEnd = (x) => (typeof x === 'string' ? (network.stations.has(x) ? x : null) : x && placePoint({ ...x, name: x.label }));
  const placeToSave = (end) => (isPoint(end) ? { lat: end.lat, lng: end.lng, label: end.named ? end.label : null } : end);
  // Park and ride: by car to a car park near a station, then by train.
  const parkRide = pastYear ? null : createParkRide({
    stations: network.stations,
    parks: () => parks,
    drive: (a, b, t) => carTrip(traffic, a, b, t),
    plan: (from, to, t, opts) => plannerFor(opts).plan(from, to, t, opts),
    reach: (from, t) => planner.reach(from, t),
    point: (park) => makePoint(park.lat, park.lng, park.name),
    // (known only for right now: with the clock at another time, who knows)
    full: (park) => {
      const now = isRealTime() ? parkSpaces.of(park.id) : null;
      return Boolean(now) && (now.free === 0 || !now.open);
    },
  });
  // The point at a place on screen, or null (and a word why) on the water.
  function pointAt(clientX, clientY) {
    const w = viewport.toWorld(clientX, clientY);
    const [lng, lat] = bounds.unproject(w.x, w.y);
    if (onWater(coastline?.rings, lat, lng)) {
      showToast(tr('That’s on the water: pick a place on land.'));
      return null;
    }
    return makePoint(lat, lng);
  }
  // The route planner is open (and the map shows where points are): a click on the map puts
  // the place there at an end (panel.routeEndFor), not while a journey is played or followed.
  const routePicking = () => panel?.view().kind === 'route' && pointsHere() && !guide?.active() && !player?.playing();
  // The meeting point is open with someone's start still to choose: a click on the map is
  // where they are.
  const meetPicking = () => panel?.view().kind === 'meet' && panel.meetOpen() && pointsHere();
  // A click (event) on the map while picking: its point fills the open end (or person).
  function fillRouteAt(e) {
    if (!e) return false;
    if (meetPicking()) {
      const point = pointAt(e.clientX, e.clientY);
      if (point) panel.fillMeet(point);
      return true;
    }
    if (!routePicking()) return false;
    const point = pointAt(e.clientX, e.clientY);
    if (point) panel.setRouteEnd(panel.routeEndFor(pressedEnd), point);
    return true;
  }
  // Where the person is, as a point (null if the browser can't or may not tell).
  function locatePoint() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        showToast(tr('This browser can’t tell where you are.'));
        resolve(null);
        return;
      }
      showToast(tr('Finding where you are…'));
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(makePoint(pos.coords.latitude, pos.coords.longitude, 'My location')),
        (err) => {
          showToast(err.code === 1 ? tr('Location access was refused.') : tr('Couldn’t find where you are.'));
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
      );
    });
  }

  function openRoute(ends = {}) {
    hideTooltip();
    map.showReach(null);
    reach = null;
    clearFocus();
    trains.setSelected(null);
    map.setSelected(null);
    panel.show({ kind: 'route', ...ends });
    setPanelOpen(true);
  }

  // reveal: bring it into view (not when restoring a shared link, which has its own view).
  // end: the route end whose box had the cursor (a station clicked on the map: pressedEnd).
  function selectStation(station, { reveal = true, end = null } = {}) {
    hideTooltip();
    // While planning a route, clicking a station puts it at an end instead (panel.routeEndFor).
    if (panel.view().kind === 'route') {
      panel.fillRoute(station.id, end);
      return;
    }
    if (panel.view().kind === 'meet') {
      panel.fillMeet(station.id);
      return;
    }
    // In the travel-time view, clicking a station starts from there.
    if (panel.view().kind === 'reach') {
      showReach(station);
      return;
    }
    clearFocus();
    trains.setSelected(null);
    map.setSelected(station.id);
    clearOverlays();
    panel.show({ kind: 'station', station });
    setPanelOpen(true);
    if (reveal) revealPoint(station.x, station.y);
    scheduleUrlUpdate();
  }

  function selectTrain(tripId) {
    hideTooltip();
    clearOverlays();
    clearFocus();
    map.setSelected(null);
    trains.setSelected(tripId);
    panel.show({ kind: 'train', tripId });
    setPanelOpen(true);
  }

  // ---- An İETT bus line (ui/busPanel.js): its panel, its way both ways on the map as a route
  // (map.showRoute: along its streets, the rail stations it passes picked out) and its buses at
  // full strength over the faded map, drawn even with the bus layer off (vehicles()). busId: one
  // of its buses, clicked on the map (busFleet.js ids). frame: the map shows the whole line.
  let busShown = null; // the line whose way is on the map
  let shownBuses = []; // the buses drawn last (vehicles(); following one: vehicleById)
  const busPlans = new Map(); // code -> [{ legs: [a bus leg] }] each way, kept for map.legRoad's cache
  function busPlansOf(code) {
    if (!busPlans.has(code)) {
      busPlans.set(
        code,
        busLinks(network, code).map((link) => ({
          busLine: code,
          legs: [{ kind: 'bus', link, code, from: link.stops[0][0], to: link.stops.at(-1)[0], stops: link.stops.map(([id]) => id) }],
        })),
      );
    }
    return busPlans.get(code);
  }
  function selectBus(code, busId = null, { frame = true } = {}) {
    const plans = busPlansOf(code);
    if (!plans.length) return;
    hideTooltip();
    if (busShown !== code) clearOverlays();
    clearFocus();
    map.setSelected(null);
    trains.setSelected(busId);
    panel.show({ kind: 'bus', code, busId });
    busShown = code;
    trains.setFocusLine(`bus:${code}`);
    map.showRoute(plans, { ends: false });
    setPanelOpen(true);
    if (frame) {
      const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const p of plans) {
        for (const id of p.legs[0].stops) {
          const st = network.stations.get(id);
          b.minX = Math.min(b.minX, st.x);
          b.maxX = Math.max(b.maxX, st.x);
          b.minY = Math.min(b.minY, st.y);
          b.maxY = Math.max(b.maxY, st.y);
        }
      }
      for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
        const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
        b[lo] -= grow;
        b[hi] += grow;
      }
      frameBox(b);
    }
    scheduleUrlUpdate();
  }
  // Leaving the bus panel (sidePanel.js show): its way and the focus on its buses go.
  function leaveBus() {
    if (!busShown) return;
    busShown = null;
    trains.setFocusLine(focusedLine);
    if (map.routeIsBus?.()) map.showRoute(null);
  }

  function showOverview() {
    clearFocus();
    clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
    panel.show({ kind: 'overview' });
    scheduleUrlUpdate();
  }

  // ---- Draw a line (ui/draw.js): stops clicked on the map, run as what-if lines ----
  const stationNames = new Set([...network.stations.values()].filter((st) => !st.id.startsWith('new-')).map((st) => st.name));
  const drawMode = createDrawMode({ svg, map, viewport, network, bounds, onChange: () => panel?.refresh() });
  const drawCtx = {
    mode: drawMode,
    colors: DRAWN_COLORS,
    max: MAX_DRAWN,
    names: (lines) => nameLines(lines, places?.districts, stationNames),
    lineName: drawnName,
    isDrawn: (code) => drawnRun.some((p) => p.code === code),
    // A line that runs: { km, cost (million $) }.
    built(code) {
      const line = drawnRun.find((p) => p.code === code);
      if (!line) return null;
      const km = drawnLength(line.stations);
      return { km, cost: drawnCost(line.kind, km) };
    },
    cost: drawnCost,
    // Suggested lines (sim/suggest.js), worked out when asked.
    suggest: (() => {
      let state = { status: 'idle', progress: 0, list: [] };
      return {
        state: () => state,
        async start() {
          if (state.status === 'running') return;
          state = { status: 'running', progress: 0, list: [] };
          panel?.refresh();
          let shownAt = 0;
          const dayStart = Math.floor(clock.time / DAY) * DAY;
          const list = await estimate('suggest', { dayStart, time: clock.time }, (p) => {
            state.progress = p;
            if (p - shownAt >= 0.05) {
              shownAt = p;
              panel?.refresh();
            }
          });
          state = { status: 'done', progress: 1, list: list ?? [] };
          panel?.refresh();
        },
        run(i) {
          const x = state.list[i];
          if (x && drawMode.addLine({ kind: 'metro', stops: x.stops })) drawCtx.run();
        },
        edit(i) {
          const x = state.list[i];
          if (x) drawMode.addLine({ kind: 'metro', stops: x.stops });
        },
      };
    })(),
    // Rebuild the page with the lines of two stops or more (kept in the link), showing the panel
    // of the one worked on.
    run() {
      const { lines, cur } = drawMode.state();
      const ready = lines.filter((l) => l.stops.length > 1);
      if (!ready.length) return;
      setScenario([...openedCodes], ready, drawnCode(Math.max(0, ready.indexOf(lines[cur]))));
    },
    edit: (code) => startDraw(drawn, drawnIndex(code)),
    remove: (code) => setScenario([...openedCodes], drawn.filter((_, n) => n !== drawnIndex(code))),
  };
  // initial: lines to go on with (data/drawn.js), working on the nth.
  function startDraw(initial = null, n = 0) {
    if (pastYear) {
      showToast(tr('Drawing works on today’s network: leave the past year first.'));
      return;
    }
    if (schematicOn) toggleSchematic();
    setFollow(null);
    hideTooltip();
    clearFocus();
    clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
    drawMode.start(initial, n);
    document.getElementById('draw-toggle').setAttribute('aria-pressed', 'true');
    panel.show({ kind: 'draw' });
    setPanelOpen(true);
  }

  // ---- Critical stretches: the closures that would cost most (sim/critical.js) ----
  // Found in the estimates worker for the simulated day of the week (once per kind of day),
  // from the overview; drawn on the map over the faded lines, coloured by the hours a closure
  // would cost a day, with a legend that takes them away again.
  const CRIT_LIMITS = [5000, 15000, 40000, 80000]; // hours a day between the ramp's five steps
  const critLegend = document.getElementById('critical-legend');
  const critRuns = new Map(); // kind of day -> { status, progress, result, onChange }
  let critShown = null; // { result, focus } drawn on the map
  const dayKind = () => dayKey(Math.floor(clock.time / DAY));
  const critKey = (s) => `${s.code}|${s.k}`;
  // The track of a stretch on the geographic map (straight between its stations without one).
  function critPoints(s) {
    const line = network.lines.find((l) => l.code === s.code);
    const track = line && geometry.geo.track.get(line)?.[s.k];
    if (track) return track;
    return [s.a, s.b].map((id) => geometry.geo.pos.get(id)).filter(Boolean).map((p) => [p.x, p.y]);
  }
  const critical = {
    limits: CRIT_LIMITS,
    // The search for the day on the clock: { status: 'idle' | 'running' | 'done' | 'failed',
    // progress (0–1), result }.
    state: () => critRuns.get(dayKind()) ?? { status: 'idle', progress: 0, result: null },
    // Start it (if it hasn't been for this kind of day); onChange(state) on progress and at the end.
    run(onChange) {
      const key = dayKind();
      let run = critRuns.get(key);
      if (!run) {
        run = { status: 'running', progress: 0, result: null, onChange: null };
        critRuns.set(key, run);
        const dayStart = Math.floor(clock.time / DAY) * DAY;
        estimate('critical', { dayStart }, (p) => {
          run.progress = p;
          run.onChange?.(run);
        }).then((r) => {
          run.status = r ? 'done' : 'failed';
          run.result = r;
          if (r) critical.show(r);
          run.onChange?.(run);
        });
      }
      run.onChange = onChange ?? run.onChange;
      return run;
    },
    shown: () => critShown,
    // Draw a result on the map (null: take it away); focus: a stretch to ring.
    show(result, focus = null) {
      critShown = result ? { result, focus } : null;
      if (result && crossings.shown) {
        // (one or the other: both fade the map)
        crossings.show(null);
        panel?.crossMapOff();
      }
      if (result && accessShown) accessMapCtl.show(null);
      map.showCritical(
        result ? result.stretches.map((s) => ({ key: critKey(s), pts: critPoints(s), level: CRIT_LIMITS.filter((x) => s.hours >= x).length })).filter((it) => it.pts.length > 1) : null,
        focus,
      );
      critLegend.hidden = !result;
    },
    // Show one stretch of the result: drawn ringed, framed beside the panel.
    focus(result, s) {
      critical.show(result, critKey(s));
      const pts = critPoints(s);
      const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const [x, y] of pts) {
        b.minX = Math.min(b.minX, x);
        b.maxX = Math.max(b.maxX, x);
        b.minY = Math.min(b.minY, y);
        b.maxY = Math.max(b.maxY, y);
      }
      for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
        const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
        b[lo] -= grow;
        b[hi] += grow;
      }
      frameBox(b);
    },
    // Close it for a what-if (the page is rebuilt with it, and the full estimate of what it costs).
    close: (s) => setClosures([...closedNowAll, { line: s.code.replace(/P\d+$/, ''), a: s.a, b: s.b }]),
  };
  {
    const ticks = critLegend.querySelector('.crit-ticks');
    ticks.replaceChildren(...CRIT_LIMITS.map((x, i) => Object.assign(document.createElement('span'), { textContent: String(x / 1000), style: `left: ${(i + 1) * 20}%` })));
    critLegend.querySelector('.crit-off').addEventListener('click', () => {
      critical.show(null);
      if (panel.view().kind === 'overview') panel.show({ kind: 'overview' });
    });
  }

  // Bosphorus crossings on the map (the overview's section, sim/crossings.js): arrows between
  // the districts trips go between, the widest FLOW_SCALE … as wide as the most.
  const flowLegend = document.getElementById('flow-legend');
  const crossings = {
    shown: false,
    // items: [{ from, to (areas: { name, lat, lng }), n (people), dir, title }]; perHour: n is an hour.
    show(items, perHour = true) {
      crossings.shown = Boolean(items);
      if (items && critShown) critical.show(null);
      if (items && accessShown) accessMapCtl.show(null);
      const most = Math.max(1, ...(items ?? []).map((f) => f.n));
      map.showFlows(
        items?.map((f) => ({ a: bounds.project(f.from.lng, f.from.lat), b: bounds.project(f.to.lng, f.to.lat), share: f.n / most, dir: f.dir, title: f.title })) ?? null,
      );
      flowLegend.hidden = !items;
      if (items) {
        const n = formatCount(Math.round(most / 100) * 100);
        flowLegend.querySelector('.flow-scale').textContent = tr(perHour ? 'Widest: {n} an hour' : 'Widest: {n} people', { n });
      }
    },
  };
  flowLegend.querySelector('.crit-off').addEventListener('click', () => {
    crossings.show(null);
    panel.crossMapOff();
  });

  // ---- The access map (the overview's section, sim/accessMap.js): every station coloured by the
  // share of the workplaces within ACCESS_CUT minutes of it, leaving at the time it was made for,
  // and the average over everyone, worked out in the estimates worker; in a what-if or a past
  // year also on today's network, and the map can show what the change adds ----
  const ACCESS_LIMITS = [0.1, 0.2, 0.3, 0.4, 0.5]; // share of the workplaces between the bands
  const GAIN_LIMITS = [0.01, 0.02, 0.05, 0.1]; // what a what-if adds, in shares
  const accessLegend = document.getElementById('access-legend');
  let accessRun = { status: 'idle', progress: 0, result: null, onChange: null };
  let accessShown = null; // 'share' | 'gain' | null
  const bandOf = (limits, v) => limits.filter((x) => v >= x).length;
  // A station's share on today's network (a new one: from a walk to today's stations).
  const accessBase = (r, id) => r.base.stations[id] ?? r.base.points?.[id];
  const accessMapCtl = {
    cut: ACCESS_CUT,
    shareLimits: ACCESS_LIMITS,
    gainLimits: GAIN_LIMITS,
    ready: () => Boolean(accessBuf),
    // { status: 'idle' | 'running' | 'done' | 'failed', progress (0–1), result: { now, base } }.
    state: () => accessRun,
    // Work it out for the time on the clock (again if asked after an earlier one); onChange(state)
    // on progress and at the end.
    run(onChange, again = false) {
      if (accessRun.status !== 'running' && (accessRun.status === 'idle' || again)) {
        const run = { status: 'running', progress: 0, result: null, onChange: null };
        accessRun = run;
        estimate('access', { t: clock.time, cells: accessBuf }, (p) => {
          run.progress = p;
          run.onChange?.(run);
        }).then((r) => {
          run.status = r ? 'done' : 'failed';
          run.result = r;
          if (r && accessRun === run) accessMapCtl.show(accessShown ?? 'share');
          run.onChange?.(run);
        });
      }
      accessRun.onChange = onChange ?? accessRun.onChange;
      return accessRun;
    },
    shown: () => accessShown,
    // 'share': stations by the share within reach; 'gain': by what a what-if adds (a past year:
    // what today's network adds); null takes it away.
    show(mode) {
      const r = accessRun.result;
      accessShown = r && mode && (mode === 'share' || r.base) ? mode : null;
      if (accessShown) {
        if (critShown) critical.show(null);
        if (crossings.shown) {
          crossings.show(null);
          panel?.crossMapOff();
        }
      }
      let bands = null;
      if (accessShown === 'share') bands = new Map(Object.entries(r.now.stations).map(([id, v]) => [id, bandOf(ACCESS_LIMITS, v)]));
      else if (accessShown === 'gain') {
        // (a station new in the what-if: against what someone living there reaches today)
        const gain = (id) => (pastYear ? accessBase(r, id) - r.now.stations[id] : r.now.stations[id] - accessBase(r, id));
        bands = new Map(Object.keys(r.now.stations).filter((id) => accessBase(r, id) !== undefined).map((id) => [id, bandOf(GAIN_LIMITS, gain(id))]));
      }
      map.showAccess(bands, accessShown === 'gain' ? 'gain' : 'acc');
      accessLegend.hidden = !accessShown;
      if (accessShown) {
        const gain = accessShown === 'gain';
        accessLegend.querySelector('.acc-title').textContent = gain
          ? tr(pastYear ? 'Added by today’s network, within {n} min (points)' : 'Added by {names}, within {n} min (points)', { n: ACCESS_CUT, names: whatIf.names })
          : tr('Workplaces within {n} min (%)', { n: ACCESS_CUT });
        const limits = gain ? GAIN_LIMITS : ACCESS_LIMITS;
        const cls = gain ? 'gain' : 'acc';
        accessLegend.querySelector('.acc-ramp').replaceChildren(...[0, ...limits].map((_, i) => Object.assign(document.createElement('i'), { className: `${cls}-${i}` })));
        const n = limits.length + 1;
        accessLegend.querySelector('.crit-ticks').replaceChildren(
          ...limits.map((x, i) => Object.assign(document.createElement('span'), { textContent: String(Math.round(x * 100)), style: `left: ${((i + 1) / n) * 100}%` })),
        );
      }
      trains.redraw();
    },
    // The share within reach of a station, for its name on the map: { share, gain? } or null.
    of(id) {
      const r = accessRun.result;
      if (!accessShown || !r || !(id in r.now.stations)) return null;
      return { share: r.now.stations[id], other: r.base ? (accessBase(r, id) ?? null) : null };
    },
  };
  accessLegend.querySelector('.crit-off').addEventListener('click', () => {
    accessMapCtl.show(null);
    if (panel.view().kind === 'overview') panel.show({ kind: 'overview' });
  });

  // The bus stops of each link by name (data/busstops.json), fetched the first time a bus panel
  // asks: link -> { names (per stop of its path), secs (seconds from its first station), rail:
  // Map(station id -> its stop) } or null (not loaded yet, or none).
  let busStops = null; // "code/dir" -> that
  let busStopsAsked = false;
  function busStopsOf(link) {
    if (!busStopsAsked && buses?.links) {
      busStopsAsked = true;
      loadBusStops().then((data) => {
        if (!data?.links) return;
        busStops = new Map();
        buses.links.forEach((l, k) => {
          const d = data.links[k];
          if (!d || d.code !== l.code || d.dir !== l.dir || d.stops.length !== l.path?.length) return; // (built apart from buses.json)
          let s = 0;
          busStops.set(`${l.code}/${l.dir}`, {
            names: d.stops.map((n) => data.names[n]),
            secs: Int32Array.from(l.path, (p) => (s += p[2])),
            rail: new Map(l.stops.map(([id], i) => [id, d.rail[i]])),
          });
        });
        if (panel.view().kind === 'bus') panel.refresh();
      });
    }
    return busStops?.get(`${link.code}/${link.dir}`) ?? null;
  }

  panel = createSidePanel(
    panelEl,
    {
      draw: drawCtx,
      network,
      services: sim.services,
      passengers,
      now: () => clock.time,
      trains: () => trainList,
      preview: trains.preview,
      dispatchable, dispatch, orders, fleets, dwell,
      toggleDwell(code) {
        if (dwell.has(code)) dwell.delete(code);
        else dwell.add(code);
        writeLink();
        location.reload();
      },
      cabConditions() {
        const hour = (clock.time / 3600 % 24 + 24) % 24;
        const [rain, fog] = look.shown.split('|');
        return { night: hour < sun.sunrise || hour >= sun.sunset,
          weather: fog === 'true' ? 'fog' : rain === 'true' ? 'rain' : 'clear' };
      },
      setFleet(code, fleet) {
        if (fleet) fleets[code] = fleet;
        else delete fleets[code];
        writeLink();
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
        writeLink();
        location.reload();
      },
      toggleDispatch(code) {
        if (dispatch.has(code)) dispatch.delete(code);
        else dispatch.add(code);
        writeLink();
        location.reload();
      },
      // İETT buses (ui/busPanel.js): one line's on the way now (ids as on the map), the lines'
      // names, and the panel left (its way and buses off the map).
      busesOf: (code) => busesAt(network, clock.time, null, null, (l) => l.code === code),
      busNames: () => buses?.names ?? {},
      busStopsOf,
      leaveBus: () => leaveBus(),
      history: () => statsHistory,
      // Setting off at t (simulation time; now when left out).
      plan: (from, to, t = clock.time, opts = {}) => plannerFor(opts).plan(from, to, t, { ...opts, crowd: opts.calm ? calmPenalty : null }),
      // A place found by name (search boxes): a point with its name.
      place: placePoint,
      saved,
      savedEnd,
      placeToSave,
      facilities: () => facilities,
      siteOf: (id) => sites?.sites[id],
      zoomToSite,
      // Car parks near a station, how full they are now, and a journey by car to one and on by
      // train (from, to, t, opts: the planner's).
      parks: () => parks,
      parkSpaces,
      parkRide,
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
      reach: (id) => reachTimes(id),
      // Workplaces and people within reach of a station leaving now, and on today's network in a
      // what-if or a past year: { now, base } curves (sim/access.js), or null before they load.
      access: (id) => accessFrom(id),
      accessMap: accessMapCtl,
      // Travel-time map on/off (the map bent by journey times from the start station).
      timeMap: {
        on: () => timeMapOn,
        set(on) {
          timeMapOn = on;
          updateTimeMap();
        },
      },
      meet: meetCandidates,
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
        active: () => eventOn,
        set(id, percent, stagger) {
          setEvent(id, percent, stagger);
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
        mode: () => sea.mode,
        set: (mode) => setSea(mode),
        today: () => sea.on(Math.floor(clock.time / DAY)),
        now: () => sea.at(clock.time),
        // By the forecast: the hours boats may be cancelled today (null: not a day it covers), when
        // it was asked, and whether it could be.
        risks: (t = clock.time) => sea.risks(Math.floor(t / DAY)),
        forecastAt: () => forecast?.at() ?? null,
        forecastState: () => forecast?.state() ?? 'none',
        next: () => sea.next(clock.time),
        chance: () => sea.chance(),
        month: () => month,
        sailings: () => sea.sailings(Math.floor(clock.time / DAY)),
        goTo: (t) => jumpTo(t, true),
      },
      critical,
      // Following a passenger: start (pick someone), the one followed, their vehicle now,
      // whether the map keeps them in view.
      rider: {
        start: () => startRider(),
        get: () => passengers.tracked(),
        vehicle: (tripId) => trainList.find((x) => x.id === tripId) ?? null,
        fill: (v) => passengers.loadOf(v.id) / passengers.capacityOf(v.service),
        following: () => riderFollow,
        setFollowing(on) {
          riderFollow = on;
          if (on) updateRider();
        },
        stop: () => passengers.untrack(),
      },
      crossings,
      showLoad: (spec) => map.showLoad(spec),
      showRouteEnds: (ends) => map.showRouteEnds(ends),
      locate: locatePoint,
      closures: {
        can: () => !pastYear,
        close: (c) => setClosures([...closedNowAll, c]),
        active: () => closed,
        // A fault announced now, closed here too: at the real time and day.
        tryNow: (c) => setClosures([...closedNowAll.filter((x) => closureKey({ ...x, hours: null }) !== closureKey({ ...c, hours: null })), c], { now: true }),
        isShut: (id, t) => timed.isShut(id, t),
        // Those for part of the day: { name, hours, on (shut now), station, line, lines (a station's) }.
        timed: () => timed.applied.map((c) => ({ ...c, name: closureName(c), on: insideWindow(c.window, clock.time), lines: c.station ? network.stations.get(c.station).lines : [] })),
      },
      following: () => following,
      incidents,
      serviceChanges, // today's (data/closures.js): { line, codes, text, reported }
      live: officialNow, // Metro İstanbul's lines right now (data/live.js), or null
      // Train panel: break this vehicle down for `seconds`, or clear an incident now.
      breakDown(tripId, seconds) {
        const tr = trainList.find((x) => x.id === tripId);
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
      onRoute: openRoute,
      onReach: showReach,
      onBoard: (station) => board.open(station),
      onFollow: (id) => setFollow(id),
      onReachMode: () => updateReachMap(),
      onMeet: openMeet,
      onMeetChange: showMeetRoutes,
      onRouteChange: (from, to, plan) => {
        map.showRoute(plan);
        map.showRouteEnds({ from, to });
        trains.redraw();
        scheduleUrlUpdate();
      },
      onSelectLine: selectLine,
      onSelectBus: selectBus,
      onSelectStation: selectStation,
      onSelectTrain: (id) => {
        selectTrain(id);
        const t = trainList.find((x) => x.id === id);
        if (t) centerOn(t.x, t.y);
      },
      onOverview: showOverview,
      onDrawEnd: () => {
        drawMode.stop();
        document.getElementById('draw-toggle').setAttribute('aria-pressed', 'false');
      },
      onClose: () => {
        showOverview();
        setPanelOpen(false);
      },
    },
  );
  // Phones: the panel is a bottom sheet to drag (ui/sheet.js); the follow banner and what the
  // map keeps clear of follow its height.
  sheet = createSheet(panelEl, {
    onClose: () => {
      showOverview();
      setPanelOpen(false);
    },
    onChange: () => onPanelLayout?.(),
  });
  showOverview();
  setPanelOpen(wrap.clientWidth > NARROW && wrap.clientHeight > LOW); // closed by default on phones, held either way
  if (!userMoved) initialView?.(); // again, now that the time controls take their room

  panelToggle.addEventListener('click', () => {
    showOverview();
    setPanelOpen(true);
  });

  // Trains are small and moving: pick the nearest one near the click. Runs in the
  // capture phase so a train standing at a station wins over the station.
  svg.addEventListener(
    'click',
    (e) => {
      if (viewport.didMove() || drawMode?.active() || e.target.closest('.site-gate')) return;
      // In the travel-time view vehicles are faded and clicks pick stations; in the route
      // planner with an end to choose, a click picks the point.
      if (svg.classList.contains('reach-mode') || routePicking() || meetPicking()) return;
      const p = viewport.toWorld(e.clientX, e.clientY);
      const hit = trains.hitTest(p.x, p.y, TRAIN_HIT_PX * viewport.unitsPerPixel());
      if (hit) {
        e.stopPropagation();
        if (hit.bus) selectBus(hit.link.code, hit.id, { frame: false });
        else selectTrain(hit.id);
      }
    },
    true,
  );

  // Clicking empty map goes back to the overview (but not at the end of a drag); in the
  // route planner it puts the point clicked at an end (routePicking).
  svg.addEventListener('click', (e) => {
    if (viewport.didMove() || fillRouteAt(e)) return;
    if (panel.view().kind !== 'overview') showOverview();
  });

  // ---- A route from or to any point ----
  // Right-click (or press and hold on a touch screen) opens a menu there: a route from or to
  // the point, or the station under it. Points only on the real map: on the schematic one a
  // place between stations is nowhere in particular.
  const mapMenu = document.getElementById('map-menu');
  const menuBox = mapMenu.querySelector('.map-menu-box');
  let menuEnd = null; // the station id or point the open menu is for
  const pointsHere = () => !svg.classList.contains('schematic') && !svg.classList.contains('morphing') && !drawMode?.active();
  function openMapMenu(clientX, clientY, target) {
    const station = target?.closest?.('.station')?.dataset.id;
    if (drawMode?.active() || (!station && !pointsHere())) return false;
    return showMapMenu(clientX, clientY, station ?? pointAt(clientX, clientY));
  }
  // The menu for a place found by name (search), where it is on the map now.
  function openMenuAt(point) {
    const box = wrap.getBoundingClientRect(); // (what viewport.toScreen counts from: not the <svg>, Safari)
    const s = viewport.toScreen(point.x, point.y);
    showMapMenu(box.left + s.x, box.top + s.y, point);
  }
  function showMapMenu(clientX, clientY, end) {
    menuEnd = end;
    if (!menuEnd) return false;
    hideTooltip();
    mapMenu.style.left = `${clientX}px`;
    mapMenu.style.top = `${clientY}px`;
    mapMenu.classList.remove('flip-x', 'flip-y');
    mapMenu.hidden = false;
    const r = menuBox.getBoundingClientRect();
    mapMenu.classList.toggle('flip-x', r.right > window.innerWidth - 8);
    mapMenu.classList.toggle('flip-y', r.bottom > window.innerHeight - 8);
    menuBox.querySelector('button').focus({ preventScroll: true });
    return true;
  }
  function closeMapMenu() {
    if (mapMenu.hidden) return;
    mapMenu.hidden = true;
    menuEnd = null;
  }
  menuBox.addEventListener('click', (e) => {
    const mine = e.target.closest('button[data-save]')?.dataset.save;
    if (mine && menuEnd) {
      // Home or work: kept in this browser (data/saved.js).
      saved.set(mine, placeToSave(menuEnd));
      closeMapMenu();
      showToast(mine === 'home' ? tr('Home saved, in this browser only') : tr('Work saved, in this browser only'));
      return;
    }
    const b = e.target.closest('button[data-end]');
    if (!b || !menuEnd) return;
    const end = menuEnd;
    closeMapMenu();
    if (panel.view().kind === 'route') panel.setRouteEnd(b.dataset.end, end);
    else openRoute({ [b.dataset.end]: end });
  });
  menuBox.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...menuBox.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || mapMenu.hidden) return;
      e.stopPropagation(); // (only the menu closes)
      closeMapMenu();
    },
    true,
  );
  // Press and hold: a touch that stays put for LONG_PRESS ms. Its release is not a click.
  const LONG_PRESS = 550;
  let press = null; // { id, x, y, timer }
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
    endPress(); // (a second finger: a pinch)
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
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // (Android opens a context menu on a long press too: the press has opened ours.)
    if (Date.now() - pressedAt < 1000) return;
    openMapMenu(e.clientX, e.clientY, e.target);
  });
  svg.addEventListener('wheel', closeMapMenu, { passive: true });
  window.addEventListener('resize', closeMapMenu);
  window.addEventListener('keydown', (e) => {
    // (Esc inside a text box only closes its suggestions.)
    if (e.key === 'Escape' && panel.view().kind !== 'overview' && !(e.target instanceof HTMLInputElement)) showOverview();
  });

  // ---- Departure board (station panel → "Departure board") ----
  const board = createBoard({ services: sim.services, passengers, now: () => clock.time });

  // ---- Following a vehicle: the map keeps it in view, a banner tells where it is ----
  let following = null; // trip id
  let followAt = null; // station it was last stopped at (to flash the name on arrival)
  const followBanner = document.getElementById('follow-banner');
  const followParts = {
    badge: followBanner.querySelector('.f-badge'),
    now: followBanner.querySelector('.f-now'),
    next: followBanner.querySelector('.f-next'),
  };
  // Where on screen the vehicle sits: in the part of the map the panel doesn't cover.
  const followFraction = visibleFraction;
  // The banner: centred over the part of the map the panel leaves, and below the clock
  // where they would meet (narrow windows, a long station name). Phones: css puts it low.
  const simControlsEl = document.getElementById('sim-controls');
  function placeFollowBanner() {
    if (followBanner.hidden) return;
    const box = wrap.getBoundingClientRect();
    const st = followBanner.style;
    st.left = st.top = st.maxWidth = '';
    if (box.width <= NARROW) return;
    const visible = panel?.isOpen() ? box.width - PANEL_WIDTH : box.width;
    st.left = `${visible / 2}px`;
    st.maxWidth = `${visible - 32}px`;
    const c = simControlsEl.getBoundingClientRect();
    const b = followBanner.getBoundingClientRect();
    if (b.left < c.right + 8 && b.right > c.left - 8 && b.top < c.bottom + 8) st.top = `${c.bottom - box.top + 8}px`;
  }
  window.addEventListener('resize', placeFollowBanner);
  onPanelLayout = placeFollowBanner;
  function setFollow(id) {
    following = id;
    followAt = null;
    followBanner.hidden = !id;
    if (!id) {
      if (panel.view().kind === 'train' || panel.view().kind === 'bus') panel.show(panel.view()); // update its Follow button
      return;
    }
    const t = vehicleById(id);
    if (t) {
      const [fx, fy] = followFraction();
      viewport.flyTo(t.x, t.y, Math.max(viewport.getView().zoom, 7), fx, fy);
      followParts.badge.replaceChildren(t.bus ? busBadgeEl(t.link.code) : badgeEl(t.line.code));
    }
    placeFollowBanner();
  }
  followBanner.querySelector('.f-stop').addEventListener('click', () => setFollow(null));
  function updateFollow() {
    if (!following) return;
    const v = panel.view();
    const t = (v.kind === 'train' && v.tripId === following) || (v.kind === 'bus' && v.busId === following) ? vehicleById(following) : null;
    if (!t) return setFollow(null); // another view, or the trip ended
    const [fx, fy] = followFraction();
    viewport.panTo(t.x, t.y, fx, fy);
    const nowText = t.state === 'dwelling' ? tr('Now at {name}', { name: t.at.name }) : `${t.at.name} → ${t.next?.name ?? ''}`;
    const nextText = t.next ? tr('Next: {name} · {eta}', { name: t.next.name, eta: formatEta(t.nextIn) }) : '';
    let changed = false;
    if (followParts.now.textContent !== nowText) changed = followParts.now.textContent = nowText;
    if (followParts.next.textContent !== nextText) changed = followParts.next.textContent = nextText;
    if (changed) placeFollowBanner(); // its width follows the names
    // Arrived somewhere new: flash the station name.
    if (t.state === 'dwelling' && t.at.id !== followAt) {
      followAt = t.at.id;
      followBanner.classList.remove('arrive');
      void followBanner.offsetWidth;
      followBanner.classList.add('arrive');
    }
  }

  // ---- Picture of the map (photo button): the map, vehicles and overlays as a PNG ----
  // html-to-image (loaded on first use) copies the page into an image; panels and buttons
  // are left out, and a caption with the day and time is added.
  async function takePhoto() {
    showToast(tr('Preparing the picture…'));
    try {
      const lib = await import('https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/+esm');
      const skip = ['side-panel', 'line-legend', 'zoom-controls', 'phone-bar', 'sim-controls', 'toast', 'tooltip', 'panel-toggle', 'follow-banner', 'scenario-banner', 'intro'];
      const canvas = await lib.toCanvas(wrap, {
        pixelRatio: Math.min(3, Math.max(2, window.devicePixelRatio || 1)),
        skipFonts: true,
        backgroundColor: getComputedStyle(document.body).backgroundColor,
        filter: (node) => !(node.classList && skip.some((c) => node.classList.contains(c))),
      });
      const day = weekdayShort(((Math.floor(clock.time / DAY) % 7) + 7) % 7);
      const caption = `MetroIstanbul · ${day} ${formatClock(clock.time).slice(0, 5)}`;
      const g = canvas.getContext('2d');
      const k = canvas.width / wrap.clientWidth;
      g.font = `700 ${14 * k}px -apple-system, system-ui, sans-serif`;
      const w = g.measureText(caption).width + 20 * k;
      // Bottom right (the map credit stays readable bottom left).
      const x0 = canvas.width - w - 12 * k;
      g.fillStyle = 'rgba(0, 0, 0, 0.55)';
      g.beginPath();
      if (g.roundRect) g.roundRect(x0, canvas.height - 44 * k, w, 30 * k, 15 * k);
      else g.rect(x0, canvas.height - 44 * k, w, 30 * k);
      g.fill();
      g.fillStyle = '#fff';
      g.fillText(caption, x0 + 10 * k, canvas.height - 24 * k);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `metroistanbul-${day.toLowerCase()}-${formatClock(clock.time).slice(0, 5).replace(':', '')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      showToast(tr('Picture saved'));
    } catch (err) {
      console.warn('Picture failed:', err);
      showToast(tr('Could not make the picture (it needs an internet connection)'));
    }
  }
  document.getElementById('photo').addEventListener('click', takePhoto);

  // ---- Video: the day's time-lapse recorded as a film (button, V key) ----
  // The map behind (drawn with html-to-image like the picture, again and again in the
  // background, so the light and the crowds follow the day) with the vehicles and the
  // weather copied over it every frame, and the day and time in the corner. Recording runs
  // the time-lapse from now and stops with it (or on a second click); the film is saved as
  // MP4 where the browser can make one (Safari, recent Chrome), WebM otherwise.
  const RECORD_FPS = 30;
  const RECORD_MAX_WIDTH = 1600;
  const recordButton = document.getElementById('record');
  let rec = null; // { recorder, chunks, canvas, g, k, bg, type, startedAt }
  const recordHint = document.createElement('div');
  recordHint.className = 'tour-hint record-hint';
  recordHint.hidden = true;
  wrap.append(recordHint);
  function videoType() {
    const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    return types.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) ?? null;
  }
  async function startRecording() {
    if (rec) return;
    const type = videoType();
    if (!type || !HTMLCanvasElement.prototype.captureStream) {
      showToast(tr('This browser can’t record video.'));
      return;
    }
    let lib;
    try {
      lib = await import('https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/+esm');
    } catch {
      showToast(tr('Could not start the video (it needs an internet connection)'));
      return;
    }
    stopTour();
    if (tiltOn) setTilt(false); // the 3D view can't be copied frame by frame
    hideTooltip();
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const k = Math.min(1, RECORD_MAX_WIDTH / w) * Math.min(2, window.devicePixelRatio || 1);
    const canvas = document.createElement('canvas');
    // Even sizes: video encoders want them.
    canvas.width = Math.round((w * k) / 2) * 2;
    canvas.height = Math.round((h * k) / 2) * 2;
    const g = canvas.getContext('2d');
    const stream = canvas.captureStream(RECORD_FPS);
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    // Named after the day it starts on (in English, for a plain file name).
    const name = `metroistanbul-${WEEKDAYS[((Math.floor(clock.time / DAY) % 7) + 7) % 7].toLowerCase()}-${formatClock(clock.time).slice(0, 5).replace(':', '')}`;
    rec = { recorder, chunks, canvas, g, k, bg: null, type, name, startedAt: performance.now(), lib };
    recorder.addEventListener('dataavailable', (e) => e.data.size && chunks.push(e.data));
    recordButton.setAttribute('aria-pressed', 'true');
    wrap.classList.add('recording');
    recordHint.hidden = false;
    await snapBackground(); // a first picture of the map before the film starts
    if (rec?.recorder !== recorder) return; // stopped meanwhile
    recorder.start(1000);
    controls.startLapse();
    requestAnimationFrame(recordFrame);
    backgroundLoop();
  }
  const SKIP_IN_FILM = ['side-panel', 'zoom-controls', 'phone-bar', 'sim-controls', 'toast', 'tooltip', 'panel-toggle', 'follow-banner', 'scenario-banner', 'intro', 'tour-hint', 'tour-caption', 'train-canvas', 'columns-canvas', 'weather-canvas'];
  async function snapBackground() {
    if (!rec) return;
    try {
      const c = await rec.lib.toCanvas(wrap, {
        pixelRatio: rec.k,
        skipFonts: true,
        backgroundColor: getComputedStyle(document.body).backgroundColor,
        filter: (node) => !(node.classList && SKIP_IN_FILM.some((c) => node.classList.contains(c))),
      });
      if (rec) rec.bg = c;
    } catch (err) {
      console.warn('Video background failed:', err);
    }
  }
  async function backgroundLoop() {
    while (rec) {
      await snapBackground();
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  function recordFrame() {
    if (!rec) return;
    const { g, canvas, k } = rec;
    if (rec.bg) g.drawImage(rec.bg, 0, 0, canvas.width, canvas.height);
    // Vehicles and weather, where they sit over the map.
    const box = wrap.getBoundingClientRect();
    for (const id of ['trains', 'weather']) {
      const c = document.getElementById(id);
      if (!c?.width || !c.offsetParent) continue;
      const r = c.getBoundingClientRect();
      g.drawImage(c, (r.left - box.left) * k, (r.top - box.top) * k, r.width * k, r.height * k);
    }
    // Day and time, bottom right.
    const day = weekdayShort(((Math.floor(clock.time / DAY) % 7) + 7) % 7);
    const caption = `MetroIstanbul · ${day} ${formatClock(clock.time).slice(0, 5)}`;
    const u = canvas.width / wrap.clientWidth;
    g.font = `700 ${16 * u}px -apple-system, system-ui, sans-serif`;
    const tw = g.measureText(caption).width + 24 * u;
    const x0 = canvas.width - tw - 14 * u;
    const y0 = canvas.height - 50 * u;
    g.fillStyle = 'rgba(0, 0, 0, 0.55)';
    g.beginPath();
    if (g.roundRect) g.roundRect(x0, y0, tw, 34 * u, 17 * u);
    else g.rect(x0, y0, tw, 34 * u);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(caption, x0 + 12 * u, y0 + 23 * u);
    const secs = Math.floor((performance.now() - rec.startedAt) / 1000);
    recordHint.textContent = tr('● Recording {t} · press ⏺ or V to stop', { t: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` });
    // The day has gone by: the film is done.
    if (!controls.lapsing()) {
      stopRecording();
      return;
    }
    requestAnimationFrame(recordFrame);
  }
  function stopRecording() {
    if (!rec) return;
    const { recorder, type, chunks, name } = rec;
    rec = null; // ends the frame and background loops
    recorder.addEventListener('stop', () => {
      if (!chunks.length) {
        showToast(tr('The video came out empty.'));
        return;
      }
      const blob = new Blob(chunks, { type: type.split(';')[0] });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${name}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      showToast(tr('Video saved'));
    });
    if (recorder.state !== 'inactive') recorder.stop();
    if (controls.lapsing()) controls.stopLapse();
    recordButton.setAttribute('aria-pressed', 'false');
    wrap.classList.remove('recording');
    recordHint.hidden = true;
  }
  recordButton.addEventListener('click', () => (rec ? stopRecording() : startRecording()));
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'v' || e.key === 'V') (rec ? stopRecording() : startRecording());
  });

  // ---- Crowd columns over the stations (3D view only) ----
  const columns = createColumns(document.getElementById('columns'), {
    view: viewport,
    stations: network.stations,
    counts: () => passengers.waitingCount,
    level: (id) => passengers.crowdLevel(id),
  });

  // ---- 3D view: the map tilted away with a sky behind (button, 3 key) ----
  const tiltButton = document.getElementById('tilt');
  let tiltOn = false;
  function setTilt(on) {
    tiltOn = on;
    wrap.classList.toggle('tilt', on);
    drawCity();
    tiltButton.setAttribute('aria-pressed', String(on));
    trains.setTilt(on); // vehicles rise to their height with the tilt
    hideTooltip();
    setTimeout(() => viewport.remeasure(), 800); // after the tilt animation (also without one)
  }
  tiltButton.addEventListener('click', () => setTilt(!tiltOn));

  // ---- Cinematic tour: the camera glides over the city by itself (button, T key) ----
  // First "A day in Istanbul": from the first trains to the night, the clock jumps to each
  // moment and a caption says what is going on. Then, round and round until a tap or key
  // press: over the whole network, the historic peninsula, the Bosphorus bridge, Kadıköy,
  // riding along with a train from Yenikapı. The 3D view is on during the tour, the panels
  // step aside, and stopping puts the clock back where it was.
  const DAY_TOUR = [
    { at: '05:50', fit: true, hold: 6500, title: 'A day in Istanbul', caption: 'Before six the first trains leave the depots; metros, trams and the Marmaray open at six.' },
    { at: '08:10', lat: 41.0045, lng: 28.952, zoom: 6, ms: 4200, hold: 7500, title: '08:10 · Yenikapı', caption: 'The morning peak: the Marmaray, M1, M2 and the ferries meet here, and the platforms fill up.' },
    { at: '08:35', lat: 41.072, lng: 29.008, zoom: 6, ms: 4200, hold: 7500, title: '08:35 · Levent', caption: 'Offices fill up: the M2 brings people from both ends of the city to Levent and Maslak.' },
    { at: '13:00', lat: 41.012, lng: 29.0, zoom: 5, ms: 4200, hold: 7500, title: '13:00 · The Bosphorus', caption: 'Midday: ferries cross between Eminönü, Karaköy, Beşiktaş, Kadıköy and Üsküdar.' },
    { at: '18:10', lat: 40.995, lng: 29.03, zoom: 6.5, ms: 4200, hold: 7500, title: '18:10 · Kadıköy', caption: 'The evening peak runs the other way: home to the Asian side, under the Bosphorus and across it.' },
    { at: '18:20', ride: 'yenikapi', zoom: 9, ms: 3800, hold: 12000, title: '18:20 · On board', caption: 'Riding along with a train leaving Yenikapı.' },
    { at: '23:40', fit: true, hold: 7500, title: '23:40 · Night', caption: 'The last trains leave at midnight; on Friday and Saturday nights many metro lines run all night, every 20 minutes.' },
  ];
  const TOUR = [
    { fit: true, hold: 1500 },
    { lat: 41.013, lng: 28.972, zoom: 4.5, ms: 4200, hold: 2500 },
    { lat: 41.046, lng: 29.033, zoom: 6.5, ms: 4200, hold: 2500 },
    { lat: 40.991, lng: 29.026, zoom: 9, ms: 4200, hold: 2000 },
    { ride: 'yenikapi', zoom: 9, ms: 3800, hold: 14000 },
    { lat: 41.04, lng: 29.0, zoom: 1.7, ms: 5000, hold: 1500 },
  ];
  const CAMERA = [
    { lat: 41.045, lng: 29.035, zoom: 10, ms: 4600, hold: 1800 },
    { ride: 'yenikapi', zoom: 24, ms: 4900, hold: 11000 },
    { lat: 41.02, lng: 28.973, zoom: 12, ms: 4800, hold: 2200 },
    { ride: 'yenikapi', ferry: true, zoom: 16, ms: 5200, hold: 9500 },
    { lat: 41.036, lng: 29.01, zoom: 3, ms: 5600, hold: 1400 },
  ];
  let tour = null; // { steps, i, story, until, rideId, wasTilt, wasPanel, wasTime, wasSpeed }
  const tourHint = document.createElement('div');
  tourHint.className = 'tour-hint';
  tourHint.hidden = true;
  tourHint.textContent = tr('Tour · tap anywhere to stop');
  const tourCaption = document.createElement('div');
  tourCaption.className = 'tour-caption';
  tourCaption.hidden = true;
  tourCaption.setAttribute('role', 'status');
  tourCaption.setAttribute('aria-live', 'polite');
  wrap.append(tourHint, tourCaption);
  function startTourStep(now) {
    const step = tour.steps[tour.i];
    tour.rideId = null;
    if (step.at) {
      // Jump to that time of day (today in the simulation), at real speed.
      const [hh, mm] = step.at.split(':').map(Number);
      jumpTo(Math.floor(clock.time / DAY) * DAY + hh * 3600 + mm * 60, true);
      clock.speed = 1;
      clock.playing = true;
      trainList = sim.trainsAt(clock.time);
    }
    if (step.caption) {
      tourCaption.replaceChildren();
      const title = document.createElement('strong');
      title.textContent = tr(step.title);
      const text = document.createElement('span');
      text.textContent = tr(step.caption);
      const dots = document.createElement('span');
      dots.className = 'tour-dots';
      dots.textContent = tour.steps.map((_, j) => (j === tour.i ? '●' : '○')).join(' ');
      tourCaption.append(title, text, dots);
      tourCaption.hidden = false;
      // Replay the fade-in.
      tourCaption.classList.remove('show');
      void tourCaption.offsetWidth;
      tourCaption.classList.add('show');
    } else tourCaption.hidden = true;
    if (step.fit) viewport.fit(undefined, { animate: true });
    else if (step.ride) {
      // The vehicle leaving the station soonest, on its way somewhere.
      const st = network.stations.get(step.ride);
      const vehicles = tour.live ? trainList.filter((t) => !t.held && t.state === 'moving' &&
        (step.ferry ? t.line.type === 'ferry' : ['metro', 'tram', 'marmaray'].includes(t.line.type))) : trainList;
      const near = vehicles
        .filter((t) => t.state === 'moving' && Math.hypot(t.x - st.x, t.y - st.y) < 60)
        .sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y))[0];
      const target = near ?? vehicles[0] ?? trainList.find((t) => t.state === 'moving') ?? trainList[0];
      if (target) {
        tour.rideId = target.id;
        viewport.flyTo(target.x, target.y, step.zoom, 0.5, 0.5, step.ms, { smooth: true });
      } else viewport.flyTo(st.x, st.y, 10, 0.5, 0.5, step.ms, { smooth: true });
    } else {
      const [x, y] = bounds.project(step.lng, step.lat);
      viewport.flyTo(x, y, step.zoom, 0.5, 0.5, step.ms, { smooth: true });
    }
    tour.until = now + (step.ms ?? 400) + step.hold;
  }
  function runTour(now) {
    if (!tour) return;
    if (now >= tour.until) {
      tour.i++;
      // The day's story told: on to the endless glide.
      if (tour.i >= tour.steps.length) {
        tour.steps = tour.live ? CAMERA : TOUR;
        tour.i = 0;
      }
      startTourStep(now);
      return;
    }
    if (tour.rideId && !viewport.isAnimating()) {
      const t = trainList.find((x) => x.id === tour.rideId);
      if (t) viewport.panTo(t.x, t.y);
      else tour.until = now; // the ride ended at a terminus: next step
    }
  }
  function startTour(live = false) {
    if (tour || rec) return;
    const origin = viewport.getView();
    const wasFollowing = following;
    const wasSchematic = schematicOn;
    if (live && schematicOn) setSchematic(false, { animate: false });
    setFollow(null);
    tour = { live, origin, wasFollowing, wasSchematic, steps: live ? CAMERA : DAY_TOUR, i: 0, until: 0, rideId: null, wasTilt: tiltOn, wasPanel: panel.isOpen(), wasTime: clock.time, wasSpeed: clock.speed, wasPlaying: clock.playing };
    if (tour.wasPanel) setPanelOpen(false);
    if (!tiltOn) setTilt(true);
    wrap.classList.add('touring');
    if (live) {
      clock.playing = true;
      wrap.classList.add('cinema');
    }
    tourHint.hidden = false;
    startTourStep(performance.now());
    // Stop on the next tap or key (not the click that started it).
    setTimeout(() => {
      if (!tour) return;
      window.addEventListener('pointerdown', stopTour, { capture: true, once: true });
      window.addEventListener('keydown', stopTour, { capture: true, once: true });
    }, 0);
  }
  function stopTour(event) {
    if (!tour) return;
    const { live, origin, wasFollowing, wasSchematic } = tour;
    if (live) {
      event?.stopImmediatePropagation();
      wrap.classList.remove('cinema');
    }
    const { wasTilt, wasPanel, wasTime, wasSpeed, wasPlaying } = tour;
    tour = null;
    tourCaption.hidden = true;
    // The clock back where it was before the day's story moved it.
    if (!live && clock.time !== wasTime) jumpTo(wasTime, true);
    clock.speed = wasSpeed;
    clock.playing = wasPlaying;
    window.removeEventListener('pointerdown', stopTour, { capture: true });
    window.removeEventListener('keydown', stopTour, { capture: true });
    wrap.classList.remove('touring');
    tourHint.hidden = true;
    if (!wasTilt) setTilt(false);
    if (wasPanel) setPanelOpen(true);
    if (live) {
      if (wasSchematic) setSchematic(true, { animate: false });
      viewport.flyTo(origin.cx, origin.cy, origin.zoom, 0.5, 0.5, 0);
      if (wasFollowing && vehicleById(wasFollowing)) setFollow(wasFollowing);
    }
  }
  document.getElementById('cinema').addEventListener('click', () => startTour(true));
  document.getElementById('tour').addEventListener('click', () => (tour ? stopTour() : startTour()));
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === '3') setTilt(!tiltOn);
    else if ((e.key === 't' || e.key === 'T') && !tour && !e.repeat) startTour(e.shiftKey);
  });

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
  // A background tab draws nothing, so the clock stops there: back on the page, a clock that
  // was at the real time catches up with it (the live journey, reminders).
  let liveWhenHidden = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) liveWhenHidden = isRealTime();
    else if (liveWhenHidden && !isRealTime()) goRealTime();
  });
  const metresBetween = (a, b) => Math.hypot((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180) * 111320, (b.lat - a.lat) * 110574);
  function showNearMe(lat, lng, accuracy = 0) {
    const here = { lat, lng };
    const list = [...network.stations.values()].map((s) => ({ station: s, metres: metresBetween(here, s) })).sort((a, b) => a.metres - b.metres);
    if (!list.length || list[0].metres > 30000) {
      showToast(tr('You seem to be outside Istanbul: no station near you on this network.'));
      return;
    }
    // Four places (an interchange with stations of the same name counts once).
    const near = [];
    for (const x of list) {
      if (near.length >= 4 || x.metres > Math.max(3000, list[0].metres * 2)) break;
      if (near.some((n) => n.station.name === x.station.name && metresBetween(n.station, x.station) < 500)) continue;
      near.push(x);
    }
    stopTour();
    setFollow(null);
    goRealTime();
    const [x, y] = bounds.project(lng, lat);
    map.showHere({ x, y });
    const far = near.at(-1).station;
    const span = Math.max(1500, metresBetween(here, far) * 2.4) / bounds.metresPerUnit;
    frameBox({ minX: x - span / 2, maxX: x + span / 2, minY: y - span / 2, maxY: y + span / 2 });
    panel.show({ kind: 'near', stations: near, accuracy });
    setPanelOpen(true);
  }
  function nearMe() {
    if (pastYear) {
      showToast(tr('Leave the past year first: this works on today’s network.'));
      return;
    }
    if (!navigator.geolocation) {
      showToast(tr('This browser can’t tell where you are.'));
      return;
    }
    showToast(tr('Finding where you are…'));
    navigator.geolocation.getCurrentPosition(
      (pos) => showNearMe(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
      (err) => showToast(err.code === 1 ? tr('Location access was refused.') : tr('Couldn’t find where you are.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }
  document.getElementById('near-me').addEventListener('click', nearMe);
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'l' || e.key === 'L') nearMe();
  });

  document.getElementById('zoom-in').addEventListener('click', viewport.zoomIn);
  document.getElementById('zoom-out').addEventListener('click', viewport.zoomOut);
  document.getElementById('zoom-reset').addEventListener('click', () => goHome(true));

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
      trains.setHiddenLines(hidden);
      trains.update(vehicles());
      lineLegend?.setHidden(hidden);
    },
    (code) => selectLine(code),
    // Hovering a row previews that line; leaving restores the selected one (if any).
    (code) => showFocus(code ?? focusedLine),
  );

  // ---- Top bar: view options, search, help ----
  // Before createViewMenu, which applies saved options at once.
  const weather = createWeather(document.getElementById('weather'), document.getElementById('fog'));
  // Rain and fog as chosen in the View menu, and while the weather at sea is on its own look.
  const look = { rain: false, fog: false, sky: true, shown: '' };
  const RAINS = 0.3; // mm an hour: from here on the forecast's rain is drawn
  function updateWeatherLook() {
    const now = sea.at(clock.time);
    const spell = now?.kind.look ?? null;
    const d = Math.floor(clock.time / DAY);
    const real = look.sky && sea.risks(d) ? (forecast?.rain(dateOf(d), Math.floor((clock.time - d * DAY) / 3600)) ?? 0) : 0;
    const rain = look.rain || spell === 'rain' || real >= RAINS;
    const fog = look.fog || spell === 'fog';
    const key = `${rain}|${fog}|${now?.id ?? ''}`;
    if (key === look.shown) return;
    look.shown = key;
    weather.setRain(rain);
    weather.setFog(fog);
    // Fog from the sea alone lies lighter on the land (thickest on the water, drawn by the map).
    document.getElementById('fog')?.classList.toggle('sea-only', fog && !look.fog);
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
  const occupancyLegend = document.getElementById('occupancy-legend');
  let daylightOn = true;
  let lastNight = -1; // declared before createViewMenu: it applies saved options immediately
  let lastSun = '';
  let mapStyle = 'standard';
  createMapStyleSwitch(
    document.getElementById('view-panel'),
    (style) => {
      mapStyle = style;
      basemap.setStyle(style);
      basemap.update(basemapView());
      scheduleUrlUpdate();
    },
    linkState.style,
  );
  // Bus routes layer: data/buses.json (tools/build_buses.py), fetched the first time it's shown.
  function showBusRoutes(on) {
    showBusVehicles = on;
    trains.update(vehicles());
    if (!on) return map.showBuses(null);
    if (!buses?.lines?.length) showToast(tr('Bus routes couldn’t be loaded.'));
    else map.showBuses(buses.lines);
  }
  createViewMenu(
    { toggle: document.getElementById('view-toggle'), panel: document.getElementById('view-panel') },
    [
      { id: 'occupancy', label: 'Color vehicles by occupancy', hint: 'Gray when empty, yellow → red as they fill up', on: false },
      { id: 'heat', label: 'Crowd heat map', hint: 'A glow around stations with people waiting', on: false },
      { id: 'daylight', label: 'Day and night', hint: 'Sunrise and sunset light; at night the map darkens and vehicles light up', on: true },
      { id: 'seasons', label: 'Seasons', hint: 'Vegetation and winter frost change with the selected month', on: true },
      { id: 'cars', label: 'Road traffic', hint: 'Simulated cars on major roads when zoomed in', on: true },
      { id: 'buildings', label: '3D buildings', hint: 'Zoom in near stations in 3D view. Some heights are estimated.', on: true },
      { id: 'places', label: 'Place names', hint: 'Districts and the sea', on: true },
      { id: 'landmarks', label: 'Landmarks', hint: 'Towers, mosques, palaces and bridges', on: true },
      { id: 'pulses', label: 'Departure pulses', hint: 'Close up, a ring spreads from a station as each vehicle leaves', on: true },
      { id: 'columns', label: 'Crowd columns (3D)', hint: 'In the 3D view, a column on each station as tall as the crowd waiting', on: true },
      { id: 'sky', label: 'Real rain', hint: 'Rain over the city when the forecast has it, today and the next two days', on: true },
      { id: 'rain', label: 'Rain', hint: 'Rain falling over the city', on: false },
      { id: 'fog', label: 'Fog', hint: 'A mist that fades the far districts, strongest in the 3D view', on: false },
      { id: 'flow', label: 'Passenger flow', hint: 'Close up, dots running along the busy stretches each way, closer together and quicker the more people ride there', on: extras.flow },
      { id: 'walkers', label: 'People changing on foot', hint: 'Close up, a dot for each passenger walking from one station to another', on: true },
      { id: 'ships', label: 'Ships and gulls', hint: 'Close up, tankers and cargo ships passing through the Bosphorus, and gulls over the ferries', on: true },
      { id: 'buses', label: 'Bus routes', hint: 'The 80 busiest İETT lines (İBB open data), and the buses passengers take between stations, moving by İETT’s schedule', on: false },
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
        if (on) svg.dataset.season = seasonFor(month);
        else delete svg.dataset.season;
      } else if (id === 'cars' || id === 'buildings') {
        extras[id] = on && !pastYear;
        drawCity();
        trains.redraw();
      } else if (id === 'places') {
        map.setPlacesVisible(on);
        basemap.setNames(on); // the terrain and satellite tiles' own names
      }
      else if (id === 'landmarks') map.setLandmarksVisible(on);
      else if (id === 'pulses') trains.setPulses(on);
      else if (id === 'columns') columns?.setVisible(on);
      else if (id === 'buses') showBusRoutes(on);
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
  // Which colour is which line, on the map (bottom left).
  const bar = document.getElementById('phone-bar');
  const linesButton = bar.querySelector('[data-does="lines"]');
  const phone = window.matchMedia(`(max-width: ${NARROW}px)`);
  const showLines = (open) => {
    lineLegend.setOpen(open, false);
    linesButton.setAttribute('aria-expanded', String(open));
  };
  lineLegend = createLineLegend(document.getElementById('line-legend'), network.lines, {
    badge: badgeEl,
    onSelect: (code) => {
      if (phone.matches) showLines(false);
      selectLine(code);
    },
    onHover: (code) => showFocus(code ?? focusedLine),
  });
  lineLegend.setHidden(hiddenNow);
  // The map tiles' credit makes a second line on phones: the bar moves up for it (css).
  const tileCredit = document.getElementById('tile-credit');
  const noteCredit = () => wrap.classList.toggle('tile-credited', !tileCredit.hidden);
  new MutationObserver(noteCredit).observe(tileCredit, { attributes: true, attributeFilter: ['hidden'] });
  noteCredit();
  // Phones: the bar at the bottom (index.html .phone-bar) opens what is one tap away on a wide
  // screen. Its Lines opens the legend's box above it (closed when a visit starts).
  (function phoneBar() {
    let desktopOpen = lineLegend.isOpen();
    const resize = () => {
      if (phone.matches) desktopOpen = lineLegend.isOpen();
      showLines(phone.matches ? false : desktopOpen);
    };
    if (phone.matches) showLines(false);
    phone.addEventListener?.('change', resize);
    bar.addEventListener('click', (e) => {
      const does = e.target.closest('button')?.dataset.does;
      if (!does) return;
      showLines(does === 'lines' && !lineLegend.isOpen());
      if (does === 'route') document.getElementById('route-toggle').click();
      if (does === 'near') nearMe();
      if (does === 'overview') panelToggle.click();
    });
    // (The map touched: the box goes.)
    document.getElementById('stage').addEventListener('pointerdown', () => phone.matches && lineLegend.isOpen() && showLines(false));
  })();
  createSearch(
    { input: document.getElementById('search'), results: document.getElementById('search-results') },
    [...network.stations.values()],
    badgeEl,
    (station) => {
      selectStation(station, { reveal: false });
      viewport.flyTo(station.x, station.y, 8, ...freeMiddle());
    },
    // A place or street: the map goes there and asks whether to go from or to it (in the route
    // planner it fills the end being chosen: panel.routeEndFor).
    {
      // İETT bus lines by their code (their panel).
      buses: [...new Set(network.buses.map((l) => l.code))].map((code) => ({ code, name: busTitle(buses?.names?.[code]) ?? '' })),
      onBus: (code) => selectBus(code),
      saved,
      onPlace: (place) => {
        const point = placePoint(place);
        if (panel.view().kind === 'route') panel.setRouteEnd(panel.routeEndFor(null), point);
        const [fx, fy] = freeMiddle();
        viewport.flyTo(point.x, point.y, 9, fx, fy);
        if (panel.view().kind !== 'route') setTimeout(() => openMenuAt(point), 600);
      },
    },
  );
  createHelp({ button: document.getElementById('help-toggle'), dialog: document.getElementById('help'), about: document.getElementById('about-link') });

  // Light over the day: night shade (0 by day, 1 at night) and a warm sunrise / sunset tint,
  // following the sun of the chosen month (sim/sun.js): dark from about an hour after
  // sunset until dawn twilight, about 40 minutes before sunrise.
  function nightness(t) {
    const h = (((t % 86400) + 86400) % 86400) / 3600;
    const { sunrise, sunset } = sun;
    const clamp01 = (v) => Math.min(1, Math.max(0, v));
    if (h < 12) return clamp01((sunrise + 0.5 - h) / 1.2); // 1 until sunrise − 0.7 h, 0 from sunrise + 0.5 h
    return clamp01((h - (sunset - 0.2)) / 1.2); // 0 until sunset − 0.2 h, 1 from sunset + 1 h
  }
  function gauss(h, mu, sigma) {
    return Math.exp(-0.5 * ((h - mu) / sigma) ** 2);
  }
  // { warm: 0..1, color }: golden at sunrise, red-orange at sunset.
  function sunTint(t) {
    const h = (((t % 86400) + 86400) % 86400) / 3600;
    const dawn = gauss(h, sun.sunrise + 0.15, 0.55);
    const dusk = gauss(h, sun.sunset - 0.05, 0.6);
    return dawn >= dusk ? { warm: dawn, color: '#ffb36b', east: true } : { warm: dusk, color: '#ff6a4d', east: false };
  }
  function updateDaylight() {
    const n = daylightOn ? nightness(clock.time) : 0;
    const sun = daylightOn ? sunTint(clock.time) : { warm: 0, color: '#ffb36b', east: true };
    const key = `${sun.warm.toFixed(2)}${sun.color}${n.toFixed(2)}`;
    if (key !== lastSun) {
      lastSun = key;
      // The ground's light, the city's, and the sun or moon on the water.
      map.setLight({ night: n, ...sun });
    }
    if (Math.abs(n - lastNight) < 0.01) return;
    lastNight = n;
    trains.setGlow(n);
  }

  createConstructionMenu(
    { list: document.getElementById('legend-construction'), allButton: document.getElementById('construction-all') },
    construction,
    (hidden) => map.setHiddenConstruction(hidden),
    {
      opened: openedCodes,
      unavailable: new Set(scenario.skipped.map((s) => s.code)),
      // Open or close a line under construction: rebuild everything from the link.
      onToggleOpen: (code) => {
        const next = new Set(openedCodes);
        if (next.has(code)) next.delete(code);
        else next.add(code);
        setScenario([...next]);
      },
    },
  );

  // ---- What-if banner ----
  // codes: lines under construction to open; draw: the drawn lines (data/drawn.js, or
  // null for none; left out: keep those in the link); line: a line to show after.
  function setScenario(codes, draw = drawn, line = null, keepClosed = true) {
    writeLink();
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

  // ---- Closures: shown on the map, listed in the banner and the overview ----
  // Today's service changes first: their stretch drawn as a closed one.
  // (Stations passed, not open yet or not served for now: a ✕ with the name where each is.)
  const workMarks = serviceChanges.flatMap((w) =>
    w.passed
      ? w.passed.map((st) => ({ name: `${lineLabel(w.line)} ${st.name} · ${w.mark}`, label: st.name, at: bounds.project(st.lng, st.lat) }))
      : [{ name: `${lineLabel(w.line)} ${w.from} – ${w.to} · ${tr('out of service')}`, pts: w.stretch.map(([lng, lat]) => bounds.project(lng, lat)) }],
  );
  // list: the closures to have (data/closures.js); the page is rebuilt with them.
  // now: at the real time and day.
  function setClosures(list, { now = false } = {}) {
    writeLink();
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
  const describeClosure = (c) => closureName(c) + (c.hours ? ` (${c.hours.join('–')})` : '');
  if (!closedNowAll.length && workMarks.length) map.showClosures(workMarks);
  if (closedNowAll.length) {
    const known = new Map(); // stations before the closures
    for (const line of scenario.data.lines) for (const st of line.stations) if (!known.has(st.id)) known.set(st.id, st);
    // Where to draw each: a station's place, or the track of the stretch.
    const items = closedNowAll.map((c) => {
      if (c.station) {
        const st = known.get(c.station);
        return { c, name: describeClosure(c), at: bounds.project(st.lng, st.lat) };
      }
      const line = scenario.data.lines.find((l) => l.code === c.line);
      const ids = line.stations.map((st) => st.id);
      const n = ids.length;
      let i = ids.indexOf(c.a);
      let j = ids.indexOf(c.b);
      const segs = scenario.tracks?.[c.line];
      const hasTrack = segs && segs.length === n - 1 + (line.loop ? 1 : 0);
      // (The line's own curves: loader.js attachTracks.)
      const curved = hasTrack ? segs.map((s) => s.map(([lng, lat]) => bounds.project(lng, lat))) : null;
      const shape = curved && line.type !== 'ferry' ? smoothSegs(curved, line.loop) : curved;
      const seg = (k) => shape?.[k] ?? [line.stations[k], line.stations[(k + 1) % n]].map((st) => bounds.project(st.lng, st.lat));
      const ks = [];
      if (line.loop && Math.abs(i - j) === n - 1) ks.push(n - 1);
      else {
        if (i > j) [i, j] = [j, i];
        for (let k = i; k < j; k++) ks.push(k);
      }
      const pts = ks.map(seg).flatMap((part, m) => (m ? part.slice(1) : part));
      return { c, name: describeClosure(c), pts };
    });
    // (Outside its hours one is drawn faint: the trains run there now.)
    let shownKey = null;
    watchClosures = (quiet = false) => {
      const key = timed.key(clock.time);
      if (key === shownKey) return;
      const was = shownKey;
      shownKey = key;
      map.showClosures([...workMarks, ...items.map((it) => ({ ...it, later: Boolean(it.c.window) && !insideWindow(it.c.window, clock.time), name: `${it.name} · ${tr('closed')}` }))]);
      if (was === null || quiet) return;
      const [before, after] = [was, key].map((k) => new Set(k.split(',').filter(Boolean)));
      const say = (n, text) => showToast(`${closureName(timed.applied[n])} · ${text}`);
      for (const n of after) if (!before.has(n)) say(n, tr('closed until {time}', { time: timed.applied[n].hours[1] }));
      for (const n of before) if (!after.has(n)) say(n, tr('open again'));
      incidentsChanged({ redraw: false }); // (journeys and travel times are worked out again)
    };
    watchClosures();

    const impacts = new Map(); // day type -> estimate (a promise)
    closed = {
      list: closedNowAll.map((c) => ({ key: closureKey(c), name: closureName(c), text: describeClosure(c), hours: c.hours ?? null })),
      reopen: (key) => setClosures(closedNowAll.filter((c) => closureKey(c) !== key)),
      // hours: ['22:00', '06:00'], or null for all day.
      setHours: (key, hours) => setClosures(closedNowAll.map((c) => (closureKey(c) === key ? { ...c, hours: hours && hours[0] !== hours[1] ? hours : undefined } : c))),
      reopenAll: () => setClosures([]),
      // Rough cost of the closures on the simulated day of the week (sim/closureImpact.js, in
      // the estimates worker): a promise of it, or of null; cached.
      impact() {
        const dayStart = Math.floor(clock.time / DAY) * DAY;
        const key = dayKey(Math.floor(clock.time / DAY));
        if (!impacts.has(key)) impacts.set(key, estimate('closure', { dayStart }));
        return impacts.get(key);
      },
    };

    // The overview may already be showing (it is the first panel): show it again with them.
    if (panel.view().kind === 'overview') panel.show({ kind: 'overview' });

    const text = tr('Closed: {list} · trains turn back or run through, passengers find another way', { list: closed.list.map((c) => c.text).join(', ') });
    if (scenario.opened.length) {
      const textEl = banner.querySelector('.scenario-text');
      textEl.textContent = `${textEl.textContent} · ${text}`;
    } else {
      banner.querySelector('.scenario-tag').textContent = tr('Closed');
      banner.querySelector('.scenario-text').textContent = text;
      const exit = banner.querySelector('.scenario-exit');
      exit.textContent = tr('Reopen all');
      exit.addEventListener('click', () => setClosures([]));
      banner.hidden = false;
      wrap.classList.add('has-scenario', 'has-closures');
    }
  }

  // ---- Shareable link: #map=zoom/lat/lng&t=HHMM&station=id | &line=code ----
  let urlTimer = null;
  function writeLink() {
    urlTimer = null;
    // The point in the middle of what you see (beside the panel, and through the 3D tilt),
    // so opening the link again shows the same place.
    const v = viewport.getView();
    const box = wrap.getBoundingClientRect();
    const [fx, fy] = visibleFraction();
    const seen = viewport.toWorld(box.left + box.width * fx, box.top + box.height * fy);
    const [lng, lat] = bounds.unproject(seen.x, seen.y);
    const p = new URLSearchParams();
    p.set('map', `${v.zoom.toFixed(2)}/${lat.toFixed(5)}/${lng.toFixed(5)}`);
    const t = Math.floor((((clock.time % 86400) + 86400) % 86400) / 60);
    p.set('t', `${String(Math.floor(t / 60)).padStart(2, '0')}${String(t % 60).padStart(2, '0')}`);
    p.set('day', WEEKDAYS[((Math.floor(clock.time / DAY) % 7) + 7) % 7].toLowerCase());
    p.set('month', String(month));
    if (hasDates()) p.set('date', dateOf(Math.floor(clock.time / DAY)));
    const view = panel.view();
    if (view.kind === 'station') p.set('station', view.station.id);
    else if (view.kind === 'line') p.set('line', view.code);
    else if (view.kind === 'bus') p.set('bus', view.code);
    else if (view.kind === 'reach') p.set('reach', view.station.id);
    else if (view.kind === 'route') {
      const r = panel.route();
      const end = (x) => (isPoint(x) ? formatPoint(x) : x);
      if (r.from) p.set('from', end(r.from));
      if (r.to) p.set('to', end(r.to));
      if (r.vias.length) p.set('via', r.vias.join(','));
      if (r.stepFree) p.set('stepfree', '1');
      if (r.park) p.set('park', '1');
    } else if (view.kind === 'meet') {
      // (a point as "lat:lng", the commas part the people)
      const ids = panel.meetIds().map((x) => (isPoint(x) ? formatPoint(x).replace(',', ':') : x));
      if (ids.length) p.set('meet', ids.join(','));
    }
    const fleetSpecs = Object.entries(fleets).map(([code, f]) => [code, f.total, f.maintenance].join('-'));
    if (fleetSpecs.length) p.set('fleet', fleetSpecs.join(','));
    if (orders.length) p.set('orders', orders.map((o) => [o.code, o.dir, o.day, o.start].join('-')).join(','));
    if (dispatch.size) p.set('dispatch', [...dispatch].join(','));
    if (openedCodes.size) p.set('open', [...openedCodes].join(','));
    if (drawnRun.length) p.set('draw', encodeDrawn(drawn));
    if (closedNowAll.length) p.set('closed', encodeClosures(closedNowAll));
    if (dwell.size) p.set('dwell', [...dwell].join(','));
    if (eventOn) {
      p.set('event', eventOn.event.id);
      if (eventOn.event.percent !== 100) p.set('attendance', eventOn.event.percent);
      if (eventOn.event.stagger) p.set('stagger', '1');
    }
    if (sea.mode !== 'season') p.set('sea', sea.mode);
    if (pastYear) p.set('year', String(pastYear));
    if (schematicOn || schematicWait) p.set('view', 'schematic');
    if (mapStyle !== 'standard') p.set('style', mapStyle);
    history.replaceState(null, '', `#${p.toString().replaceAll('%2F', '/').replaceAll('%2C', ',').replaceAll('%3A', ':').replaceAll('%7E', '~')}`);
  }
  scheduleUrlUpdate = () => {
    if (!urlTimer) urlTimer = setTimeout(writeLink, 400);
  };

  // Restore the view from the link (after everything exists).
  if (linkState.map) {
    const [x, y] = bounds.project(linkState.map.lng, linkState.map.lat);
    initialView = () => {
      const [fx, fy] = visibleFraction(); // the saved point goes where it was seen
      viewport.flyTo(x, y, linkState.map.zoom, fx, fy, 0);
    };
    initialView();
  }
  if (linkState.station && network.stations.has(linkState.station)) selectStation(network.stations.get(linkState.station), { reveal: !linkState.map });
  else if (linkState.line && network.lines.some((l) => l.code === linkState.line)) {
    selectLine(linkState.line, { frame: false });
    // (A link without a view of its own: the whole line, beside the panel.)
    if (!linkState.map) {
      initialView = () => frameLine(linkState.line, false);
      initialView();
    }
  }
  else if (linkState.bus && network.buses.some((l) => l.code === linkState.bus)) selectBus(linkState.bus, null, { frame: !linkState.map });
  else if (linkState.reach && network.stations.has(linkState.reach)) showReach(network.stations.get(linkState.reach));
  else if (linkState.meet?.length) {
    const person = (id) => {
      if (network.stations.has(id)) return id;
      const p = parsePoint(id.replace(':', ','));
      return p ? makePoint(p.lat, p.lng, p.label ?? undefined, { named: Boolean(p.label) }) : null;
    };
    openMeet({ ids: linkState.meet.map(person) });
  }
  else if (linkState.from || linkState.to) {
    // A station, or a point ("lat,lng").
    const ok = (id) => {
      if (!id) return null;
      if (network.stations.has(id)) return id;
      const p = parsePoint(id);
      return p ? makePoint(p.lat, p.lng, p.label ?? undefined, { named: Boolean(p.label) }) : null;
    };
    openRoute({ from: ok(linkState.from), to: ok(linkState.to), vias: (linkState.via ?? []).filter((id) => network.stations.has(id)), stepFree: linkState.stepFree, park: linkState.park });
  }

  // Schematic map: button, S key, and from the link.
  const schematicButton = document.getElementById('schematic-toggle');
  let schematicToast = 0;
  function toggleSchematic() {
    if (geometry.schematic || schematicOn) {
      setSchematic(!schematicOn);
      return;
    }
    // Not laid out yet: once it is (say so if that takes a moment). Pressed again
    // meanwhile: it stays off.
    schematicWait = !schematicWait;
    clearTimeout(schematicToast);
    if (!schematicWait) return;
    schematicToast = setTimeout(() => showToast(tr('Drawing the schematic map…')), 150);
    prepareSchematic().then(() => {
      clearTimeout(schematicToast);
      if (!schematicWait) return;
      schematicWait = false;
      setSchematic(true);
    });
  }
  schematicButton.addEventListener('click', toggleSchematic);
  if (linkState.schematic) toggleSchematic(); // (once laid out: the map is there meanwhile)

  document.getElementById('route-toggle').addEventListener('click', () => openRoute());
  document.getElementById('meet-toggle').addEventListener('click', () => openMeet({ ids: [null, null] }));
  document.getElementById('draw-toggle').addEventListener('click', () => (drawMode.active() ? showOverview() : startDraw(drawn)));
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'r' || e.key === 'R') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      openRoute();
    }
    if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      openMeet({ ids: [null, null] });
    }
    if ((e.key === 'd' || e.key === 'D') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      if (drawMode.active()) showOverview();
      else startDraw(drawn);
    }
    if (e.key === 'Enter' && drawMode.active() && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) drawCtx.run();
    if ((e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      toggleSchematic();
    }
  });

  // ⌘K: the command palette (ui/palette.js). Its commands are the bar's and the map's buttons
  // and keys, the map styles and the clock's; lines, stations and bus lines open their panel.
  {
    const click = (id) => () => document.getElementById(id).click();
    const cmd = (label, run, more = {}) => ({ label: tr(label), run, ...more });
    const palette = createPalette({
      commands: () => [
        cmd('Plan a route', () => openRoute(), { keys: 'R', icon: '#route-toggle', keywords: 'directions yol tarifi' }),
        ...(saved.get('home') ? [cmd('Go home', () => panel.goTo('home'), { icon: '#route-toggle', keywords: 'ev home' })] : []),
        ...(saved.get('work') ? [cmd('Go to work', () => panel.goTo('work'), { icon: '#route-toggle', keywords: 'iş okul work school' })] : []),
        cmd('Find a meeting point', () => openMeet({ ids: [null, null] }), { keys: 'M', icon: '#meet-toggle' }),
        cmd('Draw your own line', () => (drawMode.active() ? showOverview() : startDraw(drawn)), { keys: 'D', icon: '#draw-toggle' }),
        cmd('The network year by year', click('history-toggle'), { keys: 'Y', icon: '#history-toggle' }),
        cmd('Back to the overview', () => showOverview(), { keys: 'Esc' }),
        cmd('Fit the whole network', () => viewport.fit(undefined, { animate: true }), { keys: '0' }),
        cmd('Stations near me', () => nearMe(), { keys: 'L', icon: '#near-me' }),
        cmd('Schematic map / geographic map', () => toggleSchematic(), { keys: 'S', icon: '#schematic-toggle' }),
        cmd('3D view', click('tilt'), { keys: '3', icon: '#tilt' }),
        cmd('Live camera', click('cinema'), { keys: '⇧T', icon: '#cinema' }),
        cmd('Cinematic tour', click('tour'), { keys: 'T', icon: '#tour' }),
        cmd('Record the day as a video', click('record'), { keys: 'V', icon: '#record' }),
        cmd('Take a picture of the map', click('photo'), { icon: '#photo' }),
        ...[...document.querySelectorAll('#view-panel .map-style button')].map((b) => ({
          label: `${tr('Map style')}: ${b.textContent}`,
          run: () => b.click(),
          icon: '#view-toggle',
          keywords: 'harita stili map style',
        })),
        cmd('Play / pause', () => document.querySelector('.sim-play')?.click(), { keys: 'Space' }),
        ...[...document.querySelectorAll('.sim-speeds button')].map((b) => ({ label: tr('Speed {n}×', { n: b.textContent.replace('×', '') }), run: () => b.click(), keywords: 'speed hız' })),
        cmd('Change theme', click('theme-toggle'), { keywords: 'dark light koyu açık tema theme' }),
        { label: document.querySelector('#lang-toggle .label').textContent, run: click('lang-toggle'), icon: '#lang-toggle', keywords: 'language dil' },
        cmd('Copy link', click('share-link'), { icon: '#share-link' }),
        cmd('Keyboard shortcuts', click('help-toggle'), { keys: '?' }),
      ],
      lines: network.lines.map((l) => ({ code: l.code, label: lineLabel(l.code), name: l.name })),
      stations: [...network.stations.values()],
      buses: [...new Set(network.buses.map((l) => l.code))].map((code) => ({ code, name: busTitle(buses?.names?.[code]) ?? '' })),
      badge: badgeEl,
      onLine: (code) => selectLine(code),
      onStation: (station) => {
        selectStation(station, { reveal: false });
        viewport.flyTo(station.x, station.y, 8, ...freeMiddle());
      },
      onBus: (code) => selectBus(code),
      onSearch: (q) => {
        const input = document.getElementById('search');
        input.value = q;
        input.focus();
        input.dispatchEvent(new Event('input'));
      },
    });
    document.getElementById('palette-toggle').addEventListener('click', () => palette.open());
    for (const k of document.querySelectorAll('.palette-kbd')) k.textContent = PALETTE_KEYS;
  }

  const toast = document.getElementById('toast');
  let toastTimer = null;
  function showToast(text) {
    toast.textContent = text;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), Math.max(2200, text.length * 65)); // (time to read it)
  }
  document.getElementById('share-link').addEventListener('click', async () => {
    writeLink();
    try {
      await navigator.clipboard.writeText(location.href);
      showToast(tr('Link copied — it opens this view at this time'));
    } catch {
      showToast(tr('Copy the address bar to share this view'));
    }
  });

  // ---- Time slider: jump to another time of day ----
  // Trains follow from the timetable at once. Passengers start over: cleared while
  // dragging, and warmed up from the new time when the slider is released.
  function jumpTo(t, final) {
    clock.jump(t);
    watchDay();
    incidents.ensure(t);
    if (sea.ensure(t)) passengers.weatherChanged();
    passengers.reset();
    paxTime = t;
    warmSince = null;
    if (final) warmUp(t);
    statsHistory.length = 0;
    sampleHistory();
    if (panel.view().kind === 'train') showOverview();
    else if (panel.view().kind === 'bus' && panel.view().busId) selectBus(panel.view().code, null, { frame: false }); // (that bus isn't on the way now)
    draw();
    updateCrowding();
    updateDaylight();
    seaWas = undefined; // no toast for weather jumped into or out of
    watchClosures(true);
    updateWeatherLook();
    panel.timeChanged();
    updateReachMap();
    if (final && timeOrigin) updateTimeMap({ force: true }); // journey times changed with the hour
    scheduleUrlUpdate();
  }

  // Breakdowns changed: journeys and travel times are worked out again with the delays.
  function incidentsChanged({ redraw = true } = {}) {
    reach = null;
    updateReachMap();
    panel.timeChanged();
    if (redraw) draw();
  }

  // ---- Loop ----
  function updateCrowding() {
    const levels = new Map();
    for (const id of network.stations.keys()) levels.set(id, passengers.crowdLevel(id));
    map.setCrowding(passengers.waitingCount, levels);
  }

  // The trains, and with the bus layer on the İETT buses between stations (busFleet.js); with
  // it off, the buses of the line in the bus panel.
  function vehicles() {
    const only = showBusVehicles ? null : busShown;
    if (!showBusVehicles && !only) {
      shownBuses = [];
      return trainList;
    }
    // On their streets on the real map; station to station on the schematic one (and morphing).
    const geo = !svg.classList.contains('schematic') && !svg.classList.contains('morphing');
    // (Only the links passing through the view, with a margin; all of them in the 3D view,
    // which shows more than the flat rectangle.)
    shownBuses = busesAt(network, clock.time, geo ? bounds.project : null, geo && !tiltOn ? viewport.visibleBox(0.15) : null, only ? (l) => l.code === only : null);
    return trainList.concat(shownBuses);
  }
  const vehicleById = (id) => trainList.find((x) => x.id === id) ?? shownBuses.find((x) => x.id === id);

  function draw() {
    trainList = sim.trainsAt(clock.time);
    // A journey playing: only the vehicles its people ride.
    const rides = player?.playing() ? player.rides() : null;
    trains.update(rides ? trainList.filter((v) => rides.has(v.id)) : vehicles());
    controls.render(trainList.length);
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
    if (viewport.isAnimating() || following || (riderFollow && riderShown()) || tour || rec || player?.playing()) return 0;
    if (svg.classList.contains('morphing')) return 0;
    if (!clock.playing) return 1000 / PAUSED_FPS;
    return clock.speed >= 10 ? 0 : 1000 / CALM_FPS;
  }
  function frame(now) {
    // (A few ms early still counts: frames don't come exactly on time.)
    if (now - last < frameGap(now) - 4) {
      requestAnimationFrame(frame);
      return;
    }
    const before = clock.time;
    // The first rAF timestamp can precede `last`; never run the clock backwards.
    const dt = Math.max(0, now - last);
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
    updateFollow();
    updateRider();
    runTour(performance.now());
    player?.tick();
    guide?.tick();
    reminders.tick();
    columns?.draw();
    weather.draw(now);
    // Station colors, labels and the panel don't need 60 fps.
    if (now - lastSlowUpdate > PANEL_REFRESH_MS) {
      lastSlowUpdate = now;
      updateCrowding();
      sampleHistory();
      updateDaylight();
      watchDay();
      watchSea();
      watchClosures();
      updateWeatherLook();
      panel.refresh();
      updateReachMap();
      updateTimeMap();
      if (board.isOpen()) board.refresh();
    }
    requestAnimationFrame(frame);
  }

  // Installable app / offline use (sw.js). Service workers need https or localhost.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const firstInstall = !navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (!e.data?.kept) return;
      performance.mark('mi:kept');
      if (firstInstall && e.data.added) showToast(tr('App ready to use offline'));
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
            showToast(tr('A new version is ready: reload the page to open it'));
            keepForOffline();
          });
        });
      })
      .catch((err) => console.warn('Service worker not registered:', err));
  }

  // ---- Timeline: the network year by year (Y or the History button) ----
  const historyLayer = createHistoryLayer(svg, bounds.project);
  const timelineEl = document.getElementById('timeline');
  const timeline = createTimeline(timelineEl, {
    years,
    simulated: pastYear,
    compute: inYear,
    onPreview: (net) => {
      historyLayer.show(net);
      wrap.classList.toggle('history-preview', Boolean(net));
    },
    onOpen: (open) => {
      wrap.classList.toggle('has-timeline', open);
      document.getElementById('history-toggle').setAttribute('aria-pressed', String(open));
      // The preview is drawn on the real map, not the diagram.
      if (open && schematicOn) setSchematic(false);
    },
    // Run another year: rebuild everything from the link (like a what-if scenario).
    onCommit: (year) => {
      writeLink();
      const p = new URLSearchParams(location.hash.slice(1));
      if (year) p.set('year', String(year));
      else p.delete('year');
      p.delete('open');
      // A route, travel-time map or station stays, to compare years (if it existed then).
      showToast(year ? tr('Building the network of {year}…', { year }) : tr('Back to today’s network…'));
      location.hash = p.toString().replaceAll('%2F', '/').replaceAll('%2C', ',');
      location.reload();
    },
  });
  document.getElementById('history-toggle').addEventListener('click', () => timeline.toggle());
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'y' || e.key === 'Y') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      timeline.toggle();
    }
  });
  if (pastYear) timeline.open();

  // The network's history drawn line by line (ui/intro.js), on H.
  const intro = () => playIntro({ svg, wrap, map, lines: network.lines });
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'h' || e.key === 'H') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) intro();
  });

  updateCrowding();
  draw(); // show trains and the clock before the first animation frame
  panel.refresh();
  requestAnimationFrame(frame);
  launch.querySelector('progress').value = 3;
  launch.classList.add('ready');
  setTimeout(() => launch.remove(), 260);
  performance.mark('mi:ready');

  // The streets to walk along (sim/walkgraph.js), fetched once the map is up: then walks to,
  // from and between stations go along them (journeys planned again), drawn that way too.
  const streets = fetch('data/walkgraph.bin')
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => buf && loadWalkGraph(buf)) // (read in a worker)
    .then((ok) => {
      if (!ok) return;
      parkRide?.clear();
      meetSpotList = null;
      map.clearRoads();
      panel.streetsReady();
    })
    .catch((err) => console.warn('No streets to walk along:', err));
  // Where people live and work (sim/access.js): the travel-time view's workplaces and people
  // within reach.
  const people = fetch('data/access.bin')
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => {
      accessCells = buf && readAccess(buf);
      if (accessCells) accessBuf = buf;
      if (accessCells && panel.view().kind === 'reach') panel.refresh();
    })
    .catch((err) => console.warn('No workplaces and people to reach:', err));
  // The roads to drive along (sim/roadgraph.js), after the streets: the car and the taxi in a
  // journey's "Other ways" go along them.
  const roads = fetch('data/roadgraph.bin')
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((buf) => buf && loadRoadGraph(buf)) // (read in a worker)
    .then((ok) => {
      if (!ok) return;
      parkRide?.clear();
      panel.roadsReady();
    })
    .catch((err) => console.warn('No roads to drive along:', err));
  // What the stations have, and the car parks near them.
  if (!pastYear) {
    fetch('data/station-sites.json')
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (!data) return;
        sites = createStationSites(svg, data.sites, network, bounds, (station, e) => {
          if (!viewport.didMove() && !fillRouteAt(e)) selectStation(station);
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
  setTimeout(prepareSchematic, 2000);
  Promise.all([streets, people, roads]).then(() => setTimeout(keepForOffline, 4000));
}

main().catch(showError);
