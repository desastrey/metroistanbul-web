// The top bar: view options, search, the command palette and help.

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
  // What the other parts use of this one.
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

  // ---- Top bar: view options, search, help ----
  // Before createViewMenu, which applies saved options at once.
  const weather = createWeather(document.getElementById('weather'), document.getElementById('fog'));
  // Rain and fog as chosen in the View menu, and while the weather at sea is on its own look.
  const look = { rain: false, fog: false, sky: true, shown: '' };
  const RAINS = 0.3; // mm an hour: from here on the forecast's rain is drawn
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
        basemap.setNames(on); // the terrain and satellite tiles' own names
      }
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
  // Which colour is which line, on the map (bottom left).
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
  // The map tiles' credit makes a second line on phones: the bar moves up for it (css).
  const tileCredit = document.getElementById('tile-credit');
  const noteCredit = () => wrap.classList.toggle('tile-credited', !tileCredit.hidden);
  new MutationObserver(noteCredit).observe(tileCredit, { attributes: true, attributeFilter: ['hidden'] });
  noteCredit();
  // Phones: the bar at the bottom (index.html .phone-bar) opens what is one tap away on a wide
  // screen. Its Lines opens the legend's box above it (closed when a visit starts).
  (function phoneBar() {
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
      if (does === 'route') document.getElementById('route-toggle').click();
      if (does === 'near') nearMe();
      if (does === 'overview') panelToggle.click();
    });
    // (The map touched: the box goes.)
    document.getElementById('stage').addEventListener('pointerdown', () => phone.matches && hub.lineLegend.isOpen() && showLines(false));
  })();
  createSearch(
    { input: document.getElementById('search'), results: document.getElementById('search-results') },
    [...network.stations.values()],
    badgeEl,
    (station) => {
      selectStation(station, { reveal: false });
      hub.viewport.flyTo(station.x, station.y, 8, ...freeMiddle());
    },
    // A place or street: the map goes there and asks whether to go from or to it (in the route
    // planner it fills the end being chosen: panel.routeEndFor).
    {
      button: document.getElementById('search-go'),
      onNothing: () => hub.showToast(tr('Nothing found')),
      // İETT's bus lines and stops: their panels (while a route is planned, a stop is a place).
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

  // Light over the day: night shade (0 by day, 1 at night) and a warm sunrise / sunset tint,
  // following the sun of the chosen month (sim/sun.js): dark from about an hour after
  // sunset until dawn twilight, about 40 minutes before sunrise.
  function nightness(t) {
    const h = (((t % 86400) + 86400) % 86400) / 3600;
    const { sunrise, sunset } = hub.sun;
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
      // Open or close a line under construction: rebuild everything from the link.
      onToggleOpen: (code) => {
        const next = new Set(openedCodes);
        if (next.has(code)) next.delete(code);
        else next.add(code);
        setScenario([...next]);
      },
    },
  );
}
