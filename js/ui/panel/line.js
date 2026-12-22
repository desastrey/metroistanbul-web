// A line's view: its service, control centre and fleet, its load profile, a new line's estimate.

import { formatClock } from '../../sim/clock.js';
import { RIDERSHIP } from '../../sim/config.js';
import { dispatchStats, nextSlot, signalStates } from '../../sim/dispatch.js';
import { isFree } from '../../sim/fares.js';
import { SLOT } from '../../sim/loads.js';
import { DAY, nextStart, scheduledStarts, serviceAt, weekdayOf } from '../../sim/scheduler.js';
import { t, tn, weekdayShort } from '../i18n.js';
import { formatCount, vehicleName, vehicleOf, vehiclesName } from '../labels.js';
import { createMarey } from '../marey.js';
import { underground } from '../railViews.js';
import { SVG_NS, h, hhmm, howOften, loadColor, money, patch, pct, rankBar, serviceHoursText } from './parts.js';
import { expose } from '../../share.js';

export function createLineView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    fleetCard, periodSpan, renderLineLive, showLine, updateLoad,
  });
  expose(hub, {
    get updateMarey() { return updateMarey; },
    get MIN_COUNTED() { return MIN_COUNTED; },
    get loadPeriod() { return loadPeriod; }, set loadPeriod(v) { loadPeriod = v; },
    get load() { return load; },
    get pad2() { return pad2; },
    get hourSpan() { return hourSpan; },
    get roundPeople() { return roundPeople; },
  });
  const {
    badge, count, ctx, disruptions, fillLineNews, header, holidayPanel, lineByCode, liveNotice, passengers, seaNotice, services, setRoot, smooth,
    stat, stationLink, stations, timedNotice, worksNotice,
  } = hub;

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
    hub.liveEl = h('div', { className: 'p-live' });
    hub.newsBox = h('section', { className: 'line-news' });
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
      hub.liveEl,
      hub.newsBox,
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
        isFree(line) ? h('p', { className: 'p-note' }, t('Free to ride for now; last day {date}.', { date: hub.dayAndMonth(line.freeUntil) })) : null,
        line.stepFree ? null : h('p', { className: 'p-note muted' }, t('Not in step-free journeys: {why}', { why: t(line.stepFreeNote ?? 'not known whether it is step-free.') })),
      ),
      marey.el,
      loadSection(line),
    );
    patch(hub.liveEl, renderLineLive(line));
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
      if (hub.view.kind !== 'line' || hub.view.code !== line.code) return;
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
}
