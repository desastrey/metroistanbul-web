// What the panel's views say of the lines: breakdowns, weather at sea, works and closures, Metro
// İstanbul's own announcements (data/live.js), and the lifts and escalators out of order.

import { readDelay, readFault } from '../../data/faults.js';
import { busNet } from '../../sim/busnet.js';
import { DAY } from '../../sim/scheduler.js';
import { DAY_BREAK } from '../../sim/timedClosures.js';
import { lang, t, tn, weekdayName, weekdayShort } from '../i18n.js';
import { closedWhen, formatEta, incidentLabel, incidentPlace, lineLabel, textOn, WEEKEND, WORKDAYS } from '../labels.js';
import { byKeys } from '../keyboard.js';
import { SVG_NS, h, hhmm, ico, patch, rowSummary, signed } from './parts.js';
import { expose } from '../../share.js';

export function createNotices(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    disruptions, facilitiesSection, fillLineNews, fillLive, fillLiveTile, header, liveDate, liveNotice, liveSection, seaNotice,
    seaRiskOf, shutNotice, whenPicker, spark, starButton, shareButton: (what, how) => shareButton(what, how), timedNotice, worksNotice,
  });
  expose(hub, {
    get badge() { return badge; },
    get busBadge() { return busBadge; },
    get until24() { return until24; },
    get peakText() { return peakText; },
    get liveNow() { return liveNow; },
    get liveBadge() { return liveBadge; },
    get liveTime() { return liveTime; },
    get newsBox() { return newsBox; }, set newsBox(v) { newsBox = v; },
    get liveBox() { return liveBox; },
    get equipment() { return equipment; },
    get facilities() { return facilities; },
    get EQUIPMENT() { return EQUIPMENT; },
    get stationLink() { return stationLink; },
    get stat() { return stat; },
  });
  const {
    ctx, handlers, lineByCode, lines, root, stations,
  } = hub;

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
          if (inc.kind === 'slow') return slowItem(inc, now0);
          const stopped = now0 < inc.t1;
          let status = stopped
            ? t('moves on in {eta}', { eta: formatEta(inc.t1 - now0) })
            : t('delays clearing · normal again in about {n} min', { n: Math.max(1, Math.round((inc.clearsAt - now0) / 60)) });
          if (stopped && inc.queue) status += tn(inc.queue, ' · {n} more held up behind', ' · {n} more held up behind');
          if (inc.dropped) status += tn(inc.dropped, ' · {n} trip canceled', ' · {n} trips canceled');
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

  // Trains running late on a stretch (incidents.js slowDown), with a button to end it.
  const slowItem = (inc, now0) => {
    const on = now0 < inc.t1;
    return h('li', { className: `incident${on ? '' : ' clearing'}` },
      h('div', { className: 'incident-head' }, badge(inc.line.code), h('strong', {}, incidentLabel('slow'))),
      h('div', { className: 'incident-place' }, incidentPlace(inc)),
      h('div', { className: 'incident-meta' }, on
        ? [t('{n} min late', { n: Math.round(inc.delay / 60) }), inc.listed ? ` · ${t('until Metro İstanbul stops listing it')}` : null]
        : t('delays clearing · normal again in about {n} min', { n: Math.max(1, Math.round((inc.clearsAt - now0) / 60)) })),
      on ? h('button', { type: 'button', className: 'link-button', dataset: { resolve: String(inc.id) } }, t('End the delays')) : null,
    );
  };

  const badge = (code) => {
    const color = lineByCode.get(code).color;
    return h('span', { className: 'badge', style: { background: color, color: textOn(color) } }, lineLabel(code));
  };
  // An İETT bus line's badge; clickable (its panel) where İETT's timetable has the line.
  const hasBus = (code) => busNet()?.lineOf(code) !== undefined;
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

  // Closures for part of the time on these lines or at this station (sim/timedClosures.js): their
  // hours and days, and whether it is shut now.
  function timedNotice(codes, station = null) {
    const names = new Set(codes.map(lineLabel));
    const list = (ctx.closures?.timed() ?? []).filter((c) => (c.station ? c.station === station?.id || (!station && c.lines.some((code) => names.has(lineLabel(code)))) : names.has(lineLabel(c.line))));
    if (!list.length) return null;
    return h(
      'section',
      { className: 'disruptions works-notice' },
      h('h3', {}, t('Closed at times')),
      list.map((c) => h('p', {}, h('strong', {}, c.name), ' · ', c.on ? t('closed now, until {time}', { time: c.opens }) : c.days ? t('closed: {when}', { when: closedWhen(c) }) : t('closed {from}–{to}', { from: c.hours[0], to: c.hours[1] }))),
    );
  }
  // A journey from or to a station that is shut when it would be used (the planner goes by another).
  function shutNotice(plan) {
    const list = [[hub.route.from, plan.depart], [hub.route.to, plan.arrive]].filter(([id, at]) => typeof id === 'string' && ctx.closures?.isShut(id, at));
    if (!list.length) return null;
    return h('section', { className: 'disruptions works-notice' }, h('h3', {}, t('Closed at times')),
      list.map(([id]) => h('p', {}, t('{name} is closed at that hour: the journey uses the stations around it.', { name: stations.get(id).name }))));
  }
  // All day or between two times, to choose for a closure: value ['22:00', '06:00'] or null;
  // onChange(value) when it is changed. everyDay: say that it is so each day.
  function hoursPicker(value, onChange, everyDay = true) {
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
      patch(box, [
        h('div', { className: 'seg', role: 'group', ariaLabel: t('When') }, seg(!value, t('All day'), null), seg(Boolean(value), t('Between two times'), last)),
        ...(value ? [h('div', { className: 'hours-times' }, time(0, t('Closes at')), h('span', { ariaHidden: 'true' }, '–'), time(1, t('Opens at')), everyDay ? h('span', { className: 'muted' }, t('every day')) : null)] : []),
      ]);
    };
    draw();
    return box;
  }
  // The same with the days of the week: value { hours, days: [5, 6] or null for every day }.
  const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
  function whenPicker(value, onChange) {
    let { hours = null, days = null } = value ?? {};
    const box = h('div', { className: 'days-picker' });
    const set = (list) => {
      days = list.length < 7 ? list : null;
      draw();
      onChange({ hours, days });
    };
    const draw = () => {
      const on = days ?? EVERY_DAY;
      const seg = (label, list) => h('button', { type: 'button', className: `seg-btn${String(on) === String(list) ? ' on' : ''}`, ariaPressed: String(String(on) === String(list)), onclick: () => set(list) }, label);
      patch(box, [
        h('div', { className: 'seg', role: 'group', ariaLabel: t('Days of the week') }, seg(t('Every day'), EVERY_DAY), seg(t('Weekends'), WEEKEND), seg(t('Weekdays'), WORKDAYS)),
        h('div', { className: 'day-chips', role: 'group', ariaLabel: t('Which days') }, EVERY_DAY.map((d) => h('button', {
          type: 'button', className: `day-chip${on.includes(d) ? ' on' : ''}`, ariaPressed: String(on.includes(d)), ariaLabel: weekdayName(d),
          // (The last one stays: a closure on no day is none.)
          onclick: () => { const next = EVERY_DAY.filter((x) => (x === d ? !on.includes(d) : on.includes(x))); if (next.length) set(next); },
        }, weekdayShort(d)))),
        days && (!hours || hours[1] < hours[0])
          ? h('p', { className: 'p-note muted' }, hours ? t('Each closes in the evening of a day chosen and opens the next morning.') : t('Each day chosen is closed from {time} to {time} the next morning, so the night’s last trains still run.', { time: DAY_BREAK }))
          : null,
      ]);
    };
    draw();
    return h('div', { className: 'when-picker' }, hoursPicker(hours, (v) => { hours = v; draw(); onChange({ hours, days }); }, false), box);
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
  // It is either closed or its trains run late; and taken back when Metro İstanbul no longer lists it
  // (js/app/liveFaults.js).
  const DELAYS = [3, 5, 10, 15, 20];
  let trying = null; // { name: the line's, line, kind, how: 'close' | 'late', a, b, hours, minutes, since, auto }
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
    if (hub.view.kind === 'overview' && trying?.name === x.line) return tryForm(line);
    if (ctx.closures.timed().some((c) => [...(c.station ? c.lines : []), c.line].some((code) => code && lineLabel(code) === x.line))) return h('span', { className: 'live-when' }, t('Closed in the simulation too'));
    if (ctx.incidents?.affectingAt(ctx.now()).some((i) => i.kind === 'slow' && ctx.now() < i.t1 && lineLabel(i.line.code) === x.line)) return h('span', { className: 'live-when' }, t('Late in the simulation too'));
    return h('button', { type: 'button', className: 'link-button live-try', dataset: { try: x.line }, onclick: () => {
      const { kind, a, b } = readFault(x.text, line.stationIds.map((id) => stations.get(id)));
      // From when it was announced, if that was today; for two hours from now, as nobody says how long.
      const since = x.since && x.since <= Date.now() && Date.now() - x.since < 12 * 3600e3 ? x.since : Date.now();
      const said = readDelay(x.text);
      const minutes = said ? DELAYS.reduce((p, q) => (Math.abs(q - said) < Math.abs(p - said) ? q : p)) : 5;
      trying = { name: x.line, line: line.code, kind, how: kind === 'late' ? 'late' : 'close', a, b, hours: [clockTime(since), clockTime(Date.now() + 2 * 3600e3)], minutes, since, auto: true };
      if (hub.view.kind !== 'overview') handlers.onOverview?.();
      else fillLive();
      liveBox.open = true;
      const form = liveBox.querySelector('.try-form');
      form?.scrollIntoView({ block: 'nearest' });
      if (byKeys()) form?.querySelector('select').focus({ preventScroll: true });
    } }, t('Try it in the simulation'));
  }
  function tryForm(line) {
    const said = {
      stretch: t('The stretch is as the announcement says. Check it before closing.'),
      station: t('The station is as the announcement says. Check it before closing.'),
      line: t('The announcement says the whole line is closed.'),
      late: t('The announcement speaks of delays, not of a closed stretch. Pick where the trains are late, and by how much.'),
      unknown: t('The announcement doesn’t say which part is closed: the whole line is chosen. Pick the stretch.'),
    };
    const pick = (key, label) => h('label', {}, h('span', { className: 'muted' }, label), h('select', { className: 'lp-period', onchange: (e) => (trying[key] = e.target.value) },
      line.stationIds.map((id) => h('option', { value: id, selected: id === trying[key] }, stations.get(id).name))));
    const late = trying.how === 'late';
    const how = (key, label) => h('button', { type: 'button', className: `seg-btn${trying.how === key ? ' on' : ''}`, ariaPressed: String(trying.how === key), onclick: () => { trying.how = key; fillLive(); } }, label);
    return h('div', { className: 'try-form' },
      h('p', { className: 'p-note muted' }, said[trying.kind]),
      h('div', { className: 'try-ends' }, pick('a', t('From station')), pick('b', t('To station'))),
      h('div', { className: 'seg', role: 'group', ariaLabel: t('What to try') }, how('close', t('No trains there')), how('late', t('Trains running late'))),
      late
        ? h('label', { className: 'try-late' }, h('span', { className: 'muted' }, t('How late')), h('select', { className: 'lp-period', onchange: (e) => (trying.minutes = Number(e.target.value)) },
            DELAYS.map((n) => h('option', { value: String(n), selected: n === trying.minutes }, t('{n} min', { n })))))
        : hoursPicker(trying.hours, (v) => (trying.hours = v)),
      h('label', { className: 'try-auto' }, h('input', { type: 'checkbox', checked: trying.auto, onchange: (e) => (trying.auto = e.target.checked) }), h('span', {}, t('End it here when Metro İstanbul stops listing it'))),
      h('div', { className: 'p-actions' },
        h('button', { type: 'button', className: 'btn btn-primary', onclick: () => {
          const { a, b, hours, minutes, since, name } = trying;
          const until = trying.auto ? name : null;
          if (late) {
            trying = null;
            ctx.closures.tryDelays({ line: line.code, a, b, minutes, since }, until);
            fillLive();
            return;
          }
          ctx.closures.tryNow({ ...(a === b ? { station: a } : { line: line.code.replace(/P\d+$/, ''), a, b }), ...(hours ? { hours } : {}) }, until);
        } }, late ? t('Delay them now') : t('Close it now')),
        h('button', { type: 'button', className: 'btn', onclick: () => {
          const { name } = trying;
          trying = null;
          fillLive();
          liveBox.querySelector(`[data-try="${name}"]`)?.focus({ preventScroll: true });
        } }, t('Cancel')),
      ),
      h('p', { className: 'p-note muted' }, late ? t('The clock goes to now, and each train stands longer at the stations there until it is that late.') : t('The clock goes to now, and the overview shows which lines its passengers move to.')),
    );
  }
  const liveNews = (x) =>
    h('details', { className: 'live-news', key: `${x.date} ${x.title}` },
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
    patch(newsBox, list.length ? [h('h3', {}, t('Announcements')), ...list.map(liveNews)] : []);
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
    patch(liveBox, [
      rowSummary('live', t('Lines right now'), sum),
      ...(now
        ? [
            bad.length ? h('ul', { className: 'live-list' }, bad.map(liveItem)) : null,
            now.news.length ? h('div', { className: 'live-sub', role: 'heading', ariaLevel: '3' }, t('Announcements')) : null,
            ...now.news.map(liveNews),
            ...outOfOrder(),
            h('p', { className: 'p-note muted' }, t('From Metro İstanbul, at {time}; nothing on Marmaray, Metrobüs or the ferries. The simulation doesn’t follow the day’s faults by itself.', { time: liveTime(now.at) })),
          ]
        : []),
    ]);
  }
  const uniqueNames = (list) => [...new Set(list.map((x) => x.line))];
  // Its tile in the overview's grid: how many lines have something wrong, and which (its title).
  function fillLiveTile() {
    const tile = root.querySelector('.tile-live');
    if (!tile) return;
    const bad = uniqueNames(liveNow()?.lines ?? []);
    tile.querySelector('.tile-count')?.remove();
    if (bad.length) tile.append(h('b', { className: 'tile-count', ariaHidden: 'true' }, String(bad.length)));
    tile.ariaLabel = bad.length ? `${t('Lines right now')}. ${t('Disruption:')} ${bad.join(', ')}` : null;
    tile.title = bad.length ? `${t('Disruption:')} ${bad.join(', ')}` : '';
    hub.syncTiles();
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
  // share: what to send of it (shareButton).
  function header({ title, badges, sub, back, star = null, color = null, share = null }) {
    const accent = star ? lineByCode.get(star.lines[0])?.color ?? 'var(--accent)' : color;
    return h(
      'header',
      accent ? { className: 'p-head station-card', style: { '--station-color': accent } } : { className: 'p-head' },
      h(
        'div',
        { className: 'p-head-main' },
        back ? h('button', { type: 'button', className: 'p-back', onclick: () => { hub.stayIn(); handlers.onOverview?.(); } }, signed(t('← Overview'))) : null,
        h('h2', { className: 'p-name', id: 'panel-title', tabIndex: -1 }, title),
        badges?.length ? h('div', { className: 'p-badges' }, badges) : null,
        sub ? h('div', { className: 'p-sub' }, sub) : null,
      ),
      share ? shareButton(() => share, { word: false }) : null,
      star ? starButton(star) : null,
      h('button', { type: 'button', className: 'p-close', ariaLabel: t('Close panel'), title: t('Close'), onclick: () => handlers.onClose?.() }, ico('close')),
    );
  }

  // what() -> { title, text }, asked when it is pressed (app/link.js shareView).
  // word: with the word on it; in a panel's head only the sign, or the name has no room beside it.
  const shareButton = (what, { word = true } = {}) => h('button', { type: 'button', className: word ? 'p-share' : 'p-share sign', title: word ? '' : t('Share'), ariaLabel: t('Share'), onclick: () => ctx.share(what()) }, ico('share'), word ? t('Share') : null);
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
}
