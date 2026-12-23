// The overview's tools: closures, an event day, weather at sea, the crossings of the Bosphorus,
// critical stretches and access to work.

import { closedAt } from '../../data/closures.js';
import { RIDERSHIP } from '../../sim/config.js';
import { ASIA, EUROPE, MODES } from '../../sim/crossings.js';
import { DAY, weekdayOf } from '../../sim/scheduler.js';
import { monthName, t, tn, weekdayName } from '../i18n.js';
import { closedWhen, formatCount, lineLabel, uniqueByLabel } from '../labels.js';
import { readable } from '../chartKeys.js';
import { announce } from '../keyboard.js';
import { SVG_NS, dayWords, h, hhmm, patch, pct, rankBar, rowSummary } from './parts.js';
import { expose } from '../../share.js';

export function createOverviewTools(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    accessMapSection, closeSection, closuresSection, criticalSection, crossingSection, eventSection, seaContent, seaSection, updateCross,
    updateCrossMap,
  });
  expose(hub, {
    get seaBox() { return seaBox; },
    get crossPeriod() { return crossPeriod; }, set crossPeriod(v) { crossPeriod = v; },
    get crossOnMap() { return crossOnMap; }, set crossOnMap(v) { crossOnMap = v; },
    get crossMapAt() { return crossMapAt; }, set crossMapAt(v) { crossMapAt = v; },
  });
  const {
    badge, busBadge, ctx, hourSpan, whenPicker, lineByCode, liveDate, MIN_COUNTED, pad2, passengers, peakText, periodSpan, roundPeople, show, stat,
    stationLink, stations, until24,
  } = hub;

  // "What if this were shut?": close the station, or the stretch to a neighbour on one of
  // its lines (data/closures.js; the page is rebuilt with it), all day or for some hours, every
  // day or on some.
  let closeWhen = {}; // { hours: ['22:00', '06:00'] or null: all day, days: [5, 6] or null: every day }
  function closeSection(station) {
    const c = ctx.closures;
    if (!c?.can()) return null;
    const original = (code) => code.replace(/P\d+$/, ''); // a line split by a closure
    const close = (x) => c.close(closedAt(x, closeWhen));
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
      whenPicker(closeWhen, (v) => (closeWhen = v)),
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

  // An hour of the columns: shown, and picked again the last hour once more.
  const pickHour = (hr) => setCrossPeriod(crossPeriod === hr ? 'hour' : hr);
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
        if (g) pickHour(Number(g.dataset.hour));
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
    const tipAt = ({ hr, v }) => {
      const way = (d) => formatCount(roundPeople(modes.reduce((a, m) => a + v[m * 2 + d], 0)));
      return t('{from}–{to}: {eu} to Europe, {as} to Asia, an hour', { ...hourSpan(hr), eu: way(EUROPE), as: way(ASIA) });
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
        return `<g class="cx-hr${dim ? ' dim' : ''}" data-hour="${hr}"><rect class="hit" x="${X(hr).toFixed(1)}" y="${pad.t}" width="${bw.toFixed(1)}" height="${(H - pad.t - pad.b).toFixed(1)}"/>${parts}<title>${tipAt({ hr, v })}</title></g>`;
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
    return readable(svg, { name: 'crossings', label: t('Bosphorus crossings hour by hour'), count: hours.length, textAt: (i) => tipAt(hours[i]), idAt: (i) => hours[i].hr, xAt: (i) => (X(hours[i].hr) + bw / 2) / W, start: hours.length - 1, onPick: (i) => pickHour(hours[i].hr) });
  }

  // The arrows on the map for the period chosen (worked out at most once a simulated minute).
  function updateCrossMap() {
    if (!crossOnMap || hub.view.kind !== 'overview' || !ctx.crossings) return;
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
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, t('To Europe')), h('th', {}, t('To Asia')), h('th', {}, t('Percent of all')))),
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
    const set = (...nodes) => patch(body, nodes);
    const round = (n) => (n >= 10000 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);
    const render = (run) => {
      if (run.status === 'idle') {
        set(
          h('p', { className: 'p-note muted' }, t('Which stretch of line would cost the most time if it closed? Each one is closed in turn and the trips that ride it are sent around it; it takes a few seconds.')),
          h('button', { type: 'button', className: 'btn', onclick: () => render(c.run(update)) }, t('Find the critical stretches')),
        );
      } else if (run.status === 'running') {
        set(
          h('p', { className: 'muted' }, t('Closing each stretch in turn… {p}', { p: pct(run.progress * 100) })),
          h('div', { className: 'bar', ariaHidden: 'true' }, h('div', { className: 'bar-fill', style: { width: `${(run.progress * 100).toFixed(1)}%`, background: 'var(--crit-2)' } })),
        );
      } else if (run.status === 'failed' || !run.result?.stretches.length) {
        set(h('p', { className: 'muted' }, t('Not enough trips to estimate.')));
      } else {
        const { result } = run;
        const shown = c.shown()?.result === result;
        const days = dayWords(ctx.now());
        set(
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
      if (!body.isConnected) return;
      render(run);
      if (run.status !== 'running') announce(`${t('Critical stretches')}: ${run.status === 'failed' ? t('Not enough trips to estimate.') : t('ready')}`);
    };
    const run = c.state();
    if (run.status === 'running') c.run(update);
    render(run);
    return h('details', { className: 'event-day crit', open: run.status !== 'idle' || null }, rowSummary('crit', t('Critical stretches')), body);
  }

  // The access map (overview): the share of the workplaces within ACCESS_CUT minutes of every
  // station, of every place people live in and for the average resident, worked out in the worker
  // (main.js accessMapCtl).
  const ACCESS_LIST = 6;
  function accessMapSection() {
    const c = ctx.accessMap;
    if (!c) return null;
    const body = h('div', { className: 'crit-body' });
    const set = (...nodes) => patch(body, nodes);
    const w = ctx.whatIf;
    const name = w?.past ? String(w.past) : w?.names;
    // What the change adds at a station (a past year: what today's network adds); a station the
    // other network hasn't got: against walking to its stations from there.
    const baseOf = (r, id) => r.base.stations[id] ?? r.base.points?.[id];
    const gainOf = (r, id) => (w?.past ? baseOf(r, id) - r.now.stations[id] : r.now.stations[id] - baseOf(r, id));
    const render = (run) => {
      if (run.status === 'idle' || (run.status !== 'running' && !c.ready())) {
        set(
          h('p', { className: 'p-note muted' }, t('From everywhere people live, the share of the area’s workplaces within {n} minutes leaving now, by rail, ferry, Metrobüs and bus, and how much of them the average resident reaches. It takes a few seconds.', { n: c.cut })),
          h('button', { type: 'button', className: 'btn', onclick: () => (c.ready() ? render(c.run(update)) : body.prepend(h('p', { className: 'muted' }, t('Still loading where people live and work and the buses; try again in a moment.')))) }, t('Work out the access map')),
        );
      } else if (run.status === 'running') {
        set(
          h('p', { className: 'muted' }, t('Working out every neighborhood’s reach… {p}', { p: pct(run.progress * 100) })),
          h('div', { className: 'bar', ariaHidden: 'true' }, h('div', { className: 'bar-fill', style: { width: `${(run.progress * 100).toFixed(1)}%`, background: 'var(--acc-2)' } })),
        );
      } else if (run.status === 'failed' || !run.result) {
        set(h('p', { className: 'muted' }, t('Could not work it out.')));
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
            stat(t('Average resident'), hub.share(now.average), vs(base && hub.share(base.average))),
            stat(t('Within a walk of a station'), pct(now.covered * 100), vs(base && pct(base.covered * 100))),
          ),
          h('p', { className: 'p-note muted' }, t(w?.past ? 'Average resident: the share of the workplaces they reach within {n} minutes from home, on foot, by rail, ferry and Metrobüs. Within a walk: residents within 15 minutes’ walk of a station.' : 'Average resident: the share of the workplaces they reach within {n} minutes from home, on foot, by rail, ferry, Metrobüs and İETT bus. Within a walk: residents within 15 minutes’ walk of a station.', { n: now.cut })),
          ...mapActions,
          stale ? h('div', { className: 'p-actions' }, h('button', { type: 'button', className: 'btn btn-small', onclick: () => render(c.run(update, true)) }, t('Again for {time}', { time: hhmm(ctx.now()) }))) : null,
          gains.length ? list(w.past ? t('Most added by today’s network') : t('Most added by {names}', { names: name }), gains, (id) => t('+{p} pts', { p: Math.round(gainOf(run.result, id) * 100) })) : null,
          list(t('Best connected stations'), best((id) => now.stations[id]), (id) => hub.share(now.stations[id])),
          h('p', { className: 'p-note muted' }, t('By the schedule of this day of the week, with no breakdowns or weather. Workplaces are an estimate (see a station’s travel times).')),
        ];
        set(...parts);
      }
    };
    // (A run started from an earlier overview reports here now.)
    const update = (run) => {
      if (!body.isConnected) return;
      render(run);
      if (run.status !== 'running') announce(`${t('Access to work')}: ${run.status === 'failed' ? t('Could not work it out.') : t('ready')}`);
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
    const today = weekdayName(weekdayOf(ctx.now()));
    const body = h('div', {}, h('p', { className: 'muted' }, c.today() ? t('Estimating…') : t('Nothing is closed on {day}. Go to a day it is closed to see what it costs.', { day: today })));
    if (c.today()) Promise.resolve(c.impact()).then((r) => {
      if (hub.view.kind !== 'overview') return;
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
          let when = x;
          return h('li', {},
            h('span', { className: 'closed-x', ariaHidden: 'true' }, '✕'),
            h('span', {}, x.name,
              h('details', { className: 'closed-hours' },
                h('summary', {}, closedWhen(x)),
                whenPicker(when, (v) => (when = v)),
                h('button', { type: 'button', className: 'btn btn-small', onclick: () => c.setWhen(x.key, when) }, t('Change the times')),
              )),
            h('button', { type: 'button', className: 'btn btn-small', onclick: () => c.reopen(x.key) }, t('Reopen')));
        }),
      ),
      c.list.length > 1 ? h('button', { type: 'button', className: 'btn', onclick: () => c.reopenAll() }, t('Reopen all')) : null,
      h('h3', {}, t('What it costs (estimate)')),
      body,
    );
  }
}
