// The overview: the network's figures, the charts of today so far, my places and the way to work.

import { liftsOnTheWay } from '../../data/facilities.js';
import { crowdColor } from '../../render/mapRenderer.js';
import { commuteOf, waysOn } from '../../sim/commute.js';
import { demandFactor } from '../../sim/demand.js';
import { DAY } from '../../sim/scheduler.js';
import { readable } from '../chartKeys.js';
import { createHolidayPanel } from '../holidayPanel.js';
import { monthName, t, tp } from '../i18n.js';
import { ICONS } from '../icons.js';
import { formatCount, lineLabel } from '../labels.js';
import { createMyPlaces } from '../myPlaces.js';
import { SVG_NS, dayWords, h, hhmm, ico, loadColor, patch, pct, rankBar, rowSummary, signed } from './parts.js';
import { expose } from '../../share.js';

export function createOverview(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    goTo, patchOverview, renderCharts, ridershipSection, showOverview,
  });
  expose(hub, {
    get syncTiles() { return syncTiles; },
    get holidayPanel() { return holidayPanel; },
    get myPlaces() { return myPlaces; },
    get simNote() { return simNote; },
  });
  const {
    badge, busBadge, count, ctx, dirLabel, disruptions, equipment, facilities, fillLiveTile, handlers, header, lineByCode, liveBadge, liveNow,
    liveSection, passengers, root, seaRiskOf, setRoot, spark, stat, stationLink, stations,
  } = hub;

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

  // "April 2025", or "2025" for its average and its holidays (ridership.js from).
  const monthLabel = ({ year, month }) => (month ? `${monthName(month)} ${year}` : String(year ?? ''));

  // Where the demand comes from, with real ridership (ridership.js).
  // İETT buses that filled up this hour (passengers.js): the first few lines and how many
  // people went another way.
  function fullBusNote() {
    const full = passengers.fullBuses?.() ?? [];
    if (!full.length) return null;
    const n = full.reduce((a, x) => a + x.n, 0);
    const names = full.slice(0, 5).flatMap((x, i) => [i ? ' ' : null, busBadge(x.code)]).filter(Boolean);
    if (full.length > 5) names.push(' …');
    return h('p', { className: 'p-note muted' }, tp('{n} people found an İETT bus full this hour and went another way: {lines}', { lines: h('span', { className: 'bus-badges' }, names), n: formatCount(n) }));
  }

  function ridershipNote(time) {
    const r = passengers.ridership;
    if (!r) return null;
    const perHour = Math.round(r.realRate(time) / 1000) * 1000;
    return h(
      'p',
      { className: 'p-note muted' },
      t('From real İstanbulkart boardings (İBB open data, {month}): about {n} people start a journey per hour at this time of day.', {
        month: monthLabel(r.from(time)),
        n: formatCount(perHour),
      }),
    );
  }

  // The trips a station's real entries begin per hour (bars) and the simulation's (line, scaled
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
    const tipAt = (hr) => {
      const simV = sim.find((p) => p[0] === hr)?.[1];
      return t('{from}–{to}: {real} from the real entries', { from: String(hr).padStart(2, '0'), to: String((hr + 1) % 24).padStart(2, '0'), real: formatCount(Math.round(real.hours[hr])) }) + (simV !== undefined ? t(', {sim} simulated', { sim: formatCount(Math.round(simV)) }) : '');
    };
    const bars = real.hours
      .map((v, hr) => {
        const tip = tipAt(hr);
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
    const label = t('Boardings per hour at {name}: real and simulated', { name: station.name });
    svg.setAttribute('aria-label', label);
    svg.innerHTML = `
      ${bars}
      <line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0)}" y2="${Y(0)}"/>
      <line class="now-line" x1="${(pad.l + nowH * bw).toFixed(1)}" x2="${(pad.l + nowH * bw).toFixed(1)}" y1="${pad.t}" y2="${Y(0)}"/>
      ${d ? `<path class="series" d="${d}" style="stroke:${color}"/>` : ''}
      ${sim.map(([hr, v]) => `<circle class="sim-dot" cx="${(X(hr) + bw / 2).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="2.2" style="fill:${color}"/>`).join('')}
      ${ticks}`;
    return readable(svg, { name: `boardings ${station.id}`, label, count: 24, textAt: tipAt, xAt: (hr) => (X(hr) + bw / 2) / W, start: Math.floor(nowH) });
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
        : h('div', { className: 'ride-total' }, h('strong', {}, formatCount(Math.round(real.entries / 100) * 100)), ' ', t('entries {days} (İBB, {month})', { days, month: monthLabel(r.from(now0)) })),
      ridershipChart(station, real, now0, color),
      h(
        'div',
        { className: 'ride-legend' },
        h('span', {}, h('i', { className: 'sw-bar' }), real.estimated ? t('Estimate') : t('Trips begun, from the real entries')),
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
        h('button', { type: 'button', className: 'p-info', dataset: { notes: '' }, ariaExpanded: String(hub.notesOpen), ariaLabel: t('About these figures'), title: t('About these figures'), innerHTML: ICONS.info }),
      ),
      tripMixNote(now0),
      hub.notesOpen ? ridershipNote(now0) : null,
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
      hub.notesOpen && passengers.crowded?.() ? h('p', { className: 'p-note muted' }, t('{n} stretches of line have been more than half full lately: people choosing a route count a minute on them as up to 1.6 minutes.', { n: formatCount(passengers.crowded()) })) : null,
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
                  h('button', { type: 'button', className: 'link', dataset: { trip: tr.id } }, signed(dirLabel(tr.service))),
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
    patch(hub.liveEl, top);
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
    wrap.append(
      readable(svg, { name: title, label: title, count: points.length, textAt: (i) => `${hhmm(points[i][0])} · ${formatCount(points[i][1])}`, xAt: (i) => X(points[i][0]) / W, idAt: (i) => points[i][0], start: points.length - 1 }),
      h('div', { className: 'chart-tip', hidden: true }),
    );
    return wrap;
  }

  function renderCharts() {
    if (!chartsEl || !ctx.history) return;
    const hist = ctx.history();
    if (!hist.length || hist.length === chartsLen) return; // (none while the passengers fill up)
    chartsLen = hist.length;
    patch(chartsEl, [
      h('h3', {}, t('Today so far')),
      lineChart(t('Waiting passengers'), hist.map((p) => [p.t, p.waiting])),
      lineChart(t('Passengers on board'), hist.map((p) => [p.t, p.onBoard])),
    ]);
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
    const tip = svg.closest('.chart').querySelector('.chart-tip');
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
    const tip = svg.closest('.chart').querySelector('.chart-tip');
    tip.hidden = false;
    tip.textContent = t('{n} min', { n: m }) + ' · ' + hub.share(g.jobs[m]) + (g.base ? ' · ' + t('today {p}', { p: hub.share(g.base[m]) }) : '');
    tip.style.left = `${Math.min(Math.max((x / g.W) * box.width, 60), box.width - 60)}px`;
  }
  root.addEventListener('pointerout', (e) => {
    const svg = e.target.closest?.('.chart-svg');
    if (!svg || svg.contains(e.relatedTarget)) return;
    svg.querySelector('.hover-line')?.setAttribute('visibility', 'hidden');
    svg.querySelector('.hover-dot')?.setAttribute('visibility', 'hidden');
    const tip = svg.closest('.chart')?.querySelector('.chart-tip');
    if (tip) tip.hidden = true;
  });

  function showOverview() {
    hub.liveEl = h('div', { className: 'p-live' });
    chartsEl = h('section', { className: 'charts' });
    chartsLen = -1;
    ranksEl = h('div', { className: 'p-live' });
    const tools = toolGrid([
      { icon: 'home', label: t('My places'), el: myPlaces?.section() },
      { icon: 'live', label: t('Lines right now'), el: liveSection() },
      { icon: 'holiday', label: t('Public holidays'), el: holidayPanel.section() },
      { icon: 'event', label: t('Event day'), el: hub.eventSection() },
      { icon: 'sea', label: t('Weather at sea'), el: hub.seaSection() },
      { icon: 'cross', label: t('Bosphorus crossings'), el: hub.crossingSection() },
      { icon: 'crit', label: t('Critical stretches'), el: hub.criticalSection() },
      { icon: 'access', label: t('Access to work'), el: hub.accessMapSection() },
    ]);
    // Loading map data can rebuild the overview just after the user opens this section.
    const controlOpen = controlRows?.isConnected && controlRows.parentNode.open;
    controlRows = h('div');
    const control = ctx.dispatchable.size ? h('details', { className: 'metro-control', open: controlOpen, ontoggle: updateControl },
      h('summary', {}, ico('sliders'), t('Control Center'), ico('chevron')),
      h('p', { className: 'muted' }, t('Running trains, delays of 1 min or more and occupancy. Select a line to add trips.')), controlRows) : null;
    setRoot(header({ title: t('Overview'), sub: t('Whole network') }), hub.liveEl, control, hub.closuresSection(), tools, ranksEl, chartsEl);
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
        departures: (st) => hub.departureRows(hub.departuresFrom(st, ctx.now(), 2), ctx.now()),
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
    if (!from || !to || hub.endKey(from) === hub.endKey(to)) return null;
    const key = `${kind}|${hub.endKey(from)}>${hub.endKey(to)}|${Math.floor(now / 60)}|${ctx.sea?.forecastAt()}`;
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
      h('div', { className: 'commute-sum' }, t('There at {time}', { time: hhmm(first.arrive) }), ' · ', t('{n} min', { n: hub.mins(first.arrive - first.leave) }), ' ',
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
    if (hub.view.kind !== 'route' || hub.route.from || hub.endKey(hub.route.to) !== hub.endKey(to)) return; // (gone on to something else)
    const other = ctx.savedEnd(ctx.saved.get(kind === 'home' ? 'work' : 'home'));
    if (here ?? other) hub.setEndpoint('from', here ?? other);
    else hub.route.inputs?.from.focus();
  }
  // Times are the simulation clock's: said where they could be taken for now.
  const simNote = () => (ctx.isRealTime && !ctx.isRealTime()
    ? h('p', { className: 'p-note muted route-sim' }, t('Times follow the simulation clock ({time}).', { time: hhmm(ctx.now()) }), ' ',
      h('button', { type: 'button', className: 'link-button', onclick: () => ctx.goRealTime() }, t('Use the real time')))
    : null);
}
