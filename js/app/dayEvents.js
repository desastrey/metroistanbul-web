// An event day's crowd, and the weather at sea that stops the ferries.

import { dateOf } from '../sim/calendar.js';
import { formatClock } from '../sim/clock.js';
import { audience, EVENTS, eventTrips } from '../sim/events.js';
import { createSeaWeather } from '../sim/seaWeather.js';
import { t as tr } from '../ui/i18n.js';
import { DAY } from './page.js';
import { expose } from '../share.js';

export function createDayEvents(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    sampleHistory, seaChanged, setEvent, setSea, watchSea,
  });
  expose(hub, {
    get eventOn() { return eventOn; },
    get sea() { return sea; },
    get watchClosures() { return watchClosures; }, set watchClosures(v) { watchClosures = v; },
    get seaWas() { return seaWas; }, set seaWas(v) { seaWas = v; },
    get trainList() { return trainList; }, set trainList(v) { trainList = v; },
    get idleList() { return idleList; }, set idleList(v) { idleList = v; },
    get statsHistory() { return statsHistory; },
  });
  const {
    bounds, clock, forecast, incidentsChanged, linkState, map, network, passengers, showToast, sim, start, updateWeatherLook, warmUp,
  } = hub;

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
    hub.scheduleUrlUpdate();
    if (hub.panel?.view().kind === 'overview') hub.panel.show({ kind: 'overview' });
  }
  if (linkState.event) setEvent(linkState.event, linkState.attendance, linkState.stagger);

  // ---- Weather at sea: fog or a gale keeps the ferries (and cable cars) still ----
  // By the month's chances unless the link says otherwise (sim/seaWeather.js).
  const sea = createSeaWeather(sim.services, network.lines, {
    mode: linkState.sea ?? 'season',
    month: hub.month,
    // (A real day whose forecast hasn't come, or won't: a calm one, rather than a storm made up.)
    forecast: (d) => (forecast?.covers(dateOf(d)) ? (forecast.risks(dateOf(d)) ?? []) : null),
  });
  // Boats called off, or running again: the faults and the vehicles' rosters follow (sim/incidents.js), and
  // the passengers.
  hub.boatsChanged = () => {
    hub.incidents.again();
    passengers.weatherChanged();
  };
  hub.forecastChanged = () => {
    sea.restart();
    sea.ensure(clock.time);
    hub.boatsChanged();
    seaWas = undefined;
    updateWeatherLook();
    incidentsChanged({ redraw: false });
    hub.panel?.forecastChanged();
  };
  let watchClosures = () => {}; // closures for part of the day starting and ending (set where they are drawn)
  let seaWas; // the spell on at the last look (undefined: no look yet): toasts when one starts and clears
  // The weather changed (mode, month): passengers, journeys and travel times follow.
  function seaChanged() {
    sea.ensure(clock.time);
    hub.boatsChanged();
    seaWas = undefined;
    updateWeatherLook();
    incidentsChanged(); // journeys and travel times are worked out again
    if (hub.panel?.view().kind === 'overview') hub.panel.show({ kind: 'overview' });
  }
  function setSea(mode) {
    sea.setMode(mode);
    seaChanged();
    // (A kind every day that stops nothing here: say so.)
    if (mode !== 'off' && mode !== 'season' && !sea.on(Math.floor(clock.time / DAY)).some((x) => x.lines.length)) showToast(tr('No ferry line on this network is affected.'));
    hub.scheduleUrlUpdate();
  }
  // Every few frames: the days around the clock, and a toast when a spell starts or clears.
  function watchSea() {
    if (sea.ensure(clock.time)) {
      hub.boatsChanged();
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
  let idleList = []; // the vehicles between two trips (main.js draw)

  // Network totals every 5 simulated minutes, for the overview charts.
  const HISTORY_STEP = 60; // (a simulated minute: the overview's small charts fill within minutes at 1×)
  // (Not called `history`: that would hide window.history, which the shareable link uses.)
  const statsHistory = [];
  function sampleHistory() {
    if (hub.warmSince !== null) return; // (the numbers still filling up aren't the day's)
    const t = clock.time;
    if (statsHistory.length && t - statsHistory.at(-1).t < HISTORY_STEP) return;
    const s = passengers.stats;
    statsHistory.push({ t, waiting: s.waiting, onBoard: s.onBoard, spawned: s.spawned, arrived: s.arrived, travel: s.travelTimeSum, trains: trainList.length });
    if (statsHistory.length > 1440) statsHistory.shift(); // keep one simulated day
  }
  sampleHistory();
}
