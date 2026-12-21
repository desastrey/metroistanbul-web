// Side panel (bottom sheet on narrow screens) with these views:
//   overview  — network-wide passenger statistics, busiest stations, fullest trains
//   station   — waiting passengers, next train arrivals, lines and neighbors
//   train     — line, direction, occupancy, next station
//   line      — a line's trains, service and stations
//   bus       — an İETT bus line between rail stations (busPanel.js), and a bus of it
//   route     — journey planner
//   reach     — travel times from a station (and, in a what-if scenario, time saved)
//   meet      — the fairest station for 2–4 people to meet
//
// Each view has a static part (built once) and a live part that refresh() re-renders
// a few times per second. The live part is only replaced when its content changed,
// so links in it stay clickable.

import { driveTrain, insideStation, railWays, passengerMode, underground } from './railViews.js';
import { carCount } from '../render/trainRenderer.js';
import { carLoads } from '../model/train.js';
import { dispatchStats, signalStates, nextSlot } from '../sim/dispatch.js';
import { crowdColor, REACH_BANDS, reachBand, SAVED_BANDS, savedBand } from '../render/mapRenderer.js';
import { readFault } from '../data/faults.js';
import { DAY, scheduledStarts, hasNightService, nextArrivals, nextStart, serviceAt, serviceHoursOn, usualGap, weekdayOf } from '../sim/scheduler.js';
import { BUS, HEADWAY_BANDS, NIGHT_SERVICE, RIDERSHIP } from '../sim/config.js';
import { SLOT } from '../sim/loads.js';
import { WALK_M_PER_MIN, isPoint, metresBetween, onOwn, walkLinks } from '../sim/points.js';
import { ASIA, EUROPE, MODES } from '../sim/crossings.js';
import { END, START } from '../sim/planner.js';
import { PEOPLE_COLORS } from '../render/journeyPlayer.js';
import { FUEL_PRICE, PARK_HOURS, PARK_MINUTES, TAXI, TOLLS, bikeTrip, parkingAt, taxiTrip, transitCO2, walkTrip } from '../sim/car.js';
import { lang, monthName, t, tn, tp, weekdayName, weekdayShort } from './i18n.js';
import { commuteOf, waysOn } from '../sim/commute.js';
import { fareBack, fareOf, isFree, monthCost } from '../sim/fares.js';
import { demandFactor } from '../sim/demand.js';
import { dayTypeOf } from '../sim/ridership.js';
import { formatCount, formatEta, formatTL, incidentLabel, incidentPlace, lineLabel, textOn, transferLabel, uniqueByLabel, vehicleName, vehicleOf, vehiclesName } from './labels.js';
import { formatClock } from '../sim/clock.js';
import { createSearch } from './topbar.js';
import { ICONS } from './icons.js';
import { createMarey } from './marey.js';
import { createBusView } from './busPanel.js';
import { createMyPlaces } from './myPlaces.js';
import { createHolidayPanel } from './holidayPanel.js';
import { liftsOnTheWay, liftsToAvoid } from '../data/facilities.js';
import { MIN_WAY, PARK, PD_HALF_UNTIL, fromPark, parkFee } from '../sim/parkRide.js';
import { busBoard } from '../sim/buses.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const hhmm = (t) => formatClock(t).slice(0, 5);

// "Runs 06:00 – 00:00 (Fri and Sat nights all night, every 20 min); less often outside the
// weekday 07–10 and 16–20 peaks and at weekends." / "Runs day and night; …".
function serviceHoursText(svc) {
  if (svc.timetabled && svc.line.timetableFrom) return officialHoursText(svc);
  if (svc.timetabled) {
    // Şehir Hatları's departures: first and last boat each kind of day, and how many.
    const names = { weekday: 'weekdays', saturday: 'Saturdays', sunday: 'Sundays' };
    const parts = Object.entries(names).map(([kind, name]) => {
      const hm = serviceHoursOn(svc.line, kind);
      if (!hm) return t(`not on ${name}`);
      const n = ['0', '1'].reduce((a, d) => a + (svc.line.timetable[d]?.[kind]?.length ?? 0), 0);
      return `${t(`${name} {from} – {to}`, { from: hhmm(hm[0]), to: hhmm(hm[1]) })} (${tn(n, '{n} boat', '{n} boats')})`;
    });
    return t('By the Şehir Hatları schedule: {days}.', { days: parts.join(', ') });
  }
  const [open, close] = svc.hours;
  let hours = close - open >= DAY ? t('Runs day and night') : t('Runs {from} – {to}', { from: hhmm(open), to: hhmm(close) });
  // Days with hours of their own (lines.json "days"): "not on Sundays", "Saturdays 17:55 – 18:10".
  const days = { weekday: 'weekdays', friday: 'Fridays', saturday: 'Saturdays', sunday: 'Sundays' };
  const clock = (hm) => hm.replace(/^(\d+)/, (h) => String(Number(h) % 24).padStart(2, '0')); // 25:20 -> 01:20
  const own = Object.entries(svc.line.days ?? {}).map(([day, hm]) =>
    hm === false ? t(`not on ${days[day]}`) : t(`${days[day]} {from} – {to}`, { from: clock(hm[0]), to: clock(hm[1]) }),
  );
  if (own.length) hours += ` (${own.join(', ')})`;
  if (close - open < DAY && hasNightService(svc.line)) {
    const nights = NIGHT_SERVICE.weekdays.map((w) => weekdayShort(w)).join(t(' and '));
    hours += t(' ({nights} nights all night, every {n} min)', { nights, n: Math.round(Math.max(svc.headway, NIGHT_SERVICE.headway) / 60) });
  }
  const pad = (n) => String(n).padStart(2, '0');
  const peaks = HEADWAY_BANDS.weekday.filter((b) => b.factor === 1).map((b) => `${pad(b.from)}–${pad(b.to)}`);
  return t('{hours}; less often outside the weekday {peaks} peaks, and at weekends.', { hours, peaks: peaks.join(t(' and ')) });
}

// "By Metro İstanbul's timetable (18 December 2026), both ways together: weekdays 05:57 – 00:00,
// 405 trips; Saturdays …; Sundays …. All night after Friday and Saturday, every 30 min."
function officialHoursText(svc) {
  const { line } = svc;
  // (All the patterns of a line with several.)
  const timetables = [line.timetable, ...(line.services ?? []).map((p) => p.timetable)].filter(Boolean);
  const ways = timetables.flatMap((tt) => Object.values(tt));
  const night = hasNightService(line) ? usualGap(svc, 'friday', 25, 29) : null;
  const names = { weekday: 'weekdays', saturday: 'Saturdays', sunday: 'Sundays' };
  const days = Object.entries(names).map(([kind, name]) => {
    // (The night metro's trains, after midnight, are told apart at the end.)
    const times = ways.flatMap((way) => way[kind] ?? []).filter((m) => !night || m * 60 <= DAY);
    if (!times.length) return t(`not on ${name}`);
    const span = t(`${name} {from} – {to}`, { from: hhmm(Math.min(...times) * 60), to: hhmm(Math.max(...times) * 60) });
    return `${span}, ${t('{n} trips', { n: formatCount(times.length) })}`;
  });
  const date = new Date(`${line.timetableFrom}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' });
  const said = t(ways.length > 1 ? 'By Metro İstanbul’s schedule ({date}), both ways together: {days}.' : 'By Metro İstanbul’s schedule ({date}): {days}.', { date, days: days.join('; ') });
  return said + (night ? t(' All night after Friday and Saturday, every {n} min.', { n: Math.round(night / 60) }) : '');
}

// How often a service runs and how long its trip takes: by a timetable, in the peaks and in the
// middle of the day.
function howOften(svc) {
  const m = Math.round(svc.profile.duration / 60);
  const min = (gap) => (gap === null ? null : Math.round(gap / 60));
  if (!svc.timetabled) return t('every {n} min at peak · {m} min trip', { n: min(svc.headway), m });
  if (!svc.line.timetableFrom) return t('usually every {n} min · {m} min trip', { n: min(svc.headway), m });
  const n = min(svc.headway);
  const k = min(usualGap(svc, 'weekday', 11, 15));
  return k === null || k === n ? t('every {n} min · {m} min trip', { n, m }) : t('every {n} min at peak, {k} at midday · {m} min trip', { n, k, m });
}

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') for (const [name, value] of Object.entries(v)) name.startsWith('--') ? node.style.setProperty(name, value) : (node.style[name] = value);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) node[k] = v;
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// An icon (icons.js) in a span, for a button or a row.
const ico = (name, className = 'ico') => h('span', { className, innerHTML: ICONS[name] });

// The heading of one of the overview's parts that open: an icon in its colour, the name, and
// anything else (a figure) on the right; css draws the chevron.
const rowSummary = (icon, label, ...extra) =>
  h('summary', {}, ico(icon, `sum-icon sum-${icon}`), h('span', { className: 'sum-text' }, h('span', {}, label), ...extra));

// A station's name where there is little room for it: "Sabiha Gökçen Hvl." (in full in the title).
const shortName = (name) => (name.length > 20 ? name.replace('Havalimanı', 'Hvl.') : name);

// The kind of day whose passengers a time has (ridership.js).
const dayWords = (x) => [t('on a weekday'), t('on a Saturday'), t('on a Sunday'), t('on a religious holiday'), t('on a national holiday'), t('on the eve of a religious holiday')][dayTypeOf(x)];

// Replace el's children only if the rendered HTML differs.
function patch(el, nodes) {
  const tmp = document.createElement('div');
  tmp.append(...nodes.flat().filter(Boolean));
  if (tmp.innerHTML !== el.innerHTML) el.replaceChildren(...tmp.childNodes);
}

// "36%" (English) / "%36" (Turkish).
const pct = (v) => t('{p}%', { p: Math.round(v) });
// Million US dollars, rounded: "~$850 million", "~$1.4 billion".
const money = (m) =>
  m >= 1000
    ? t('~${n} billion', { n: (m / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) })
    : t('~${n} million', { n: Math.round(m >= 100 ? m / 10 : m) * (m >= 100 ? 10 : 1) });

// A ranked list's row (.rank li): its value against the largest, as the bar under it (css),
// in a colour of its own if given.
const rankBar = (value, max, color) => ({ '--share': Math.max(0, Math.min(1, max > 0 ? value / max : 0)).toFixed(3), ...(color ? { '--rank-bar': color } : {}) });

// Green → yellow → red for 0 → 1.
const loadColor = (ratio) => `hsl(${Math.round(120 * (1 - Math.min(1, ratio)))} 75% 45%)`;

/**
 * ctx: {
 *   network, services, passengers,
 *   now(): sim time, trains(): current train list (from simulation.trainsAt)
 * }
 * handlers: { onSelectStation(station) (brought into view), onSelectTrain(tripId), onOverview(), onClose() }
 */
export function createSidePanel(root, ctx, handlers) {
  const { network, services, passengers } = ctx;
  const { stations, lines } = network;
  const lineByCode = new Map(lines.map((l) => [l.code, l]));
  const svcById = new Map(services.map((s) => [s.id, s]));
  const dirLabel = (svc) => (svc.loop ? t('↻ loop') : `→ ${svc.terminus.name}`);
  // End of the line in a direction (what the platform sign says), for grouping patterns.
  const lineEnd = (line, dir) => stations.get(dir === 0 ? line.stationIds.at(-1) : line.stationIds[0]);

  // (replaceChildren would turn a null child into the text "null".)
  // (first, the grip a phone's bottom sheet is dragged by: sheet.js; hidden on wide screens)
  const grip = h('div', { className: 'sheet-grip', role: 'button', tabIndex: 0, ariaLabel: t('Resize panel') });
  const setRoot = (...nodes) => root.replaceChildren(grip, ...nodes.filter(Boolean));

  let view = { kind: 'overview' };
  let liveEl = null;
  const NOTES_KEY = 'metroistanbul.overviewNotes';
  let notesOpen = (() => { try { return localStorage.getItem(NOTES_KEY) === '1'; } catch { return false; } })();

  // Counters move smoothly towards new values instead of jumping (refresh runs ~4×/s).
  const shown = new Map();
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function smooth(key, target) {
    const prev = shown.get(key);
    let v = target;
    if (prev !== undefined && !reducedMotion()) {
      v = prev + (target - prev) * 0.45;
      if (Math.abs(target - v) < 1) v = target;
    }
    shown.set(key, v);
    return Math.round(v);
  }
  const count = (key, target) => formatCount(smooth(key, target));

  // Delegated clicks for links inside live content (they get re-rendered).
  root.addEventListener('click', (e) => {
    const st = e.target.closest('[data-station]');
    if (st) return handlers.onSelectStation?.(stations.get(st.dataset.station));
    const tr = e.target.closest('[data-trip]');
    if (tr) return handlers.onSelectTrain?.(tr.dataset.trip);
    const ln = e.target.closest('[data-line]');
    if (ln) return handlers.onSelectLine?.(ln.dataset.line);
    const bus = e.target.closest('[data-bus]');
    if (bus) return handlers.onSelectBus?.(bus.dataset.bus);
    // Breakdown buttons in the train view (live content).
    const brk = e.target.closest('[data-breakdown]');
    if (brk) return ctx.breakDown?.(brk.dataset.trip2, Number(brk.dataset.breakdown));
    const fix = e.target.closest('[data-resolve]');
    if (fix) return ctx.resolve?.(Number(fix.dataset.resolve));
    // The overview's (i): where its figures come from, shown or not (remembered).
    if (e.target.closest('[data-notes]')) {
      notesOpen = !notesOpen;
      try { localStorage.setItem(NOTES_KEY, notesOpen ? '1' : '0'); } catch {}
      if (view.kind === 'overview' && liveEl) patchOverview();
    }
  });

  // ---- Breakdowns: the incidents still holding vehicles up, as a list ----
  // "M2 · Vehicle failure · Şişli – Gayrettepe · moves on in 6 min · 3 more held up behind".
  function disruptions(list, now0) {
    if (!list.length) return null;
    return h(
      'section',
      { className: 'disruptions' },
      h('h3', {}, t('Disruptions')),
      h(
        'ul',
        { className: 'incident-list' },
        list.map((inc) => {
          const stopped = now0 < inc.t1;
          let status = stopped
            ? t('moves on in {eta}', { eta: formatEta(inc.t1 - now0) })
            : t('delays clearing · normal again in about {n} min', { n: Math.max(1, Math.round((inc.clearsAt - now0) / 60)) });
          if (stopped && inc.queue) status += tn(inc.queue, ' · {n} more held up behind', ' · {n} more held up behind');
          return h(
            'li',
            { className: `incident${stopped ? '' : ' clearing'}` },
            h('div', { className: 'incident-head' }, badge(inc.line.code), h('strong', {}, incidentLabel(inc.kind))),
            h('div', { className: 'incident-place' }, stopped ? h('button', { type: 'button', className: 'link', dataset: { trip: inc.tripId } }, incidentPlace(inc)) : incidentPlace(inc)),
            h('div', { className: 'incident-meta' }, status),
          );
        }),
      ),
    );
  }

  const badge = (code) => {
    const color = lineByCode.get(code).color;
    return h('span', { className: 'badge', style: { background: color, color: textOn(color) } }, lineLabel(code));
  };
  // An İETT bus line's badge; clickable (its panel) where the simulation has the line.
  const hasBus = (code) => (network.buses ?? []).some((l) => l.code === code);
  const busBadge = (code, link = true) =>
    link && hasBus(code)
      ? h('button', { type: 'button', className: 'badge badge-bus', dataset: { bus: code }, title: t('İETT bus {code}', { code }) }, code)
      : h('span', { className: 'badge badge-bus' }, code);
  // The weather at sea stopping any of these lines now (sim/seaWeather.js): a notice, or null.
  function seaNotice(codes) {
    const now = ctx.sea?.now();
    const hit = now ? codes.filter((c) => now.lines.includes(c)) : [];
    if (!hit.length) return riskNotice(codes);
    return h(
      'section',
      { className: 'disruptions sea-notice' },
      h('h3', {}, t('Disruptions')),
      h('p', {}, hit.flatMap((c) => [badge(c), ' ']), t('{weather}: no departures until {time}.', { weather: t(now.kind.name), time: hhmm(now.t1) })),
      now.peak === undefined ? null : h('p', { className: 'p-note muted' }, t('By the forecast, which makes cancellations likely; Şehir Hatları decides.')),
    );
  }
  const until24 = (x) => (x % DAY === 0 ? '24:00' : hhmm(x)); // (a spell's end at midnight)
  // "gusts up to 72 km/h", "sight down to 300 m"
  const peakText = (x) => (x.kind.id === 'fog' ? t('sight down to {n} m', { n: Math.round(x.peak / 50) * 50 }) : t('gusts up to {n} km/h', { n: Math.round(x.peak) }));
  // The forecast (data/weather.js) says boats of these lines may be cancelled, between two times (from
  // now to the end of the day without them): a notice, or null.
  function riskNotice(codes, from = ctx.now(), to = (Math.floor(from / DAY) + 1) * DAY) {
    const list = (ctx.sea?.risks(from) ?? []).filter((x) => x.t1 > from && x.t0 < to && x.lines.some((c) => codes.includes(c)));
    if (!list.length) return null;
    return h('section', { className: 'disruptions sea-notice' },
      h('h3', {}, t('Weather at sea')),
      list.map((x) => h('p', {}, codes.filter((c) => x.lines.includes(c)).flatMap((c) => [badge(c), ' ']),
        t(x.likely ? '{weather} {a}–{b}, {peak}: boats are likely to be canceled.' : '{weather} {a}–{b}, {peak}: boats may be canceled.', { weather: t(x.kind.name), a: hhmm(x.t0), b: until24(x.t1), peak: peakText(x) }))),
      h('p', { className: 'p-note muted' }, t('Forecast: Open-Meteo. Şehir Hatları decides; check its announcements.')));
  }
  // The same for a journey's boats, while it is on them.
  function seaRiskOf(plan) {
    for (const leg of plan.legs) {
      const notice = leg.kind === 'ride' && riskNotice([leg.line.code], leg.board, leg.arrive);
      if (notice) return notice;
    }
    return null;
  }
  // Today's service changes on these lines (lines.json serviceChanges: a stretch shut for
  // repairs, how the line runs meanwhile).
  function worksNotice(codes) {
    const list = (ctx.serviceChanges ?? []).filter((w) => codes.some((c) => w.codes.includes(c)));
    if (!list.length) return null;
    return h(
      'section',
      { className: 'disruptions works-notice' },
      h('h3', {}, t('Service change')),
      list.flatMap((w) => {
        const said = (liveNow()?.lines ?? []).filter((x) => w.reported && x.line === lineLabel(w.line));
        return [
          h('p', {}, badge(w.line), ' ', w.text, isOver(w) ? ` ${t('Metro İstanbul no longer lists it: it may be over.')}` : null),
          ...said.map((x) => h('p', { className: 'p-note muted' }, `${x.since ? t('Metro İstanbul, {when}:', { when: liveDate(x.since) }) : 'Metro İstanbul:'} `, h('span', { lang: 'tr' }, x.text))),
        ];
      }),
    );
  }

  // Closures for part of the day on these lines or at this station (sim/timedClosures.js): their
  // hours, and whether it is shut now.
  function timedNotice(codes, station = null) {
    const names = new Set(codes.map(lineLabel));
    const list = (ctx.closures?.timed() ?? []).filter((c) => (c.station ? c.station === station?.id || (!station && c.lines.some((code) => names.has(lineLabel(code)))) : names.has(lineLabel(c.line))));
    if (!list.length) return null;
    return h(
      'section',
      { className: 'disruptions works-notice' },
      h('h3', {}, t('Closed for part of the day')),
      list.map((c) => h('p', {}, h('strong', {}, c.name), ' · ', c.on ? t('closed now, until {time}', { time: c.hours[1] }) : t('closed {from}–{to}', { from: c.hours[0], to: c.hours[1] }))),
    );
  }
  // A journey from or to a station that is shut when it would be used (the planner goes by another).
  function shutNotice(plan) {
    const list = [[route.from, plan.depart], [route.to, plan.arrive]].filter(([id, at]) => typeof id === 'string' && ctx.closures?.isShut(id, at));
    if (!list.length) return null;
    return h('section', { className: 'disruptions works-notice' }, h('h3', {}, t('Closed for part of the day')),
      list.map(([id]) => h('p', {}, t('{name} is closed at that hour: the journey uses the stations around it.', { name: stations.get(id).name }))));
  }
  // All day or between two times, to choose for a closure: value ['22:00', '06:00'] or null;
  // onChange(value) when it is changed.
  function hoursPicker(value, onChange) {
    let last = value ?? ['22:00', '06:00'];
    const box = h('div', { className: 'hours-picker' });
    const draw = () => {
      const seg = (on, label, set) => h('button', { type: 'button', className: `seg-btn${on ? ' on' : ''}`, ariaPressed: String(on), onclick: () => { value = set; draw(); onChange(value); } }, label);
      const time = (i, label) => h('input', {
        type: 'time', className: 'route-time', step: 300, value: value[i], ariaLabel: label,
        onchange: (e) => {
          if (!e.target.value) return;
          last = value.map((x, k) => (k === i ? e.target.value : x));
          value = last;
          onChange(value);
        },
      });
      box.replaceChildren(
        h('div', { className: 'seg', role: 'group', ariaLabel: t('When') }, seg(!value, t('All day'), null), seg(Boolean(value), t('Between two times'), last)),
        ...(value ? [h('div', { className: 'hours-times' }, time(0, t('Closes at')), h('span', { ariaHidden: 'true' }, '–'), time(1, t('Opens at')), h('span', { className: 'muted' }, t('every day')))] : []),
      );
    };
    draw();
    return box;
  }

  // ---- Metro İstanbul's lines right now (data/live.js): real, not the simulation's ----
  // Lines go by the name the service gives them (M7), which the parts of a line here (M7W2)
  // and M2's Seyrantepe shuttle share (lineLabel). Its texts are in Turkish only.
  const liveNow = () => ctx.live?.now() ?? null;
  const liveBadge = (name) => {
    const line = lines.find((l) => lineLabel(l.code) === name);
    return line ? badge(line.code) : h('span', { className: 'badge live-other' }, name);
  };
  // A service change of ours that the service used to list and doesn't any more.
  const isOver = (w) => w.reported && liveNow() !== null && !liveNow().lines.some((x) => x.line === lineLabel(w.line));
  const locale = lang === 'tr' ? 'tr-TR' : 'en-US';
  const inIstanbul = (ms, opts) => new Date(ms).toLocaleString(locale, { timeZone: 'Europe/Istanbul', ...opts });
  const liveTime = (ms) => inIstanbul(ms, { hour: '2-digit', minute: '2-digit' });
  // "today 10:28" ("today" without the time), "7 December"
  function liveDate(ms, time = true) {
    const day = (x) => inIstanbul(x, { year: 'numeric', month: '2-digit', day: '2-digit' });
    if (day(ms) === day(Date.now())) return time ? t('today {time}', { time: liveTime(ms) }) : t('today');
    return inIstanbul(ms, { day: 'numeric', month: 'long' });
  }
  const liveItem = (x) =>
    h('li', { className: 'live-item' }, liveBadge(x.line), h('div', {}, h('span', { lang: 'tr' }, x.text), x.since ? h('span', { className: 'live-when' }, t('updated {when}', { when: liveDate(x.since) })) : null, tryFault(x)));

  // "Try it in the simulation": a disruption of the service closed here from when it was announced
  // (timedClosures.js), the stretch read from its sentence (data/faults.js) to be checked first. In the
  // overview the form opens under it; elsewhere the button leads there. Not for a line whose
  // service change runs here already (worksNotice).
  let trying = null; // { name: the line's, line, kind, a, b, hours }
  const tryLine = (x) => {
    if (!ctx.closures?.can() || (ctx.serviceChanges ?? []).some((w) => w.reported && lineLabel(w.line) === x.line)) return null;
    return lines.filter((l) => lineLabel(l.code) === x.line).sort((p, q) => q.stationIds.length - p.stationIds.length)[0] ?? null;
  };
  const clockTime = (ms) => {
    const [hr, m] = new Date(ms).toLocaleTimeString('en-US', { hourCycle: 'h23', timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' }).split(':').map(Number);
    return `${String(hr).padStart(2, '0')}:${String(m - (m % 5)).padStart(2, '0')}`;
  };
  function tryFault(x) {
    const line = tryLine(x);
    if (!line) return null;
    if (view.kind === 'overview' && trying?.name === x.line) return tryForm(line);
    if (ctx.closures.timed().some((c) => [...(c.station ? c.lines : []), c.line].some((code) => code && lineLabel(code) === x.line))) return h('span', { className: 'live-when' }, t('Closed in the simulation too'));
    return h('button', { type: 'button', className: 'link-button live-try', onclick: () => {
      const { kind, a, b } = readFault(x.text, line.stationIds.map((id) => stations.get(id)));
      // From when it was announced, if that was today; for two hours from now, as nobody says how long.
      const since = x.since && x.since <= Date.now() && Date.now() - x.since < 12 * 3600e3 ? x.since : Date.now();
      trying = { name: x.line, line: line.code, kind, a, b, hours: [clockTime(since), clockTime(Date.now() + 2 * 3600e3)] };
      if (view.kind !== 'overview') handlers.onOverview?.();
      else fillLive();
      liveBox.open = true;
      liveBox.querySelector('.try-form')?.scrollIntoView({ block: 'nearest' });
    } }, t('Try it in the simulation'));
  }
  function tryForm(line) {
    const said = {
      stretch: t('The stretch is as the announcement says. Check it before closing.'),
      station: t('The station is as the announcement says. Check it before closing.'),
      line: t('The announcement says the whole line is closed.'),
      late: t('The announcement speaks of delays, not of a closed stretch: the whole of it is chosen. Pick the part to try without trains.'),
      unknown: t('The announcement doesn’t say which part is closed: the whole line is chosen. Pick the stretch.'),
    };
    const pick = (key, label) => h('label', {}, h('span', { className: 'muted' }, label), h('select', { className: 'lp-period', onchange: (e) => (trying[key] = e.target.value) },
      line.stationIds.map((id) => h('option', { value: id, selected: id === trying[key] }, stations.get(id).name))));
    return h('div', { className: 'try-form' },
      h('p', { className: 'p-note muted' }, said[trying.kind]),
      h('div', { className: 'try-ends' }, pick('a', t('From station')), pick('b', t('To station'))),
      hoursPicker(trying.hours, (v) => (trying.hours = v)),
      h('div', { className: 'p-actions' },
        h('button', { type: 'button', className: 'btn btn-primary', onclick: () => {
          const { a, b, hours } = trying;
          ctx.closures.tryNow({ ...(a === b ? { station: a } : { line: line.code.replace(/P\d+$/, ''), a, b }), ...(hours ? { hours } : {}) });
        } }, t('Close it now')),
        h('button', { type: 'button', className: 'btn', onclick: () => { trying = null; fillLive(); } }, t('Cancel')),
      ),
      h('p', { className: 'p-note muted' }, t('The clock goes to now, and the overview shows which lines its passengers move to.')),
    );
  }
  const liveNews = (x) =>
    h('details', { className: 'live-news' },
      h('summary', {}, h('span', { lang: 'tr' }, x.title), x.date ? h('span', { className: 'live-when' }, liveDate(x.date, false)) : null),
      h('div', { className: 'live-text', lang: 'tr' }, x.text.map((p) => h('p', {}, p))));

  // What is wrong now on any of these lines, for the line, station and route views; or null.
  // known: without the lines whose service change the view shows (worksNotice says it there).
  function liveNotice(codes, known = false) {
    const names = new Set(codes.map(lineLabel));
    if (known) for (const w of ctx.serviceChanges ?? []) if (w.reported) names.delete(lineLabel(w.line));
    const list = (liveNow()?.lines ?? []).filter((x) => names.has(x.line));
    if (!list.length) return null;
    return h('section', { className: 'disruptions live-notice' }, h('h3', {}, t('Right now, from Metro İstanbul')), h('ul', { className: 'live-list' }, list.map(liveItem)));
  }
  // A line's announcements of the last month, under what is live in its view (those open
  // stay open: filled in when the view is shown and when the service says something new).
  const NEWS_DAYS = 30;
  let newsBox = null;
  function fillLineNews(code) {
    const list = (liveNow()?.news ?? []).filter((x) => x.lines.includes(lineLabel(code)) && x.date !== null && Date.now() - x.date < NEWS_DAYS * DAY * 1000);
    newsBox.hidden = !list.length;
    newsBox.replaceChildren(...(list.length ? [h('h3', {}, t('Announcements')), ...list.map(liveNews)] : []));
  }

  // The overview's row: the lines with something wrong as badges; open, what it is and the
  // announcements. Hidden when the service can't be reached.
  const LIVE_KEY = 'metroistanbul.liveOpen';
  let liveBox = null;
  function liveSection() {
    liveBox = null;
    if (!ctx.live) return null;
    let open = Boolean(trying);
    try { open ||= localStorage.getItem(LIVE_KEY) === '1'; } catch {}
    liveBox = h('details', { className: 'event-day live-lines', open, ontoggle: (e) => { try { localStorage.setItem(LIVE_KEY, e.target.open ? '1' : '0'); } catch {} } });
    fillLive();
    return liveBox;
  }
  function fillLive() {
    const now = liveNow();
    const bad = now?.lines ?? [];
    liveBox.hidden = ctx.live.state() === 'none';
    liveBox.classList.toggle('bad', bad.length > 0);
    const sum = !now
      ? h('span', { className: 'cx-sum muted' }, t('Asking Metro İstanbul…'))
      : bad.length
        ? h('span', { className: 'cx-sum live-sum' }, h('span', { className: 'muted' }, t('Disruption:')), uniqueNames(bad).map(liveBadge))
        : h('span', { className: 'cx-sum muted' }, t('All its lines run as usual'));
    liveBox.replaceChildren(
      rowSummary('live', t('Lines right now'), sum),
      ...(now
        ? [
            bad.length ? h('ul', { className: 'live-list' }, bad.map(liveItem)) : null,
            now.news.length ? h('div', { className: 'live-sub' }, t('Announcements')) : null,
            ...now.news.map(liveNews),
            ...outOfOrder(),
            h('p', { className: 'p-note muted' }, t('From Metro İstanbul, at {time}; nothing on Marmaray, Metrobüs or the ferries. The simulation doesn’t follow the day’s faults by itself.', { time: liveTime(now.at) })),
          ].filter(Boolean)
        : []),
    );
  }
  const uniqueNames = (list) => [...new Set(list.map((x) => x.line))];
  // Its tile in the overview's grid: how many lines have something wrong, and which (its title).
  function fillLiveTile() {
    const tile = root.querySelector('.tile-live');
    if (!tile) return;
    const bad = uniqueNames(liveNow()?.lines ?? []);
    tile.querySelector('.tile-count')?.remove();
    if (bad.length) tile.append(h('b', { className: 'tile-count' }, String(bad.length)));
    tile.title = bad.length ? `${t('Disruption:')} ${bad.join(', ')}` : '';
    syncTiles();
  }

  // ---- Lifts and escalators: what a station has (data/facilities.js), what is out of order now ----
  const equipment = () => ctx.live?.equipment() ?? null;
  const facilities = () => ctx.facilities?.() ?? null;
  const EQUIPMENT = {
    lift: (n) => tn(n, '{n} elevator', '{n} elevators'),
    escalator: (n) => tn(n, '{n} escalator', '{n} escalators'),
    walkway: (n) => tn(n, '{n} moving walkway', '{n} moving walkways'),
  };
  const STATES = { fault: () => t('out of order'), works: () => t('being overhauled'), off: () => t('not in use') };
  // "since 14 April" (with the year when it isn't this one).
  function sinceDate(ms) {
    const year = (x) => inIstanbul(x, { year: 'numeric' });
    const date = inIstanbul(ms, { day: 'numeric', month: 'long', ...(year(ms) === year(Date.now()) ? {} : { year: 'numeric' }) });
    return t('since {date}', { date });
  }
  // Faults (data/facilities.js faults) as rows: one for each line, kind and state.
  function faultGroups(list) {
    const groups = new Map();
    for (const x of list) {
      const key = `${x.line}|${x.kind}|${x.state}`;
      const g = groups.get(key) ?? groups.set(key, { ...x, n: 0, since: null }).get(key);
      g.n++;
      if (x.since && (!g.since || x.since < g.since)) g.since = x.since;
    }
    return [...groups.values()];
  }
  const faultText = (g) => `${EQUIPMENT[g.kind](g.n)} ${STATES[g.state]()}`;
  const faultSince = (g) => (g.since ? (g.n > 1 ? t('the longest {since}', { since: sinceDate(g.since) }) : sinceDate(g.since)) : null);

  // The station's lifts, escalators, toilets, prayer and baby rooms, line by line, and under them
  // what is out of order now. Nothing for a station the service has nothing about.
  const ROOMS = { w: () => t('restrooms'), m: () => t('prayer room'), b: () => t('baby room') };
  function facilitiesSection(station) {
    const list = facilities()?.of(station.id) ?? [];
    const faults = faultGroups(facilities()?.faults(equipment(), station.id) ?? []);
    if (!list.length && !faults.length) return null;
    const names = [...new Set([...list, ...faults].map((x) => x.line))];
    return h('section', { className: 'facilities' },
      h('h3', {}, t('At this station')),
      h('ul', { className: 'live-list' }, names.map((name) => {
        const has = list.find((x) => x.line === name);
        const parts = has ? [has.lifts ? EQUIPMENT.lift(has.lifts) : null, has.escalators ? EQUIPMENT.escalator(has.escalators) : null, ...[...has.rooms].map((r) => ROOMS[r]?.())].filter(Boolean) : [];
        return h('li', { className: 'live-item' }, liveBadge(name), h('div', {},
          parts.length ? h('div', {}, parts.join(' · ')) : null,
          faults.filter((g) => g.line === name).map((g) => h('div', { className: 'fault' }, faultText(g), faultSince(g) ? h('span', { className: 'live-when' }, ` · ${faultSince(g)}`) : null))));
      })),
      equipment()
        ? h('p', { className: 'p-note muted' }, t('From Metro İstanbul; what is out of order, at {time}. It names an elevator only by a code, so which one isn’t known.', { time: liveTime(equipment().at) }))
        : h('p', { className: 'p-note muted' }, t('From Metro İstanbul.')));
  }

  // The overview's rows: every station with a lift out of order now, and with an escalator or a
  // moving walkway (those open stay open while the list is filled in again).
  const openKinds = new Set();
  function outOfOrder() {
    const all = (facilities()?.faults(equipment()) ?? []).filter((x) => stations.has(x.id));
    const row = (key, label, kinds) => {
      const list = all.filter((x) => kinds.includes(x.kind));
      if (!list.length) return null;
      const byStation = new Map();
      for (const x of list) (byStation.get(x.id) ?? byStation.set(x.id, []).get(x.id)).push(x);
      const rows = [...byStation].sort((a, b) => stations.get(a[0]).name.localeCompare(stations.get(b[0]).name, 'tr'));
      return h('details', { className: 'live-news', open: openKinds.has(key), ontoggle: (e) => (e.target.open ? openKinds.add(key) : openKinds.delete(key)) },
        h('summary', {}, h('span', {}, label(list.length)), h('span', { className: 'live-when' }, tn(rows.length, '{n} station', '{n} stations'))),
        h('ul', { className: 'fault-list' }, rows.map(([id, faults]) =>
          h('li', {}, stationLink(stations.get(id)), faultGroups(faults).map((g) =>
            h('div', { className: 'fault-row' }, liveBadge(g.line), h('span', {}, faultText(g), faultSince(g) ? h('span', { className: 'live-when' }, ` · ${faultSince(g)}`) : null)))))));
    };
    const rows = [
      row('lift', (n) => tn(n, '{n} elevator out of service', '{n} elevators out of service'), ['lift']),
      row('escalator', (n) => tn(n, '{n} escalator or walkway out of service', '{n} escalators and walkways out of service'), ['escalator', 'walkway']),
    ].filter(Boolean);
    return rows.length ? [h('div', { className: 'live-sub' }, t('Elevators and escalators')), ...rows] : [];
  }
  const stationLink = (st) => h('button', { type: 'button', className: 'link', dataset: { station: st.id } }, st.name);

  // star: the station whose favourite button goes beside the × (data/saved.js).
  function header({ title, badges, sub, back, star = null, color = null }) {
    const accent = star ? lineByCode.get(star.lines[0])?.color ?? 'var(--accent)' : color;
    return h(
      'header',
      accent ? { className: 'p-head station-card', style: { '--station-color': accent } } : { className: 'p-head' },
      h(
        'div',
        { className: 'p-head-main' },
        back ? h('button', { type: 'button', className: 'p-back', onclick: () => handlers.onOverview?.() }, t('← Overview')) : null,
        h('h2', { className: 'p-name' }, title),
        badges?.length ? h('div', { className: 'p-badges' }, badges) : null,
        sub ? h('div', { className: 'p-sub' }, sub) : null,
      ),
      star ? starButton(star) : null,
      h('button', { type: 'button', className: 'p-close', ariaLabel: t('Close panel'), title: t('Close'), onclick: () => handlers.onClose?.() }, ico('close')),
    );
  }

  // One of one's own stations or not: its next trains on the overview (ui/myPlaces.js).
  function starButton(station) {
    if (!ctx.saved) return null;
    const on = ctx.saved.has(station.id);
    const label = on ? t('Take off my stations') : t('Add to my stations');
    return h('button', { type: 'button', className: 'p-close p-star', ariaPressed: String(on), ariaLabel: label, title: label, onclick: () => ctx.saved.toggle(station.id) }, ico('star'));
  }
  const stat = (label, value, extra, icon) => h('div', { className: 'stat' }, icon ? ico(icon) : null, h('div', { className: 'stat-value' }, value), h('div', { className: 'stat-label' }, label), extra);

  // The overview's figures over the last two hours (ctx.history(), a sample a simulated minute):
  // a small line under each, every SPARK_STEP minutes. kind: 'level' (waiting, on board,
  // vehicles), 'rate' (how many in each step: passengers setting off, arriving) or 'trip' (the
  // average trip of those who arrived in the last 15 minutes). null with too few samples.
  const SPARK_SPAN = 120;
  const SPARK_STEP = 5;
  function spark(key, kind = 'level') {
    const hist = ctx.history?.() ?? [];
    const pts = [];
    const back = kind === 'trip' ? 15 : SPARK_STEP;
    for (let i = hist.length - 1; i >= 0 && pts.length <= SPARK_SPAN / SPARK_STEP; i -= SPARK_STEP) {
      const a = hist[i];
      if (a[key] === undefined) break;
      if (kind === 'level') pts.push(a[key]);
      else {
        const b = hist[i - back];
        if (!b) break;
        if (kind === 'rate') pts.push(Math.max(0, a[key] - b[key]));
        else pts.push(a.arrived > b.arrived ? (a.travel - b.travel) / (a.arrived - b.arrived) : null);
      }
    }
    const vals = pts.reverse();
    const known = vals.filter((v) => v !== null);
    if (known.length < 3) return null;
    const lo = Math.min(...known);
    const hi = Math.max(...known);
    const span = hi - lo || 1;
    const X = (i) => (i / (vals.length - 1)) * 100;
    const Y = (v) => 20 - ((v - lo) / span) * 17;
    let d = '';
    vals.forEach((v, i) => {
      if (v !== null) d += `${d ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`;
    });
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'stat-spark');
    svg.setAttribute('viewBox', '0 0 100 22');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const last = X(vals.findLastIndex((v) => v !== null));
    svg.innerHTML = `<path class="sp-area" d="${d}L${last},22L${X(vals.findIndex((v) => v !== null)).toFixed(1)},22Z"/><path class="sp-line" d="${d}"/><circle cx="${last}" cy="${Y(known.at(-1))}" r="2" fill="var(--accent)"/>`;
    return svg;
  }

  // ---------------- Overview ----------------

  function demandLabel(time) {
    const f = demandFactor(time);
    const hour = (((time % 86400) + 86400) % 86400) / 3600;
    if (f >= 2) return `${t(hour < 13 ? 'Morning peak' : 'Evening peak')} · ×${f.toFixed(1)}`;
    if (f >= 0.7) return `${t('Normal')} · ×${f.toFixed(1)}`;
    return `${t('Quiet')} · ×${f.toFixed(1)}`;
  }

  // "68% of trips now: home → work" during the peaks (trips.js).
  function tripMixNote(time) {
    const m = passengers.tripMix?.(time);
    if (!m) return null;
    const toWork = m.toWork >= m.toHome;
    const share = toWork ? m.toWork : m.toHome;
    if (share < 0.1) return null;
    const text = toWork
      ? '{p}% of trips starting now go from home to work: from residential districts to business districts.'
      : '{p}% of trips starting now go from work back home: from business districts to residential districts.';
    return h('p', { className: 'p-note muted' }, t(text, { p: Math.round(share * 100) }));
  }

  // "April 2024" from "2024-04".
  function monthLabel(ym) {
    const [y, m] = (ym ?? '').split('-').map(Number);
    return y && m ? `${monthName(m)} ${y}` : ym ?? '';
  }

  // Where the demand comes from, with real ridership (ridership.js).
  // İETT buses that filled up this hour (passengers.js): the first few lines and how many
  // people went another way.
  function fullBusNote() {
    const full = passengers.fullBuses?.() ?? [];
    if (!full.length) return null;
    const n = full.reduce((a, x) => a + x.n, 0);
    const names = full.slice(0, 5).flatMap((x, i) => [i ? ' ' : null, busBadge(x.code)]).filter(Boolean);
    if (full.length > 5) names.push(' …');
    return h('p', { className: 'p-note muted' }, tp('İETT buses full this hour: {lines}. {n} went another way.', { lines: h('span', { className: 'bus-badges' }, names), n: formatCount(n) }));
  }

  function ridershipNote(time) {
    const r = passengers.ridership;
    if (!r) return null;
    const perHour = Math.round(r.realRate(time) / 1000) * 1000;
    return h(
      'p',
      { className: 'p-note muted' },
      t('From real İstanbulkart boardings (İBB open data, {month}): about {n} people start a journey per hour at this time of day.', {
        month: monthLabel(r.month),
        n: formatCount(perHour),
      }),
    );
  }

  // A station's real first boardings per hour (bars) and the simulation's (line, scaled
  // up to real people) over the day of time now0.
  function ridershipChart(station, real, now0, color) {
    const r = passengers.ridership;
    const W = 288;
    const H = 92;
    const pad = { l: 2, r: 2, t: 8, b: 16 };
    const dayStart = Math.floor(now0 / 86400) * 86400;
    const nowH = (now0 - dayStart) / 3600;
    // Simulated starts per hour: whole hours counted since the simulation got there, and
    // the hour under way extrapolated once ten minutes of it have passed.
    const starts = passengers.startsOn(station.id, now0);
    const sim = [];
    if (starts) {
      for (let hr = 0; hr < 24; hr++) {
        const from = dayStart + hr * 3600;
        if (from < starts.from) continue;
        const done = Math.min(1, nowH - hr);
        if (done >= 1) sim.push([hr, starts.hours[hr] * r.scale]);
        else if (done >= 1 / 6) sim.push([hr, (starts.hours[hr] * r.scale) / done]);
      }
    }
    const max = Math.max(1, ...real.hours, ...sim.map((p) => p[1])) * 1.08;
    const bw = (W - pad.l - pad.r) / 24;
    const X = (hr) => pad.l + hr * bw;
    const Y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
    const bars = real.hours
      .map((v, hr) => {
        const simV = sim.find((p) => p[0] === hr)?.[1];
        const tip = t('{from}–{to}: {real} real', { from: String(hr).padStart(2, '0'), to: String((hr + 1) % 24).padStart(2, '0'), real: formatCount(Math.round(v)) }) + (simV !== undefined ? t(', {sim} simulated', { sim: formatCount(Math.round(simV)) }) : '');
        return `<rect class="hbar${hr === Math.floor(nowH) ? ' now' : ''}" x="${(X(hr) + 1).toFixed(1)}" y="${Y(v).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(Y(0) - Y(v)).toFixed(1)}"><title>${tip}</title></rect>`;
      })
      .join('');
    // Line through the hour midpoints, broken where an hour wasn't simulated.
    let d = '';
    sim.forEach(([hr, v], i) => {
      const gap = i === 0 || sim[i - 1][0] !== hr - 1;
      d += `${gap ? 'M' : 'L'}${(X(hr) + bw / 2).toFixed(1)},${Y(v).toFixed(1)}`;
    });
    const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${String(hr).padStart(2, '0')}</text>`).join('');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'chart-svg ride-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Boardings per hour at {name}: real and simulated', { name: station.name }));
    svg.innerHTML = `
      ${bars}
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0)}" y2="${Y(0)}"/>
      <line class="now-line" x1="${(pad.l + nowH * bw).toFixed(1)}" x2="${(pad.l + nowH * bw).toFixed(1)}" y1="${pad.t}" y2="${Y(0)}"/>
      ${d ? `<path class="series" d="${d}" style="stroke:${color}"/>` : ''}
      ${sim.map(([hr, v]) => `<circle class="sim-dot" cx="${(X(hr) + bw / 2).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="2.2" style="fill:${color}"/>`).join('')}
      ${ticks}`;
    return svg;
  }

  // Real passengers at a station (data/ridership.json) next to the simulation's.
  function ridershipSection(station, now0) {
    const r = passengers.ridership;
    const real = r?.station(station.id, now0);
    if (!real) return null;
    const days = dayWords(now0);
    const color = lineByCode.get(station.lines[0])?.color ?? 'var(--ink)';
    return h(
      'section',
      {},
      h('h3', {}, t('Real passengers')),
      real.estimated
        ? h('p', { className: 'p-note muted' }, t('Not in the data (opened later or not counted): estimated from the size of the station.'))
        : h('div', { className: 'ride-total' }, h('strong', {}, formatCount(Math.round(real.entries / 100) * 100)), ' ', t('entries {days} (İBB, {month})', { days, month: monthLabel(r.month) })),
      ridershipChart(station, real, now0, color),
      h(
        'div',
        { className: 'ride-legend' },
        h('span', {}, h('i', { className: 'sw-bar' }), real.estimated ? t('Estimate') : t('Real, per hour')),
        h('span', {}, h('i', { className: 'sw-line', style: { background: color } }), t('Simulation')),
      ),
    );
  }

  // { top: what is wrong now and the figures, ranks: the stations, trains and lines in order }
  function renderOverviewLive() {
    const s = passengers.stats;
    const now0 = ctx.now();
    const trains = ctx.trains();

    const busiest = [...passengers.waitingCount]
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, n]) => ({ st: stations.get(id), n, level: passengers.crowdLevel(id) }));

    const fullest = trains
      .map((tr) => ({ tr, ratio: passengers.loadOf(tr.id) / passengers.capacityOf(tr.service) }))
      .filter((x) => x.ratio > 0)
      .sort((a, b) => b.ratio - a.ratio)
      .slice(0, 3);

    // Average occupancy per line right now (passengers on board / capacity of running vehicles).
    const perLine = new Map();
    for (const tr of trains) {
      const e = perLine.get(tr.line) ?? { load: 0, cap: 0 };
      e.load += passengers.loadOf(tr.id);
      e.cap += passengers.capacityOf(tr.service);
      perLine.set(tr.line, e);
    }
    const occupancy = [...perLine]
      .map(([line, e]) => ({ line, ratio: e.cap ? e.load / e.cap : 0, load: e.load }))
      .sort((a, b) => b.ratio - a.ratio)
      .slice(0, 8);

    const activeEvent = ctx.events?.active();
    const top = [
      activeEvent ? h('div', { className: 'rv-event-live' },
        h('strong', {}, t('Leaving in the next 15 min · {n}', { n: formatCount(activeEvent.gen.leavingIn(now0)) })),
        activeEvent.gen.stations.map(([id]) => h('button', { type: 'button', className: 'link', dataset: { station: id } },
          stations.get(id).name + ' · ' + t('{n} waiting', { n: formatCount(passengers.waitingCount.get(id) ?? 0) })))) : null,
      ctx.dispatch.size ? h('div', { className: 'dispatch-active' }, t('Adaptive service'), ' ',
        [...ctx.dispatch].map((line) => h('button', { type: 'button', className: 'bar-label', dataset: { line } }, badge(line)))) : null,
      disruptions(ctx.incidents?.affectingAt(now0) ?? [], now0),
      ctx.events?.active() && s.event
        ? h('p', { className: 'p-event' }, '★ ', t('{n} on their way to or from {name}, {m} there or home', { n: formatCount(s.event - s.eventArrived), name: t(ctx.events.active().event.name), m: formatCount(s.eventArrived) }))
        : null,
      h(
        'div',
        { className: 'p-demand' },
        h('span', {}, t('Demand: '), h('strong', {}, demandLabel(now0))),
        h('button', { type: 'button', className: 'p-info', dataset: { notes: '' }, ariaExpanded: String(notesOpen), ariaLabel: t('About these figures'), title: t('About these figures'), innerHTML: ICONS.info }),
      ),
      tripMixNote(now0),
      notesOpen ? ridershipNote(now0) : null,
      h(
        'div',
        { className: 'stats-grid overview-stats' },
        stat(t('Passengers total'), count('spawned', s.spawned), spark('spawned', 'rate'), 'passengers'),
        stat(t('Arrived'), count('arrived', s.arrived), spark('arrived', 'rate'), 'check'),
        stat(t('On board'), count('onBoard', s.onBoard), spark('onBoard'), 'rail'),
        stat(t('Waiting'), count('waiting', s.waiting), spark('waiting'), 'clock'),
        stat(t('Avg trip time'), s.arrived ? t('{n} min', { n: Math.round(s.travelTimeSum / s.arrived / 60) }) : '–', spark('travel', 'trip'), 'recent'),
        stat(t('Trains running'), count('trains', trains.length), spark('trains'), 'board'),
      ),
      s.gaveUp
        ? h('p', { className: 'p-note muted' }, t('{n} gave up waiting after the last train (counted in the total).', { n: formatCount(s.gaveUp) }))
        : null,
      s.rerouted ? h('p', { className: 'p-note muted' }, t('{n} found their boat canceled by the weather and went another way.', { n: formatCount(s.rerouted) })) : null,
      s.onBus ? h('p', { className: 'p-note muted' }, t('{n} on an İETT bus between two stations, where it’s quicker than the train.', { n: formatCount(s.onBus) })) : null,
      fullBusNote(),
      notesOpen && passengers.crowded?.() ? h('p', { className: 'p-note muted' }, t('{n} stretches of line have been more than half full lately: people choosing a route count a minute on them as up to 1.6 minutes.', { n: formatCount(passengers.crowded()) })) : null,
    ];
    const ranks = [
      h(
        'section',
        {},
        h('h3', {}, t('Most crowded stations')),
        busiest.length
          ? h(
              'ol',
              { className: 'rank' },
              busiest.map(({ st, n, level }) =>
                h(
                  'li',
                  { style: rankBar(n, busiest[0].n, crowdColor(level)) },
                  h('span', { className: 'dot', style: { background: crowdColor(level) ?? 'var(--border)' } }),
                  h('button', { type: 'button', className: 'link', dataset: { station: st.id } }, st.name),
                  h('span', { className: 'num' }, formatCount(n)),
                ),
              ),
            )
          : h('p', { className: 'muted' }, t('Nobody is waiting.')),
      ),
      h(
        'section',
        {},
        h('h3', {}, t('Fullest trains')),
        fullest.length
          ? h(
              'ol',
              { className: 'rank' },
              fullest.map(({ tr, ratio }) =>
                h(
                  'li',
                  { style: rankBar(ratio, 1, loadColor(ratio)) },
                  badge(tr.line.code),
                  h('button', { type: 'button', className: 'link', dataset: { trip: tr.id } }, dirLabel(tr.service)),
                  h('span', { className: 'num', style: { color: loadColor(ratio) } }, pct(ratio * 100)),
                ),
              ),
            )
          : h('p', { className: 'muted' }, t('All trains are empty.')),
      ),
      h(
        'section',
        {},
        h('h3', {}, t('Busiest lines now')),
        h('p', { className: 'chart-sub' }, t('Average occupancy of running vehicles')),
        h(
          'ul',
          { className: 'bars' },
          occupancy.map(({ line, ratio, load }) =>
            h(
              'li',
              { title: t('{line}: {p}% · {n} on board', { line: `${lineLabel(line.code)} ${line.name}`, p: Math.round(ratio * 100), n: formatCount(load) }) },
              h('button', { type: 'button', className: 'bar-label', dataset: { line: line.code } }, badge(line.code)),
              h('span', { className: 'bar-track' }, h('span', { className: 'bar-value', style: { width: `${Math.max(2, Math.min(100, ratio * 100))}%` } })),
              h('span', { className: 'num' }, pct(ratio * 100)),
            ),
          ),
        ),
      ),
    ];
    return { top, ranks };
  }
  let ranksEl = null;
  let controlRows;
  function updateControl() {
    if (!controlRows?.parentNode?.open) return;
    const trains = ctx.trains();
    const totals = { active: 0, late: 0, load: 0, capacity: 0 };
    const rows = [...ctx.dispatchable].map((code) => {
      const active = trains.filter((tr) => tr.line.code === code);
      const load = active.reduce((n, tr) => n + passengers.loadOf(tr.id), 0);
      const capacity = active.reduce((n, tr) => n + passengers.capacityOf(tr.service), 0);
      const late = active.filter((tr) => tr.late >= 60).length;
      totals.active += active.length;
      totals.late += late;
      totals.load += load;
      totals.capacity += capacity;
      const occupancy = capacity ? load * 100 / capacity : 0;
      return h('button', { className: 'control-row', type: 'button', dataset: { line: code },
        style: { '--line': lineByCode.get(code).color, '--occupied': Math.min(100, occupancy) + '%' } },
        badge(code), h('span', {}, t('{n} trains', { n: active.length })),
        h('span', {}, t('{n} late', { n: late })), h('b', {}, capacity ? pct(occupancy) : '–'),
        h('span', { className: 'control-meter', ariaHidden: 'true' }));
    });
    patch(controlRows, [h('div', { className: 'stats-grid control-stats' },
      stat(t('Active trains'), totals.active),
      stat(t('Late trains'), totals.late),
      stat(t('Average occupancy'), totals.capacity ? pct(totals.load * 100 / totals.capacity) : '–')), ...rows]);
  }

  function patchOverview() {
    updateControl();
    const { top, ranks } = renderOverviewLive();
    patch(liveEl, top);
    patch(ranksEl, ranks);
  }

  // The overview's tools, under its figures: a grid of tiles (an icon and a name), each opening
  // its part below the grid, one at a time. parts: elements that hold a <details> with a
  // rowSummary, or are one; a part that is under way (an event day, a storm) is a <section>,
  // always shown, with no tile.
  let syncTiles = () => {};
  function toolGrid(parts) {
    const detailsOf = (el) => (el.matches('details') ? el : el.matches('.my-places') ? el.querySelector(':scope > details') : null);
    const tiles = parts.filter((p) => p.el).map(({ icon, label, el }) => ({
      el,
      node: h('button', { type: 'button', className: `tool tile-${icon}`, onclick: () => {
        const own = detailsOf(el);
        if (!own) return;
        const open = !own.open;
        for (const p of tiles) {
          const d = detailsOf(p.el);
          if (d) d.open = p.el === el && open;
        }
        syncTiles();
        if (open) own.querySelector('summary').scrollIntoView({ block: 'nearest' });
      } }, ico(icon), h('span', {}, label)),
    }));
    const follow = ctx.rider ? h('button', { type: 'button', className: 'tool', onclick: () => ctx.rider.start() }, ico('follow'), h('span', {}, t('Follow a passenger'))) : null;
    const box = h('div', { className: 'ov-tools' }, h('div', { className: 'tool-grid' }, ...[follow, ...tiles.map((x) => x.node)].filter(Boolean)), ...tiles.map((x) => x.el));
    syncTiles = () => {
      for (const { el, node } of tiles) {
        const d = detailsOf(el);
        node.hidden = !d || el.hidden;
        node.ariaExpanded = String(Boolean(d?.open));
      }
    };
    box.addEventListener('toggle', () => syncTiles(), true); // (it doesn't bubble)
    syncTiles();
    return box;
  }

  // ---- Small line charts (one series each; one axis) of waiting / on-board over time.
  let chartsEl = null;
  let chartsLen = -1;

  function lineChart(title, points, color = 'var(--ink)') {
    const W = 288;
    const H = 84;
    const pad = { l: 4, r: 4, t: 18, b: 16 };
    const wrap = h('div', { className: 'chart' }, h('div', { className: 'chart-title' }, title));
    if (points.length < 2) {
      wrap.append(h('p', { className: 'muted chart-empty' }, t('Collecting data…')));
      return wrap;
    }
    const t0 = points[0][0];
    const t1 = points.at(-1)[0];
    const max = Math.max(1, ...points.map((p) => p[1])) * 1.1;
    const X = (t) => pad.l + ((t - t0) / (t1 - t0 || 1)) * (W - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'chart-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('{title}: {n} at {time}', { title, n: formatCount(points.at(-1)[1]), time: hhmm(t1) }));
    svg.dataset.points = JSON.stringify(points.map((p) => [Math.round(p[0]), Math.round(p[1])]));
    svg.dataset.geom = JSON.stringify({ W, H, pad, t0, t1, max });
    svg.innerHTML = `
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${H - pad.b}" y2="${H - pad.b}"/>
      <path class="area" d="${d}L${X(t1).toFixed(1)},${H - pad.b}L${X(t0).toFixed(1)},${H - pad.b}Z"/>
      <path class="series" d="${d}" style="stroke:${color}"/>
      <circle class="end" cx="${X(t1).toFixed(1)}" cy="${Y(points.at(-1)[1]).toFixed(1)}" r="3"/>
      <text class="tick" x="${pad.l}" y="${H - 3}">${hhmm(t0)}</text>
      <text class="tick" x="${W - pad.r}" y="${H - 3}" text-anchor="end">${hhmm(t1)}</text>
      <text class="value" x="${W - pad.r}" y="12" text-anchor="end">${formatCount(points.at(-1)[1])}</text>
      <line class="hover-line" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>
      <circle class="hover-dot" r="4" visibility="hidden"/>`;
    wrap.append(svg, h('div', { className: 'chart-tip', hidden: true }));
    return wrap;
  }

  function renderCharts() {
    if (!chartsEl || !ctx.history) return;
    const hist = ctx.history();
    if (!hist.length || hist.length === chartsLen) return; // (none while the passengers fill up)
    chartsLen = hist.length;
    chartsEl.replaceChildren(
      h('h3', {}, t('Today so far')),
      lineChart(t('Waiting passengers'), hist.map((p) => [p.t, p.waiting])),
      lineChart(t('Passengers on board'), hist.map((p) => [p.t, p.onBoard])),
    );
  }

  // Crosshair + tooltip on the charts (delegated; charts are re-rendered as data arrives).
  root.addEventListener('pointermove', (e) => {
    const svg = e.target.closest?.('.chart-svg');
    if (svg?.dataset.access) return accessHover(svg, e);
    if (!svg?.dataset.points) return; // (the ridership chart has its own hover titles)
    const pts = JSON.parse(svg.dataset.points);
    const g = JSON.parse(svg.dataset.geom);
    const box = svg.getBoundingClientRect();
    const fx = ((e.clientX - box.left) / box.width) * g.W;
    const t = g.t0 + ((fx - g.pad.l) / (g.W - g.pad.l - g.pad.r)) * (g.t1 - g.t0);
    let best = pts[0];
    for (const p of pts) if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p;
    const x = g.pad.l + ((best[0] - g.t0) / (g.t1 - g.t0 || 1)) * (g.W - g.pad.l - g.pad.r);
    const y = g.pad.t + (1 - best[1] / g.max) * (g.H - g.pad.t - g.pad.b);
    const line = svg.querySelector('.hover-line');
    const dot = svg.querySelector('.hover-dot');
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    line.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y);
    dot.setAttribute('visibility', 'visible');
    const tip = svg.parentElement.querySelector('.chart-tip');
    tip.hidden = false;
    tip.textContent = `${hhmm(best[0])} · ${formatCount(best[1])}`;
    tip.style.left = `${Math.min(Math.max((x / g.W) * box.width, 30), box.width - 30)}px`;
  });
  // The workplaces reached within the minute under the pointer (accessChart), and today's.
  function accessHover(svg, e) {
    const g = JSON.parse(svg.dataset.access);
    const box = svg.getBoundingClientRect();
    const fx = ((e.clientX - box.left) / box.width) * g.W;
    const m = Math.round(Math.min(1, Math.max(0, (fx - g.pad.l) / (g.W - g.pad.l - g.pad.r))) * g.last);
    const x = g.pad.l + (m / g.last) * (g.W - g.pad.l - g.pad.r);
    const H = svg.viewBox.baseVal.height;
    const line = svg.querySelector('.hover-line');
    const dot = svg.querySelector('.hover-dot');
    line.setAttribute('x1', x);
    line.setAttribute('x2', x);
    line.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', g.pad.t + (1 - g.jobs[m] / g.top) * (H - g.pad.t - g.pad.b));
    dot.setAttribute('visibility', 'visible');
    const tip = svg.parentElement.querySelector('.chart-tip');
    tip.hidden = false;
    tip.textContent = t('{n} min', { n: m }) + ' · ' + share(g.jobs[m]) + (g.base ? ' · ' + t('today {p}', { p: share(g.base[m]) }) : '');
    tip.style.left = `${Math.min(Math.max((x / g.W) * box.width, 60), box.width - 60)}px`;
  }
  root.addEventListener('pointerout', (e) => {
    const svg = e.target.closest?.('.chart-svg');
    if (!svg || svg.contains(e.relatedTarget)) return;
    svg.querySelector('.hover-line')?.setAttribute('visibility', 'hidden');
    svg.querySelector('.hover-dot')?.setAttribute('visibility', 'hidden');
    const tip = svg.parentElement.querySelector('.chart-tip');
    if (tip) tip.hidden = true;
  });

  function showOverview() {
    liveEl = h('div', { className: 'p-live' });
    chartsEl = h('section', { className: 'charts' });
    chartsLen = -1;
    ranksEl = h('div', { className: 'p-live' });
    const tools = toolGrid([
      { icon: 'home', label: t('My places'), el: myPlaces?.section() },
      { icon: 'live', label: t('Lines right now'), el: liveSection() },
      { icon: 'holiday', label: t('Public holidays'), el: holidayPanel.section() },
      { icon: 'event', label: t('Event day'), el: eventSection() },
      { icon: 'sea', label: t('Weather at sea'), el: seaSection() },
      { icon: 'cross', label: t('Bosphorus crossings'), el: crossingSection() },
      { icon: 'crit', label: t('Critical stretches'), el: criticalSection() },
      { icon: 'access', label: t('Access to work'), el: accessMapSection() },
    ]);
    // Loading map data can rebuild the overview just after the user opens this section.
    const controlOpen = controlRows?.isConnected && controlRows.parentNode.open;
    controlRows = h('div');
    const control = ctx.dispatchable.size ? h('details', { className: 'metro-control', open: controlOpen, ontoggle: updateControl },
      h('summary', {}, ico('sliders'), t('Control Center'), ico('chevron')),
      h('p', { className: 'muted' }, t('Running trains, delays of 1 min or more and occupancy. Select a line to add trips.')), controlRows) : null;
    setRoot(header({ title: t('Overview'), sub: t('Whole network') }), liveEl, control, closuresSection(), tools, ranksEl, chartsEl);
    fillLiveTile();
    patchOverview();
    renderCharts();
  }

  const holidayPanel = createHolidayPanel({ h, rowSummary, holidays: ctx.holidays ?? null });

  // ---- My places: home, work and the favourite stations (ui/myPlaces.js) ----
  const myPlaces = ctx.saved
    ? createMyPlaces({
        h, ico, rowSummary, patch, badge, stationLink: (st) => stationLink(st), stations,
        saved: ctx.saved, endOf: ctx.savedEnd, toSave: ctx.placeToSave, place: ctx.place, locate: ctx.locate,
        go: (kind) => goTo(kind),
        departures: (st) => departureRows(departuresFrom(st, ctx.now(), 2), ctx.now()),
        commute: () => commuteCard(),
        simNote: () => simNote(),
      })
    : null;
  // On a working day: to work in the morning, home later, from now in real life (not by the simulation's
  // clock): when to leave, the next ways, and what is wrong on the first one. Worked out once a minute.
  let commuteKept = null; // { key, kind, ways }
  function commuteCard() {
    const now = ctx.realNow?.() ?? null;
    const kind = now === null ? null : commuteOf(((now % DAY) + DAY) % DAY, ctx.workday());
    if (!kind) return null;
    const [from, to] = [kind === 'work' ? 'home' : 'work', kind].map((k) => ctx.savedEnd(ctx.saved.get(k)));
    if (!from || !to || endKey(from) === endKey(to)) return null;
    const key = `${kind}|${endKey(from)}>${endKey(to)}|${Math.floor(now / 60)}|${ctx.sea?.forecastAt()}`;
    if (commuteKept?.key !== key) commuteKept = { key, kind, ways: waysOn((x) => ctx.plan(from, to, x), now) };
    const [first, ...rest] = commuteKept.ways;
    const title = h('div', { className: 'commute-title' }, ico(kind), h('strong', {}, kind === 'work' ? t('To work') : t('Going home')),
      ctx.isRealTime() ? null : h('span', { className: 'muted' }, t('by the real time, {time}', { time: hhmm(now) })));
    if (!first) return h('div', { className: 'commute' }, title, h('p', { className: 'p-note' }, t('No way found now.')));
    const { plan } = first;
    const codes = [...new Set(plan.legs.filter((l) => l.line).map((l) => l.line.code))];
    const names = new Set(codes.map(lineLabel));
    const wrong = (liveNow()?.lines ?? []).filter((x) => names.has(x.line));
    const lifts = liftsOnTheWay(plan, facilities(), equipment(), lineLabel);
    const wait = Math.floor((first.leave - now) / 60);
    return h('div', { className: 'commute' }, title,
      h('div', { className: 'commute-leave' }, wait < 1 ? t('Leave now') : t('Leave at {time}', { time: hhmm(first.leave) }),
        wait < 1 ? null : h('span', { className: 'muted' }, t('in {n} min', { n: wait }))),
      h('div', { className: 'commute-sum' }, t('There at {time}', { time: hhmm(first.arrive) }), ' · ', t('{n} min', { n: mins(first.arrive - first.leave) }), ' ',
        plan.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus').flatMap((l) => [l.kind === 'bus' ? busBadge(l.code, false) : badge(l.line.code), ' '])),
      rest.length ? h('div', { className: 'muted commute-next' }, `${t('Or:')} ${rest.map((w) => `${hhmm(w.leave)} → ${hhmm(w.arrive)}`).join(' · ')}`) : null,
      wrong.length ? h('ul', { className: 'live-list commute-wrong' }, wrong.map((x) => h('li', { className: 'live-item' }, liveBadge(x.line), h('span', { lang: 'tr' }, x.text)))) : null,
      lifts.length ? h('p', { className: 'p-note' }, t('An elevator is out of order at {names}.', { names: lifts.map((x) => stations.get(x.id).name).join(', ') })) : null,
      seaRiskOf(plan),
      h('button', { type: 'button', className: 'btn', onclick: () => {
        if (!ctx.isRealTime()) ctx.goRealTime();
        handlers.onRoute?.({ from, to, vias: [], now: true, quiet: true });
      } }, t('Show the way')));
  }
  // Home or to work, leaving now from where one is; from the other of the two where the browser
  // can't or may not tell.
  async function goTo(kind) {
    const to = ctx.savedEnd(ctx.saved.get(kind));
    if (!to) return;
    handlers.onRoute?.({ from: null, to, vias: [], now: true, quiet: true });
    const here = await ctx.locate();
    if (view.kind !== 'route' || route.from || endKey(route.to) !== endKey(to)) return; // (gone on to something else)
    const other = ctx.savedEnd(ctx.saved.get(kind === 'home' ? 'work' : 'home'));
    if (here ?? other) setEndpoint('from', here ?? other);
    else route.inputs?.from.focus();
  }
  // Times are the simulation clock's: said where they could be taken for now.
  const simNote = () => (ctx.isRealTime && !ctx.isRealTime()
    ? h('p', { className: 'p-note muted route-sim' }, t('Times follow the simulation clock ({time}).', { time: hhmm(ctx.now()) }), ' ',
      h('button', { type: 'button', className: 'link-button', onclick: () => ctx.goRealTime() }, t('Use the real time')))
    : null);

  // ---------------- Line ----------------

  function depot(line) {
    const code = line.code;
    const saved = ctx.fleets[code];
    const list = (name, n) => h('select', { ariaLabel: name }, Array.from({ length: 25 }, (_, i) =>
      h('option', { value: String(i), selected: i === n }, String(i))));
    const total = list(t('Reserve per terminus'), saved?.total ?? 4);
    const repair = list(t('In maintenance'), saved?.maintenance ?? 0);
    const sync = () => {
      for (const o of repair.options) o.disabled = +o.value > +total.value;
      if (+repair.value > +total.value) repair.value = total.value;
    };
    total.onchange = sync;
    sync();
    return h('details', { className: 'rv-depot', open: !!saved },
      h('summary', {}, t('Depot and fleet')),
      h('p', { className: 'p-note' }, t('Reserves per terminus for extra trips only. Sets return empty after a round trip. Changes restart the simulation.')),
      h('label', {}, t('Reserve per terminus'), total),
      h('label', {}, t('In maintenance'), repair),
      h('div', { className: 'chips' },
        h('button', { className: 'btn fleet-apply', onclick: () => ctx.setFleet(code, { total: +total.value, maintenance: +repair.value }) }, t('Apply fleet')),
        saved ? h('button', { className: 'btn', onclick: () => ctx.setFleet(code, null) }, t('Unlimited reserves')) : null));
  }

  function depotStatus(svc, time) {
    const fleet = svc.dispatch?.fleet;
    if (!fleet) return null;
    const day = Math.floor(time / DAY);
    const plan = svc.dispatch.plan(scheduledStarts(svc, day), day);
    const now = time - day * DAY;
    const busy = plan.runs.filter((r) => r.start <= now && now < r.ready);
    const ready = fleet.total - fleet.maintenance - busy.length;
    return h('div', { className: 'rv-pool' },
      h('b', {}, svc.profile.stops[0].station.name),
      h('div', {}, t('{ready} ready · {busy} assigned · {lost} declined today', { ready, busy: busy.length, lost: plan.refused })),
      busy.length ? h('small', {}, t('Return to depot') + ' · ' + busy.map((r) => '#' + (r.unit + 1) + ' ' + hhmm(r.ready)).join(' · ')) : null);
  }

  function manualControls(line, time) {
    const code = line.code;
    const ways = services.filter((s) => s.line === line);
    return h('div', { className: 'manual-service' },
      h('strong', {}, t('Control Center')),
      h('div', { className: 'p-note muted' }, t('Next available departure in each direction. Changes restart the simulation and repeat weekly.')),
      ways.map((svc) => depotStatus(svc, time)),
      ways.map((svc) => {
        const start = nextSlot(svc, time);
        const depart = svc.profile.stops[0].depart;
        return h('button', { className: 'btn manual-add', type: 'button', disabled: start === null,
          onclick: () => ctx.changeOrder({ code, dir: svc.dir, day: weekdayOf(time), start }) },
          '→ ' + svc.terminus.name, h('b', {}, start === null ? t('No slot today') : '+ ' + formatClock(start + depart)));
      }),
      ctx.orders.filter((o) => o.code === code).map((o) => {
        const svc = ways.find((s) => s.dir === o.dir);
        const plan = svc.dispatch.plan(scheduledStarts(svc, o.day), o.day);
        return h('button', { className: 'btn manual-remove', type: 'button', onclick: () => ctx.changeOrder(o, true) },
          weekdayShort(o.day) + ' ' + formatClock(o.start + svc.profile.stops[0].depart) + ' → ' + svc.terminus.name,
          h('b', {}, plan.extra.has(o.start) ? t('Remove') : t('Conflict · remove')));
      }));
  }

  function dispatchBoard(line, time) {
    const ways = services.filter((s) => s.line === line);
    const stats = dispatchStats(ways, time);
    const labels = [t('Proceed'), t('Caution'), t('Stop signal')];
    const light = (aspect, title) => h('span', { className: 'signal aspect-' + aspect, title, ariaLabel: title, role: 'img' });
    return h('div', { className: 'dispatch-board' },
      h('strong', {}, t('{n} extra trips today · {gap} s minimum gap', { n: stats.extra, gap: stats.gap })),
      stats.held ? h('div', {}, t('{n} departures held for spacing', { n: stats.held })) : null,
      ways.map((s) => h('div', { className: 'signal-row' }, '→ ' + s.terminus.name,
        h('div', { className: 'signals' }, Array.from(signalStates(s, time), (v, i) =>
          light(v, s.profile.stops[i].station.name + ' · ' + labels[v]))))),
      h('div', { className: 'signal-key' }, labels.map((name, i) => h('span', {}, light(i, name), name))));
  }

  function renderLineLive(line) {
    const trains = ctx.trains().filter((tr) => tr.line === line);
    let load = 0;
    let cap = 0;
    for (const tr of trains) {
      load += passengers.loadOf(tr.id);
      cap += passengers.capacityOf(tr.service);
    }
    const waiting = line.stationIds.reduce((sum, id) => sum + (passengers.waitingCount.get(id) ?? 0), 0);
    const ratio = cap ? load / cap : 0;
    // Service right now: how often the main pattern runs, or when the first train leaves.
    const now0 = ctx.now();
    const main = services.find((s) => s.line === line);
    // Boats by a timetable run each way by their own times: either way counts.
    // (and so do the parts a closure for some hours leaves)
    const ways = main.timetabled || main.when ? services.filter((s) => s.line === line && (s.timetabled || s.part || s === main)) : [main];
    const now = ways.map((s) => serviceAt(s, now0)).find(Boolean) ?? null;
    const gap = now?.headway;
    const firsts = now ? [] : ways.map((s) => nextStart(s, now0)).filter((x) => x !== null);
    const first = firsts.length ? Math.min(...firsts) : null;
    // The first train may be tomorrow's or (at weekends) later: name the day when it isn't today.
    const firstDay = first !== null && weekdayOf(first) !== weekdayOf(now0) ? `${weekdayShort(weekdayOf(first))} ` : '';
    const vehicle = vehicleName(vehicleOf(line));
    const status = gap
      ? t('Now: a {vehicle} every {n} min', { vehicle, n: Math.max(1, Math.round(gap / 60)) }) + (now.kind === 'night' ? t(' (night service)') : '')
      : first === null
        ? t('Not running now · first {vehicle} not in the next two days', { vehicle })
        : t('Not running now · first {vehicle} at {time}', { vehicle, time: `${firstDay}${hhmm(first)}` });
    return [
      seaNotice([line.code]),
      liveNotice([line.code], true),
      worksNotice([line.code]),
      timedNotice([line.code]),
      disruptions((ctx.incidents?.affectingAt(now0) ?? []).filter((i) => i.line === line), now0),
      ctx.dispatchable.has(line.code) ? manualControls(line, now0) : null,
      main.dispatch ? dispatchBoard(line, now0) : null,
      h('p', { className: `p-status${gap ? '' : ' closed'}` }, status),
      h(
        'div',
        { className: 'stats-grid' },
        stat(t('{Vehicles} running', { vehicles: vehiclesName(vehicleOf(line)), Vehicles: vehiclesName(vehicleOf(line)).replace(/^./, (c) => c.toUpperCase()) }), count(`${line.code}.trains`, trains.length)),
        stat(t('On board'), count(`${line.code}.load`, load)),
        stat(t('Average occupancy'), pct(smooth(`${line.code}.ratio`, ratio * 100))),
        stat(t('Waiting at its stations'), count(`${line.code}.waiting`, waiting)),
      ),
      h('div', { className: 'bar' }, h('div', { className: 'bar-fill', style: { width: `${Math.min(100, ratio * 100)}%`, background: loadColor(ratio) } })),
    ];
  }

  // The line's time–distance graph (marey.js), kept up with the clock by refresh().
  let marey = null;
  const updateMarey = (line) => {
    if (marey?.el.isConnected) marey.update(ctx.now(), ctx.trains().filter((tr) => tr.line === line));
  };

  function fleetCard(line) {
    const preview = ctx.preview(line);
    if (!preview) return null;
    return h('figure', { className: 'fleet-card' }, preview.image,
      h('figcaption', {}, badge(line.code), line.type === 'tram'
        ? t('Illustrative train · {n} sections', { n: preview.cars })
        : t('Illustrative train · {n} cars', { n: preview.cars })));
  }

  function showLine(code) {
    const line = lineByCode.get(code);
    const patterns = services.filter((s) => s.line === line && s.dir === 0 && !s.part);
    marey = createMarey({ line, services: services.filter((s) => s.line === line), stations });
    liveEl = h('div', { className: 'p-live' });
    newsBox = h('section', { className: 'line-news' });
    fillLineNews(code);
    setRoot(
      header({ title: line.name, color: line.color, badges: [badge(code)], sub: tn(line.stationIds.length, '{n} station', '{n} stations') + (line.loop ? t(' · one-way loop') : ''), back: true }),
      ctx.draw?.isDrawn(code)
        ? h(
            'div',
            { className: 'p-actions' },
            h('button', { type: 'button', className: 'btn', onclick: () => ctx.draw.edit(code) }, t('Edit the line')),
            h('button', { type: 'button', className: 'btn', onclick: () => ctx.draw.remove(code) }, t('Remove the line')),
          )
        : null,
      fleetCard(line),
      ['metro', 'marmaray'].includes(line.type) ? h('button', { className: 'btn rv-underground', onclick: () => underground(line, ctx) }, t('Underground view')) : null,
      ctx.dispatchable.has(code) ? depot(line) : null,
      ctx.dispatchable.has(code) ? h('div', { className: 'dispatch-controls' },
        h('button', { type: 'button', className: 'btn rv-dwell', ariaPressed: String(ctx.dwell.has(code)), onclick: () => ctx.toggleDwell(code) },
          ctx.dwell.has(code) ? t('Dynamic dwell · on') : t('Dynamic dwell · off')),
        h('div', { className: 'p-note muted' }, t('Crowds can add up to 20 s per stop. Changes restart the simulation.')),
        h('button', { type: 'button', className: 'btn dispatch-toggle', ariaPressed: String(ctx.dispatch.has(code)), onclick: () => ctx.toggleDispatch(code) },
          ctx.dispatch.has(code) ? t('Adaptive service · on') : t('Adaptive service · off')),
        h('div', { className: 'p-note muted' }, t('Uses hourly entries to add trains. Changing this restarts the simulation.'))) : null,
      impactSection(line),
      liveEl,
      newsBox,
      h(
        'section',
        {},
        h('h3', {}, t(patterns.length > 1 ? 'Services' : 'Service')),
        h(
          'ul',
          { className: 'services' },
          patterns.map((s) =>
            h('li', {}, h('span', {}, s.pattern ?? line.name), h('span', { className: 'muted' }, howOften(s))),
          ),
        ),
        h('p', { className: 'p-note muted' }, serviceHoursText(patterns[0])),
        holidayPanel.note(ctx.now()) ? h('p', { className: 'p-note' }, holidayPanel.note(ctx.now())) : null,
        isFree(line) ? h('p', { className: 'p-note' }, t('Free to ride for now; last day {date}.', { date: dayAndMonth(line.freeUntil) })) : null,
        line.stepFree ? null : h('p', { className: 'p-note muted' }, t('Not in step-free journeys: {why}', { why: t(line.stepFreeNote ?? 'not known whether it is step-free.') })),
      ),
      marey.el,
      loadSection(line),
    );
    patch(liveEl, renderLineLive(line));
    updateMarey(line);
    updateLoad();
  }

  // ---------------- Load profile ----------------
  // Passengers on board between neighbouring stations of a line, each way, from the
  // simulation (passengers.loads, sim/loads.js): per hour over the last hour or in an hour
  // of today, or in all over today so far. Drawn beside the line's station list, a bar for
  // each direction between two stations; above it, the busiest stretch hour by hour (pick an
  // hour there or in the menu) and a readout of the busiest stretch, or the one pointed at.
  // On the map (ctx.showLoad, mapRenderer.showLoad) the same numbers are a band each way beside
  // the line, as wide as the passengers it carries, on the right of its direction of travel.
  const MIN_COUNTED = 10 * 60; // counted for less than this: too few vehicles to show
  let loadPeriod = 'hour'; // 'hour' (the last hour) | 'day' (today so far) | 0–23 (that hour today)
  let loadOnMap = true; // bands on the map
  let load = null; // the profile on show (loadSection)

  const pad2 = (n) => String(n).padStart(2, '0');
  const hourSpan = (hr) => ({ from: `${pad2(hr)}:00`, to: `${pad2((hr + 1) % 24)}:00` });
  // Rounded for reading: 85, 640, 12 400.
  const roundPeople = (v) => (v < 100 ? Math.round(v / 5) * 5 : v < 1000 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100);
  // A round number at or above v (> 0), for the end of the bars' scale: 1, 2, 2.5 or 5 × 10^k.
  const niceCeil = (v) => {
    const p = 10 ** Math.floor(Math.log10(v));
    return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= v * (1 - 1e-9));
  };

  // [a, b) of a period ('hour': the last twelve 5-minute slots; 'day': today; or an hour of
  // today), at time now0.
  function periodSpan(now0, period) {
    const dayStart = Math.floor(now0 / DAY) * DAY;
    if (period === 'day') return [dayStart, dayStart + DAY];
    if (period === 'hour') {
      const a = (Math.floor(now0 / SLOT) - 11) * SLOT;
      return [a, a + 3600];
    }
    return [dayStart + period * 3600, dayStart + (period + 1) * 3600];
  }
  const loadSpan = (now0) => periodSpan(now0, loadPeriod);

  function setLoadPeriod(p) {
    loadPeriod = p;
    if (load) load.pinned = null;
    updateLoad();
  }

  function loadSection(line) {
    const n = line.stationIds.length;
    const loop = Boolean(line.loop);
    const dirs = loop ? [0] : [0, 1];
    // Direction 0 runs down the list (to the last station), 1 back up it (to the first).
    const ends = [stations.get(line.stationIds[n - 1]), stations.get(line.stationIds[0])];
    const dirName = (d) => (loop ? t('↻ loop') : `${d === 0 ? '↓' : '↑'} ${ends[d].name}`);
    const dirTo = (d) => (loop ? t('↻ loop') : `${d === 0 ? '↓' : '↑'} ${t('toward {name}', { name: ends[d].name })}`);
    const cols = `lp-cols${loop ? ' loop' : ''}`;
    const segs = loop ? n : n - 1;
    const rows = loop ? n + 1 : n; // a loop comes back to its first station

    const select = h(
      'select',
      { className: 'lp-period', onchange: () => setLoadPeriod(/^\d+$/.test(select.value) ? Number(select.value) : select.value) },
      h('option', { value: 'hour' }, t('Last hour')),
      h('option', { value: 'day' }, t('Today so far')),
      Array.from({ length: 24 }, (_, hr) => h('option', { value: String(hr) }, t('{from}–{to}', hourSpan(hr)))),
    );
    select.setAttribute('aria-label', t('Period'));

    const strip = h('div', {
      className: 'lp-strip-wrap',
      onclick: (e) => {
        const g = e.target.closest?.('[data-hour]');
        if (g) setLoadPeriod(loadPeriod === Number(g.dataset.hour) ? 'hour' : Number(g.dataset.hour));
      },
    });

    const grid = h('div', { className: `lp-grid${loop ? ' loop' : ''}`, style: { color: line.color, gridTemplateRows: `repeat(${rows * 2}, 12px)` } });
    for (let i = 0; i < rows; i++) {
      grid.append(h('div', { className: `lp-st${i === n ? ' again' : ''}`, style: { gridRow: `${2 * i + 1} / span 2` } }, stationLink(stations.get(line.stationIds[i % n]))));
    }
    const segEls = [];
    const bars = [];
    for (let j = 0; j < segs; j++) {
      const halves = dirs.map(() => h('span', { className: 'lp-half' }, h('i', { className: 'lp-bar' })));
      const el = h('div', { className: 'lp-seg', dataset: { seg: j }, style: { gridRow: `${2 * j + 2} / span 2` } }, halves);
      el.setAttribute('role', 'img');
      segEls.push(el);
      bars.push(halves.map((x) => x.firstChild));
      grid.append(el);
    }
    // Pointing at a stretch shows its numbers; a click (or tap) keeps them until clicked again.
    grid.addEventListener('pointerover', (e) => {
      const s = e.target.closest('[data-seg]');
      load.hover = s ? Number(s.dataset.seg) : null;
      updateLoad();
    });
    grid.addEventListener('pointerleave', () => {
      load.hover = null;
      updateLoad();
    });
    grid.addEventListener('click', (e) => {
      const s = e.target.closest('[data-seg]');
      if (!s) return;
      const j = Number(s.dataset.seg);
      load.pinned = load.pinned === j ? null : j;
      updateLoad();
    });

    const scale = dirs.map(() => h('span'));
    const onMap = h('button', {
      type: 'button',
      className: 'btn btn-small lp-onmap',
      onclick: () => {
        loadOnMap = !loadOnMap;
        if (!loadOnMap) ctx.showLoad?.(null);
        updateLoad();
      },
    });
    const section = h(
      'section',
      { className: 'lp' },
      h('div', { className: 'lp-top' }, h('h3', {}, t('Load profile')), select),
      h('p', { className: 'lp-cap muted' }, t('Busiest stretch hour by hour')),
      strip,
      h('div', { className: 'lp-read' }),
      h('div', { className: 'lp-maprow' }, h('span', { className: 'muted' }, t(loop ? 'On the map: a band beside the line, as wide as the passengers it carries.' : 'On the map: a band each way beside the line, as wide as the passengers it carries, on the right of the way it goes.')), onMap),
      h(
        'div',
        { className: cols, ariaHidden: 'true' },
        h('span'),
        dirs.map((d) => h('span', { title: dirName(d) }, h('b', {}, loop ? '↻' : d === 0 ? '↓' : '↑'), h('i', {}, loop ? t('one way') : ends[d].name))),
      ),
      grid,
      h('div', { className: `${cols} lp-scale`, ariaHidden: 'true' }, h('span'), scale),
      h('p', { className: 'p-note muted lp-note' }),
    );
    load = { line, n, loop, dirs, dirTo, segs, section, select, strip, grid, segEls, bars, scale, onMap, read: section.querySelector('.lp-read'), note: section.querySelector('.lp-note'), hover: null, pinned: null };
    return section;
  }

  // The busiest stretch in each hour of today counted so far (≥ MIN_COUNTED of it):
  // [{ hr, peak }], peak in people an hour.
  function loadHours(line, now0) {
    const dayStart = Math.floor(now0 / DAY) * DAY;
    const out = [];
    for (let hr = 0; hr < 24 && dayStart + hr * 3600 < now0; hr++) {
      const a = dayStart + hr * 3600;
      const r = passengers.loads.sum(line.code, a, a + 3600, now0);
      if (r.seconds < MIN_COUNTED) continue;
      let peak = 0;
      for (const v of r.vol) peak = Math.max(peak, v);
      out.push({ hr, peak: (peak * RIDERSHIP.scale * 3600) / r.seconds });
    }
    return out;
  }

  // Columns for the hours of today: the busiest stretch's passengers an hour; the chosen
  // hour in the line's colour, the last hour shaded, a line at the time now.
  function loadStrip(hours, now0, color) {
    const W = 288;
    const H = 46;
    const pad = { l: 2, r: 2, t: 4, b: 14 };
    const nowH = (now0 - Math.floor(now0 / DAY) * DAY) / 3600;
    const max = Math.max(1, ...hours.map((x) => x.peak)) * 1.05;
    const bw = (W - pad.l - pad.r) / 24;
    const X = (hr) => pad.l + hr * bw;
    const Y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
    const base = Y(0);
    // A column with a rounded top and a square foot.
    const column = (x, y, w) => {
      const r = Math.min(3, w / 2, base - y);
      return `M${x.toFixed(1)},${base.toFixed(1)}V${(y + r).toFixed(1)}Q${x.toFixed(1)},${y.toFixed(1)} ${(x + r).toFixed(1)},${y.toFixed(1)}H${(x + w - r).toFixed(1)}Q${(x + w).toFixed(1)},${y.toFixed(1)} ${(x + w).toFixed(1)},${(y + r).toFixed(1)}V${base.toFixed(1)}Z`;
    };
    const cols = hours
      .map(({ hr, peak }) => {
        const sel = hr === loadPeriod;
        const tip = t('{from}–{to}: {n} an hour on the busiest stretch', { ...hourSpan(hr), n: formatCount(roundPeople(peak)) });
        return `<g class="lp-hr${sel ? ' sel' : ''}" data-hour="${hr}"><rect class="hit" x="${X(hr).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${base.toFixed(1)}"/><path class="hbar" d="${column(X(hr) + 1, Y(peak), bw - 2)}"${sel ? ` style="fill:${color}"` : ''}/><title>${tip}</title></g>`;
      })
      .join('');
    const win = loadPeriod === 'hour' ? `<rect class="win" x="${X(Math.max(0, nowH - 1)).toFixed(1)}" y="${pad.t}" width="${(X(nowH) - X(Math.max(0, nowH - 1))).toFixed(1)}" height="${(base - pad.t).toFixed(1)}"/>` : '';
    const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${pad2(hr)}</text>`).join('');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'lp-strip');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Busiest stretch hour by hour'));
    svg.innerHTML = `${win}${cols}<line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${base.toFixed(1)}" y2="${base.toFixed(1)}"/><line class="now-line" x1="${X(nowH).toFixed(1)}" x2="${X(nowH).toFixed(1)}" y1="${pad.t}" y2="${base.toFixed(1)}"/>${ticks}`;
    return svg;
  }

  function updateLoad() {
    if (!load?.section.isConnected) return;
    const { line, n, dirs, dirTo, segs, bars } = load;
    const now0 = ctx.now();
    const hours = loadHours(line, now0);
    // The hour picked isn't there any more (a new day): back to the last hour.
    if (typeof loadPeriod === 'number' && !hours.some((x) => x.hr === loadPeriod)) loadPeriod = 'hour';
    if (load.select.value !== String(loadPeriod)) load.select.value = String(loadPeriod);
    for (const opt of load.select.options) {
      if (/^\d+$/.test(opt.value)) opt.disabled = !hours.some((x) => x.hr === Number(opt.value));
    }
    patch(load.strip, [loadStrip(hours, now0, line.color)]);

    const [a, b] = loadSpan(now0);
    const r = passengers.loads.sum(line.code, a, b, now0);
    const enough = r.seconds >= MIN_COUNTED;
    const perHour = loadPeriod !== 'day';
    const k = RIDERSHIP.scale * (perHour && r.seconds ? 3600 / r.seconds : 1);
    const value = (j, d) => (enough ? r.vol[j * 2 + d] * k : 0);
    const full = (j, d) => (r.cap[j * 2 + d] ? r.vol[j * 2 + d] / r.cap[j * 2 + d] : null);
    const amount = (v) => t(perHour ? '{n} an hour' : '{n} passengers', { n: formatCount(roundPeople(v)) });
    const reading = (j, d) => {
      const f = full(j, d);
      return f === null ? t('no {vehicles}', { vehicles: vehiclesName(vehicleOf(line)) }) : `${amount(value(j, d))} · ${t('{p}% full', { p: Math.round(f * 100) })}`;
    };
    const nameAt = (i) => stations.get(line.stationIds[i % n]).name;

    // Bars on one scale for both directions, up to a round number.
    let max = 0;
    for (let j = 0; j < segs; j++) for (const d of dirs) max = Math.max(max, value(j, d));
    const top = max > 0 ? niceCeil(max) : 0;
    const focus = load.hover ?? load.pinned;
    for (let j = 0; j < segs; j++) {
      dirs.forEach((d, di) => {
        const w = `${top ? ((value(j, d) / top) * 100).toFixed(1) : 0}%`;
        if (bars[j][di].style.width !== w) bars[j][di].style.width = w;
      });
      load.segEls[j].classList.toggle('on', j === focus);
      const label = enough ? `${nameAt(j)} – ${nameAt(j + 1)}: ${dirs.map((d) => `${dirTo(d)}: ${reading(j, d)}`).join('; ')}` : `${nameAt(j)} – ${nameAt(j + 1)}`;
      if (load.segEls[j].getAttribute('aria-label') !== label) load.segEls[j].setAttribute('aria-label', label);
    }
    load.scale.forEach((el) => (el.textContent = top ? formatCount(top) : ''));

    // The same on the map: widths as a share of the busiest, and what each band carries.
    load.onMap.textContent = t(loadOnMap ? 'Hide' : 'Show');
    load.onMap.setAttribute('aria-pressed', String(loadOnMap));
    if (loadOnMap) {
      const widths = new Float32Array(segs * 2);
      const titles = [];
      for (let j = 0; j < segs; j++) {
        for (const d of dirs) {
          widths[j * 2 + d] = max ? value(j, d) / max : 0;
          const [from, to] = d === 0 ? [nameAt(j), nameAt(j + 1)] : [nameAt(j + 1), nameAt(j)];
          titles[j * 2 + d] = enough ? `${dirTo(d)}: ${from} → ${to} · ${reading(j, d)}` : '';
        }
      }
      ctx.showLoad?.({ code: line.code, widths, titles, focus });
    }

    // Readout: the stretch pointed at, or the busiest one each way.
    let read;
    if (!enough) read = [h('p', { className: 'muted' }, t('Collecting data…'))];
    else if (max === 0) read = [h('p', { className: 'muted' }, r.cap.some((c) => c > 0) ? t('Nobody on board in this period.') : t('No {vehicles} ran in this period.', { vehicles: vehiclesName(vehicleOf(line)) }))];
    else if (focus !== null) {
      read = [h('p', { className: 'lp-stretch' }, `${nameAt(focus)} – ${nameAt(focus + 1)}`), dirs.map((d) => h('p', {}, h('span', { className: 'lp-dir' }, `${dirTo(d)}:`), ' ', reading(focus, d)))];
    } else {
      read = dirs.map((d) => {
        let best = 0;
        for (let j = 1; j < segs; j++) if (value(j, d) > value(best, d)) best = j;
        // (Going back up the list, a stretch runs from its lower station to its upper one.)
        const [from, to] = d === 0 ? [nameAt(best), nameAt(best + 1)] : [nameAt(best + 1), nameAt(best)];
        return h('p', {}, h('span', { className: 'lp-dir' }, `${dirTo(d)}:`), ` ${from} → ${to}`, h('br'), h('span', { className: 'muted' }, `${t('busiest stretch')} · ${reading(best, d)}`));
      });
    }
    patch(load.read, read);

    // What the bars show, over which time.
    let note;
    if (!enough) note = t('Counting starts a quarter of an hour after the simulation starts over, once the vehicles have filled up.');
    else {
      note = t('Passengers on board between two stations, from the simulation.');
      const minutes = Math.round(r.seconds / 60);
      if (!perHour) note += ` ${t('Since {time}.', { time: hhmm(Math.max(a, passengers.loads.since())) })}`;
      else if (minutes < 59) note += ` ${t('From {n} min counted, as an hourly rate.', { n: minutes })}`;
    }
    if (load.note.textContent !== note) load.note.textContent = note;
  }

  // Rough use of a new what-if or drawn line (sim/impact.js), worked out in the background
  // once the panel shows (it routes thousands of trips twice).
  function impactSection(line) {
    if (!ctx.whatIf?.isNewLine?.(line.code)) return null;
    const body = h('div', {}, h('p', { className: 'muted' }, t('Estimating…')));
    Promise.resolve(ctx.whatIf.impact(line.code)).then((r) => {
      if (view.kind !== 'line' || view.code !== line.code) return;
      if (!r) {
        body.replaceChildren(h('p', { className: 'muted' }, t('Not enough trips to estimate.')));
        return;
      }
      const round = (n) => (n >= 10000 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);
      body.replaceChildren(
        h(
          'div',
          { className: 'stats-grid' },
          stat(t('Riders a day'), formatCount(round(r.riders))),
          stat(t('Of all trips'), pct(r.share * 100)),
          stat(t('Saved per rider'), r.savedMinutes >= 0.5 ? t('{n} min', { n: Math.round(r.savedMinutes) }) : '–'),
          stat(t('Saved a day'), tn(round(r.savedHours), '{n} hour', '{n} hours', { n: formatCount(round(r.savedHours)) })),
        ),
        r.newAccess >= 0.05 ? h('p', { className: 'p-note muted' }, t('{p}% of its riders start or end at a new station, which had no rail before.', { p: Math.round(r.newAccess * 100) })) : '',
        costNote(line, r),
        r.busiest.length
          ? h(
              'section',
              {},
              h('h3', {}, t('Busiest boarding stations')),
              h(
                'ol',
                { className: 'rank' },
                r.busiest.map(({ id, boardings }) => h('li', { style: rankBar(boardings, r.busiest[0].boardings, line.color) }, h('span', { className: 'dot', style: { background: line.color } }), stationLink(stations.get(id)), h('span', { className: 'num' }, formatCount(round(boardings))))),
              ),
            )
          : null,
        h('p', { className: 'p-note muted' }, t('Estimate: a sample of the simulation’s trips on this day of the week (where and when real passengers board), each routed with and without the line by running times and changes; waiting and crowding are left out, and demand at new stations is estimated from their size.')),
      );
    });
    return h('section', {}, h('h3', {}, t('Impact (estimate)')), body);
  }

  // A drawn line's rough cost, and per hour its riders save over 30 years.
  function costNote(line, r) {
    const b = ctx.draw?.isDrawn(line.code) ? ctx.draw.built(line.code) : null;
    if (!b) return '';
    const hours = r.savedHours * 365 * 30;
    return h(
      'div',
      { className: 'cost-note' },
      h('div', { className: 'stats-grid' },
        stat(t('Rough cost'), money(b.cost)),
        stat(t('Per hour saved'), hours >= 1 ? t('~${n}', { n: formatCount(Math.round((b.cost * 1e6) / hours)) }) : '–'),
      ),
      h('p', { className: 'p-note muted' }, t('About ${m} million per km for an underground metro, ${t} million for a tram, as recent lines in Turkey; per hour saved: the cost over the hours its riders save in 30 years. An order of magnitude only.', { m: 130, t: 25 })),
    );
  }

  // ---------------- Draw a line ----------------

  function showDraw() {
    const el = (liveEl = h('div', { className: 'p-live', onpointerdown: () => {
      drawPressed = true;
      const up = () => setTimeout(() => {
        drawPressed = false;
        if (liveEl === el) updateDraw();
      });
      for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, up, { once: true });
    } }));
    drawPressed = false;
    setRoot(header({ title: t('Draw your own line'), sub: t('Click on the map to add stations'), back: true }), liveEl);
    patch(liveEl, renderDrawLive());
  }

  // (Not while a name is being typed, or a button pressed: that would take it away.)
  let drawPressed = false;
  function updateDraw() {
    if (drawPressed) return;
    if (document.activeElement instanceof HTMLInputElement && liveEl.contains(document.activeElement)) return;
    patch(liveEl, renderDrawLive());
  }

  // A name to type, of a line or a new stop: without one it has the name shown faint.
  const nameBox = (name, usual, label, set) => h('input', {
    type: 'text', className: 'draw-input', defaultValue: name ?? '', placeholder: usual, ariaLabel: label, title: label, maxLength: 40, spellcheck: false, autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onblur: (e) => { if (e.target.value.trim() !== (name ?? '')) set(e.target.value); },
  });

  function renderDrawLive() {
    const d = ctx.draw;
    const { lines: drawnLines, cur } = d.mode.state();
    const { kind, name, stops } = drawnLines[cur];
    const st = d.mode.stats();
    const names = d.names(drawnLines)[cur];
    const ready = drawnLines.filter((l) => l.stops.length > 1).length;
    // The lines drawn, when there are several: which one the clicks go to.
    const tabs = drawnLines.length > 1 || stops.length > 1
      ? h('div', { className: 'draw-lines', role: 'group', ariaLabel: t('Lines drawn') },
          drawnLines.map((l, n) => h('button', { type: 'button', className: `draw-tab${n === cur ? ' on' : ''}`, ariaPressed: String(n === cur), style: { '--line': d.colors[n] }, onclick: () => d.mode.select(n) }, l.name ?? d.lineName(n))),
          drawnLines.length < d.max && stops.length > 1 ? h('button', { type: 'button', className: 'draw-tab draw-add', onclick: () => d.mode.addLine() }, t('+ Another line')) : null)
      : null;
    const kindBtn = (k, label) => h('button', { type: 'button', className: `seg-btn${kind === k ? ' on' : ''}`, onclick: () => d.mode.setKind(k) }, label);
    return [
      tabs,
      h('div', { className: 'draw-title', style: { color: d.colors[cur] } }, nameBox(name, d.lineName(cur), t('Name of the line'), d.mode.renameLine)),
      h('div', { className: 'seg', role: 'group', ariaLabel: t('Type of line') }, kindBtn('metro', t('Metro')), kindBtn('tram', t('Tram'))),
      stops.length
        ? h(
            'div',
            { className: 'stats-grid' },
            stat(t('Length'), t('{n} km', { n: st.km.toLocaleString(undefined, { maximumFractionDigits: 1 }) })),
            stat(t('End to end'), st.stops > 1 ? t('~{n} min', { n: Math.max(1, Math.round(st.minutes)) }) : '–'),
            stat(t('Stations'), st.newStops ? t('{n} ({m} new)', { n: st.stops, m: st.newStops }) : String(st.stops)),
            stat(t('Transfers'), String(st.transfers)),
            stat(t('Rough cost'), st.stops > 1 ? money(d.cost(kind, st.km)) : '–'),
          )
        : h('p', { className: 'p-note muted' }, t('Click on the map where the stations should be, in order. Clicking a station in service makes it a transfer. Click the last station again (or press ⌫) to take it away.')),
      stops.length > 1 ? h('p', { className: 'p-note muted' }, t('Drag a station to move it; click the track between two to put one in there. Type a new station’s name below.')) : null,
      stops.length
        ? h(
            'ol',
            { className: 'draw-stops', style: { color: d.colors[cur] } },
            stops.map((s, i) =>
              h(
                'li',
                {},
                s.id ? h('span', { className: 'draw-name' }, s.name, ' ', uniqueByLabel(stations.get(s.id)?.lines ?? []).map(badge)) : nameBox(s.name, names[i], t('Name of the station'), (v) => d.mode.rename(i, v)),
                h('button', { type: 'button', className: 'draw-remove', title: t('Remove'), ariaLabel: t('Remove'), onclick: () => d.mode.remove(i) }, '×'),
              ),
            ),
          )
        : null,
      h(
        'div',
        { className: 'p-actions' },
        h('button', { type: 'button', className: 'btn btn-primary', disabled: !ready, onclick: () => d.run() }, ready > 1 ? t('Run the {n} lines', { n: ready }) : t('Run the line')),
        h('button', { type: 'button', className: 'btn', disabled: !d.mode.canUndo(), onclick: () => d.mode.undo() }, t('Undo')),
        stops.length > 1 ? h('button', { type: 'button', className: 'btn', title: t('The next stations go on from the first one'), onclick: () => d.mode.reverse() }, t('Go on from the other end')) : null,
        h('button', { type: 'button', className: 'btn', disabled: !stops.length, onclick: () => d.mode.clear() }, t('Clear')),
        drawnLines.length > 1 ? h('button', { type: 'button', className: 'btn', onclick: () => d.mode.removeLine(cur) }, t('Remove this line')) : null,
        h('button', { type: 'button', className: 'btn', onclick: () => handlers.onOverview?.() }, t('Cancel')),
      ),
      h('p', { className: 'p-note muted' }, t('Running it rebuilds the network with your line: trains, passengers and the route planner use it, and its panel estimates how many people would ride it and how much time they save.')),
      suggestSection(d),
    ];
  }

  // Suggested lines (sim/suggest.js): worked out on request, then run or drawn to edit.
  function suggestSection(d) {
    const sg = d.suggest;
    if (!sg) return null;
    const state = sg.state();
    const round = (n) => (n >= 10000 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);
    let body;
    if (state.status === 'running') body = h('p', { className: 'muted' }, t('Trying lines… {p}%', { p: Math.round(state.progress * 100) }));
    else if (state.status === 'done' && !state.list.length) body = h('p', { className: 'muted' }, t('No line found that would save much time.'));
    else if (state.status === 'done')
      body = h(
        'ol',
        { className: 'suggestions' },
        state.list.map((x, i) =>
          h(
            'li',
            {},
            h('div', { className: 'sg-head' }, h('strong', {}, `${x.from} – ${x.to}`)),
            h('div', { className: 'muted' }, t(x.newStops ? '{km} km · {n} new stations · ~{h} hours saved a day · {c}' : '{km} km · ~{h} hours saved a day · {c}', { km: x.km.toLocaleString(undefined, { maximumFractionDigits: 1 }), n: x.newStops, h: formatCount(round(x.savedHours)), c: money(d.cost('metro', x.km)) })),
            h('div', { className: 'sg-actions' },
              h('button', { type: 'button', className: 'btn btn-small btn-primary', onclick: () => sg.run(i) }, t('Run it')),
              h('button', { type: 'button', className: 'btn btn-small', onclick: () => sg.edit(i) }, t('Draw it to edit')),
            ),
          ),
        ),
      );
    else body = h('button', { type: 'button', className: 'btn', onclick: () => sg.start() }, t('Suggest a line'));
    return h(
      'section',
      {},
      h('h3', {}, t('Need an idea?')),
      body,
      h('p', { className: 'p-note muted' }, t('Tries metro lines between busy stations that the network joins only the long way round, and keeps those that would save the most time on the simulation’s trips (new stations’ own passengers not counted yet). Running one gives the full estimate.')),
    );
  }

  // ---------------- Station ----------------

  function renderStationLive(station) {
    const now0 = ctx.now();
    const count = passengers.waitingCount.get(station.id);
    const level = passengers.crowdLevel(station.id);
    const queues = new Map(passengers.waitingByService(station.id).map((q) => [q.svcId, q.count]));
    const status = level >= 1 ? t('Crowded — not everyone fits on the next train') : level >= 0.5 ? t('Busy') : null;

    // One row per line direction that departs from here; trains of all service patterns
    // in that direction are merged, and short-turn trains show where they end.
    const rows = [];
    for (const code of station.lines) {
      const byDir = new Map();
      for (const svc of services.filter((s) => s.line.code === code)) {
        const i = svc.stopIndex.get(station.id);
        if (i === undefined || i === svc.profile.stops.length - 1) continue;
        if (!byDir.has(svc.dirKey)) byDir.set(svc.dirKey, []);
        for (const a of nextArrivals(svc, i, now0, 3)) byDir.get(svc.dirKey).push({ ...a, svc, i });
      }
      for (const [dirKey, list] of byDir) {
        const arrivals = list.sort((x, y) => x.departIn - y.departIn).slice(0, 3);
        const { svc: firstSvc } = arrivals[0];
        const end = firstSvc.loop ? null : lineEnd(firstSvc.line, firstSvc.dir);
        const first = arrivals[0];
        // A train at its first stop is always empty (people board as it leaves), so skip the load there.
        const firstLoad = first.running && first.i > 0 ? passengers.loadOf(first.tripId) / passengers.capacityOf(first.svc) : null;
        // A row as on a departure board, always two lines: the line, where its next train goes
        // and when, large on the right; under them the people waiting, the two trains after it
        // (with where they go, if elsewhere), and one word on the next train.
        const noDot = (text) => text.replace(/^\s*·\s*/, '');
        const note = (a) => {
          const parts = [];
          if (end && a.svc.terminus !== end) parts.push(noDot(t(' · to {name}', { name: a.svc.terminus.name })));
          if (a.extra) parts.push(t('Extra service · simulation'));
          if (a.late >= 60) parts.push(noDot(t(' · {n} min late', { n: Math.round(a.late / 60) })));
          return parts.join(' · ');
        };
        const when = (a) => (a.arriveIn > 3600 ? hhmm(now0 + a.arriveIn) : formatEta(a.arriveIn <= 0 ? a.departIn : a.arriveIn));
        const trip = (a) => (a.running ? { dataset: { trip: a.tripId } } : {});
        const atPlatform = first.arriveIn <= 0;
        const soon = atPlatform || first.arriveIn < 90;
        const goesTo = first.svc.terminus;
        const later = arrivals.slice(1);
        const together = end && later.length > 1 && later.every((a) => a.svc.terminus === later[0].svc.terminus && a.svc.terminus !== goesTo);
        const firstNote = note(first);
        const full = firstLoad !== null ? t('{p}% full', { p: Math.round(firstLoad * 100) }) : null;
        const cap = first.late >= 60
          ? h('span', { className: 'arr-cap late' }, noDot(t(' · {n} min late', { n: Math.round(first.late / 60) })))
          : full
            ? h('span', { className: 'arr-cap arr-load', style: { color: loadColor(firstLoad) } }, full)
            : atPlatform ? h('span', { className: 'arr-cap at' }, t('at platform')) : null;
        const firstTitle = [atPlatform ? t('at platform') : null, firstNote, full].filter(Boolean).join(' · ');
        rows.push(
          h(
            'li',
            { className: 'arr' },
            h('span', { className: 'arr-line' }, badge(code), h('span', { className: 'arr-waiting muted', title: t('{n} waiting', { n: formatCount(queues.get(dirKey) ?? 0) }) }, ico('follow'), formatCount(queues.get(dirKey) ?? 0))),
            h(
              'div',
              { className: 'arr-main' },
              h('div', { className: 'arr-dir', title: firstSvc.loop ? undefined : goesTo.name }, firstSvc.loop ? t('↻ loop') : `→ ${shortName(goesTo.name)}`),
              h(
                'div',
                { className: 'arr-meta' },
                // A later train: its time, and where it goes if not where the next one does (once,
                // before the times, if they all go there).
                together ? h('span', { className: 'arr-other' }, `${shortName(later[0].svc.terminus.name)}:`) : null,
                later.map((a) => {
                  const extra = note(a);
                  const other = end && !together && a.svc.terminus !== goesTo ? h('span', { className: 'arr-other' }, shortName(a.svc.terminus.name)) : null;
                  return h(a.running ? 'button' : 'span', { type: a.running ? 'button' : undefined, className: `chip${a.late >= 60 ? ' late' : ''}`, title: extra || undefined, ...trip(a) }, h('span', {}, when(a)), other);
                }),
              ),
            ),
            h(
              first.running ? 'button' : 'div',
              { type: first.running ? 'button' : undefined, className: `arr-when${soon ? ' soon' : ''}${first.late >= 60 ? ' late' : ''}`, title: firstTitle || undefined, ...trip(first) },
              h('span', { className: 'arr-eta' }, atPlatform ? h('i', { className: 'arr-dot', ariaHidden: 'true' }) : null, when(first)),
              first.extra && first.late < 60 ? h('span', { className: 'arr-cap' }, t('Extra trip')) : cap,
            ),
          ),
        );
      }
    }

    return [
      seaNotice(station.lines),
      liveNotice(station.lines, true),
      worksNotice(station.lines),
      timedNotice(station.lines, station),
      h('section', { className: 'p-first' },
        h('h3', {}, t('Waiting passengers')),
        h('div', { className: `p-waiting${level >= 1 ? ' crowded' : ''}` }, formatCount(count)),
        status ? h('div', { className: 'p-status' }, status) : null,
      ),
      h('section', {}, h('h3', {}, t('Next trains')), h('ul', { className: 'arrivals' }, rows)),
      busesHere(station, now0),
      facilitiesSection(station),
      parkingSection(station),
      ridershipSection(station, now0),
    ];
  }

  function lineSection(station, code) {
    const line = lineByCode.get(code);
    const ids = line.stationIds;
    const i = ids.indexOf(station.id);
    const neighbors = [];
    const n = ids.length;
    if (line.loop) {
      // One-way loop: only "next", wrapping round to the start.
      neighbors.push([t('Next'), stations.get(ids[(i + 1) % n])]);
    } else {
      if (i > 0) neighbors.push([t('Previous'), stations.get(ids[i - 1])]);
      if (i < n - 1) neighbors.push([t('Next'), stations.get(ids[i + 1])]);
    }
    return h(
      'div',
      { className: 'p-line' },
      h('div', { className: 'p-line-head' }, badge(code), h('span', { className: 'p-line-name' }, line.name)),
      h('div', { className: 'p-meta' }, t('Station {i} of {n}', { i: i + 1, n: ids.length })),
      h('div', { className: 'p-neighbors' }, neighbors.map(([label, st]) => h('span', {}, `${label}: `, stationLink(st)))),
    );
  }

  // "Şişli · business district" / "New station (what-if) · Ümraniye".
  function stationSub(station) {
    const area = passengers.areaOf?.(station.id);
    let kind = '';
    if (area) {
      if (area.jobs >= 4) kind = t(' · business district');
      else if (area.jobs >= 2.5) kind = t(' · homes and jobs');
      else if (area.homes >= 400 && area.jobs < 2) kind = t(' · mostly residential');
    }
    return [station.id.startsWith('new-') ? t('New station (what-if)') : null, area ? `${area.district}${kind}` : null].filter(Boolean).join(' · ') || null;
  }

  // Transfers to a separate station nearby (walkingTransfers in lines.json, what-if lines).
  function walkSection(station) {
    const walks = (network.walks ?? [])
      .filter((w) => w.between.includes(station.id))
      .map((w) => ({ other: stations.get(w.between.find((id) => id !== station.id)), seconds: w.seconds }))
      .filter((w) => w.other);
    if (!walks.length) return null;
    return h(
      'section',
      {},
      h('h3', {}, t('Transfers on foot')),
      h('ul', { className: 'walk-transfers' },
        walks.map((w) =>
          h('li', {},
            h('span', { className: 'p-badges' }, uniqueByLabel(w.other.lines).map(badge)),
            stationLink(w.other),
            h('span', { className: 'muted' }, t(' · {n} min walk', { n: Math.max(1, Math.round(w.seconds / 60)) })),
          ),
        ),
      ),
    );
  }

  function siteSection(station) {
    const site = ctx.siteOf(station.id);
    if (!site) return null;
    const { entrances, platforms } = site;
    return h('details', { className: 'site-list' },
      h('summary', { className: 'site-summary' }, t('Entrances and platforms')),
      h('p', { className: 'p-note muted' }, t('Nearby on OpenStreetMap · {g} entrances · {p} platform shapes. Coverage varies.', { g: entrances.length, p: platforms.length })),
      h('div', { className: 'chips' },
        h('button', { type: 'button', className: 'chip', onclick: () => ctx.zoomToSite(station) }, t('Zoom to station')),
        [...entrances].sort((a, b) => a[2].localeCompare(b[2], lang, { numeric: true })).map(([lng, lat, ref, name]) => {
          const point = { lng, lat };
          const angle = Math.atan2((lng - station.lng) * Math.cos(station.lat * Math.PI / 180), lat - station.lat);
          const arrow = '↑↗→↘↓↙←↖'[(Math.round(angle * 4 / Math.PI) + 8) % 8];
          const label = name || [t('Entrance'), ref || arrow].join(' ');
          return h('button', { type: 'button', className: 'chip', onclick: () => ctx.zoomToSite(point) },
            label, ' · ', Math.round(metresBetween(station, point)), ' m');
        }),
      ),
    );
  }

  function showStation(station) {
    const ways = railWays(services, station);
    liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({ title: station.name, badges: uniqueByLabel(station.lines).map(badge), sub: stationSub(station), back: true, star: station }),
      h(
        'div',
        { className: 'p-routes' },
        h('button', { type: 'button', className: 'btn btn-primary btn-icon', onclick: () => handlers.onRoute?.({ from: station.id }) }, ico('from'), t('Route from here')),
        h('button', { type: 'button', className: 'btn btn-icon', onclick: () => handlers.onRoute?.({ to: station.id }) }, ico('to'), t('Route to here')),
      ),
      h(
        'div',
        { className: 'p-tools' },
        h('button', { type: 'button', className: 'tool', onclick: () => handlers.onReach?.(station) }, ico('reach'), t('Travel times')),
        h('button', { type: 'button', className: 'tool', onclick: () => handlers.onMeet?.({ ids: [station.id, null] }) }, ico('meet'), t('Meet up')),
        h('button', { type: 'button', className: 'tool', onclick: () => handlers.onBoard?.(station) }, ico('board'), t('Departure board')),
      ),
      ways.length ? h('div', { className: 'station-modes' },
        h('button', { type: 'button', className: 'btn rv-ride', onclick: () => passengerMode(station, ctx) }, ico('passengers'), t('Passenger mode')),
        h('button', { type: 'button', className: 'btn rv-inside', onclick: () => insideStation(station, ways, ctx) }, ico('station'), t('Inside station'))) : null,
      siteSection(station),
      liveEl,
      h('section', {}, h('h3', {}, t('Lines')), station.lines.map((code) => lineSection(station, code))),
      walkSection(station),
      station.transfers.size
        ? h('section', {}, h('h3', {}, t('Other transfers')), h('div', { className: 'chips' }, [...station.transfers].map((code) => h('span', { className: 'chip' }, transferLabel(code)))))
        : null,
      closeSection(station),
    );
    patch(liveEl, renderStationLive(station));
  }

  // "What if this were shut?": close the station, or the stretch to a neighbour on one of
  // its lines (data/closures.js; the page is rebuilt with it), all day or for some hours.
  let closeHours = null; // ['22:00', '06:00'], or null: all day
  function closeSection(station) {
    const c = ctx.closures;
    if (!c?.can()) return null;
    const original = (code) => code.replace(/P\d+$/, ''); // a line split by a closure
    const close = (x) => c.close({ ...x, ...(closeHours ? { hours: closeHours } : {}) });
    const buttons = [];
    for (const code of station.lines) {
      const line = lineByCode.get(code);
      const ids = line.stationIds;
      const i = ids.indexOf(station.id);
      const n = ids.length;
      const near = line.loop ? [ids[(i + n - 1) % n], ids[(i + 1) % n]] : [ids[i - 1], ids[i + 1]];
      for (const id of new Set(near.filter(Boolean))) {
        const other = stations.get(id);
        buttons.push(
          h('button', { type: 'button', className: 'btn btn-close-stretch', onclick: () => close({ line: original(code), a: station.id, b: id }) },
            badge(code), ` ${station.name} – ${other.name}`),
        );
      }
    }
    return h(
      'section',
      {},
      h('h3', {}, t('Close for a what-if')),
      hoursPicker(closeHours, (v) => (closeHours = v)),
      h('div', { className: 'close-actions' },
        h('button', { type: 'button', className: 'btn', onclick: () => close({ station: station.id }) }, t('Close this station')),
        buttons,
      ),
      h('p', { className: 'p-note muted' }, t('Trains run through a closed station without stopping; a closed stretch splits its line, and each side turns back there. Passengers find another way, and the overview estimates what it costs them.')),
    );
  }

  // Event day (overview): pick a match or concert; the one on, with its times.
  function eventSection() {
    const ev = ctx.events;
    if (!ev) return null;
    const on = ev.active();
    const clock = (sec) => hhmm(sec % 86400);
    const picker = h(
      'div',
      { className: 'event-picker' },
      ev.list.map((e) =>
        h('button', { type: 'button', className: `btn${on?.event.id === e.id ? ' on' : ''}`, ariaPressed: String(on?.event.id === e.id), onclick: () => ev.set(on?.event.id === e.id ? null : e.id) }, t(e.name)),
      ),
    );
    if (!on) return h('details', { className: 'event-day' }, rowSummary('event', t('Event day')), h('p', { className: 'p-note muted' }, t('A match, a concert or a rally: tens of thousands come by train before it starts and leave all at once at the end.')), picker);
    const { event, gen } = on;
    const tm = gen.times;
    const attendance = h('select', { className: 'rv-attendance', ariaLabel: t('Attendance') },
      [25, 50, 75, 100].map((n) => h('option', { value: String(n), selected: n === event.percent }, pct(n))));
    const stagger = h('input', { type: 'checkbox', checked: event.stagger });
    return h(
      'section',
      { className: 'event-day on' },
      h('h3', {}, t('Event day')),
      h('div', { className: 'event-card' },
        h('strong', {}, `★ ${t(event.name)}`),
        h('div', { className: 'rv-event-options' },
          h('label', {}, t('Attendance'), ' ', attendance),
          h('label', {}, stagger, ' ', t('Four exits, 15 min apart')),
          h('button', { className: 'btn rv-apply-event', onclick: () => ev.set(event.id, +attendance.value, stagger.checked) }, t('Apply crowd settings'))),
        h('div', { className: 'muted' }, t('{place} · doors {a} · starts {s} · ends {e}', { place: event.place, a: clock(tm.arriveFrom), s: clock(tm.start), e: clock(tm.end) })),
        h('div', {}, t('{n} people, about {r} of them by rail (each way)', { n: formatCount(event.people), r: formatCount(Math.round(gen.riders / 1000) * 1000) })),
      ),
      h('div', { className: 'p-actions' },
        h('button', { type: 'button', className: 'btn', onclick: () => ev.goTo(tm.start - 3600) }, t('An hour before it starts')),
        h('button', { type: 'button', className: 'btn', onclick: () => ev.goTo(tm.end) }, t('When it ends')),
      ),
      h('div', { className: 'p-actions' }, h('button', { type: 'button', className: 'btn', onclick: () => ev.set(null) }, t('Turn the event off'))),
      h('details', {}, h('summary', {}, t('Another event')), picker),
    );
  }

  // Weather at sea (overview): fog or a gale that keeps the ferries at the pier. The mode (by
  // the month's chances, a calm sea, or one kind every day) is chosen here; today's weather and
  // the next spell keep up with the clock (seaBox, refresh()).
  let seaBox = null;
  function seaSection() {
    const sea = ctx.sea;
    seaBox = null;
    if (!sea) return null;
    const mode = sea.mode();
    const modeBtn = (m, label) =>
      h('button', { type: 'button', className: `btn${mode === m ? ' on' : ''}`, ariaPressed: String(mode === m), onclick: () => sea.set(m) }, t(label));
    const picker = h(
      'div',
      { className: 'sea-modes' },
      h('div', { className: 'event-picker' }, modeBtn('season', sea.risks() ? 'By the forecast' : 'By the season'), modeBtn('off', 'Calm sea')),
      h('div', { className: 'event-picker' }, h('span', { className: 'muted sea-every' }, t('Every day:')), sea.kinds.map((w) => modeBtn(w.id, w.name))),
    );
    seaBox = h('div', { className: 'sea-box' });
    patch(seaBox, seaContent());
    const busy = mode !== 'season' || sea.today().length > 0 || sea.risks()?.some((x) => x.t1 > ctx.now());
    return busy
      ? h('section', { className: 'event-day on' }, h('h3', {}, t('Weather at sea')), seaBox, h('details', {}, h('summary', {}, t('Other weather')), picker))
      : h('details', { className: 'event-day' }, rowSummary('sea', t('Weather at sea')), seaBox, picker);
  }

  // "today", "tomorrow", "Thursday", "next Tuesday" (a week or more on) for time x seen at now0.
  function dayFromNow(x, now0) {
    const dd = Math.floor(x / DAY) - Math.floor(now0 / DAY);
    if (dd <= 0) return t('today');
    if (dd === 1) return t('tomorrow');
    const name = weekdayName(weekdayOf(x));
    return dd >= 7 ? t('next {day}', { day: name }) : name;
  }

  // The lines a spell stops: their badges, or past SEA_BADGES of them a count that opens up to
  // them (fog stops every ferry: a wall of 26 badges said less than "every ferry").
  const SEA_BADGES = 8;
  function seaLines(sp) {
    const n = sp.lines.length;
    if (!n) return h('div', {}, t('No ferry line on this network is affected.'));
    const badges = h('div', { className: 'sea-lines' }, sp.lines.flatMap((c) => [badge(c), ' ']));
    if (n <= SEA_BADGES) return badges;
    const label = sp.kind.allFerries ? t('Every ferry ({n} lines)', { n }) : tn(n, '{n} line', '{n} lines');
    return h('details', { className: 'sea-lines-more' }, h('summary', {}, label), badges);
  }

  // Today's spells (cards), or a calm day with the month's chance and the next spell.
  function seaContent() {
    const sea = ctx.sea;
    const mode = sea.mode();
    const now0 = ctx.now();
    const today = sea.today();
    const out = [];
    for (const sp of today) {
      const on = sp.t0 <= now0 && now0 < sp.t1;
      const past = sp.t1 <= now0;
      out.push(
        h('div', { className: `event-card sea-card${past ? ' past' : ''}` },
          h('strong', {}, `${t(sp.kind.name)} · ${hhmm(sp.t0)}–${until24(sp.t1)}`),
          h('div', { className: 'muted' }, sp.peak === undefined ? t(sp.kind.note) : t('Forecast: {peak}. Boats are likely to be canceled, so none of these leaves here.', { peak: peakText(sp) })),
          seaLines(sp),
          h('div', { className: 'muted' }, on ? t('Now: no departures until {time}.', { time: hhmm(sp.t1) }) : past ? t('Over: the ferries run again.') : t('Later today.')),
        ),
        h('div', { className: 'p-actions' },
          h('button', { type: 'button', className: 'btn', onclick: () => sea.goTo(sp.t0) }, t('When it starts')),
          h('button', { type: 'button', className: 'btn', onclick: () => sea.goTo(sp.t1) }, t('When it clears')),
        ),
      );
    }
    // By the forecast: the hours boats only may be cancelled in.
    const risks = sea.risks();
    for (const x of (risks ?? []).filter((r) => !r.likely)) {
      out.push(h('div', { className: `event-card sea-card${x.t1 <= now0 ? ' past' : ''}` },
        h('strong', {}, `${t(x.kind.name)} · ${hhmm(x.t0)}–${until24(x.t1)}`),
        h('div', { className: 'muted' }, t('Forecast: {peak}. Boats may be canceled; here they run.', { peak: peakText(x) })),
        seaLines(x)));
    }
    const sailings = today.length ? sea.sailings() : 0;
    if (sailings) out.push(h('p', { className: 'p-note' }, tn(sailings, '{n} sailing canceled today', '{n} sailings canceled today'), ' · ', h('span', { className: 'muted' }, t('the Bosphorus crossings below show where their riders go instead.'))));
    if (mode === 'off') out.push(h('p', { className: 'p-note muted' }, t('A calm sea every day: every ferry runs to its schedule.')));
    if (risks) {
      const asked = sea.forecastAt();
      if (!asked) return [...out, h('p', { className: 'p-note muted' }, t(sea.forecastState() === 'asking' ? 'Asking for the forecast…' : 'The forecast couldn’t be reached: the sea is taken as calm today.'))];
      if (!risks.length) out.push(h('p', { className: 'p-note' }, t('By the forecast nothing stops the boats today.')));
      out.push(h('p', { className: 'p-note muted' }, `${t('When boats are canceled is an estimate from the wind and the sight. Şehir Hatları decides; check its announcements.')} `,
        h('a', { className: 'p-link', href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener' }, 'Open-Meteo'), ` · ${liveDate(asked)}`));
    } else if (mode === 'season') {
      if (!today.length) out.push(h('p', { className: 'p-note' }, t('Today the sea is calm.')));
      const pct = Math.round(sea.chance() * 100);
      const next = sea.next();
      out.push(
        h('p', { className: 'p-note muted' },
          t('In {month} about {p}% of days have fog or a gale that stops some boats (a rough guess, not from data).', { month: monthName(sea.month()), p: pct }),
          next ? [' ', t('Next: {weather} on {day} at {time}.', { weather: t(next.kind.name), day: dayFromNow(next.t0, now0), time: hhmm(next.t0) })] : null,
        ),
        next && !today.includes(next) ? h('div', { className: 'p-actions' }, h('button', { type: 'button', className: 'btn', onclick: () => sea.goTo(next.t0) }, t('Go to it'))) : null,
      );
    }
    return out;
  }

  // ---------------- Bosphorus crossings (overview) ----------------
  // People crossing between Europe and Asia (sim/crossings.js), each way, in the last hour, an
  // hour of today or today so far: by what (ferry, Marmaray, Metrobüs over the bridge, İETT
  // buses), hour by hour today (Europe-bound above the line, Asia-bound below), in a table, and
  // on the map (ctx.crossings.show) as arrows between the districts the trips go between: the
  // CROSS_FLOWS biggest each way, which keep up with the clock while the panel is closed.
  const CROSS_FLOWS = 8;
  const MODE_NAMES = { ferry: 'Ferry', marmaray: 'Marmaray', metrobus: 'Metrobüs', bus: 'İETT bus', rail: 'Other rail' };
  let crossPeriod = 'hour';
  let crossOpen = false;
  let crossOnMap = false;
  let cross = null; // the section on show
  let crossMapAt = null; // { now, period } the map's arrows were last worked out for

  function setCrossPeriod(p) {
    crossPeriod = p;
    updateCross();
  }

  // Each counted hour of today: { hr, v: per mode × 2 + 1 if to Asia, people an hour }.
  function crossHours(now0) {
    const rec = passengers.crossings;
    const dayStart = Math.floor(now0 / DAY) * DAY;
    const out = [];
    for (let hr = 0; hr < 24 && dayStart + hr * 3600 < now0; hr++) {
      const r = rec.sum(dayStart + hr * 3600, dayStart + (hr + 1) * 3600, now0);
      if (r.seconds < MIN_COUNTED) continue;
      out.push({ hr, v: Array.from(r.counts, (x) => (x * RIDERSHIP.scale * 3600) / r.seconds) });
    }
    return out;
  }

  // The period's numbers: { v (as in crossHours, an hour or the total), perHour, enough, r }.
  function crossNumbers(now0, period, withFlows = false) {
    const [a, b] = periodSpan(now0, period);
    const r = passengers.crossings.sum(a, b, now0, withFlows);
    const perHour = period !== 'day';
    const k = RIDERSHIP.scale * (perHour && r.seconds ? 3600 / r.seconds : 1);
    const enough = r.seconds >= MIN_COUNTED;
    return { v: Array.from(r.counts, (x) => (enough ? x * k : 0)), k, perHour, enough, r };
  }

  function crossingSection() {
    if (!passengers.crossings) return null;
    const select = h(
      'select',
      { className: 'lp-period', onchange: () => setCrossPeriod(/^\d+$/.test(select.value) ? Number(select.value) : select.value) },
      h('option', { value: 'hour' }, t('Last hour')),
      h('option', { value: 'day' }, t('Today so far')),
      Array.from({ length: 24 }, (_, hr) => h('option', { value: String(hr) }, t('{from}–{to}', hourSpan(hr)))),
    );
    select.setAttribute('aria-label', t('Period'));
    const chart = h('div', {
      className: 'cx-chart',
      onclick: (e) => {
        const g = e.target.closest?.('[data-hour]');
        if (g) setCrossPeriod(crossPeriod === Number(g.dataset.hour) ? 'hour' : Number(g.dataset.hour));
      },
    });
    const onMap = h('button', {
      type: 'button',
      className: 'btn btn-small',
      onclick: () => {
        crossOnMap = !crossOnMap;
        crossMapAt = null;
        ctx.crossings?.show(null);
        // Critical stretches on the map give way (both fade the map): their section says so.
        if (crossOnMap && ctx.critical?.shown()) {
          ctx.critical.show(null);
          show({ kind: 'overview' });
          return;
        }
        updateCross();
      },
    });
    const sum = h('span', { className: 'cx-sum muted' });
    const details = h(
      'details',
      { className: 'event-day cx', open: crossOpen || null },
      rowSummary('cross', t('Bosphorus crossings'), sum),
      h('div', { className: 'lp-top' }, h('p', { className: 'muted' }, t('People going between Europe and Asia')), select),
      h('div', { className: 'stats-grid cx-totals' }),
      chart,
      h('table', { className: 'cx-table' }),
      h('div', { className: 'lp-maprow' }, h('span', { className: 'muted' }, t('On the map: arrows between the districts the trips start and end in, as wide as the people on them.')), onMap),
      h('p', { className: 'p-note muted' }, t('Counted in the simulation as people cross: on a ferry, Marmaray under the strait, Metrobüs over the 15 July bridge, or an İETT bus between two stations. Cars, and buses that don’t stop at a station on both sides, aren’t counted.')),
    );
    details.addEventListener('toggle', () => {
      crossOpen = details.open;
      updateCross();
    });
    cross = { details, select, chart, onMap, sum, totals: details.querySelector('.cx-totals'), table: details.querySelector('.cx-table') };
    updateCross();
    return details;
  }

  // Columns for the hours of today: stacked by mode, Europe-bound up from the middle line,
  // Asia-bound down from it, on one scale.
  function crossChart(hours, now0, modes) {
    const W = 288;
    const H = 180;
    const pad = { l: 2, r: 2, t: 16, b: 30 };
    const mid = pad.t + (H - pad.t - pad.b) / 2;
    const half = (H - pad.t - pad.b) / 2 - 1;
    const peak = Math.max(1, ...hours.flatMap(({ v }) => [0, 1].map((d) => modes.reduce((a, m) => a + v[m * 2 + d], 0))));
    // (finer steps than niceCeil: 32,000 tops at 40,000, not 50,000)
    const p10 = 10 ** Math.floor(Math.log10(peak));
    const top = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * p10).find((x) => x >= peak * (1 - 1e-9));
    const bw = (W - pad.l - pad.r) / 24;
    const X = (hr) => pad.l + hr * bw;
    const nowH = (now0 - Math.floor(now0 / DAY) * DAY) / 3600;
    // A segment from y0 to y1 (y0 nearer the middle line); the outermost one rounded at its far end.
    const seg = (x, y0, y1, w, round) => {
      const up = y1 < y0;
      const r = round ? Math.min(2.5, w / 2, Math.abs(y1 - y0)) : 0;
      const f = (n) => n.toFixed(1);
      if (!r) return `M${f(x)},${f(y0)}V${f(y1)}H${f(x + w)}V${f(y0)}Z`;
      const yr = up ? y1 + r : y1 - r;
      return `M${f(x)},${f(y0)}V${f(yr)}Q${f(x)},${f(y1)} ${f(x + r)},${f(y1)}H${f(x + w - r)}Q${f(x + w)},${f(y1)} ${f(x + w)},${f(yr)}V${f(y0)}Z`;
    };
    const cols = hours
      .map(({ hr, v }) => {
        const dim = typeof crossPeriod === 'number' && hr !== crossPeriod;
        let parts = '';
        for (const d of [EUROPE, ASIA]) {
          const sign = d === EUROPE ? -1 : 1;
          let y = mid + sign * 1;
          const shown = modes.filter((m) => v[m * 2 + d] * (half / top) >= 0.5);
          shown.forEach((m, n) => {
            const len = (v[m * 2 + d] / top) * half;
            const y1 = y + sign * len;
            parts += `<path class="cx-m${m}" d="${seg(X(hr) + 1.5, y, y1, bw - 3, n === shown.length - 1)}"/>`;
            y = y1;
          });
        }
        const eu = modes.reduce((a, m) => a + v[m * 2 + EUROPE], 0);
        const as = modes.reduce((a, m) => a + v[m * 2 + ASIA], 0);
        const tip = t('{from}–{to}: {eu} to Europe, {as} to Asia, an hour', { ...hourSpan(hr), eu: formatCount(roundPeople(eu)), as: formatCount(roundPeople(as)) });
        return `<g class="cx-hr${dim ? ' dim' : ''}" data-hour="${hr}"><rect class="hit" x="${X(hr).toFixed(1)}" y="${pad.t}" width="${bw.toFixed(1)}" height="${(H - pad.t - pad.b).toFixed(1)}"/>${parts}<title>${tip}</title></g>`;
      })
      .join('');
    const win = crossPeriod === 'hour' ? `<rect class="win" x="${X(Math.max(0, nowH - 1)).toFixed(1)}" y="${pad.t}" width="${(X(nowH) - X(Math.max(0, nowH - 1))).toFixed(1)}" height="${(H - pad.t - pad.b).toFixed(1)}"/>` : '';
    const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${pad2(hr)}</text>`).join('');
    const label = (y, text, anchor = 'start', x = pad.l) => `<text class="cx-lab" x="${x}" y="${y}" text-anchor="${anchor}">${text}</text>`;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'cx-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Bosphorus crossings hour by hour'));
    svg.innerHTML =
      `${win}${cols}<line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${mid.toFixed(1)}" y2="${mid.toFixed(1)}"/>` +
      `<line class="now-line" x1="${X(nowH).toFixed(1)}" x2="${X(nowH).toFixed(1)}" y1="${pad.t}" y2="${H - pad.b}"/>` +
      label(11, `↑ ${t('to Europe')}`) +
      label(11, t('{n} an hour', { n: formatCount(top) }), 'end', W - pad.r) +
      label(H - pad.b + 12, `↓ ${t('to Asia')}`) +
      label(H - pad.b + 12, t('{n} an hour', { n: formatCount(top) }), 'end', W - pad.r) +
      ticks;
    return svg;
  }

  // The arrows on the map for the period chosen (worked out at most once a simulated minute).
  function updateCrossMap() {
    if (!crossOnMap || view.kind !== 'overview' || !ctx.crossings) return;
    const now0 = ctx.now();
    if (crossMapAt && crossMapAt.period === crossPeriod && Math.abs(now0 - crossMapAt.now) < 60) return;
    crossMapAt = { now: now0, period: crossPeriod };
    const { r, k, perHour, enough } = crossNumbers(now0, crossPeriod, true);
    const areas = passengers.crossings.areas;
    const all = enough ? [...r.flows].map(([key, n]) => ({ from: areas[Math.floor(key / 64)], to: areas[key % 64], n: n * k })) : [];
    const items = [EUROPE, ASIA].flatMap((d) =>
      all
        .filter((f) => f.to.side === d)
        .sort((x, y) => y.n - x.n)
        .slice(0, CROSS_FLOWS)
        .map((f) => ({ ...f, dir: d, title: `${f.from.name} → ${f.to.name}: ${t(perHour ? '{n} an hour' : '{n} people', { n: formatCount(roundPeople(f.n)) })}` })),
    );
    ctx.crossings.show(items.length ? items : null, perHour);
  }

  function updateCross() {
    updateCrossMap();
    if (!cross?.details.isConnected) return;
    const now0 = ctx.now();
    const amount = (v, perHour) => t(perHour ? '{n} an hour' : '{n} people', { n: formatCount(roundPeople(v)) });
    const both = (v) => v.reduce((a, x) => a + x, 0);
    // In the summary line: the last hour, both ways.
    const last = crossNumbers(now0, 'hour');
    cross.sum.textContent = last.enough ? amount(both(last.v), true) : '';
    cross.onMap.textContent = t(crossOnMap ? 'Hide' : 'Show');
    cross.onMap.setAttribute('aria-pressed', String(crossOnMap));
    if (!crossOpen) return;

    const hours = crossHours(now0);
    if (typeof crossPeriod === 'number' && !hours.some((x) => x.hr === crossPeriod)) crossPeriod = 'hour';
    if (cross.select.value !== String(crossPeriod)) cross.select.value = String(crossPeriod);
    for (const opt of cross.select.options) if (/^\d+$/.test(opt.value)) opt.disabled = !hours.some((x) => x.hr === Number(opt.value));
    // Other rail only when a line of it crosses (one drawn across, say).
    const modes = MODES.map((_, m) => m).filter((m) => MODES[m] !== 'rail' || hours.some(({ v }) => v[m * 2] + v[m * 2 + 1] > 0));
    patch(cross.chart, [crossChart(hours, now0, modes)]);

    const { v, perHour, enough } = crossNumbers(now0, crossPeriod);
    const way = (d) => modes.reduce((a, m) => a + v[m * 2 + d], 0);
    const total = way(EUROPE) + way(ASIA);
    patch(cross.totals, [
      stat(t(perHour ? 'To Europe, an hour' : 'To Europe, today so far'), enough ? formatCount(roundPeople(way(EUROPE))) : '–'),
      stat(t(perHour ? 'To Asia, an hour' : 'To Asia, today so far'), enough ? formatCount(roundPeople(way(ASIA))) : '–'),
    ]);
    const n = (x) => (enough ? formatCount(roundPeople(x)) : '–');
    patch(cross.table, [
      h('caption', { className: 'muted' }, t(perHour ? 'People an hour' : 'People today so far')),
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, t('To Europe')), h('th', {}, t('To Asia')), h('th', {}, t('Share')))),
      h(
        'tbody',
        {},
        modes.map((m) =>
          h('tr', {}, h('th', {}, h('span', { className: `sw cx-m${m}` }), t(MODE_NAMES[MODES[m]])), h('td', {}, n(v[m * 2])), h('td', {}, n(v[m * 2 + 1])), h('td', {}, enough && total ? pct(((v[m * 2] + v[m * 2 + 1]) / total) * 100) : '–')),
        ),
        h('tr', { className: 'cx-total' }, h('th', {}, t('Total')), h('td', {}, n(way(EUROPE))), h('td', {}, n(way(ASIA))), h('td', {}, '')),
      ),
    ]);
  }

  // Critical stretches (overview, ctx.critical, sim/critical.js): which stretch of line would
  // cost the most time a day if it were closed. Found on request in the background (a few
  // seconds), listed worst first, drawn on the map; each can be shown there or closed for a
  // what-if, which gives the full estimate.
  const CRIT_LIST = 10;
  function criticalSection() {
    const c = ctx.critical;
    if (!c) return null;
    const body = h('div', { className: 'crit-body' });
    const round = (n) => (n >= 10000 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);
    const render = (run) => {
      if (run.status === 'idle') {
        body.replaceChildren(
          h('p', { className: 'p-note muted' }, t('Which stretch of line would cost the most time if it closed? Each one is closed in turn and the trips that ride it are sent around it; it takes a few seconds.')),
          h('button', { type: 'button', className: 'btn', onclick: () => render(c.run(update)) }, t('Find the critical stretches')),
        );
      } else if (run.status === 'running') {
        body.replaceChildren(
          h('p', { className: 'muted' }, t('Closing each stretch in turn… {p}', { p: pct(run.progress * 100) })),
          h('div', { className: 'bar' }, h('div', { className: 'bar-fill', style: { width: `${(run.progress * 100).toFixed(1)}%`, background: 'var(--crit-2)' } })),
        );
      } else if (run.status === 'failed' || !run.result?.stretches.length) {
        body.replaceChildren(h('p', { className: 'muted' }, t('Not enough trips to estimate.')));
      } else {
        const { result } = run;
        const shown = c.shown()?.result === result;
        const days = dayWords(ctx.now());
        body.replaceChildren(
          h('div', { className: 'p-actions' }, h('button', { type: 'button', className: `btn${shown ? ' on' : ''}`, ariaPressed: String(shown), onclick: () => { c.show(shown ? null : result); render(run); } }, t(shown ? 'Hide from the map' : 'Show on the map'))),
          h(
            'ol',
            { className: 'crit-list' },
            result.stretches.slice(0, CRIT_LIST).map((x) => {
              const name = `${stations.get(x.a).name} – ${stations.get(x.b).name}`;
              const detail = [];
              if (x.affected >= 1) detail.push(t('{n} slower, +{m} min', { n: formatCount(round(x.affected)), m: Math.max(1, Math.round(x.extraMinutes)) }));
              if (x.stranded >= 1) detail.push(t('{n} with no way left', { n: formatCount(round(x.stranded)) }));
              return h(
                'li',
                {},
                h('div', { className: 'crit-row' }, badge(x.code), h('button', { type: 'button', className: 'link', title: name, onclick: () => { c.focus(result, x); render(run); } }, name), h('span', { className: 'num' }, tn(round(x.hours), '{n} hour', '{n} hours', { n: formatCount(round(x.hours)) }))),
                h('div', { className: 'crit-detail' }, h('span', { className: 'muted' }, detail.join(' · ')), ctx.closures?.can() ? h('button', { type: 'button', className: 'btn btn-small', title: t('Close for a what-if'), onclick: () => c.close(x) }, t('Close it')) : null),
              );
            }),
          ),
          h('p', { className: 'p-note muted' }, t('Hours lost a day {days} if the stretch were closed both ways (its line turning back on either side): from a sample of the trips people make, those riding it sent around it by running times, changes, walks and İETT buses (here with no limit on how many fit); a trip left with no way by rail counts as an hour. Crowding and waiting are left out. Close one for the full estimate.', { days })),
        );
      }
    };
    // (A run started from an earlier overview reports here now.)
    const update = (run) => {
      if (body.isConnected) render(run);
    };
    const run = c.state();
    if (run.status === 'running') c.run(update);
    render(run);
    return h('details', { className: 'event-day crit', open: run.status !== 'idle' || null }, rowSummary('crit', t('Critical stretches')), body);
  }

  // The access map (overview): the share of the workplaces within ACCESS_CUT minutes of every
  // station and for the average resident, worked out in the worker (main.js accessMapCtl).
  const ACCESS_LIST = 6;
  function accessMapSection() {
    const c = ctx.accessMap;
    if (!c) return null;
    const body = h('div', { className: 'crit-body' });
    const w = ctx.whatIf;
    const name = w?.past ? String(w.past) : w?.names;
    // What the change adds at a station (a past year: what today's network adds); a station the
    // other network hasn't got: against walking to its stations from there.
    const baseOf = (r, id) => r.base.stations[id] ?? r.base.points?.[id];
    const gainOf = (r, id) => (w?.past ? baseOf(r, id) - r.now.stations[id] : r.now.stations[id] - baseOf(r, id));
    const render = (run) => {
      if (run.status === 'idle' || (run.status !== 'running' && !c.ready())) {
        body.replaceChildren(
          h('p', { className: 'p-note muted' }, t('From every station, the share of the area’s workplaces within {n} minutes leaving now, and how much of them the average resident reaches from home. It takes a few seconds.', { n: c.cut })),
          h('button', { type: 'button', className: 'btn', onclick: () => (c.ready() ? render(c.run(update)) : body.prepend(h('p', { className: 'muted' }, t('Still loading where people live and work; try again in a moment.')))) }, t('Work out the access map')),
        );
      } else if (run.status === 'running') {
        body.replaceChildren(
          h('p', { className: 'muted' }, t('Working out every station’s reach… {p}', { p: pct(run.progress * 100) })),
          h('div', { className: 'bar' }, h('div', { className: 'bar-fill', style: { width: `${(run.progress * 100).toFixed(1)}%`, background: 'var(--acc-2)' } })),
        );
      } else if (run.status === 'failed' || !run.result) {
        body.replaceChildren(h('p', { className: 'muted' }, t('Could not work it out.')));
      } else {
        const { now, base } = run.result;
        const shown = c.shown();
        const stale = Math.abs(ctx.now() - now.t) >= 30 * 60;
        const vs = (b) => (b ? h('div', { className: 'stat-label' }, t('today {p}', { p: b })) : null);
        // Stations with the same name (Sirkeci on Marmaray and T1) count once.
        const best = (score) => {
          const seen = new Set();
          return Object.keys(now.stations)
            .filter((id) => stations.has(id))
            .sort((a, b) => score(b) - score(a))
            .filter((id) => !seen.has(stations.get(id).name) && seen.add(stations.get(id).name))
            .slice(0, ACCESS_LIST);
        };
        const fresh = new Set(run.result.fresh ?? []);
        const list = (title, ids, value) =>
          h('section', {}, h('h3', {}, title), h('ol', { className: 'rank' }, ids.map((id) => h('li', {}, h('span', { className: 'p-badges' }, uniqueByLabel(stations.get(id).lines).slice(0, 2).map(badge)), stationLink(stations.get(id)), fresh.has(id) && !w.past ? h('span', { className: 'muted' }, t(' · new')) : null, h('span', { className: 'num' }, value(id))))));
        const showMode = (mode) => {
          c.show(mode);
          render(run);
        };
        const segBtn = (mode, label) => h('button', { type: 'button', className: `seg-btn${shown === mode ? ' on' : ''}`, ariaPressed: String(shown === mode), onclick: () => showMode(mode) }, label);
        // On the map: the share within reach, or (what-if, past year) what the change adds.
        const mapActions = base
          ? [
              h('div', { className: 'seg', role: 'group', ariaLabel: t('Color the map by') }, segBtn('share', t('Access')), segBtn('gain', w.past ? t('What today’s network adds') : t('What {names} adds', { names: name }))),
              shown ? h('div', { className: 'p-actions' }, h('button', { type: 'button', className: 'btn btn-small', onclick: () => showMode(null) }, t('Hide from the map'))) : null,
            ]
          : [h('div', { className: 'p-actions' }, h('button', { type: 'button', className: `btn${shown ? ' on' : ''}`, ariaPressed: String(Boolean(shown)), onclick: () => showMode(shown ? null : 'share') }, shown ? t('Hide from the map') : t('Show on the map')))];
        const gains = base ? best((id) => (baseOf(run.result, id) !== undefined ? gainOf(run.result, id) : -1)).filter((id) => baseOf(run.result, id) !== undefined && gainOf(run.result, id) >= 0.005) : [];
        const parts = [
          h('p', { className: 'p-status' }, t('Leaving {time} (simulation time)', { time: hhmm(now.t) })),
          h(
            'div',
            { className: 'stats-grid' },
            stat(t('Average resident'), share(now.average), vs(base && share(base.average))),
            stat(t('Within a walk of a station'), pct(now.covered * 100), vs(base && pct(base.covered * 100))),
          ),
          h('p', { className: 'p-note muted' }, t('Average resident: the share of the workplaces they reach within {n} minutes from home, walking to the best station for them (counted as none beyond a 15-minute walk of every station). Within a walk: residents within 15 minutes’ walk of a station.', { n: now.cut })),
          ...mapActions,
          stale ? h('div', { className: 'p-actions' }, h('button', { type: 'button', className: 'btn btn-small', onclick: () => render(c.run(update, true)) }, t('Again for {time}', { time: hhmm(ctx.now()) }))) : null,
          gains.length ? list(w.past ? t('Most added by today’s network') : t('Most added by {names}', { names: name }), gains, (id) => t('+{p} pts', { p: Math.round(gainOf(run.result, id) * 100) })) : null,
          list(t('Best connected stations'), best((id) => now.stations[id]), (id) => share(now.stations[id])),
          h('p', { className: 'p-note muted' }, t('By the schedule of this day of the week, with no breakdowns or weather. Workplaces are an estimate (see a station’s travel times).')),
        ];
        body.replaceChildren(...parts.filter(Boolean));
      }
    };
    // (A run started from an earlier overview reports here now.)
    const update = (run) => {
      if (body.isConnected) render(run);
    };
    const run = c.state();
    if (run.status === 'running') c.run(update);
    render(run);
    return h('details', { className: 'event-day crit', open: run.status !== 'idle' || null }, rowSummary('access', t('Access to work')), body);
  }

  // Closures in effect (overview): what they cost, and a way to reopen each.
  function closuresSection() {
    const c = ctx.closures?.active();
    if (!c) return null;
    const body = h('div', {}, h('p', { className: 'muted' }, t('Estimating…')));
    Promise.resolve(c.impact()).then((r) => {
      if (view.kind !== 'overview') return;
      if (!r) {
        body.replaceChildren(h('p', { className: 'muted' }, t('Not enough trips to estimate.')));
        return;
      }
      const round = (n) => (n >= 10000 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);
      body.replaceChildren(
        h(
          'div',
          { className: 'stats-grid' },
          stat(t('Trips slower a day'), formatCount(round(r.affected))),
          stat(t('Of all trips'), pct(r.share * 100)),
          stat(t('Longer per trip'), r.extraMinutes >= 0.5 ? t('+{n} min', { n: Math.round(r.extraMinutes) }) : '–'),
          stat(t('Lost a day'), tn(round(r.extraHours), '{n} hour', '{n} hours', { n: formatCount(round(r.extraHours)) })),
        ),
        r.stranded >= 1 ? h('p', { className: 'p-note' }, t('About {n} trips a day have no way left by rail.', { n: formatCount(round(r.stranded)) })) : '',
        r.busier.length
          ? h(
              'section',
              {},
              h('h3', {}, t('Lines that take them instead')),
              h('ol', { className: 'rank' }, r.busier.map(({ code, riders }) => {
                // An İETT bus ("bus:<line>") has no badge of its own in the network.
                const bus = code.startsWith('bus:') ? code.slice(4) : null;
                return h('li', { style: rankBar(riders, r.busier[0].riders) }, bus ? busBadge(bus) : badge(code), h('span', {}, bus ? t('İETT bus') : lineByCode.get(code)?.name ?? ''), h('span', { className: 'num' }, `+${formatCount(round(riders))}`));
              })),
            )
          : '',
        r.fullLines?.length ? h('p', { className: 'p-note' }, t('Lines that fill up: {list}. Those who don’t fit find another way.', { list: r.fullLines.map((c) => lineLabel(c)).join(', ') })) : '',
        r.fullBuses?.length ? h('p', { className: 'p-note' }, t('Full buses: {list}. Those who don’t fit find another way.', { list: r.fullBuses.join(', ') })) : '',
        h('p', { className: 'p-note muted' }, t('Estimate: a sample of the trips people make on this day of the week (where and when real passengers board), each routed before and with the closures by running times, changes, walks and İETT buses between stations (scheduled time plus half the time between buses); buses, trains and ferries take only as many as they have room for that hour, and the rest go another way; traffic is left out. People of a closed station walk to the nearest open one.')),
      );
    });
    return h(
      'section',
      { className: 'closures-section' },
      h('h3', {}, t('Closed')),
      h('ul', { className: 'closed-list' },
        c.list.map((x) => {
          let hours = x.hours;
          return h('li', {},
            h('span', { className: 'closed-x', ariaHidden: 'true' }, '✕'),
            h('span', {}, x.name,
              h('details', { className: 'closed-hours' },
                h('summary', {}, x.hours ? t('{from}–{to} every day', { from: x.hours[0], to: x.hours[1] }) : t('All day')),
                hoursPicker(hours, (v) => (hours = v)),
                h('button', { type: 'button', className: 'btn btn-small', onclick: () => c.setHours(x.key, hours) }, t('Change the hours')),
              )),
            h('button', { type: 'button', className: 'btn btn-small', onclick: () => c.reopen(x.key) }, t('Reopen')));
        }),
      ),
      c.list.length > 1 ? h('button', { type: 'button', className: 'btn', onclick: () => c.reopenAll() }, t('Reopen all')) : null,
      h('h3', {}, t('What it costs (estimate)')),
      body,
    );
  }

  // ---------------- Train ----------------

  function renderTrainLive(tripId) {
    const tr = ctx.trains().find((x) => x.id === tripId);
    if (!tr) {
      return [h('p', { className: 'muted' }, t('This vehicle has finished its trip.'))];
    }
    const cap = passengers.capacityOf(tr.service);
    const load = passengers.loadOf(tr.id);
    const ratio = load / cap;
    const cars = carCount(tr.line);
    const stops = tr.service.profile.stops;

    const now0 = ctx.now();
    const inc = tr.broken ? ctx.incidents?.ofTrip(tr.id, now0) : null;
    // Broken down, held up behind a breakdown, or running late.
    let alert = null;
    if (inc) {
      alert = h('div', { className: 'p-alert broken' },
        h('strong', {}, `⚠ ${incidentLabel(inc.kind)}`),
        h('div', {}, t('Stopped {place} · moves on in {eta}', { place: inc.next ? t('between {a} and {b}', { a: inc.at.name, b: inc.next.name }) : t('at {station}', { station: inc.at.name }), eta: formatEta(tr.resumesIn) })),
        h('button', { type: 'button', className: 'btn', dataset: { resolve: String(inc.id) } }, t('Clear the fault now')),
      );
    } else if (tr.held) {
      alert = h('div', { className: 'p-alert held' },
        h('strong', {}, t('Held up by a breakdown ahead')),
        h('div', {}, t('Moves on in {eta} · {n} min late', { eta: formatEta(tr.resumesIn), n: Math.max(1, Math.round(tr.late / 60)) })),
      );
    } else if (tr.late >= 60) {
      alert = h('div', { className: 'p-alert late' }, t('Running {n} min late after a breakdown', { n: Math.round(tr.late / 60) }));
    }

    const status =
      tr.state === 'dwelling'
        ? tr.next
          ? tp('Stopped at {station} · leaves {eta}', { station: stationLink(tr.at), eta: formatEta(tr.departIn) })
          : tp('Arrived at terminus {station}', { station: stationLink(tr.at) })
        : tp('Between {a} and {b}', { a: stationLink(tr.at), b: stationLink(tr.next) });

    return [
      alert,
      tr.boardingDelay && tr.state === 'dwelling' ? h('strong', { className: 'dispatch-active' }, t('Extra boarding time · {n} s', { n: tr.boardingDelay })) : null,
      tr.extra ? h('strong', { className: 'dispatch-active' }, t('Extra service · simulation')) : null,
      h('section', { className: 'p-first' },
        h('h3', {}, t('Occupancy')),
        cars ? h('div', { className: 'car-list' },
          h('div', { className: 'p-meta' }, t('Estimated by car · rear → front')),
          h('div', { className: 'car-strip' }, carLoads(load, cap, cars).map((car, i) =>
            h('div', { title: car.load + ' / ' + car.capacity, style: { borderColor: loadColor(car.ratio) } },
              h('small', {}, String(cars - i)), h('b', {}, pct(car.ratio * 100))))),
          h('div', { className: 'p-meta' }, Math.round((tr.speed ?? 0) * 3.6) + ' km/h · ', tr.doors > 0 ? t('Doors open') : t('Doors closed'))) : null,
        h('div', { className: 'occ' }, h('span', { className: 'occ-num' }, pct(ratio * 100)), h('span', { className: 'muted' }, t('{load} / {cap} passengers', { load: formatCount(load), cap: formatCount(cap) }))),
        h('div', { className: 'bar' }, h('div', { className: 'bar-fill', style: { width: `${Math.min(100, ratio * 100)}%`, background: loadColor(ratio) } })),
      ),
      h('section', {},
        h('h3', {}, t('Next station')),
        tr.next
          ? h('div', {},
              h('div', { className: 'p-next' }, stationLink(tr.next), h('span', { className: 'muted' }, ` · ${formatEta(tr.nextIn)}`)),
              h('div', { className: 'p-meta' }, t('{n} passengers getting off', { n: formatCount(passengers.alightingAt(tr.id, tr.next.id)) })),
            )
          : h('p', { className: 'muted' }, t('End of the line.')),
      ),
      h('section', {},
        h('h3', {}, t('Position')),
        h('div', {}, status),
        h('div', { className: 'p-meta' }, t('Stop {i} of {n}', { i: tr.stopIndex + 1, n: stops.length })),
      ),
      // Make it break down, to see the delays spread behind it.
      tr.held || !tr.next
        ? null
        : h('section', {},
            h('h3', {}, t('Simulate a breakdown')),
            h('div', { className: 'breakdown-row' },
              [5, 15, 30].map((m) => h('button', { type: 'button', className: 'chip', dataset: { breakdown: String(m * 60), trip2: tr.id } }, t('{n} min', { n: m }))),
            ),
            h('p', { className: 'p-note muted' }, t('It stops where it is; the vehicles behind wait at the stations before it.')),
          ),
    ];
  }

  function showTrain(tripId) {
    const tr = ctx.trains().find((x) => x.id === tripId);
    const svc = tr?.service ?? svcById.get(tripId.slice(0, tripId.lastIndexOf('-')));
    liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({
        title: `${lineLabel(svc.line.code)} ${vehicleName(vehicleOf(svc.line))}`,
        color: svc.line.color,
        badges: [badge(svc.line.code)],
        sub: svc.loop
          ? svc.line.name + t(' · one-way loop')
          : t('{name} · toward {to}', { name: svc.pattern && svc.pattern !== svc.line.name ? svc.pattern : svc.line.name, to: svc.terminus.name }),
        back: true,
      }),
      fleetCard(svc.line),
      tr && svc.profile.stops[tr.stopIndex].meters > 0 ? h('button', { type: 'button', className: 'btn rv-drive',
        onclick: () => driveTrain(svc, tr.stopIndex, ctx) }, t('Driver mode') + ' · ' + tr.at.name) : null,
      h(
        'div',
        { className: 'p-actions' },
        h(
          'button',
          {
            type: 'button',
            className: `btn${ctx.following?.() === tripId ? ' on' : ''}`,
            ariaPressed: String(ctx.following?.() === tripId),
            onclick: () => {
              handlers.onFollow?.(ctx.following?.() === tripId ? null : tripId);
              showTrain(tripId);
            },
          },
          t(ctx.following?.() === tripId ? 'Stop following' : 'Follow this vehicle'),
        ),
      ),
      liveEl,
    );
    patch(liveEl, renderTrainLive(tripId));
  }

  // ---------------- İETT bus (busPanel.js) ----------------

  let busView = null;
  let busCharts = null;
  const busV = () =>
    (busView ??= createBusView({
      h,
      header,
      stat,
      stationLink,
      stationBadges: (st) => uniqueByLabel(st.lines).map(badge),
      busBadge,
      count,
      pct,
      loadColor,
      ctx,
      handlers,
      refresh: () => refresh(),
    }));

  function showBus(v) {
    const b = busV();
    liveEl = h('div', { className: 'p-live' });
    busCharts = h('div', { className: 'bus-charts' });
    setRoot(b.head(v), b.actions(v), liveEl, busCharts, b.notes());
    patch(liveEl, b.live(v));
    patch(busCharts, b.charts(v));
  }

  // The İETT buses at a station (station panel): each way of each line, the next bus there
  // and the one after, as on the departure board above.
  function busesHere(station, now0) {
    const rows = [];
    for (const link of network.buses ?? []) {
      const i = link.stops.findIndex(([id]) => id === station.id);
      if (i < 0 || i === link.stops.length - 1) continue;
      const next = busBoard(link, i, now0, 3 * 3600);
      const after = next ? busBoard(link, i, next.time + 1, 3 * 3600) : null;
      rows.push({ link, next, after });
    }
    if (!rows.length) return null;
    rows.sort((a, b) => (a.next?.time ?? Infinity) - (b.next?.time ?? Infinity) || a.link.code.localeCompare(b.link.code, 'tr'));
    const when = (b) => (b.time - now0 > 3600 ? hhmm(b.time) : formatEta(b.time - now0));
    // The soonest few; the other lines as their badges.
    const SHOWN = 8;
    const shownCodes = new Set(rows.slice(0, SHOWN).map((r) => r.link.code));
    const more = [...new Set(rows.slice(SHOWN).map((r) => r.link.code))].filter((c) => !shownCodes.has(c)).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
    return h(
      'section',
      {},
      h('h3', {}, t('İETT buses')),
      h(
        'ul',
        { className: 'arrivals' },
        rows.slice(0, SHOWN).map(({ link, next, after }) =>
          h(
            'li',
            { className: 'arr' },
            h('span', { className: 'arr-line' }, busBadge(link.code)),
            h(
              'div',
              { className: 'arr-main' },
              h('div', { className: 'arr-dir' }, `→ ${stations.get(link.stops.at(-1)[0]).name}`),
              after ? h('div', { className: 'arr-meta' }, h('span', { className: 'chip' }, when(after))) : null,
            ),
            h('div', { className: `arr-when${next && next.time - now0 < 90 ? ' soon' : ''}` }, h('span', { className: 'arr-eta' }, next ? when(next) : '—')),
          ),
        ),
      ),
      more.length ? h('p', { className: 'p-meta bus-more' }, t('Also:'), ' ', h('span', { className: 'bus-badges' }, more.map((c) => busBadge(c)))) : null,
      h('p', { className: 'p-note muted' }, t('Buses that pass within 300 m of the station on their way to another one (İETT’s schedule, in traffic).')),
    );
  }

  // ---------------- Following a passenger ----------------
  // One of the simulated people (sim/passengers.js track): where they are now, and their
  // journey so far as it happened (waits, rides, changes, walks), with what is still to come.

  function showRider() {
    const p = ctx.rider.get();
    liveEl = h('div', { className: 'p-live' });
    const sub = p ? `${stations.get(p.origin)?.name ?? ''} → ${stations.get(p.dest)?.name ?? ''}` : '';
    setRoot(
      header({ title: t('A passenger'), sub, back: true }),
      h('div', { className: 'p-actions' },
        h('button', { type: 'button', className: 'btn rider-follow', onclick: () => { ctx.rider.setFollowing(!ctx.rider.following()); refresh(); } }, t('Keep in view')),
        h('button', { type: 'button', className: 'btn', onclick: () => ctx.rider.start() }, t('Another passenger')),
      ),
      liveEl,
    );
    patch(liveEl, renderRiderLive());
  }

  const stationName = (id) => stations.get(id)?.name ?? '';
  // Where the passenger is now and what they are doing, in a sentence (with badges).
  function riderNow(p, last, now0) {
    const so = (t0) => mins(now0 - t0);
    switch (last.kind) {
      case 'wait':
        return [
          h('div', { className: 'rider-state' }, ...tp('Waiting at {station}', { station: stationLink(stations.get(last.at)) })),
          h('div', { className: 'muted' }, badge(last.line), ' ', t('for {n} min so far', { n: so(last.t) })),
        ];
      case 'board': {
        const v = ctx.rider.vehicle(last.trip);
        const fill = v ? Math.round(ctx.rider.fill(v) * 100) : null;
        return [
          h('div', { className: 'rider-state' }, badge(last.line), ' ', last.toward ? t('toward {to}', { to: stationName(last.toward) }) : t('Loop')),
          h('div', { className: 'muted' },
            t('Gets off at {station}', { station: stationName(last.to) }),
            v?.next ? ` · ${t('next: {name} in {n} min', { name: v.next.name, n: mins(Math.max(0, v.nextIn)) })}` : '',
            fill !== null ? ` · ${t('{p}% full', { p: fill })}` : '',
          ),
        ];
      }
      case 'walk':
        return [h('div', { className: 'rider-state' }, t('Walking to {station}', { station: stationName(last.to) })), h('div', { className: 'muted' }, t('{n} min to go', { n: mins(Math.max(0, last.until - now0)) }))];
      case 'bus':
        return [h('div', { className: 'rider-state' }, busBadge(last.code), ' ', t('İETT bus to near {station}', { station: stationName(last.to) })), h('div', { className: 'muted' }, t('{n} min to go', { n: mins(Math.max(0, last.until - now0)) }))];
      case 'arrived':
        return [h('div', { className: 'rider-state done' }, t('Arrived at {station}', { station: stationName(p.dest) })), h('div', { className: 'muted' }, t('{n} min door to door (station to station)', { n: mins(last.t - p.born) }))];
      case 'gaveUp':
        return [h('div', { className: 'rider-state gave-up' }, t('Gave up at {station}', { station: stationName(last.at) })), h('div', { className: 'muted' }, t('No train or boat came in time: they went another way (a taxi, a walk) and leave the simulation.'))];
      default:
        return [h('div', { className: 'rider-state' }, t('At {station}', { station: stationName(last.at) }))];
    }
  }

  // One line of the journey so far.
  function riderStep(e, prev) {
    const at = (txt, ...rest) => h('li', { className: `rider-step rs-${e.kind}` }, h('span', { className: 'num' }, hhmm(e.t)), h('span', {}, txt, ...rest));
    switch (e.kind) {
      case 'start':
        return at(t('Sets off from {station}', { station: stationName(e.at) }), e.joined ? h('span', { className: 'muted' }, ` · ${t('followed from {time}', { time: hhmm(e.joined) })}`) : null);
      case 'wait':
        return prev?.kind === 'start' && prev.at === e.at ? null : at(t('Waits at {station}', { station: stationName(e.at) }), ' ', badge(e.line));
      case 'board': {
        const waited = prev?.kind === 'wait' ? mins(e.t - prev.t) : null;
        return at(badge(e.line), ' ', e.toward ? t('toward {to}', { to: stationName(e.toward) }) : t('Loop'), waited !== null ? h('span', { className: 'muted' }, ` · ${t('after {n} min waiting', { n: waited })}`) : null);
      }
      case 'alight':
        return at(t('Gets off at {station}', { station: stationName(e.at) }), prev?.kind === 'board' ? h('span', { className: 'muted' }, ` · ${t('{n} min on board', { n: mins(e.t - prev.t) })}`) : null);
      case 'walk':
        return at(t('Walks to {station}', { station: stationName(e.to) }), h('span', { className: 'muted' }, ` · ${t('about {n} min', { n: mins(e.until - e.t) })}`));
      case 'bus':
        return at(busBadge(e.code), ' ', t('İETT bus to near {station}', { station: stationName(e.to) }));
      case 'busFull':
        return at(t('Bus {code} full: another way', { code: e.code }));
      case 'rerouted':
        return at(t('Boats canceled at {station}: another way', { station: stationName(e.at) }));
      case 'arrived':
        return at(h('strong', {}, t('Arrives at {station}', { station: stationName(e.at) })));
      case 'gaveUp':
        return at(t('Gives up at {station}', { station: stationName(e.at) }));
      default:
        return null;
    }
  }

  function renderRiderLive() {
    const p = ctx.rider.get();
    if (!p) return [h('p', { className: 'muted' }, t('Nobody followed now (time was moved). Pick another passenger.'))];
    const now0 = ctx.now();
    const last = p.log.at(-1);
    const done = last.kind === 'arrived' || last.kind === 'gaveUp';
    const steps = p.log.map((e, i) => riderStep(e, p.log[i - 1])).filter(Boolean);
    // Still to come: the legs of their route after the current one.
    const ahead = done ? [] : p.route.slice(p.leg + 1);
    const rides = p.log.filter((e) => e.kind === 'board').length;
    const waited = p.log.reduce((sum, e, i) => (e.kind === 'board' && p.log[i - 1]?.kind === 'wait' ? sum + (e.t - p.log[i - 1].t) : sum), 0);
    for (const b of document.querySelectorAll('.rider-follow')) {
      b.classList.toggle('on', ctx.rider.following());
      b.ariaPressed = String(ctx.rider.following());
    }
    return [
      h('section', { className: 'rider-now' }, riderNow(p, last, now0)),
      h('div', { className: 'stats-grid rider-stats' },
        h('div', { className: 'stat' }, h('div', { className: 'stat-value' }, t('{n} min', { n: mins((done ? last.t : now0) - p.born) })), h('div', { className: 'stat-label' }, done ? t('Journey') : t('On the way'))),
        h('div', { className: 'stat' }, h('div', { className: 'stat-value' }, t('{n} min', { n: mins(waited) })), h('div', { className: 'stat-label' }, t('Time waiting'))),
        h('div', { className: 'stat' }, h('div', { className: 'stat-value' }, String(Math.max(0, rides - 1))), h('div', { className: 'stat-label' }, t('Changes'))),
      ),
      h('section', {}, h('h3', {}, t('So far')), h('ol', { className: 'rider-steps' }, steps)),
      ahead.length
        ? h('section', {}, h('h3', {}, t('Still to come')), h('ol', { className: 'rider-steps ahead' },
            ahead.map((l) => h('li', { className: 'rider-step' }, h('span', {}), l.walk
              ? h('span', {}, l.bus ? [busBadge(l.bus), ' ', t('İETT bus to near {station}', { station: stationName(l.to) })] : t('Walk to {name}', { name: stationName(l.to) }))
              : h('span', {}, badge(l.line), ' ', t('to {station}', { station: stationName(l.to) }))))))
        : null,
      h('p', { className: 'p-note muted' }, t('One of the simulated people: where they go comes from real boardings by hour (İBB), their way from the fastest journey at the time, crowding and breakdowns included.')),
    ];
  }

  // ---------------- Route planner ----------------

  // from, to: a station id, or a point off the network ({ lat, lng, label, … }, points.js:
  // picked on the map or where you are; label: 'Point on the map' or 'My location').
  // base: the same journey on today's network in a what-if scenario ({ duration } or null);
  // undefined outside a scenario.
  // when: leaving now, leaving at a time, or arriving by one (at: seconds into the day; the next
  // such moment from the clock: tomorrow's once today's has gone).
  // bike: to and from a point by bicycle too (remembered); flight: a flight from or to an airport
  // at the other end ({ at: seconds into the day, intl }), which sets `when`.
  // stepFree: step-free journeys only (remembered; sim/planner.js); withSteps: then the fastest
  // journey with steps allowed ({ duration } or null), to compare.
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
    // Step-free: round the stations with a lift out of order now (data/facilities.js liftsToAvoid);
    // avoidAt: the equipment list it was planned with, around: the journey without it (to compare),
    // noWayRound: there is none, so the journey shown doesn't avoid them.
    // Park and ride (sim/parkRide.js): by car to a car park near a station, then by train;
    // byTrain: the journey by train all the way (to compare), noPark: no car park fits, so the
    // journey shown is that one.
    park: false,
    byTrain: null,
    noPark: false,
    parkWay: null, // (not asked for: what it would be, for "Other ways")
    avoidLifts: false,
    avoidAt: null,
    around: null,
    noWayRound: false,
    // Stations to stop at on the way (picking up a friend): station ids, null while unchosen.
    vias: [],
    // The way by car on the map (until the ends change), and its path ([[lat, lng]], or null).
    carWay: false,
    carPath: null,
    // Hours parked at the destination, for the car's parking fee (remembered).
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
  const PICKUP = 60; // s at each stop on the way
  const viaIds = () => route.vias.filter(Boolean);
  // One journey through the stops on the way: each part planned from when the one before
  // arrives (+ PICKUP), the legs joined; vias: [{ id, at (arrival there), index (its first
  // leg after) }]. null if a part can't be made.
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
      points: { [START]: first.points?.[START] ?? null, [END]: last.points?.[END] ?? null },
      stepFree: first.stepFree,
    };
  }
  function endName(end) {
    if (!end) return '';
    if (!isPoint(end)) return stations.get(end).name;
    const mine = ctx.saved?.kindOf(end);
    return mine === 'home' ? t('Home') : mine === 'work' ? t('Work') : t(end.label ?? 'Point on the map');
  }

  function stationField(label, key) {
    const input = h('input', { type: 'search', className: 'route-input', placeholder: t('A station or a place'), autocomplete: 'off', spellcheck: false, ariaLabel: label });
    const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
    createSearch({ input, results }, [...stations.values()], badge, (st) => setEndpoint(key, st.id), { keepValue: true, shortcut: false, saved: ctx.saved, onPlace: (p) => setEndpoint(key, ctx.place(p)) });
    input.value = endName(route[key]);
    const box = h('label', { className: `route-field route-${key}` }, h('span', { className: 'route-dot', ariaHidden: 'true' }), h('span', { className: 'route-label' }, label), h('div', { className: 'search' }, input, results));
    return { box, input };
  }

  // The end a click on the map fills: one still to choose, else the one whose box had the
  // cursor, else the destination.
  const routeEndFor = (focused) => (!route.from ? 'from' : !route.to ? 'to' : focused ?? 'to');

  function setEndpoint(key, end) {
    route[key] = end;
    if (route.inputs) route.inputs[key].value = endName(end);
    replan();
  }

  // Phones: both ends given, the journey comes up to the top of the sheet; it was below what shows
  // of it, under the fields. (Once the sheet has settled: it goes down after typing, sheet.js.)
  const onSheet = window.matchMedia('(max-width: 700px)');
  function showResult() {
    if (!onSheet.matches) return;
    setTimeout(() => {
      if (view.kind === 'route' && !root.contains(document.activeElement)) root.querySelector('.route-summary')?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }, 550);
  }

  // route.fast: the fastest journey; route.cheap: one that costs less (fares.js) and takes at
  // most CHEAP_SLOWER longer, or null; route.plan: the one shown (route.useCheap).
  const CHEAP_SLOWER = 45 * 60;
  // The moment route.when names (simulation time), or now.
  function whenTime() {
    const now0 = ctx.now();
    const { mode, at } = route.when;
    if (mode === 'now' || at === null) return now0;
    const t0 = Math.floor(now0 / DAY) * DAY + at;
    return t0 < now0 - 60 ? t0 + DAY : t0;
  }
  // Arriving by `by`: the journey that sets off latest and still gets there in time (the
  // planner only runs forwards: a search on the start time, to the minute, within
  // ARRIVE_LOOKBACK). null when nothing gets there in time.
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
  // ---- Crowding (main.js crowdOf: how full each stretch has been over the last half hour) ----
  // Known only for a journey setting off within the hour: later on, who knows.
  const CROWD_LEVELS = [[0.35, 'seats', 'Seats free'], [0.7, 'standing', 'Standing room'], [0.95, 'crowded', 'Crowded'], [Infinity, 'packed', 'Packed']];
  const crowdKnown = (plan) => Boolean(ctx.crowdOf) && Math.abs(plan.depart - ctx.now()) <= 3600;
  // Each stretch of a ride: [{ seconds, ratio }] (ratio null: not known).
  function rideStretches(leg) {
    const out = [];
    for (let k = 0; k + 1 < leg.stops.length; k++) {
      const svc = leg.svc; // (a loop's merged ride: the stretches of its second trip)
      const i = svc.stopIndex.get(leg.stops[k]);
      const stops = svc.profile.stops;
      if (i === undefined || stops[i + 1]?.station.id !== leg.stops[k + 1]) continue;
      out.push({ seconds: Math.max(0, stops[i + 1].arrive - stops[i].depart), ratio: ctx.crowdOf(svc, i) });
    }
    return out;
  }
  // How full a ride is, on average over its time: a level ([limit, id, label]) or null.
  function rideCrowd(leg) {
    const known = rideStretches(leg).filter((s) => s.ratio !== null);
    const secs = known.reduce((a, s) => a + s.seconds, 0);
    if (!secs) return null;
    const mean = known.reduce((a, s) => a + s.seconds * s.ratio, 0) / secs;
    return CROWD_LEVELS.find(([limit]) => mean < limit);
  }
  // Seconds of a journey spent in a crowded vehicle (seven tenths full or more).
  const crowdedSeconds = (plan) =>
    plan.legs.filter((l) => l.kind === 'ride').flatMap(rideStretches).reduce((a, s) => a + (s.ratio !== null && s.ratio >= 0.7 ? s.seconds : 0), 0);
  // A less crowded way (planner: crowded stretches count as longer), if it spares at least
  // two minutes in a crowd and takes at most CALM_SLOWER longer.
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
  function setCalm(on) {
    route.useCalm = on && Boolean(route.calm);
    if (route.useCalm) route.useCheap = false;
    replan();
  }
  function calmBox(plan) {
    if (!route.calm) return null;
    const other = route.useCalm ? route.fast : route.calm;
    const dt = mins(Math.abs(other.duration - plan.duration));
    const label = route.useCalm
      ? t('Fastest: {n} min quicker, {m} min in a crowd', { n: dt, m: mins(other.crowded) })
      : t('Less crowded: {n} min longer, {m} min in a crowd instead of {k}', { n: dt, m: other.crowded >= 60 ? mins(other.crowded) : 0, k: mins(plan.crowded) });
    return h('button', { type: 'button', className: `btn fare-swap${route.useCalm ? '' : ' cheaper'} calm-swap`, onclick: () => setCalm(!route.useCalm) }, label);
  }

  // What it costs on its day (a week without dates: at today's fares).
  const fareDay = (plan) => ctx.dateOf?.(plan.depart) ?? undefined;
  const fareOn = (plan) => fareOf(plan, fareCard, fareDay(plan));

  function replan() {
    // A live journey on: the same ends keep its way (a fare card changed: its fare only);
    // other ends end it.
    if (ctx.isGuiding?.()) {
      if (guideKey === routeKey()) {
        if (route.plan) route.plan.fare = route.plan.legs.some((l) => !onOwn(l)) ? fareOn(route.plan) : null;
        if (liveEl && view.kind === 'route') patch(liveEl, renderRouteLive());
        return;
      }
      ctx.stopGuide();
    }
    const key = `${endKey(route.from)}>${endKey(route.to)}`;
    const newEnds = key !== route.key;
    if (newEnds) route.useCheap = route.useCalm = route.carWay = false;
    route.key = key;
    const at = whenTime();
    const arriving = route.when.mode === 'arrive';
    const planFrom = (fn) => (arriving ? planArriveBy(fn, at) : fn(at));
    const opts = { bike: route.bike, stepFree: route.stepFree };
    const vias = viaIds();
    const parked = route.park && parkable();
    const byTrain = (more) => planFrom((t0) => ctx.plan(route.from, route.to, t0, { ...opts, ...more }));
    const fastest = (more) => (!route.from || !route.to ? null
      : parked ? planFrom((t0) => ctx.parkRide(route.from, route.to, t0, { ...opts, ...more }))
      : vias.length ? planFrom((t0) => chainPlan([route.from, ...vias, route.to], t0, { ...opts, ...more }))
      : route.from !== route.to ? byTrain(more) : null);
    route.around = null;
    route.noWayRound = false;
    route.avoidAt = equipment()?.at ?? null;
    const avoid = avoiding();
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
    if (!parked && route.fast && parkable()) {
      const p = ctx.parkRide(route.from, route.to, arriving ? route.fast.depart : at, { stepFree: opts.stepFree, avoid: opts.avoid });
      if (p && p.duration - route.fast.duration <= PARK_SLOWER) route.parkWay = p;
    }
    // With stops on the way, or a car to the first station: only the fastest, and no comparing
    // with other ways or networks.
    const only = vias.length > 0 || Boolean(carLeg(route.fast));
    route.cheap = null;
    if (only && route.fast) route.fast.fare = route.fast.legs.some((l) => !onOwn(l)) ? fareOn(route.fast) : null;
    if (only) route.useCheap = route.useCalm = false;
    else if (route.fast && ctx.cheaperPlans && route.fast.legs.some((l) => !onOwn(l))) {
      route.fast.fare = fareOn(route.fast);
      // (the cheaper ways set off when the fastest one does)
      for (const p of ctx.cheaperPlans(route.from, route.to, arriving ? route.fast.depart : at, opts)) {
        p.fare = fareOn(p);
        if (arriving && p.arrive > at) continue; // too late
        if (p.fare.total > route.fast.fare.total - 0.5 || p.duration - route.fast.duration > CHEAP_SLOWER) continue;
        if (!route.cheap || p.fare.total < route.cheap.fare.total || (p.fare.total === route.cheap.fare.total && p.duration < route.cheap.duration)) route.cheap = p;
      }
    } else if (route.fast) route.fast.fare = null;
    if (!route.cheap) route.useCheap = false;
    route.calm = route.useCheap || only ? null : calmerPlan(route.fast, planFrom, opts);
    if (!route.calm) route.useCalm = false;
    route.plan = route.useCalm ? route.calm : route.useCheap ? route.cheap : route.fast;
    if (route.plan === route.calm && route.calm) route.calm.fare = route.calm.legs.some((l) => !onOwn(l)) ? fareOn(route.calm) : null;
    route.base = route.plan && ctx.whatIf && !only ? ctx.whatIf.plan(route.from, route.to, route.plan.depart, opts) : undefined;
    // (step-free: the fastest way with steps, setting off when this one does)
    route.withSteps = route.stepFree && route.fast && !only ? ctx.plan(route.from, route.to, arriving ? route.fast.depart : at, { bike: route.bike }) : null;
    if (liveEl && view.kind === 'route') patch(liveEl, renderRouteLive());
    if (newEnds && route.plan) showResult();
    handlers.onRouteChange?.(route.from, route.to, route.plan);
    showCarWay();
  }
  const endKey = (end) => (isPoint(end) ? `${end.lat},${end.lng}` : (end ?? ''));
  // The İstanbulkart the fares are for: 'full' or 'student' (sim/fares.js), remembered.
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
    replan(); // the cheaper way may be another one for this card
  }
  // ---- Every day: what this journey costs in a month, paying each time or with a pass ----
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
    // (back: the same way the other way round, which can cost something else: fares.js; a line free
    // for its first days at its usual fare)
    const there = fareOf(plan, fareCard, null);
    const back = month.both ? fareBack(plan, fareCard, null) : null;
    const m = monthCost(there, back, month.days, fareCard);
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
        patch(liveEl, renderRouteLive());
      },
    });
    const both = h('input', { type: 'checkbox', checked: month.both, onchange: (e) => { month.both = e.target.checked; saveMonth(); patch(liveEl, renderRouteLive()); } });
    const passWins = m.pass < m.payEach;
    const diff = Math.abs(m.payEach - m.pass);
    // From how many trips a month the pass pays.
    const breakEven = m.payEach > 0 ? Math.ceil(m.price / (m.payEach / m.trips)) : null;
    const paid = [...there.legs, ...(back?.legs ?? [])];
    const notCovered = [...new Set(paid.filter((x) => x.limits == null).map((x) => lineLabel(x.code)))];
    // (boardings that take more than one of the pass's: by the distance, airport buses)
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
        t('Prices: İBB tariff of 20 July 2026.'),
      ].filter(Boolean).join(' ')),
    );
  }

  function setCheap(on) {
    route.useCheap = on && Boolean(route.cheap);
    if (route.useCheap) route.useCalm = false;
    replan();
  }

  const tl = (x) => (x === 0 ? t('free of charge') : formatTL(x));
  // "31 December"
  const dayAndMonth = (date) => new Date(`${date}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'long' });
  // What one boarding costs, beside the leg it pays for.
  function fareChip(paid) {
    if (!paid) return null;
    if (paid.kind === 'free') return h('span', { className: 'fare-chip' }, t('free of charge'), paid.until ? h('small', {}, ` · ${t('last day {date}', { date: dayAndMonth(paid.until) })}`) : null);
    const what = paid.kind === 'transfer' ? t('transfer {n}', { n: paid.n }) : paid.kind === 'distance' ? tn(paid.n, '{n} stop', '{n} stops') : paid.kind === 'airport' ? t('airport bus fare') : fareCard === 'student' ? t('student fare') : t('full fare');
    return h('span', { className: 'fare-chip', title: what }, `${tl(paid.fare)}`, h('small', {}, ` · ${what}`));
  }
  // The fare of the journey on show, and the other way when one is cheaper or faster.
  function fareBox(plan) {
    if (!plan.fare) return null;
    const other = route.useCheap ? route.fast : route.cheap;
    let swap = null;
    if (other?.fare) {
      const dt = mins(Math.abs(other.duration - plan.duration));
      const label = route.useCheap
        ? t('Fastest: {fare}, {n} min quicker', { fare: tl(other.fare.total), n: dt })
        : other.duration - plan.duration >= 60
          ? t('Cheaper: {fare}, {n} min longer', { fare: tl(other.fare.total), n: dt })
          : t('Cheaper: {fare}, as quick', { fare: tl(other.fare.total) });
      swap = h('button', { type: 'button', className: `btn fare-swap${route.useCheap ? '' : ' cheaper'}`, onclick: () => setCheap(!route.useCheap) }, label);
    }
    // Which card: full fare or student (remembered).
    const cards = h('div', { className: 'fare-cards', role: 'group', ariaLabel: t('İstanbulkart') },
      [['full', t('Full fare')], ['student', t('Student')]].map(([id, label]) =>
        h('button', { type: 'button', className: fareCard === id ? 'on' : '', ariaPressed: String(fareCard === id), onclick: () => setFareCard(id) }, label)));
    return h('div', { className: 'route-fare' },
      h('div', { className: 'fare-head' },
        h('div', {}, h('strong', {}, tl(plan.fare.total)), ' ', h('span', { className: 'muted' }, route.useCheap ? t('· the cheapest way found') : fareCard === 'student' ? t('· student İstanbulkart') : t('· full-fare İstanbulkart'))),
        cards),
      backNote(plan),
      holidayPanel.fareNote(plan.depart) ? h('p', { className: 'fare-back muted' }, holidayPanel.fareNote(plan.depart)) : null,
      swap,
    );
  }
  // The same way back costing something else: why (the lines that take no transfer discount
  // give one to the boarding after them: fares.js).
  function backNote(plan) {
    const back = fareBack(plan, fareCard, fareDay(plan));
    if (Math.abs(back.total - plan.fare.total) < 0.01) return null;
    const lines = [...new Set([...plan.fare.legs, ...back.legs].filter((x) => x.noDiscount).map((x) => lineLabel(x.code)))];
    return h('p', { className: 'fare-back muted' }, lines.length
      ? t('The same way back costs {fare}: {lines} gives no transfer discount when boarded, but does to the boarding after it.', { fare: tl(back.total), lines: lines.join(', ') })
      : t('The same way back costs {fare}.', { fare: tl(back.total) }));
  }
  // A distance-priced ride (the Marmaray, the Metrobüs, M11): the gate takes the most, the
  // refund reader on the way out gives back the rest.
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

  function renderRouteLive() {
    return [flightRow(), stepFreeRow(), accessRow(), ...renderRouteResult()];
  }
  function renderRouteResult() {
    if (!route.from || !route.to) {
      return [h('p', { className: 'muted route-hint' }, t('Pick a start and a destination — type a name, click a station, or click anywhere on the map (right-click or press and hold works too).'))];
    }
    if (route.from === route.to && !viaIds().length) return [h('p', { className: 'muted route-hint' }, t('Start and destination are the same station.'))];
    const plan = route.plan;
    if (!plan && route.when.mode === 'arrive' && route.when.at !== null) {
      const far0 = [route.from, route.to].some((end) => isPoint(end) && !walkLinks(stations, end).length);
      if (!far0) return [h('p', { className: 'muted route-hint' }, t('Nothing gets there by {time} (setting off up to 4 hours before).', { time: hm(route.when.at) }))];
    }
    if (!plan) {
      const far = [route.from, route.to].find((end) => isPoint(end) && !walkLinks(stations, end).length);
      if (far) return [h('p', { className: 'muted route-hint' }, t(far === route.from ? 'No station within walking distance of the start.' : 'No station within walking distance of the destination.'))];
      if (route.stepFree) return [h('p', { className: 'muted route-hint' }, t('No step-free route found.'))];
      return [h('p', { className: 'muted route-hint' }, t(isPoint(route.from) || isPoint(route.to) ? 'No route found.' : 'No route found between these stations.'))];
    }

    const steps = [];
    const paidAt = new Map((plan.fare?.legs ?? []).map((x) => [x.index, x]));
    const paidTo = new Map((plan.fare?.legs ?? []).map((x) => [x.last, x])); // (by the leg it ends with)
    const viaAt = new Map((plan.vias ?? []).map((v, k) => [v.index, { ...v, k }]));
    plan.legs.forEach((leg, index) => {
      const via = viaAt.get(index);
      if (via) {
        steps.push(h('li', { className: 'step via' },
          h('div', { className: 'step-title' }, h('span', { className: 'meet-tag small', style: { background: PEOPLE_COLORS[via.k + 1], color: '#fff' } }, PEOPLE[via.k + 1]), ' ', t('Pick up your friend at {name}', { name: stations.get(via.id).name })),
          h('div', { className: 'step-meta num' }, t('{time} · {n} min to meet', { time: hhmm(via.at), n: Math.round(PICKUP / 60) }))));
      }
      if (leg.kind === 'car') {
        steps.push(carStep(leg));
        return;
      }
      if (leg.kind === 'bike') {
        steps.push(
          h('li', { className: 'step bike' },
            h('div', { className: 'step-title' }, leg.to === END ? t('Cycle to your destination') : t('Cycle to {name}', { name: stations.get(leg.to).name })),
            h('div', { className: 'step-meta' }, leg.from === START || leg.to === END
              ? t('about {n} min, unlocking and locking the bike included', { n: mins(leg.end - leg.start) })
              : t('about {n} min', { n: mins(leg.end - leg.start) })),
          ),
        );
        return;
      }
      if (leg.kind === 'walk') {
        steps.push(
          h('li', { className: 'step walk' },
            h('div', { className: 'step-title' }, leg.to === END ? t('Walk to your destination') : t('Walk to {name}', { name: stations.get(leg.to).name })),
            h('div', { className: 'step-meta' }, t('about {n} min', { n: mins(leg.end - leg.start) })),
          ),
        );
        return;
      }
      if (leg.kind === 'bus') {
        steps.push(
          h('li', { className: 'step bus' },
            h('div', { className: 'step-title' }, busBadge(leg.code), h('span', {}, ` ${t('İETT bus')}`), fareChip(paidAt.get(index))),
            h('div', { className: 'step-row' },
              h('span', {}, ...tp('Get on near {station}', { station: stationLink(stations.get(leg.from)) })),
              h('span', { className: 'num' }, `~${hhmm(leg.board)}`),
            ),
            h('div', { className: 'step-meta' },
              t('{m} min on the bus · one about every {n} min', { m: mins(leg.ride), n: mins(leg.every) }) + (leg.wait >= 60 ? t(' · wait {n} min', { n: mins(leg.wait) }) : ''),
            ),
            h('div', { className: 'step-row' },
              h('span', {}, ...tp('Get off near {station}', { station: stationLink(stations.get(leg.to)) })),
              h('span', { className: 'num' }, `~${hhmm(leg.arrive)}`),
            ),
          ),
        );
        return;
      }
      const end = leg.svc.loop ? null : leg.svc.terminus;
      const crowd = crowdKnown(plan) ? rideCrowd(leg) : null;
      steps.push(
        h('li', { className: 'step ride', style: { color: leg.line.color } },
          h('div', { className: 'step-title' }, badge(leg.line.code), h('span', {}, leg.svc.loop ? t(' Loop') : t(' toward {to}', { to: end.name })), fareChip(paidAt.get(index))),
          h('div', { className: 'step-row' },
            h('span', {}, ...tp('Board at {station}', { station: stationLink(stations.get(leg.from)) })),
            h('span', { className: 'num' }, hhmm(leg.board)),
          ),
          h('div', { className: 'step-meta' },
            tn(leg.stops.length - 1, '{n} stop · {m} min', '{n} stops · {m} min', { m: mins(leg.arrive - leg.board) }) + (leg.wait >= 60 ? t(' · wait {n} min', { n: mins(leg.wait) }) : ''),
            crowd ? h('span', { className: `crowd-chip ${crowd[1]}`, title: t('How full it has been over the last half hour') }, t(crowd[2])) : null,
          ),
          leg.late >= 60 ? h('div', { className: 'step-late' }, t('⚠ {n} min late (breakdown on the line)', { n: mins(leg.late) })) : null,
          h('div', { className: 'step-row' },
            h('span', {}, ...tp('Get off at {station}', { station: stationLink(stations.get(leg.to)) })),
            h('span', { className: 'num' }, hhmm(leg.arrive)),
          ),
          refundNote(paidTo.get(index)),
        ),
      );
    });
    steps.push(h('li', { className: 'step arrive' }, h('div', { className: 'step-title' }, t('Arrive at {name}', { name: endName(route.to) })), h('div', { className: 'step-meta num' }, hhmm(plan.arrive))));
    const onFoot = plan.legs.every((l) => l.kind === 'walk');
    const onBike = !onFoot && plan.legs.every((l) => l.kind === 'walk' || l.kind === 'bike') && plan.legs.length === 1;

    return [
      h('div', { className: 'route-summary' },
        h('div', { className: 'route-total' }, t('{n} min', { n: mins(plan.duration) })),
        h('div', { className: 'muted' }, `${hhmm(plan.depart)} → ${hhmm(plan.arrive)} · ${carLeg(plan) ? `${t('{n} min by car', { n: mins(carLeg(plan).end - carLeg(plan).start) })} · ` : ''}${onFoot ? t('on foot') : onBike ? t('by bicycle') : plan.transfers === 0 ? t('no transfers') : tn(plan.transfers, '{n} transfer', '{n} transfers')}`),
        whenNote(plan),
        stepFreeNote(plan),
        compareNote(plan, route.base),
        fareBox(plan),
        parkNote(plan),
        calmBox(plan),
        carLeg(plan) ? parkCostBox(plan) : monthBox(plan),
        routeActions(plan),
      ),
      shutNotice(plan),
      seaRiskOf(plan),
      liveNotice(plan.legs.filter((l) => l.line).map((l) => l.line.code)),
      liftNotice(plan),
      h('ol', { className: 'steps' }, steps),
      stepFreeAbout(plan),
      otherWays(plan),
      plan.legs.some((l) => l.kind === 'bus')
        ? h('p', { className: 'p-note muted' }, t('İETT bus times are from İETT’s schedule (GTFS): the next bus, and its running time stretched by İBB’s traffic for the hour it sets off (April 2024, as for the car). A bus counts as {n} minutes slower when choosing, so it is shown only where it clearly saves time.', { n: Math.round(BUS.penalty / 60) }))
        : null,
    ];
  }

  // ---- Play it, go on it live, be reminded to leave ----
  // The live journey plans again from where you are (ui/guide.js) to the same end, through
  // the stops on the way still to make.
  function guideReplan(origin, t0, vias) {
    const opts = { bike: route.bike, calm: route.useCalm, stepFree: route.stepFree, avoid: route.noWayRound ? null : avoiding() };
    // (by car: another car park while still at the start, the trains only from the car park on)
    if (carLeg(route.plan)) {
      const lot = route.plan.points?.[PARK];
      if (lot && endKey(origin) === endKey(lot)) return fromPark(ctx.plan(origin, route.to, t0, { ...opts, bike: false }));
      if (endKey(origin) === endKey(route.from)) return ctx.parkRide(origin, route.to, t0, opts);
    }
    return vias.length ? chainPlan([origin, ...vias, route.to], t0, opts) : ctx.plan(origin, route.to, t0, opts);
  }
  const LEAVE_KEY = 'route:leave';
  const routeKey = () => `${endKey(route.from)}>${endKey(route.to)}|${viaIds().join(',')}|${route.bike}|${route.stepFree}|${route.stepFree && route.avoidLifts}|${route.park}`;
  let guideKey = null; // (the route the live journey was started on)
  function routeActions(plan) {
    const guiding = ctx.isGuiding?.();
    const buttons = h('div', { className: 'route-actions' },
      ctx.playJourney && !guiding ? h('button', { type: 'button', className: 'btn play-journey', onclick: () => playRoute(plan) }, t('▶ Play the journey')) : null,
      ctx.startGuide
        ? guiding
          ? h('button', { type: 'button', className: 'btn guide-start on', onclick: () => ctx.stopGuide() }, t('End the live journey'))
          : h('button', { type: 'button', className: 'btn guide-start', onclick: () => {
              guideKey = routeKey();
              ctx.startGuide(plan, guideReplan);
            } }, t('🧭 Start the journey'))
        : null);
    // Be reminded a few minutes before setting off (when that is still to come).
    let remind = null;
    if (ctx.remind && !guiding) {
      const leave = plan.leaveBy ?? plan.depart;
      const set = ctx.reminder(LEAVE_KEY);
      const redraw = () => patch(liveEl, renderRouteLive());
      if (set) {
        remind = h('div', { className: 'route-remind on' }, h('span', {}, `🔔 ${t('Reminder at {time}', { time: hhmm(set.at) })}`),
          h('button', { type: 'button', className: 'link-button', onclick: () => { ctx.unremind(LEAVE_KEY); redraw(); } }, t('Cancel')));
      } else {
        const lead = [5, 10, 15].filter((m) => leave - m * 60 > ctx.now() + 30);
        const first = plan.legs.find((l) => l.kind === 'ride' || l.kind === 'bus');
        const body = first
          ? t('{line} from {name} at {time}', { line: first.kind === 'bus' ? first.code : lineLabel(first.line.code), name: endName(first.from === START ? route.from : first.from), time: hhmm(first.board) })
          : t('To {name}', { name: endName(route.to) });
        if (lead.length) {
          remind = h('div', { className: 'route-remind' }, h('span', {}, `🔔 ${t('Remind me before leaving:')}`),
            h('div', { className: 'event-picker' }, lead.map((m) => h('button', {
              type: 'button', className: 'btn',
              onclick: () => {
                ctx.remind({ key: LEAVE_KEY, at: leave - m * 60, title: t('Leave in {n} min', { n: m }), body });
                redraw();
              },
            }, t('{n} min', { n: m })))));
        }
      }
    }
    // The clock is simulated: a live journey or reminder means real time only at the real time.
    return h('div', {}, buttons, remind, simNote());
  }

  // The journey on the map; with stops on the way, the friends there wait and ride on with you.
  function playRoute(plan) {
    if (!plan.vias?.length) return ctx.playJourney([{ plan, label: '' }]);
    const people = [{ plan, label: PEOPLE[0], color: PEOPLE_COLORS[0] }];
    plan.vias.forEach((v, k) => {
      const legs = plan.legs.slice(v.index);
      people.push({ label: PEOPLE[k + 1], color: PEOPLE_COLORS[k + 1], pickup: v.id, plan: { ...plan, legs, vias: [], depart: v.at + PICKUP, firstBoard: v.at + PICKUP, leaveBy: v.at + PICKUP, duration: plan.arrive - v.at } });
    });
    ctx.playJourney(people);
  }

  // ---- To and from a place: on foot, or by bicycle too ----
  // (Only a place off the network is left or reached by bike: a station is already a station.)
  function accessRow() {
    if ((!isPoint(route.from) && !isPoint(route.to)) || route.stepFree) return null;
    const pick = (bike) =>
      h('button', {
        type: 'button', className: `btn${route.bike === bike ? ' on' : ''}`, ariaPressed: String(route.bike === bike),
        onclick: () => {
          if (route.bike === bike) return;
          route.bike = bike;
          try {
            localStorage.setItem(ROUTE_BIKE_KEY, bike ? '1' : '0');
          } catch {}
          replan();
        },
      }, bike ? t('By bicycle') : t('On foot'));
    return h('div', { className: 'route-access' },
      h('span', { className: 'route-access-label' }, t('To and from stations')),
      h('div', { className: 'event-picker' }, pick(false), pick(true)),
    );
  }

  // ---- Step-free: no steps on the way, for a wheelchair, a pushchair or a heavy suitcase ----
  function stepFreeRow() {
    const pick = (on) =>
      h('button', {
        type: 'button', className: `btn${route.stepFree === on ? ' on' : ''}`, ariaPressed: String(route.stepFree === on),
        onclick: () => {
          if (route.stepFree === on) return;
          route.stepFree = on;
          try {
            localStorage.setItem(ROUTE_STEP_FREE_KEY, on ? '1' : '0');
          } catch {}
          replan();
        },
      }, on ? t('♿ Step-free') : t('Any way'));
    return h('div', { className: 'route-access' },
      h('span', { className: 'route-access-label' }, t('Steps')),
      h('div', { className: 'event-picker' }, pick(false), pick(true)),
    );
  }
  // How the step-free journey compares with the fastest one with steps.
  function stepFreeNote(plan) {
    if (!plan.stepFree || !route.withSteps) return null;
    const dt = Math.round((plan.duration - route.withSteps.duration) / 60);
    return h('div', { className: 'muted' }, dt >= 1 ? t('{n} min longer than with steps', { n: dt }) : t('As quick as with steps'));
  }
  // The lifts out of order now on a step-free journey's way, and going round their stations
  // (planner.js avoid), as long as the app knows of any.
  const avoiding = () => (route.stepFree && route.avoidLifts ? liftsToAvoid(facilities(), equipment(), lineLabel) : null);
  function setAvoidLifts(on) {
    route.avoidLifts = on;
    replan();
  }
  function liftNotice(plan) {
    if (!plan.stepFree) return null;
    const list = liftsOnTheWay(plan, facilities(), equipment(), lineLabel);
    const swap = (on, label) => h('button', { type: 'button', className: 'btn btn-small', onclick: () => setAvoidLifts(on) }, label);
    if (route.avoidLifts && !route.noWayRound) {
      if (!route.around || ctx.isGuiding?.()) return null;
      const dt = Math.round((plan.duration - route.around.duration) / 60);
      return h('div', { className: 'lift-round' },
        h('span', { className: 'muted' }, dt >= 1 ? t('Avoids stations with an elevator out of order: {n} min longer', { n: dt }) : t('Avoids stations with an elevator out of order')),
        ' ', swap(false, t('Don’t go round them')));
    }
    if (!list.length) return null;
    return h('section', { className: 'disruptions live-notice lift-notice' },
      h('h3', {}, t('An elevator is out of order on this way')),
      h('ul', { className: 'live-list' }, list.map((x) =>
        h('li', { className: 'live-item' }, liveBadge(x.lines[0]), h('div', {}, stationLink(stations.get(x.id)), h('span', { className: 'live-when' },
          x.lifts >= x.out ? tn(x.lifts, '{out} of its {n} elevator', '{out} of its {n} elevators', { out: x.out }) : EQUIPMENT.lift(x.out)))))),
      h('p', { className: 'p-note muted' }, t('Metro İstanbul doesn’t say which elevator it is: the way to your platform may still be open. Ask the station staff before you set off.')),
      ctx.isGuiding?.() ? null
        : route.noWayRound ? h('p', { className: 'p-note' }, t('There is no step-free way round these stations.'))
        : swap(true, t('Go round these stations')));
  }
  // What a step-free journey leaves out and can't know.
  const stepFreeAbout = (plan) =>
    plan.stepFree
      ? h('p', { className: 'p-note muted' }, t('Step-free: walks along streets and paths without steps or escalators (OpenStreetMap; steps with a wheelchair ramp mapped on them count as step-free), and only lines boarded without steps. Left out: T2 and T3 (heritage trams with steps), the private motorboats (boarded over the side) and the cable cars (not known). OpenStreetMap has elevators at or beside every metro and Marmaray station; İETT’s buses and Şehir Hatları’s ferries are counted. Elevators out of order are known only at Metro İstanbul’s stations; slopes, curbs and the gap to the train aren’t known.'))
      : null;

  // ---- Flights: to an airport by a departure time, from one after landing ----
  const AIRPORTS = ['istanbul-havalimani', 'sabiha-gokcen'];
  // Minutes to be at the airport before a flight leaves, and to be out of it after one lands.
  const FLIGHT_BEFORE = { domestic: 90, intl: 150 };
  const FLIGHT_AFTER = { domestic: 25, intl: 50 };
  const airportEnd = () => (AIRPORTS.includes(route.to) ? 'to' : AIRPORTS.includes(route.from) ? 'from' : null);
  function setFlight(at, intl) {
    route.flight = { at, intl };
    // No time yet: only the buttons and the note change (nothing to plan by).
    if (at === null) {
      if (liveEl && view.kind === 'route') patch(liveEl, renderRouteLive());
      return;
    }
    const kind = intl ? 'intl' : 'domestic';
    if (airportEnd() === 'to') route.when = { mode: 'arrive', at: (at - FLIGHT_BEFORE[kind] * 60 + DAY) % DAY };
    else route.when = { mode: 'leave', at: (at + FLIGHT_AFTER[kind] * 60) % DAY };
    whenShow?.();
    replan();
  }
  function flightRow() {
    const end = airportEnd();
    if (!end) return null;
    const leaving = end === 'to';
    const input = h('input', {
      type: 'time', className: 'route-time', step: 300, ariaLabel: leaving ? t('Flight departs') : t('Flight lands'),
      value: route.flight.at === null ? '' : hm(route.flight.at),
      onchange: () => {
        const [hh, mm] = input.value.split(':').map(Number);
        if (Number.isFinite(hh) && Number.isFinite(mm)) setFlight(hh * 3600 + mm * 60, route.flight.intl);
      },
    });
    const kind = (intl) =>
      h('button', { type: 'button', className: `btn${route.flight.intl === intl ? ' on' : ''}`, ariaPressed: String(route.flight.intl === intl), onclick: () => setFlight(route.flight.at, intl) },
        intl ? t('International') : t('Domestic'));
    const k = route.flight.intl ? 'intl' : 'domestic';
    const note = route.flight.at === null
      ? t(leaving ? 'Give the flight’s time: the journey is planned to be at the airport {n} min before it.' : 'Give the landing time: the journey starts {n} min after it (bags and passport control).', { n: leaving ? FLIGHT_BEFORE[k] : FLIGHT_AFTER[k] })
      : t(leaving ? 'At the airport {n} min before the flight, by {time}.' : 'Leaving the terminal {n} min after landing, at {time}.', { n: leaving ? FLIGHT_BEFORE[k] : FLIGHT_AFTER[k], time: hm(route.when.at ?? 0) });
    return h('div', { className: 'route-flight' },
      h('div', { className: 'route-flight-row' },
        h('span', { className: 'route-access-label' }, leaving ? t('✈ Flight departs') : t('✈ Flight lands')),
        input,
        h('div', { className: 'event-picker' }, kind(false), kind(true)),
      ),
      h('div', { className: 'route-when-note muted' }, note),
    );
  }

  // ---- The same journey by car, by bicycle and on foot (sim/car.js; rough) ----
  const endPos = (end) => (isPoint(end) ? end : stations.get(end));
  const dur = (s) => {
    const m = mins(s);
    return m < 60 ? t('{n} min', { n: m }) : t('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 });
  };
  const kg = (x) => `${x.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: x < 10 ? 1 : 0 })} kg`;
  const roughTL = (x) => `${Math.round(x).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')} TL`;
  // The car's way on the map while the route is shown and it is asked for.
  function showCarWay() {
    ctx.showCarWay?.(view.kind === 'route' && route.carWay && route.plan ? route.carPath : null);
  }
  function setCarWay(on) {
    route.carWay = on;
    if (liveEl && view.kind === 'route') patch(liveEl, renderRouteLive());
    showCarWay();
  }
  function setParkHours(n) {
    route.parkHours = n;
    try {
      localStorage.setItem(PARK_HOURS_KEY, String(n));
    } catch {
      // Not remembered.
    }
    if (liveEl && view.kind === 'route') patch(liveEl, renderRouteLive());
  }
  // Parking at the destination: the hours to pick, and the fee for them.
  function parkingRow(b) {
    const park = parkingAt(b, route.parkHours);
    if (!park) return null;
    if (park.airport) return h('div', { className: 'step-meta' }, t('Parking: the airport’s own parking lots, left out'));
    if (park.outside) return h('div', { className: 'step-meta' }, t('Parking: no İSPARK in {district}, left out', { district: park.outside }));
    const select = h('select', { className: 'lp-period way-hours', onchange: () => setParkHours(Number(select.value)) },
      PARK_HOURS.map((n) => h('option', { value: String(n), defaultSelected: n === route.parkHours }, tn(n, '{n} hour', '{n} hours'))));
    select.setAttribute('aria-label', t('Hours parked'));
    return h('div', { className: 'step-meta way-park' },
      ...tp('Parking: {fee} for {hours} at an İSPARK parking lot ({district}, zone {zone})', { hours: select, fee: tl(park.fee), district: park.district, zone: park.zone }));
  }
  // ---- Park and ride (sim/parkRide.js): by car to a car park near a station, then by train ----
  const PARK_SLOWER = 30 * 60; // (slower than the trains all the way by more than this: not worth naming)
  const carLeg = (plan) => plan?.legs.find((l) => l.kind === 'car') ?? null;
  const parkable = () => {
    const a = endPos(route.from);
    const b = endPos(route.to);
    return Boolean(ctx.parkRide && a && b) && !viaIds().length && metresBetween(a, b) >= MIN_WAY;
  };
  function setPark(on) {
    route.park = on;
    if (on) route.useCheap = route.useCalm = false;
    replan();
  }
  // How full a car park is right now (data/parks.js createParkSpaces; asked for when shown).
  function spacesNow(park) {
    if (!ctx.parkSpaces) return null;
    ctx.parkSpaces.ask();
    const now = ctx.parkSpaces.of(park.id);
    if (!now) return null;
    const time = liveTime(now.at);
    if (!now.open) return h('span', { className: 'park-now full' }, t('closed now'));
    return h('span', { className: `park-now${now.free === 0 ? ' full' : ''}` }, now.free === 0 ? t('full at {time}', { time }) : tn(now.free, '{n} space free at {time}', '{n} spaces free at {time}', { time }));
  }
  const parkFacts = (park) => [
    tn(park.spaces, '{n} space', '{n} spaces'),
    park.covered ? t('covered') : null,
    park.hours ? t('open {from} – {to}', { from: hm(park.hours.open), to: hm(park.hours.close) }) : t('open day and night'),
  ].filter(Boolean).join(' · ');
  function carStep(leg) {
    const { park } = leg;
    const spaces = spacesNow(park);
    return h('li', { className: 'step car' },
      h('div', { className: 'step-title' }, t('Drive to {name}', { name: park.name })),
      h('div', { className: 'step-meta' }, t('{km} km in traffic, about {n} min with parking', { km: (leg.metres / 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: leg.metres < 10000 ? 1 : 0 }), n: mins(leg.end - leg.start) })),
      h('div', { className: 'step-meta' }, `İSPARK · ${parkFacts(park)}`),
      spaces ? h('div', { className: 'step-meta' }, spaces) : null);
  }
  // Against the trains all the way, and back to them.
  function parkNote(plan) {
    if (!route.park || ctx.isGuiding?.()) return null;
    const off = h('button', { type: 'button', className: 'btn btn-small', onclick: () => setPark(false) }, t('By public transport all the way'));
    if (route.noPark) return h('div', { className: 'park-note' }, h('span', { className: 'muted' }, t('No parking lot on the way fits this journey.')), ' ', off);
    if (!carLeg(plan)) return null;
    const d = route.byTrain ? Math.round((route.byTrain.duration - plan.duration) / 60) : null;
    const text = d === null ? t('No way by public transport alone') : d >= 2 ? t('{n} min quicker than by public transport alone', { n: d }) : d <= -2 ? t('{n} min longer than by public transport alone', { n: -d }) : t('About as long as by public transport alone');
    return h('div', { className: 'park-note' }, h('span', { className: 'muted' }, text), ' ', route.byTrain ? off : null);
  }
  // What a day with it costs, there and back, beside the car all the way.
  function parkCostBox(plan) {
    const leg = carLeg(plan);
    const back = plan.fare ? fareBack(plan, fareCard, fareDay(plan)) : null;
    const fares = (plan.fare?.total ?? 0) + (back?.total ?? 0);
    const select = h('select', { className: 'lp-period way-hours', onchange: () => setParkHours(Number(select.value)) },
      PARK_HOURS.map((n) => h('option', { value: String(n), defaultSelected: n === route.parkHours }, tn(n, '{n} hour', '{n} hours'))));
    select.setAttribute('aria-label', t('Hours parked'));
    const fee = parkFee(leg.park, route.parkHours);
    const mine = 2 * (leg.fuel + leg.toll) + fee + fares;
    // The car all the way: its petrol and tolls twice, and parking there (if İSPARK has any).
    const a = endPos(route.from);
    const b = endPos(route.to);
    const car = ctx.carTrip?.(a, b, plan.depart);
    const there = car && !car.none ? parkingAt(b, route.parkHours) : null;
    const whole = car && !car.none ? 2 * (car.fuel + car.toll) + (there?.fee ?? 0) : null;
    const half = leg.park.pd && new Date().toISOString().slice(0, 10) <= PD_HALF_UNTIL;
    const row = (label, parts, total, best) => h('li', { className: best ? 'best' : '' }, h('span', {}, label, h('small', { className: 'muted' }, parts.filter(Boolean).join(' + '))), h('strong', { className: 'num' }, roughTL(total)));
    return h('div', { className: 'park-cost' },
      h('div', { className: 'park-cost-head' }, ...tp('There and back, parked for {hours}', { hours: select })),
      h('ul', { className: 'month-rows' },
        row(t('Park and ride'), [
          t('~{fuel} gas', { fuel: roughTL(2 * leg.fuel) }),
          leg.toll ? t('{toll} tolls', { toll: tl(2 * leg.toll) }) : null,
          t('{fee} parking', { fee: tl(fee) }),
          t('{fare} fares', { fare: tl(fares) }),
        ], mine, whole !== null && mine <= whole),
        whole !== null
          ? row(t('By car all the way'), [
              t('~{fuel} gas', { fuel: roughTL(2 * car.fuel) }),
              car.toll ? t('{toll} tolls', { toll: tl(2 * car.toll) }) : null,
              there?.fee ? t('{fee} parking', { fee: tl(there.fee) }) : t('parking there not known'),
            ], whole, whole < mine)
          : null),
      half ? h('p', { className: 'p-note muted' }, t('İSPARK’s park and ride parking lots were announced at half price until {date} for a car registered in the İstanbulkart app whose driver goes on by public transport. Which of them take part isn’t listed, so the full price is counted.', { date: dayAndMonth(PD_HALF_UNTIL) })) : null,
    );
  }
  // In the list of other ways, unless it is the journey on show.
  function parkRideRow(vs) {
    const p = route.parkWay;
    if (!p || route.park || ctx.isGuiding?.()) return null;
    const leg = carLeg(p);
    const codes = p.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus');
    return h('li', { className: 'way' },
      h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('Park and ride')), h('strong', { className: 'num' }, dur(p.duration)), vs(p.duration)),
      h('div', { className: 'step-meta way-lines' }, t('{n} min by car', { n: mins(leg.end - leg.start) }), ` → ${leg.park.name} → `, codes.map((l) => (l.kind === 'bus' ? busBadge(l.code, false) : badge(l.line.code)))),
      h('button', { type: 'button', className: 'btn btn-small btn-icon way-onmap', onclick: () => setPark(true) }, ico('parking'), t('Plan it that way')));
  }
  // Car parks near a station (its panel): the nearest two, with what they cost and how full they are.
  const PARK_NEAR = 450; // m in a straight line
  function parkingSection(station) {
    const list = (ctx.parks?.() ?? [])
      .map((park) => ({ park, m: metresBetween(station, park) }))
      .filter((x) => x.m <= PARK_NEAR)
      .sort((x, y) => x.m - y.m)
      .slice(0, 2);
    if (!list.length) return null;
    return h('section', { className: 'parking' },
      h('h3', {}, t('Parking nearby')),
      h('ul', { className: 'live-list' }, list.map(({ park, m }) =>
        h('li', { className: 'live-item' }, ico('parking', 'ico park-ico'), h('div', {},
          h('div', {}, park.name),
          h('span', { className: 'live-when' }, `${t('{n} m', { n: Math.max(10, Math.round(m / 10) * 10) })} · ${parkFacts(park)}`),
          h('span', { className: 'live-when' }, t('{hour} for an hour, {day} for a day', { hour: tl(park.fees[0]), day: tl(park.fees.at(-1)) })),
          spacesNow(park))))),
      h('p', { className: 'p-note muted' }, t('İSPARK’s parking lots, at its 2026 prices.')));
  }
  function otherWays(plan) {
    const a = endPos(route.from);
    const b = endPos(route.to);
    route.carPath = null;
    if (!a || !b) return null;
    const vs = (s) => {
      const d = Math.round((s - plan.duration) / 60);
      if (Math.abs(d) < 2) return h('span', { className: 'way-vs' }, t('about as long'));
      return h('span', { className: `way-vs ${d < 0 ? 'quicker' : 'slower'}` }, d < 0 ? t('{n} min quicker', { n: -d }) : t('{n} min longer', { n: d }));
    };
    const rows = [parkRideRow(vs)];
    const car = ctx.carTrip?.(a, b, plan.depart);
    if (car?.none === 'islands') rows.push(h('li', { className: 'way' }, h('span', { className: 'way-name' }, t('By car')), h('span', { className: 'muted' }, t('no cars on the Princes’ Islands'))));
    else if (car) {
      route.carPath = car.path;
      const costs = [t('~{fuel} gas', { fuel: roughTL(car.fuel) })];
      for (const x of car.tolls) costs.push(t('{fare} {name}', { fare: tl(x.fare), name: x.sgs ? t('free-flow toll points') : x.name }));
      rows.push(
        h('li', { className: 'way' },
          h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('By car')), h('strong', { className: 'num' }, dur(car.seconds)), vs(car.seconds)),
          h('div', { className: 'step-meta' },
            `${t('{km} km in traffic at {time}, {p} min to park', { km: (car.metres / 1000).toFixed(car.metres < 10000 ? 1 : 0), time: hhmm(plan.depart), p: PARK_MINUTES })} · ${kg(car.co2)} CO₂`),
          h('div', { className: 'step-meta' }, costs.join(' + ')),
          parkingRow(b),
          car.path
            ? h('button', { type: 'button', className: `btn btn-small way-onmap${route.carWay ? ' on' : ''}`, onclick: () => setCarWay(!route.carWay) }, route.carWay ? t('Hide from the map') : t('Show on the map'))
            : null,
        ),
      );
      const taxi = taxiTrip(car);
      if (taxi) {
        const wait = Math.round(taxi.wait / 60);
        rows.push(
          h('li', { className: 'way' },
            h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('By taxi')), h('strong', { className: 'num' }, dur(taxi.seconds)), vs(taxi.seconds)),
            h('div', { className: 'step-meta' }, taxi.toll > 0
              ? t('~{fare} on the meter + {toll} tolls · about {n} min for one to come', { fare: roughTL(taxi.fare), toll: tl(taxi.toll), n: wait })
              : t('~{fare} on the meter · about {n} min for one to come', { fare: roughTL(taxi.fare), n: wait })),
          ),
        );
      }
    }
    const bike = bikeTrip(a, b);
    if (bike && !(plan.legs.length === 1 && plan.legs[0].kind === 'bike')) {
      rows.push(h('li', { className: 'way' }, h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('By bicycle')), h('strong', { className: 'num' }, dur(bike.seconds)), vs(bike.seconds)), h('div', { className: 'step-meta' }, t('{km} km, no CO₂', { km: (bike.metres / 1000).toFixed(1) }))));
    }
    const walk = walkTrip(a, b, plan.stepFree);
    if (walk && !(plan.legs.length === 1 && plan.legs[0].kind === 'walk')) {
      rows.push(h('li', { className: 'way' }, h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, plan.stepFree ? t('On foot, without steps') : t('On foot')), h('strong', { className: 'num' }, dur(walk.seconds)), vs(walk.seconds)), h('div', { className: 'step-meta' }, t('{km} km', { km: (walk.metres / 1000).toFixed(1) }))));
    }
    if (!rows.some(Boolean)) return null;
    const riding = plan.legs.some((l) => l.kind === 'ride' || l.kind === 'bus');
    const co2 = riding ? transitCO2(plan, stations) : 0;
    return h('div', { className: 'route-ways' },
      h('div', { className: 'route-ways-title' }, t('Other ways')),
      h('ul', { className: 'ways' }, rows.filter(Boolean)),
      riding && car?.co2 ? h('div', { className: 'step-meta' }, t('This journey: ~{kg} CO₂ a person, {r} of the car’s.', { kg: kg(co2), r: pct(Math.max(1, (100 * co2) / car.co2)) })) : null,
      h('p', { className: 'p-note muted' }, [
        t('Rough estimates.'),
        car?.path
          ? t('The car and the taxi go along the main roads (OpenStreetMap) at İBB’s traffic speeds for that hour (April 2024), the quickest way with a lira of tolls counting as two seconds; {p} min to park.', { p: PARK_MINUTES })
          : t('The car and the taxi take the straight line × 1.35 (over a bridge or the Eurasia Tunnel across the Bosphorus) at İBB’s traffic speeds for that hour (April 2024); {p} min to park.', { p: PARK_MINUTES }),
        t('Gas at {price} per liter (December 2026); tolls by KGM’s 2026 tariffs (the Bosphorus bridges {bridge} each way, the Eurasia Tunnel {tunnel}); İSPARK’s 2026 prices for its parking lots.', { price: tl(FUEL_PRICE), bridge: tl(TOLLS.bridge), tunnel: tl(TOLLS.tunnel) }),
        t('Taxis by İBB’s tariff from 20 July 2026: {start} to start, {km} a km (or {hour} an hour in slow traffic), at least {min}; tolls on top.', { start: tl(TAXI.start), km: tl(TAXI.km), hour: tl(TAXI.hour), min: tl(TAXI.min) }),
        t('Bicycles at 14 km/h along the streets, never over a bridge; İsbike, İBB’s bike share, has not run since the end of 2023, so it is your own bike or a private company’s.'),
      ].join(' ')),
    );
  }

  // Leaving at a time / arriving by one: when to set off, and how early it gets there.
  function whenNote(plan) {
    const { mode } = route.when;
    if (mode === 'now') return null;
    const day = Math.floor(whenTime() / DAY) > Math.floor(ctx.now() / DAY) ? ` ${t('(tomorrow)')}` : '';
    if (mode === 'leave') return h('div', { className: 'route-when-note' }, t('Leaving at {time}', { time: hm(route.when.at) }) + day);
    const spare = Math.round((whenTime() - plan.arrive) / 60);
    const leave = plan.leaveBy ?? plan.depart;
    return h('div', { className: 'route-when-note' },
      h('strong', {}, t('Leave by {time}', { time: hhmm(leave) })),
      ' · ',
      spare >= 1 ? t('there {n} min before {time}', { n: spare, time: hm(route.when.at) }) : t('there just in time for {time}', { time: hm(route.when.at) }),
      day,
    );
  }

  // What-if: how this journey compares with today's network.
  function compareNote(plan, base) {
    if (base === undefined) return null;
    // Timeline: this is a past year, and `base` today's journey.
    if (ctx.whatIf.past) {
      if (!base) return null;
      const gain = plan.duration - base.duration;
      if (gain >= 60) return h('div', { className: 'route-compare better' }, t('Today: {m} min, {n} min faster', { n: mins(gain), m: mins(base.duration) }));
      // (Today can take a little longer: other timetables, or fewer changes preferred.)
      if (gain <= -60) return h('div', { className: 'route-compare' }, t('Today: {m} min', { m: mins(base.duration) }));
      return h('div', { className: 'route-compare' }, t('Same as today ({m} min)', { m: mins(base.duration) }));
    }
    if (!base) return h('div', { className: 'route-compare better' }, t('Not possible on today’s network'));
    const saved = base.duration - plan.duration;
    if (saved >= 60) return h('div', { className: 'route-compare better' }, t('{n} min faster than today ({m} min)', { n: mins(saved), m: mins(base.duration) }));
    return h('div', { className: 'route-compare' }, t('Same as on today’s network ({m} min)', { m: mins(base.duration) }));
  }

  // Leave now, leave at a time, or arrive by one.
  const hm = (sec) => `${String(Math.floor(sec / 3600) % 24).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`;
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
      if (route.when.at !== null) input.value = hm(route.when.at);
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
            // A time to start from: the next quarter hour, half an hour on (arriving: an hour).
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
    return h('div', { className: 'route-when' }, h('div', { className: 'event-picker' }, buttons), input);
  }
  let whenShow = null; // (the when row's refresh, when a flight time sets it)

  function showRoute(next) {
    if (next.from !== undefined) route.from = next.from;
    if (next.to !== undefined) route.to = next.to;
    if (next.vias !== undefined) route.vias = next.vias.slice(0, MAX_VIAS);
    if (next.stepFree) route.stepFree = true; // (a shared link's; not remembered)
    if (next.park) route.park = true;
    if (next.now) route.when = { mode: 'now', at: null };
    const from = stationField(t('From'), 'from');
    const to = stationField(t('To'), 'to');
    route.inputs = { from: from.input, to: to.input };
    // Stops on the way (to pick up a friend): stations, each with a × to take it off again.
    const viaBoxes = route.vias.map((id, i) => {
      const input = h('input', { type: 'search', className: 'route-input', placeholder: t('Choose a station'), autocomplete: 'off', spellcheck: false, ariaLabel: t('Stop {n}', { n: i + 1 }) });
      const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
      createSearch({ input, results }, [...stations.values()], badge, (st) => {
        route.vias[i] = st.id;
        input.value = st.name;
        replan();
      }, { keepValue: true, shortcut: false, saved: ctx.saved });
      input.value = id ? stations.get(id)?.name ?? '' : '';
      const remove = h('button', { type: 'button', className: 'meet-remove', title: t('Remove'), ariaLabel: t('Remove stop {n}', { n: i + 1 }), onclick: () => { route.vias.splice(i, 1); showRoute({}); } }, '×');
      return h('label', { className: 'route-field route-via' }, h('span', { className: 'meet-tag small', ariaHidden: 'true', style: { background: PEOPLE_COLORS[i + 1], color: '#fff' } }, PEOPLE[i + 1]), h('span', { className: 'route-label' }, t('Stop')), h('div', { className: 'search' }, input, results), remove);
    });
    const addVia = route.vias.length < MAX_VIAS
      ? h('button', { type: 'button', className: 'link-button route-add-via', onclick: () => {
          route.vias.push(null);
          showRoute({});
          setTimeout(() => document.querySelector('.route-via:last-of-type .route-input')?.focus(), 50);
        } }, t('+ Pick up a friend on the way'))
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
    // Where you are as the start (the browser asks first).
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
    // To an airport in one click (if it is open in this network).
    const airports = AIRPORTS.filter((id) => stations.has(id));
    const fly = airports.length
      ? h('div', { className: 'route-airports' },
          airports.map((id) =>
            h('button', { type: 'button', className: 'link-button', onclick: () => setEndpoint('to', id) },
              t('✈ To {name}', { name: stations.get(id).name }))))
      : null;
        swap.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4"/></svg>';
    liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({ title: t('Plan a route'), sub: t('Simulation time {time}', { time: hhmm(ctx.now()) }), back: true }),
      h('div', { className: 'route-form' }, h('div', { className: 'route-fields' }, from.box, ...viaBoxes, to.box), swap),
      h('div', { className: 'route-quick' }, addVia, here, fly), // (css: a row of chips on phones)
      whenRow(),
      liveEl,
    );
    replan();
    if (next.quiet) return; // (the start is being looked up: goTo)
    if (!route.from) setTimeout(() => from.input.focus(), 50);
    else if (!route.to) setTimeout(() => to.input.focus(), 50);
  }

  // ---------------- Travel times from a station ----------------

  // 'time': minutes from the start; 'saved': minutes saved against today's network (what-if).
  let reachMode = 'time';

  function renderSavedLive(station) {
    const saved = ctx.whatIf.reachSaved(station.id);
    const counts = SAVED_BANDS.map(() => 0);
    let fresh = 0;
    for (const [id, s] of saved) {
      if (id === station.id) continue;
      if (s === Infinity) fresh++;
      counts[savedBand(s)]++;
    }
    // Stations that exist today and get closer (new ones are only counted above).
    const gains = [...saved]
      .filter(([id, s]) => id !== station.id && s >= 120 && s !== Infinity)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
    const past = ctx.whatIf.past;
    return [
      h('p', { className: 'p-status' }, t('Leaving {time} (simulation time)', { time: hhmm(ctx.now()) })),
      h('p', { className: 'p-note muted' }, past ? t('How much faster every station is on today’s network than in {year}.', { year: past }) : t('How much faster every station is with {names} than on today’s network.', { names: ctx.whatIf.names })),
      h(
        'ul',
        { className: 'reach-legend' },
        SAVED_BANDS.map((b, i) => h('li', {}, h('span', { className: 'sw', style: { background: b.color } }), h('span', {}, t(b.label)), h('span', { className: 'n' }, tn(counts[i], '{n} station', '{n} stations')))),
      ),
      fresh && past ? h('p', { className: 'p-note muted' }, tn(fresh, '{n} station was out of reach within 2 hours in {year} (counted as 20+ min).', '{n} stations were out of reach within 2 hours in {year} (counted as 20+ min).', { year: past })) : null,
      fresh && !past ? h('p', { className: 'p-note muted' }, tn(fresh, '{n} station is new or out of reach within 2 hours today (counted as 20+ min).', '{n} stations are new or out of reach within 2 hours today (counted as 20+ min).')) : null,
      h(
        'section',
        {},
        h('h3', {}, past ? t('Biggest gains since {year}', { year: past }) : t('Biggest gains at stations open today')),
        gains.length
          ? h('ol', { className: 'rank' }, gains.map(([id, s]) => h('li', {}, h('span', {}, stations.get(id).name), h('span', { className: 'num' }, t('−{n} min', { n: mins(s) })))))
          : h('p', { className: 'muted' }, t('No station gets more than 2 minutes closer from here.')),
      ),
      accessSection(station),
    ];
  }

  // Workplaces and people within 30, 45 and 60 minutes of the station, leaving now (sim/access.js),
  // and in a what-if or a past year the same on today's network; a curve of the workplaces
  // minute by minute.
  const ACCESS_CUTS = [30, 45, 60];
  // "1.2 million", "850k", "640" (English); "1,2 milyon", "850 bin", "640" (Turkish).
  const people = (n) => {
    if (n >= 995_000) return t('{n} million', { n: (n / 1e6).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) });
    if (n >= 1000) return t('{n}k', { n: Math.round(n / 1000) });
    return formatCount(Math.round(n / 10) * 10);
  };
  // A share of the workplaces: whole per cents, below 1 % with a decimal.
  const share = (x) => t('{p}%', { p: (x * 100).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: x < 0.01 ? 1 : 0 }) });

  function accessSection(station) {
    const a = ctx.access?.(station.id);
    if (!a) return null;
    const { now, base } = a;
    const name = ctx.whatIf?.past ? String(ctx.whatIf.past) : ctx.whatIf?.names;
    const row = (label, curve, fmt, sub = false) =>
      h('tr', { className: sub ? 'sub' : '' }, h('th', { scope: 'row' }, label), ACCESS_CUTS.map((m) => h('td', {}, fmt(curve[m]))));
    return h(
      'section',
      { className: 'access' },
      h('h3', {}, t('Within reach')),
      h(
        'table',
        { className: 'access-table' },
        h('thead', {}, h('tr', {}, h('th', {}), ACCESS_CUTS.map((m) => h('th', { scope: 'col' }, t('{n} min', { n: m }))))),
        h(
          'tbody',
          {},
          row(t('Workplaces'), now.jobs, share),
          base ? row(t('today'), base.jobs, share, true) : null,
          row(t('People'), now.people, people),
          base ? row(t('today'), base.people, people, true) : null,
        ),
      ),
      accessChart(now.jobs, base?.jobs ?? null, name),
      h('p', { className: 'p-note muted' }, t('The share of the area’s workplaces, and the people living there, reached by the fastest journey leaving now and a walk of up to 15 minutes from a station. Workplaces are an estimate: each district’s share, spread by the volume of its non-residential buildings (satellite data, GHSL 2020) and by the places of work mapped in OpenStreetMap. People: GHSL’s population grid, scaled to TÜİK’s district figures.')),
    );
  }

  // Share of the workplaces reached against minutes (0–ACCESS_MINUTES); today's dashed.
  function accessChart(jobs, base, name) {
    const W = 288;
    const H = 104;
    const pad = { l: 4, r: 30, t: 10, b: 16 };
    const last = jobs.length - 1;
    const top = Math.max(0.1, Math.ceil(Math.max(jobs[last], base?.[last] ?? 0) * 10) / 10);
    const X = (m) => pad.l + (m / last) * (W - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - v / top) * (H - pad.t - pad.b);
    const path = (c) => Array.from(c, (v, m) => `${m ? 'L' : 'M'}${X(m).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const guides = ACCESS_CUTS.map((m) => `<line class="guide" x1="${X(m)}" x2="${X(m)}" y1="${pad.t}" y2="${H - pad.b}"/>`).join('');
    const ticks = [0, ...ACCESS_CUTS, last].map((m) => `<text class="tick" x="${X(m).toFixed(1)}" y="${H - 3}" text-anchor="${m === 0 ? 'start' : 'middle'}">${m}</text>`).join('');
    const yTicks = [top / 2, top].map((v) => `<text class="tick" x="${W - pad.r + 4}" y="${(Y(v) + 3.5).toFixed(1)}">${share(v)}</text>`).join('');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'chart-svg access-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Share of the workplaces within each number of minutes, up to {n}', { n: last }));
    svg.dataset.access = JSON.stringify({ W, pad, last, top, jobs: Array.from(jobs, (v) => +v.toFixed(4)), base: base && Array.from(base, (v) => +v.toFixed(4)) });
    svg.innerHTML = `
      ${guides}
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0)}" y2="${Y(0)}"/>
      ${base ? `<path class="series base" d="${path(base)}"/>` : ''}
      <path class="series" d="${path(jobs)}"/>
      ${ticks}${yTicks}
      <line class="hover-line" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/>
      <circle class="hover-dot" r="4" visibility="hidden"/>`;
    const legend = base
      ? h('div', { className: 'access-legend' }, h('span', {}, h('i', { className: 'sw' }), name), h('span', {}, h('i', { className: 'sw base' }), t('today')))
      : null;
    return h('div', { className: 'chart access-chart-wrap' }, h('div', { className: 'chart-title' }, t('Workplaces reached, by minutes from here')), svg, legend, h('div', { className: 'chart-tip', hidden: true }));
  }

  function renderReachLive(station) {
    if (reachMode === 'saved' && ctx.whatIf) return renderSavedLive(station);
    const now0 = ctx.now();
    const times = ctx.reach(station.id);
    const counts = REACH_BANDS.map(() => 0);
    for (const [id, s] of times) if (id !== station.id) counts[reachBand(s)]++;
    const unreached = stations.size - times.size;
    let prev = 0;
    return [
      h('p', { className: 'p-status' }, t('Leaving {time} (simulation time)', { time: hhmm(now0) })),
      h('p', { className: 'p-note muted' }, t('Fastest journey to every station, including waiting for trains and changing lines. Click another station to start from there; drag the time slider to compare times of day.')),
      h(
        'ul',
        { className: 'reach-legend' },
        REACH_BANDS.map((b, i) => {
          const label = t('{a}–{b} min', { a: prev, b: b.max });
          prev = b.max;
          return h('li', {}, h('span', { className: 'sw', style: { background: b.color } }), h('span', {}, label), h('span', { className: 'n' }, tn(counts[i], '{n} station', '{n} stations')));
        }),
        h('li', {}, h('span', { className: 'sw', style: { background: 'var(--border)' } }), h('span', {}, t('Over {n} min', { n: REACH_BANDS.at(-1).max })), h('span', { className: 'n' }, tn(unreached, '{n} station', '{n} stations'))),
      ),
      accessSection(station),
    ];
  }

  function showReach(station) {
    liveEl = h('div', { className: 'p-live' });
    let modes = null;
    if (ctx.whatIf) {
      const btn = (mode, label) =>
        h('button', {
          type: 'button',
          className: `seg-btn${reachMode === mode ? ' on' : ''}`,
          ariaPressed: String(reachMode === mode),
          onclick: () => {
            reachMode = mode;
            showReach(station);
            handlers.onReachMode?.(mode);
          },
        }, label);
      modes = h('div', { className: 'seg', role: 'group', ariaLabel: t('Color the map by') }, btn('time', t('Travel time')), btn('saved', ctx.whatIf.past ? t('Faster today') : t('Time saved')));
    }
    // Map shape: as it is, or bent so distance from here is travel time.
    let shapeSeg = null;
    if (ctx.timeMap) {
      const on = ctx.timeMap.on();
      const btn = (value, label) =>
        h('button', {
          type: 'button',
          className: `seg-btn${on === value ? ' on' : ''}`,
          ariaPressed: String(on === value),
          onclick: () => {
            ctx.timeMap.set(value);
            showReach(station);
          },
        }, label);
      shapeSeg = h('div', { className: 'seg', role: 'group', ariaLabel: t('Map shape') }, btn(false, t('Real map')), btn(true, t('Map by travel time')));
    }
    setRoot(header({ title: t('Travel times'), sub: t('From {name}', { name: station.name }), back: true }), shapeSeg, modes, liveEl);
    patch(liveEl, renderReachLive(station));
  }

  // ---------------- Meeting point ----------------

  const MAX_PEOPLE = 4;
  const PEOPLE = ['A', 'B', 'C', 'D'];
  // ids: where each person starts, a station id or a point on the map (sim/points.js; null:
  // not chosen); focus: the meeting point shown on the map.
  // kind: which meeting places to list, all | stations | places (squares, shopping centres…)
  // when: set off now, or meet at a time of day (at: seconds since midnight), everyone leaving
  //   so as to get there then. prefs: side (EUROPE / ASIA or null), kinds (place kinds, empty:
  //   all), fewChanges, shortWalk. cache: journeys worked out (arriving by, the way home).
  const meet = {
    ids: [null, null], focus: null, result: null, minute: null, inputs: [], kind: 'all',
    when: { mode: 'now', at: null },
    prefs: { side: null, kinds: new Set(), fewChanges: false, shortWalk: false },
    prefsOpen: false,
    cache: new Map(),
  };
  // The place kinds to choose from (a park and the seaside together).
  const KIND_CHOICES = [['mall', ['mall'], 'Shopping centers'], ['square', ['square'], 'Squares'], ['park', ['park', 'seaside'], 'Parks and seaside'], ['landmark', ['landmark'], 'Landmarks'], ['area', ['area'], 'Neighborhoods']];
  // The moment to meet (simulation time; the next one, if today's has gone), or null: now.
  function meetTime() {
    const { mode, at } = meet.when;
    if (mode !== 'at' || at === null) return null;
    const now0 = ctx.now();
    const t0 = Math.floor(now0 / DAY) * DAY + at;
    return t0 < now0 - 60 ? t0 + DAY : t0;
  }
  const meetPlanOpts = () => ({ fewChanges: meet.prefs.fewChanges });
  // What ctx.meet ranks by: journeys setting off now, or about an hour before the time to meet.
  function meetOpts() {
    const by = meetTime();
    const { side, kinds, fewChanges, shortWalk } = meet.prefs;
    const kindSet = kinds.size ? new Set(KIND_CHOICES.filter(([k]) => kinds.has(k)).flatMap(([, ks]) => ks)) : null;
    return { t: by === null ? ctx.now() : Math.max(ctx.now(), by - 3600), side, kinds: kindSet, fewChanges, shortWalk };
  }
  const cached = (key, fn) => {
    if (!meet.cache.has(key)) {
      if (meet.cache.size > 300) meet.cache.clear();
      meet.cache.set(key, fn());
    }
    return meet.cache.get(key);
  };
  // Everyone's way to meeting place c: [{ i, id, plan (null: already there), late }]. Meeting
  // at a time, each sets off as late as still gets there by then (late: can't, so as soon as
  // they can).
  function meetPlans(c) {
    const dest = meetDest(c);
    const by = meetTime();
    const now0 = ctx.now();
    const opts = meetPlanOpts();
    return meet.ids
      .map((id, i) => ({ id, i }))
      .filter(({ id }) => id)
      .map(({ id, i }) => {
        if (endKey(id) === endKey(dest)) return { i, id, plan: null, late: false };
        if (by === null) return { i, id, plan: cached(`now|${Math.floor(now0 / 60)}|${c.id}|${endKey(id)}|${opts.fewChanges}`, () => ctx.plan(id, dest, now0, opts)), late: false };
        const plan = cached(`by|${by}|${c.id}|${endKey(id)}|${opts.fewChanges}`, () => planArriveBy((t0) => ctx.plan(id, dest, t0, opts), by));
        return plan ? { i, id, plan, late: false } : { i, id, plan: ctx.plan(id, dest, now0, opts), late: true };
      });
  }
  // The last way home from the meeting place after `after`: { kind: 'last', last (latest time
  // to leave), plan } | { kind: 'night' | 'walk' } (all night: night trains, or on foot) |
  // { kind: 'none' }. A way home counts while it takes at most an hour longer than at `after`
  // (after the last train the planner waits for the morning's first). The latest such start is
  // found to the minute or two by halving, up to 04:30 (at least an hour on).
  function wayHome(dest, home, after) {
    const opts = meetPlanOpts();
    return cached(`home|${endKey(dest)}|${endKey(home)}|${Math.floor(after / 300)}|${opts.fewChanges}`, () => {
      const plan = (d) => ctx.plan(dest, home, d, opts);
      const base = plan(after);
      if (!base) return { kind: 'none' };
      const limit = base.duration + 3600;
      const ok = (d) => {
        const p = plan(d);
        return p && p.duration <= limit ? p : null;
      };
      let end = Math.floor(after / DAY) * DAY + 4.5 * 3600;
      while (end < after + 3600) end += DAY;
      const late = ok(end);
      if (late) return { kind: late.legs.every((l) => l.kind === 'walk' || l.kind === 'bike') ? 'walk' : 'night', plan: late };
      let lo = after;
      let hi = end;
      let best = base;
      while (hi - lo > 120) {
        const mid = Math.floor((lo + hi) / 120) * 60;
        const p = ok(mid);
        if (p) [lo, best] = [mid, p];
        else hi = mid;
      }
      return { kind: 'last', last: Math.max(lo, best.leaveBy ?? lo), plan: best };
    });
  }
  const MEET_KINDS = { all: 'Everywhere', stations: 'Stations', places: 'Places' };
  const SPOT_KINDS = { square: 'Square', landmark: 'Landmark', mall: 'Shopping center', park: 'Park', seaside: 'Seaside', area: 'Neighborhood' };
  const meetList = () => meet.result?.[meet.kind] ?? [];
  const meetName = (c) => (c.place ? c.place.label : stations.get(c.id).name);
  // Where to plan to: a station id, or a place's point.
  const meetDest = (c) => c.place ?? c.id;

  function meetField(i) {
    const input = h('input', { type: 'search', className: 'route-input', placeholder: t('Choose a station'), autocomplete: 'off', spellcheck: false, ariaLabel: t('Person {p}', { p: PEOPLE[i] }) });
    const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
    createSearch({ input, results }, [...stations.values()], badge, (st) => setPerson(i, st.id), { keepValue: true, shortcut: false, saved: ctx.saved, onPlace: (p) => setPerson(i, ctx.place(p)) });
    input.value = endName(meet.ids[i]);
    const remove =
      meet.ids.length > 2
        ? h('button', { type: 'button', className: 'meet-remove', title: t('Remove'), ariaLabel: t('Remove person {p}', { p: PEOPLE[i] }), onclick: () => removePerson(i) }, '×')
        : null;
    const box = h('label', { className: 'route-field meet-field' }, h('span', { className: 'meet-tag', ariaHidden: 'true', style: { background: PEOPLE_COLORS[i], color: '#fff' } }, PEOPLE[i]), h('div', { className: 'search' }, input, results), remove);
    meet.inputs[i] = input;
    return box;
  }

  function setPerson(i, id) {
    meet.ids[i] = id;
    if (meet.inputs[i]) meet.inputs[i].value = endName(id);
    meet.focus = null;
    recomputeMeet();
  }
  // A station or point in the next person still to choose (or one more, or the last).
  function fillMeet(id) {
    let i = meet.ids.findIndex((x) => !x);
    if (i < 0 && meet.ids.length < MAX_PEOPLE) {
      meet.ids.push(id);
      showMeet({});
      return;
    }
    if (i < 0) i = meet.ids.length - 1;
    setPerson(i, id);
  }
  function removePerson(i) {
    meet.ids.splice(i, 1);
    meet.focus = null;
    showMeet({});
  }

  // Rank meeting points again (people changed, or another simulated minute).
  function recomputeMeet() {
    const ids = meet.ids.filter(Boolean);
    meet.minute = Math.floor(ctx.now() / 60);
    meet.result = new Set(ids.map(endKey)).size >= 2 ? ctx.meet(ids, meetOpts()) : null;
    const best = meetList();
    if (!best.some((c) => c.id === meet.focus)) meet.focus = best[0]?.id ?? null;
    if (liveEl && view.kind === 'meet') patch(liveEl, renderMeetLive());
    meetRoutes();
  }
  // Everyone's way to the meeting place chosen, on the map.
  function meetRoutes() {
    const c = meetList().find((x) => x.id === meet.focus);
    handlers.onMeetChange?.(meet.ids.filter(Boolean), meet.focus, c ? meetPlans(c).map((p) => p.plan) : []);
  }

  function renderMeetLive() {
    const ids = meet.ids.filter(Boolean);
    if (ids.length < 2) return [h('p', { className: 'muted route-hint' }, t('Pick where each person starts: type a station, click a station or any place on the map, or use your location.'))];
    if (new Set(ids.map(endKey)).size < 2) return [h('p', { className: 'muted route-hint' }, t('Everyone is already at the same place.'))];
    const far = ids.findIndex((id) => isPoint(id) && !walkLinks(stations, id).length);
    if (far >= 0) return [h('p', { className: 'muted route-hint' }, t('Person {p} is too far from any station to walk to one.', { p: PEOPLE[meet.ids.indexOf(ids[far])] }))];
    // Stations, places (squares, shopping centres, parks…), or the best of both.
    const kinds = h('div', { className: 'seg meet-kinds', role: 'group', ariaLabel: t('Meeting place') },
      Object.entries(MEET_KINDS).map(([k, label]) =>
        h('button', { type: 'button', className: `seg-btn${meet.kind === k ? ' on' : ''}`, ariaPressed: String(meet.kind === k), dataset: { meetKind: k } }, t(label))));
    const cands = meetList();
    if (!cands.length) {
      const none = meet.kind === 'places' ? 'No place that everyone can reach within 2 hours right now.' : 'No station that everyone can reach within 2 hours right now.';
      return [kinds, h('p', { className: 'muted route-hint' }, t(none))];
    }
    const focus = cands.find((c) => c.id === meet.focus) ?? cands[0];
    const by = meetTime();
    const plans = meetPlans(focus);
    // When they all get there (meeting at a time: then, unless someone can't make it).
    const metAt = Math.max(by ?? 0, ...plans.map((p) => (p.plan ? p.plan.arrive : by ?? ctx.now())));
    const tag = (i) => h('span', { className: 'meet-tag small', style: { background: PEOPLE_COLORS[i], color: '#fff' } }, PEOPLE[i]);
    const going = h('ul', { className: 'meet-people' }, plans.map((p) => {
      let text;
      let cls = '';
      if (!p.plan) text = t('Already there');
      else if (p.late) [text, cls] = [t('Can’t be there by then: {time} at the earliest', { time: hhmm(p.plan.arrive) }), 'warn'];
      else if (by !== null) text = t('Leave at {time} · {n} min', { time: hhmm(p.plan.leaveBy ?? p.plan.depart), n: mins(p.plan.arrive - (p.plan.leaveBy ?? p.plan.depart)) });
      else {
        const wait = metAt - p.plan.arrive;
        text = t('There at {time} · {n} min', { time: hhmm(p.plan.arrive), n: mins(p.plan.duration) }) + (wait >= 120 ? ` · ${t('waits {n} min', { n: mins(wait) })}` : '');
      }
      return h('li', { className: cls }, tag(p.i), h('span', {}, text));
    }));
    // Getting home again afterwards: the last train each one can take.
    const home = h('ul', { className: 'meet-people' }, plans.map((p) => {
      if (!p.plan) return h('li', {}, tag(p.i), h('span', {}, t('Home is right there')));
      const w = wayHome(meetDest(focus), p.id, metAt);
      if (w.kind === 'night') return h('li', { className: 'good' }, tag(p.i), h('span', {}, t('Night trains: home at any hour')));
      if (w.kind === 'walk') return h('li', { className: 'good' }, tag(p.i), h('span', {}, t('Can walk home at any hour ({n} min)', { n: mins(w.plan.duration) })));
      if (w.kind === 'none') return h('li', { className: 'warn' }, tag(p.i), h('span', {}, t('No way home after meeting')));
      const first = w.plan.legs.find((l) => l.kind === 'ride' || l.kind === 'bus');
      const line = first ? (first.kind === 'bus' ? first.code : lineLabel(first.line.code)) : null;
      const left = w.last - metAt;
      const text = line ? t('Last way home: leave by {time} ({line})', { time: hhmm(w.last), line }) : t('Last way home: leave by {time}', { time: hhmm(w.last) });
      return h('li', { className: left < 2 * 3600 ? 'warn' : '' }, tag(p.i), h('span', {}, text + (left < 2 * 3600 ? ` · ${t('{n} after you meet', { n: dur(Math.max(0, left)) })}` : '')));
    }));
    // A place: what it is, and the walk from the nearest station.
    const about = (c) => c.place
      ? [t(SPOT_KINDS[c.place.spot.kind] ?? 'Place'), t('{n} min walk from {name}', { n: Math.max(1, Math.round(c.walk.seconds / 60)), name: stations.get(c.walk.id).name })].join(' · ')
      : null;
    return [
      kinds,
      h('div', { className: 'route-summary' },
        h('div', { className: 'route-total' }, meetName(focus)),
        focus.place ? h('div', { className: 'meet-about' }, about(focus)) : null,
        h('div', { className: 'muted' }, by === null
          ? t('Everyone is there within {n} min · leaving {time}', { n: mins(focus.worst), time: hhmm(ctx.now()) })
          : t('Everyone there at {time}', { time: hhmm(metAt) })),
        going,
        meetRemind(focus, plans),
        ctx.playJourney ? h('button', { type: 'button', className: 'btn play-journey', onclick: () => playMeet() }, t('▶ Play the meet-up')) : null,
        h('div', { className: 'meet-sub' }, t('Getting home')),
        home,
      ),
      ids.some(isPoint) ? h('p', { className: 'p-note muted' }, t('From a place on the map the time includes the walk to the first station.')) : null,
      h('p', { className: 'p-note muted' }, t('Fairest first: where the person with the longest journey gets there soonest (then the shortest total); a square, shopping center or park with the walk from the station. Pick one to see everyone’s way there.')),
      h(
        'ol',
        { className: 'meet-list' },
        cands.map((c) =>
          h('li', {},
            h('button', { type: 'button', className: `meet-option${c.id === focus.id ? ' on' : ''}`, dataset: { meet: c.id }, ariaPressed: String(c.id === focus.id) },
              h('span', { className: 'meet-name' }, meetName(c), c.place ? h('span', { className: 'meet-kind' }, about(c)) : null),
              h('span', { className: 'meet-times' }, c.times.map((s, i) => h('span', { className: 'meet-time' }, h('span', { className: 'meet-tag small', style: { background: PEOPLE_COLORS[i], color: '#fff' } }, PEOPLE[i]), s === 0 ? t('here') : `${mins(s)}′`))),
            ),
          ),
        ),
      ),
    ];
  }

  // Reminders for everyone's time to leave (five minutes before), at this meeting place.
  function meetRemind(c, plans) {
    if (!ctx.remind) return null;
    const keys = PEOPLE.map((_, i) => `meet:${i}`);
    const redraw = () => patch(liveEl, renderMeetLive());
    if (keys.some((k) => ctx.reminder(k))) {
      return h('div', { className: 'route-remind on' }, h('span', {}, `🔔 ${t('Reminders set for everyone’s time to leave')}`),
        h('button', { type: 'button', className: 'link-button', onclick: () => { keys.forEach((k) => ctx.unremind(k)); redraw(); } }, t('Cancel')));
    }
    const now0 = ctx.now();
    const due = plans.filter((p) => p.plan && !p.late && (p.plan.leaveBy ?? p.plan.depart) - 300 > now0 + 30);
    if (!due.length) return null;
    return h('button', {
      type: 'button', className: 'btn route-remind-btn',
      onclick: () => {
        for (const p of due) {
          const leave = p.plan.leaveBy ?? p.plan.depart;
          ctx.remind({ key: `meet:${p.i}`, at: leave - 300, title: t('{p}: time to leave in 5 min', { p: PEOPLE[p.i] }), body: t('Meeting at {name} · leave at {time}', { name: meetName(c), time: hhmm(leave) }) });
        }
        redraw();
      },
    }, `🔔 ${t('Remind everyone when to leave')}`);
  }

  // Everyone on their way to the meeting point, on the map (main.js journeyPlayer).
  function playMeet() {
    const c = meetList().find((x) => x.id === meet.focus) ?? meetList()[0];
    if (!c) return;
    const at = meetDest(c);
    const people = meetPlans(c).map(({ i, plan }) => ({ label: PEOPLE[i], color: PEOPLE_COLORS[i], at, plan }));
    ctx.playJourney(people, { meetAt: at });
  }

  root.addEventListener('click', (e) => {
    const kind = e.target.closest('[data-meet-kind]');
    if (kind) {
      meet.kind = kind.dataset.meetKind;
      if (!meetList().some((c) => c.id === meet.focus)) meet.focus = meetList()[0]?.id ?? null;
      patch(liveEl, renderMeetLive());
      meetRoutes();
      return;
    }
    const opt = e.target.closest('[data-meet]');
    if (!opt) return;
    meet.focus = opt.dataset.meet;
    patch(liveEl, renderMeetLive());
    meetRoutes();
  });

  // Set off now, or meet at a time (everyone leaving so as to get there then).
  function meetWhenRow() {
    const input = h('input', {
      type: 'time', className: 'route-time', step: 300, ariaLabel: t('Time to meet'),
      onchange: () => {
        const [hh, mm] = input.value.split(':').map(Number);
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
          meet.when.at = hh * 3600 + mm * 60;
          recomputeMeet();
        }
      },
    });
    const buttons = [];
    const show = () => {
      for (const b of buttons) {
        const on = b.dataset.mode === meet.when.mode;
        b.classList.toggle('on', on);
        b.ariaPressed = String(on);
      }
      input.hidden = meet.when.mode === 'now';
      if (meet.when.at !== null) input.value = hm(meet.when.at);
    };
    for (const [mode, label] of [['now', 'Leave now'], ['at', 'Meet at']]) {
      buttons.push(h('button', {
        type: 'button', className: 'btn', dataset: { mode },
        onclick: () => {
          meet.when.mode = mode;
          // (first time: the next full half hour, an hour on)
          if (mode === 'at' && meet.when.at === null) {
            const tod = ((ctx.now() % DAY) + DAY) % DAY;
            meet.when.at = (Math.ceil((tod + 3600) / 1800) * 1800) % DAY;
          }
          show();
          recomputeMeet();
        },
      }, t(label)));
    }
    show();
    return h('div', { className: 'route-when meet-when' }, h('div', { className: 'event-picker' }, buttons), input);
  }

  // Preferences: which side, which kinds of place, fewer changes, little walking.
  let meetPrefsEl = null;
  function renderMeetPrefs() {
    if (!meetPrefsEl) return;
    const p = meet.prefs;
    const set = (fn) => () => {
      fn();
      renderMeetPrefs();
      recomputeMeet();
    };
    const btn = (on, label, onclick) => h('button', { type: 'button', className: `btn${on ? ' on' : ''}`, ariaPressed: String(on), onclick }, t(label));
    const active = (p.side !== null ? 1 : 0) + p.kinds.size + (p.fewChanges ? 1 : 0) + (p.shortWalk ? 1 : 0);
    meetPrefsEl.replaceChildren(
      h('summary', {}, t('Preferences'), active ? h('span', { className: 'meet-prefs-count' }, String(active)) : null),
      h('div', { className: 'meet-pref' }, h('span', { className: 'route-access-label' }, t('Side')),
        h('div', { className: 'event-picker' },
          btn(p.side === null, 'Either', set(() => (p.side = null))),
          btn(p.side === EUROPE, 'Europe', set(() => (p.side = EUROPE))),
          btn(p.side === ASIA, 'Asia', set(() => (p.side = ASIA))))),
      h('div', { className: 'meet-pref' }, h('span', { className: 'route-access-label' }, t('Places')),
        h('div', { className: 'event-picker' }, KIND_CHOICES.map(([k, , label]) => btn(p.kinds.has(k), label, set(() => (p.kinds.has(k) ? p.kinds.delete(k) : p.kinds.add(k))))))),
      h('div', { className: 'meet-pref' }, h('span', { className: 'route-access-label' }, t('Journey')),
        h('div', { className: 'event-picker' },
          btn(p.fewChanges, 'Fewer changes', set(() => (p.fewChanges = !p.fewChanges))),
          btn(p.shortWalk, 'Little walking', set(() => (p.shortWalk = !p.shortWalk))))),
    );
  }

  function showMeet(next) {
    if (next.ids) {
      meet.ids = next.ids.slice(0, MAX_PEOPLE);
      while (meet.ids.length < 2) meet.ids.push(null);
      meet.focus = null;
    }
    meet.inputs = [];
    const fields = meet.ids.map((_, i) => meetField(i));
    const add =
      meet.ids.length < MAX_PEOPLE
        ? h('button', { type: 'button', className: 'link-button meet-add', onclick: () => { meet.ids.push(null); showMeet({}); setTimeout(() => meet.inputs.at(-1)?.focus(), 50); } }, t('+ Add a person'))
        : null;
    // Where you are, as the next person still to choose (or one more).
    const here = ctx.locate
      ? h('button', {
          type: 'button',
          className: 'link-button route-here',
          onclick: async () => {
            const point = await ctx.locate();
            if (point) fillMeet(point);
          },
        }, t('Add my location'))
      : null;
    liveEl = h('div', { className: 'p-live' });
    const prefs = h('details', { className: 'meet-prefs', open: meet.prefsOpen, ontoggle: (e) => (meet.prefsOpen = e.target.open) });
    meetPrefsEl = prefs;
    renderMeetPrefs();
    setRoot(
      header({ title: t('Meeting point'), sub: t('Simulation time · {time}', { time: hhmm(ctx.now()) }), back: true }),
      h('div', { className: 'route-form meet-form' }, h('div', { className: 'route-fields' }, fields), add),
      here,
      meetWhenRow(),
      prefs,
      liveEl,
    );
    recomputeMeet();
    const empty = meet.ids.findIndex((id) => !id);
    if (empty >= 0) setTimeout(() => meet.inputs[empty]?.focus(), 50);
  }

  // ---------------- Near me ----------------
  // The stations closest to the person (view.stations: [{ station, metres }]) and the next
  // trains from each, by their timetable at Istanbul's time now (not live data).

  function showNear(v) {
    liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({ title: t('Near me'), sub: v.accuracy > 150 ? t('Your position is known to about {n} m', { n: Math.round(v.accuracy / 50) * 50 }) : t('Closest stations'), back: true }),
      h('p', { className: 'near-note' }, t('Times are by schedule at the time in Istanbul now, not live: Metro İstanbul’s and Şehir Hatları’s own for their lines, an estimate for the others. A crossed-out train leaves before you could walk there.')),
      liveEl,
    );
    patch(liveEl, renderNearLive(v));
  }

  // Next departures from a station, one entry per line direction: { code, svc, end, list: [{ departIn }] }.
  function departuresFrom(station, now0, n = 3) {
    const out = [];
    for (const code of station.lines) {
      const byDir = new Map();
      for (const svc of services.filter((s) => s.line.code === code)) {
        const i = svc.stopIndex.get(station.id);
        if (i === undefined || i === svc.profile.stops.length - 1) continue;
        if (!byDir.has(svc.dirKey)) byDir.set(svc.dirKey, []);
        for (const a of nextArrivals(svc, i, now0, n)) byDir.get(svc.dirKey).push({ ...a, svc });
      }
      for (const list of byDir.values()) {
        list.sort((x, y) => x.departIn - y.departIn);
        const svc = list[0].svc;
        out.push({ code, svc, end: svc.loop ? null : lineEnd(svc.line, svc.dir), list: list.slice(0, n) });
      }
    }
    return out;
  }

  // Those as rows, the next two of each way; crossed out: gone before a walk of so many minutes.
  function departureRows(deps, now0, walk = 0) {
    if (!deps.length) return h('span', { className: 'muted' }, t('No more trains today.'));
    return h('ul', { className: 'near-deps' }, deps.map((dep) =>
      h('li', {},
        badge(dep.code),
        h('span', { className: 'near-dir', title: dep.end?.name }, dep.end ? `→ ${shortName(dep.end.name)}` : t('↻ loop')),
        h('span', { className: 'near-times' },
          // The next two within the hour (or the first one, whenever it is).
          dep.list.filter((a, j) => j === 0 || a.departIn <= 3600).slice(0, 2).map((a) => {
            const label = a.departIn > 3600 ? t('at {time}', { time: hhmm(now0 + a.departIn) }) : formatEta(Math.max(0, a.departIn));
            return h('span', { className: `near-eta${a.departIn < walk * 60 ? ' missed' : ''}` }, label);
          })))));
  }

  function renderNearLive(v) {
    const now0 = ctx.now();
    return [
      h(
        'ul',
        { className: 'near-list' },
        v.stations.map(({ station, metres }) => {
          const walk = Math.max(1, Math.round(metres / WALK_M_PER_MIN));
          const dist = metres < 1000 ? t('{n} m', { n: Math.round(metres / 10) * 10 }) : t('{n} km', { n: (metres / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) });
          return h(
            'li',
            {},
            h('button', { type: 'button', className: 'near-name link-button', onclick: () => handlers.onSelectStation?.(station) }, station.name),
            h('span', { className: 'muted' }, t('{d} · about {w} min on foot', { d: dist, w: walk })),
            departureRows(departuresFrom(station, now0), now0, walk),
          );
        }),
      ),
    ];
  }

  // ---------------- Public API ----------------

  // From one view to another the old content leaves as a picture of itself (a copy, inert,
  // over the panel) while the new one comes in: deeper (a station from a line, a train from a
  // station) from the right, back towards the overview from the left. Not for the same view
  // drawn again, a closed panel or reduced motion. Done here, at once, and not with
  // document.startViewTransition, which changes the page a frame later (main.js reads the panel
  // right after show()) and would also freeze the map under it.
  const DEPTH = { overview: 0, line: 1, bus: 1, route: 1, meet: 1, near: 1, draw: 1, rider: 1, station: 2, reach: 3, train: 3 };
  const viewKey = (v) => `${v.kind}:${v.station?.id ?? v.code ?? v.tripId ?? ''}`;
  function ghostOf(next) {
    if (!root.classList.contains('open') || root.children.length < 2 || reducedMotion() || viewKey(view) === viewKey(next)) return null;
    const back = (DEPTH[next.kind] ?? 1) < (DEPTH[view.kind] ?? 1);
    const ghost = document.createElement('div');
    ghost.className = `panel-ghost${back ? ' back' : ''}`;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    const inner = document.createElement('div');
    // (where the content starts: below the grip on phones)
    const first = [...root.children].find((n) => n !== grip && !n.classList.contains('panel-ghost'));
    inner.style.marginTop = `${(first ? first.offsetTop - parseFloat(getComputedStyle(root).paddingTop) : 0) - root.scrollTop}px`;
    for (const node of root.children) {
      if (node.classList.contains('panel-ghost') || node === grip) continue;
      const copy = node.cloneNode(true);
      // (a canvas is copied blank: its picture too)
      const from = node.querySelectorAll('canvas');
      copy.querySelectorAll('canvas').forEach((c, i) => {
        try {
          c.getContext('2d')?.drawImage(from[i], 0, 0);
        } catch {}
      });
      inner.append(copy);
    }
    inner.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    ghost.append(inner);
    root.style.setProperty('--enter-x', back ? '-16px' : '16px');
    return ghost;
  }

  function show(next) {
    const ghost = ghostOf(next);
    if (view.kind === 'draw' && next.kind !== 'draw') handlers.onDrawEnd?.();
    if (view.kind === 'bus' && (next.kind !== 'bus' || next.code !== view.code)) ctx.leaveBus?.(); // (its way and buses on the map)
    if (next.kind !== 'line') ctx.showLoad?.(null); // the load bands go with the line view
    if (next.kind !== 'route') {
      ctx.showRouteEnds?.(null); // and the points a route starts or ends at with the route
      ctx.showCarWay?.(null); // and the car's way
    }
    if (next.kind !== 'overview' && crossOnMap) {
      // (and the crossings' arrows with the overview)
      crossOnMap = false;
      ctx.crossings?.show(null);
    }
    view = next;
    if (view.kind === 'draw') showDraw();
    else if (view.kind === 'station') showStation(view.station);
    else if (view.kind === 'train') showTrain(view.tripId);
    else if (view.kind === 'line') showLine(view.code);
    else if (view.kind === 'bus') showBus(view);
    else if (view.kind === 'route') showRoute(view);
    else if (view.kind === 'reach') showReach(view.station);
    else if (view.kind === 'meet') showMeet(view);
    else if (view.kind === 'near') showNear(view);
    else if (view.kind === 'rider') showRider();
    else showOverview();
    root.scrollTop = 0;
    // Replay the enter animation on the new content.
    root.classList.remove('view-enter');
    root.classList.toggle('view-move', !!ghost);
    void root.offsetWidth;
    root.classList.add('view-enter');
    if (ghost) {
      root.append(ghost);
      const done = () => ghost.remove();
      ghost.addEventListener('animationend', done, { once: true });
      setTimeout(done, 500);
    }
  }

  function refresh() {
    updateCrossMap(); // (the arrows keep up with the clock while the panel is closed)
    if (!root.classList.contains('open') || !liveEl) return;
    if (view.kind === 'overview' && seaBox) patch(seaBox, seaContent());
    if (view.kind === 'station') patch(liveEl, renderStationLive(view.station));
    else if (view.kind === 'train') patch(liveEl, renderTrainLive(view.tripId));
    else if (view.kind === 'line') {
      patch(liveEl, renderLineLive(lineByCode.get(view.code)));
      updateMarey(lineByCode.get(view.code));
      updateLoad();
    } else if (view.kind === 'bus') {
      patch(liveEl, busV().live(view));
      if (busCharts?.isConnected) patch(busCharts, busV().charts(view));
    } else if (view.kind === 'reach') patch(liveEl, renderReachLive(view.station));
    else if (view.kind === 'draw') updateDraw();
    else if (view.kind === 'near') patch(liveEl, renderNearLive(view));
    else if (view.kind === 'rider') patch(liveEl, renderRiderLive());
    else if (view.kind === 'route') {
      // Missed the planned train? Plan again from now (not while it is being played).
      if (!ctx.isPlaying?.() && !ctx.isGuiding?.() && route.when.mode === 'now' && route.plan && ctx.now() > route.plan.leaveBy) replan();
    } else if (view.kind === 'meet') {
      if (!ctx.isPlaying?.() && meet.minute !== Math.floor(ctx.now() / 60)) recomputeMeet();
    }
    else {
      patchOverview();
      myPlaces?.live();
      renderCharts();
      updateCross();
    }
  }

  return {
    show,
    refresh,
    // The clock jumped (time slider): plan the route again from the new time.
    timeChanged() {
      // The passengers started over: an hour picked in the load profile has gone.
      if (typeof loadPeriod === 'number') loadPeriod = 'hour';
      if (typeof crossPeriod === 'number') crossPeriod = 'hour';
      crossMapAt = null;
      if (ctx.isPlaying?.() && (view.kind === 'route' || view.kind === 'meet')) return; // (the clock is the journey being played)
      if (ctx.isGuiding?.() && view.kind === 'route') return; // (the live journey keeps its own)
      if (view.kind === 'route') replan();
      else if (view.kind === 'meet') recomputeMeet();
      else refresh();
    },
    view: () => view,
    // Metro İstanbul said something new about its lines (main.js, data/live.js).
    sitesReady() {
      if (view.kind !== 'station' || !liveEl) return;
      const section = siteSection(view.station);
      if (section) liveEl.before(section);
    },
    liveChanged() {
      if (!liveEl) return;
      if (view.kind === 'overview' && liveBox) { fillLive(); fillLiveTile(); }
      else if (view.kind === 'line' && newsBox) fillLineNews(view.code);
      else if (view.kind === 'station') patch(liveEl, renderStationLive(view.station));
      else if (view.kind === 'route') {
        // (round the lifts out of order: they may be other ones now)
        if (route.stepFree && route.avoidLifts && !ctx.isGuiding?.() && !ctx.isPlaying?.() && route.avoidAt !== (equipment()?.at ?? null)) replan();
        else patch(liveEl, renderRouteLive());
      }
    },
    // Home, work, a favourite station or the last searches changed (data/saved.js).
    // Another weather forecast (data/weather.js): what the overview says of it, not under someone typing.
    forecastChanged() {
      if (view.kind !== 'overview' || root.contains(document.activeElement) && document.activeElement.matches('input, select')) return;
      const open = root.querySelector('.ov-tools details.event-day[open] .sum-icon')?.classList[1];
      const top = root.scrollTop;
      showOverview();
      const again = open && root.querySelector(`.ov-tools details.event-day .${open}`)?.closest('details');
      if (again) again.open = true;
      syncTiles();
      root.scrollTop = top;
    },
    savedChanged() {
      if (view.kind === 'overview') { myPlaces?.changed(); syncTiles(); }
      else if (view.kind === 'station') root.querySelector('.p-star')?.replaceWith(starButton(view.station));
      else if (view.kind === 'route' && route.inputs) {
        for (const key of ['from', 'to']) if (document.activeElement !== route.inputs[key]) route.inputs[key].value = endName(route[key]);
      }
    },
    // Home, or to work, from where one is ('home' | 'work').
    goTo: (kind) => goTo(kind),
    // The car parks are in (main.js, data/parks.js), or how full they are right now.
    parksReady() {
      if (view.kind === 'route' && !ctx.isGuiding?.() && !ctx.isPlaying?.()) replan();
      else this.parksChanged();
    },
    parksChanged() {
      if (!liveEl) return;
      if (view.kind === 'route') patch(liveEl, renderRouteLive());
      else if (view.kind === 'station') patch(liveEl, renderStationLive(view.station));
    },
    // The live journey took another way: show it (no planning again while it runs).
    guidePlan(plan) {
      route.fast = route.plan = plan;
      route.cheap = route.calm = null;
      route.useCheap = route.useCalm = false;
      route.base = undefined;
      if (plan.fare === undefined) plan.fare = plan.legs.some((l) => !onOwn(l)) ? fareOn(plan) : null;
      if (liveEl && view.kind === 'route') patch(liveEl, renderRouteLive());
    },
    guideEnded() {
      if (view.kind === 'route') replan();
    },
    // The streets to walk along are in (main.js, sim/walkgraph.js): plan again along them.
    streetsReady() {
      meet.cache?.clear();
      if (view.kind === 'route') replan();
      else if (view.kind === 'meet' && liveEl) patch(liveEl, renderMeetLive());
    },
    // The roads to drive along are in (main.js, sim/roadgraph.js): the car's way along them.
    roadsReady() {
      if (view.kind !== 'route' || !liveEl) return;
      // (park and ride drives along them too: plan it again)
      if ((route.park || route.parkWay) && !ctx.isGuiding?.() && !ctx.isPlaying?.()) return replan();
      patch(liveEl, renderRouteLive());
      showCarWay();
    },
    route: () => ({ from: route.from, to: route.to, vias: viaIds(), stepFree: route.stepFree, park: route.park }),
    // The end of the route still to choose ('from', 'to'), or null.
    routeOpenEnd: () => (!route.from ? 'from' : !route.to ? 'to' : null),
    // The end whose box has the cursor ('from', 'to'), or null.
    routeFocusedEnd: () => (view.kind === 'route' && route.inputs ? (['from', 'to'].find((k) => document.activeElement === route.inputs[k]) ?? null) : null),
    // The end a station or place clicked on the map goes to (focused: routeFocusedEnd() as the
    // map was pressed, which takes the cursor out of the box).
    routeEndFor: (focused) => routeEndFor(focused),
    // Put a point or station at one end of the route.
    setRouteEnd: (key, end) => setEndpoint(key, end),
    reachMode: () => (ctx.whatIf ? reachMode : 'time'),
    // Where each person starts: station ids and points.
    meetIds: () => meet.ids.filter(Boolean),
    // Someone's start is still to choose (a click on the map puts a point there).
    meetOpen: () => meet.ids.some((x) => !x),
    // Put a clicked station or point in the next empty person (or add one, or replace the last).
    fillMeet: (id) => fillMeet(id),
    // A station clicked on the map: at the end routeEndFor(focused) picks.
    fillRoute(id, focused = null) {
      setEndpoint(routeEndFor(focused), id);
    },
    isOpen: () => root.classList.contains('open'),
    // The crossings' arrows were taken off the map (its legend's ×, or critical stretches shown).
    crossMapOff() {
      crossOnMap = false;
      crossMapAt = null;
      updateCross();
    },
    // A load band on the map pointed at (segment, or null) or clicked: shown in the line's profile.
    hoverLoad(seg) {
      if (!load?.section.isConnected || load.hover === seg) return;
      load.hover = seg;
      updateLoad();
    },
    pinLoad(seg) {
      if (!load?.section.isConnected) return;
      load.pinned = load.pinned === seg ? null : seg;
      updateLoad();
    },
    open() {
      root.classList.add('open');
      root.inert = false;
      refresh();
    },
    close() {
      ctx.showLoad?.(null);
      root.classList.remove('open');
      root.inert = true; // not focusable or clickable while slid away
    },
  };
}
