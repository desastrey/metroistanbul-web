// Vehicles and depots (sim/fleet.js) in the side panel: a vehicle's day, a depot, and where a line's vehicles are.

import { FLEET } from '../../sim/config.js';
import { DAY } from '../../sim/scheduler.js';
import { t, tn, tp } from '../i18n.js';
import { depotName, formatCount, lineLabel, uniqueByLabel, vehicleName, vehicleOf, vehiclesName } from '../labels.js';
import { SVG_NS, h, hhmm, patch } from './parts.js';

export function createFleetView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    daySection, depotLink, fleetSection, repairSection, renderDepotLive, showDepot, vehicleTitle,
  });
  const {
    badge, ctx, header, lineByCode, setRoot, stat, stations,
  } = hub;
  const stationName = (id) => stations.get(id).name;

  const f1 = (v) => v.toFixed(1);
  function depotLink(id) {
    return h('button', { type: 'button', className: 'link', dataset: { depot: id } }, depotName(ctx.depots.depots[id]));
  }
  // "M2 train 7", "Metrobüs bus 112"
  function vehicleTitle(line, n) {
    return t('{line} {vehicle} {n}', { line: lineLabel(line.code), vehicle: vehicleName(vehicleOf(line)), n });
  }
  const wayOf = (trip) => {
    const { stops } = trip.svc.profile;
    return `${stops[0].station.name} → ${stops.at(-1).station.name}`;
  };

  // An svg picture `W` wide of its panel, with hours along its foot.
  const W = 288;
  function graph(className, H, label, inner) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', className);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    svg.innerHTML = inner;
    return svg;
  }
  // The hours from a to b as ticks, and the clock's line.
  function hours(a, b, X, now0, top, bottom, H) {
    const step = [1, 2, 3, 4].find((n) => (b - a) / 3600 / n <= 8) * 3600;
    let out = '';
    for (let x = Math.ceil(a / step) * step; x < b; x += step) {
      if (X(x) < 12 || X(x) > W - 12) continue;
      out += `<text class="tick" x="${f1(X(x))}" y="${H - 2}">${hhmm(x).slice(0, 2)}</text>`;
    }
    if (now0 >= a && now0 <= b) out += `<line class="now-line" x1="${f1(X(now0))}" x2="${f1(X(now0))}" y1="${top}" y2="${bottom}"/>`;
    return out;
  }

  // ---------------- A vehicle's day ----------------

  // The day as a line going to and fro between the two ends: slanted on a trip, level while it waits there,
  // dotted on the way from and to the depot, and gone while it is in it.
  function dayGraph(day, now0, color) {
    const [H, TOP, BOTTOM] = [72, 14, 46];
    const a = Math.floor(day.spans[0].from / 3600) * 3600;
    const b = Math.max(a + 6 * 3600, Math.ceil(day.spans.at(-1).to / 3600) * 3600);
    const X = (time) => 2 + ((time - a) / (b - a)) * (W - 4);
    const ends = (trip) => (trip.svc.dir === 0 ? [TOP, BOTTOM] : [BOTTOM, TOP]);
    let [run, wait, empty] = ['', '', ''];
    day.trips.forEach((trip, i) => {
      const [y0, y1] = ends(trip);
      run += `M${f1(X(trip.start))},${y0}L${f1(X(trip.end))},${y1}`;
      if (trip.out) empty += `M${f1(X(day.spans.findLast((s) => s.from <= trip.start).from))},${y0}H${f1(X(trip.start))}`;
      if (trip.home) empty += `M${f1(X(trip.end))},${y1}H${f1(X(day.spans.find((s) => s.to >= trip.end).to))}`;
      else if (day.trips[i + 1]) wait += `M${f1(X(trip.end))},${y1}H${f1(X(day.trips[i + 1].start))}`;
    });
    const { stops } = day.trips[0].svc.profile;
    const names = [stops[0].station.name, stops.at(-1).station.name];
    if (day.trips[0].svc.dir !== 0) names.reverse();
    const svg = graph('unit-day', H, t('Its day, {from} to {to}: {n} trips', { from: hhmm(a), to: hhmm(b), n: day.trips.length }),
      `<path class="wait" d="${wait}"/><path class="empty" d="${empty}"/><path class="run" d="${run}"/>${hours(a, b, X, now0, TOP - 3, BOTTOM + 3, H)}`);
    [[TOP - 5, 0], [BOTTOM + 11, 1]].forEach(([y, i]) => {
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('class', 'end');
      text.setAttribute('x', '2');
      text.setAttribute('y', y);
      text.textContent = names[i];
      svg.append(text);
    });
    svg.style.color = color;
    return svg;
  }

  let allTrips = false; // the whole list open
  const row = (time, cls, ...content) => h('li', { className: `rider-step ${cls}` }, h('span', { className: 'num' }, hhmm(time)), h('span', {}, ...content));

  // The day of vehicle `key`: its picture, what comes next, and every trip. at: the trip it is on (its id), or null.
  function daySection(key, now0, at = null) {
    const day = ctx.fleet.day(key);
    if (!day) return null;
    const { trips, spans } = day;
    const i = at ? trips.findIndex((x) => x.id === at) : -1;
    const next = i >= 0 ? (trips[i].home ? null : trips[i + 1]) : trips.find((x) => x.start > now0);
    const metres = trips.reduce((sum, x) => sum + x.svc.profile.stops.reduce((m, s) => m + (s.meters ?? 0), 0), 0);
    const late = (x) => (x.late >= 60 ? h('span', { className: 'late' }, ` · ${t('{n} min late', { n: Math.round(x.late / 60) })}`) : null);
    const rows = [];
    for (const span of spans) {
      const own = trips.filter((x) => x.start >= span.from && x.end <= span.to);
      if (span.depot) rows.push(row(span.from, span.from <= now0 ? 'past' : '', tp('leaves {depot}', { depot: depotLink(span.depot) })));
      for (const x of own) rows.push(row(x.start, x.id === at ? 'on' : x.end <= now0 ? 'past' : '', wayOf(x), late(x)));
      if (span.depotIn) rows.push(row(span.to, span.to <= now0 ? 'past' : '', tp('back in {depot}', { depot: depotLink(span.depotIn) })));
    }
    // What it does after this trip (or next): another one, or into the depot.
    const home = !next && spans.find((s) => s.to > now0);
    return h('section', { className: 'unit' },
      h('h3', {}, t('Today’s trips')),
      dayGraph(day, now0, day.line.color),
      h('div', { className: 'p-meta' }, [
        i >= 0 ? t('Trip {i} of {n}', { i: i + 1, n: trips.length }) : tn(trips.length, '{n} trip', '{n} trips'),
        metres > 0 ? t('{km} km in the day', { km: formatCount(Math.round(metres / 1000)) }) : null,
      ].filter(Boolean).join(' · ')),
      next || home?.depotIn
        ? h('ol', { className: 'rider-steps' },
            next ? row(next.start, 'next', h('b', {}, wayOf(next)), late(next)) : row(home.to, 'next', tp('back in {depot}', { depot: depotLink(home.depotIn) })))
        : null,
      h('details', { className: 'unit-all', open: allTrips, ontoggle: (e) => (allTrips = e.target.open) },
        h('summary', {}, t('The whole day')),
        h('ol', { className: 'rider-steps' }, rows),
        h('p', { className: 'p-note muted' }, t('Numbered in the order they first set out that day; the number painted on it isn’t known.'))));
  }

  // ---------------- A line's fleet ----------------

  const KINDS = [
    ['trip', 'on trips'],
    ['wait', 'at the ends of the line'],
    ['empty', 'running empty'],
    ['yard', 'in the depot'],
  ];
  // Where its vehicles are now, as one bar: on trips, waiting for the next one, running empty, in the depot.
  function fleetSection(line, now0) {
    const at = ctx.fleet.lineAt(line, now0);
    const idle = ctx.idle().filter((x) => x.line === line);
    const waiting = idle.filter((x) => x.idle === 'waiting').length;
    const counts = { trip: ctx.trains().filter((x) => x.line === line).length, wait: waiting, empty: idle.length - waiting, yard: 0 };
    const out = counts.trip + counts.wait + counts.empty;
    if (at.depots.length) counts.yard = Math.max(0, at.trains - out);
    const total = Math.max(1, out + counts.yard);
    const others = (at.official?.lines ?? []).filter((code) => code !== line.code && lineByCode.has(code) && lineLabel(code) !== lineLabel(line.code));
    return h('section', { className: 'fleet-now', style: { '--line': line.color } },
      h('h3', {}, t('Fleet')),
      h('div', { className: 'fleet-bar', ariaHidden: 'true' }, KINDS.map(([kind]) => (counts[kind] ? h('i', { className: kind, style: { width: `${((counts[kind] / total) * 100).toFixed(1)}%` } }) : null))),
      h('ul', { className: 'fleet-key' }, KINDS.filter(([kind]) => kind !== 'yard' || at.depots.length).map(([kind, text]) => h('li', { className: kind }, h('b', {}, String(counts[kind])), ' ', t(text)))),
      at.depots.length ? h('p', { className: 'p-meta' }, at.depots.flatMap((id, i) => [i ? ', ' : '', depotLink(id)])) : null,
      h('p', { className: 'p-note muted' }, !at.depots.length
        ? t('What its timetable needs; they stay at the ends of the line overnight.')
        : at.official
          ? others.length
            ? [t('{n} {vehicles} in all, shared with', { n: at.official.trains, vehicles: vehiclesName(vehicleOf(line)) }), ' ', others.flatMap((code) => [badge(code), ' ']), t('({n} counted here).', { n: at.trains })]
            : t('It has {n} {vehicles}; its working-day timetable needs {need}.', { n: at.trains, need: at.need, vehicles: vehiclesName(vehicleOf(line)) })
          : t('How many it has isn’t published: {need} for its timetable and one in ten more.', { need: at.need })));
  }

  // Trains in maintenance: the extra ones (dispatch.js) and those put in for a late one come out of what is left.
  function repairSection(line) {
    const { code } = line;
    const now = ctx.repairs[code] ?? 0;
    const { trains, need } = ctx.fleet.lineAt(line, ctx.now());
    const spare = Math.max(0, trains - need);
    const list = h('select', { ariaLabel: t('In maintenance') }, Array.from({ length: Math.max(spare, now) + 1 }, (_, i) => h('option', { value: String(i), selected: i === now }, String(i))));
    return h('details', { className: 'rv-depot', open: now > 0 },
      h('summary', {}, t('Depot and fleet')),
      h('p', { className: 'p-note' }, t('At the busiest time the timetable leaves {n} of its trains in the depot. An extra trip takes one from there, and so does a trip whose own train is late; those in maintenance can’t run. Changes restart the simulation.', { n: spare })),
      h('label', {}, t('In maintenance'), list),
      h('div', { className: 'chips' }, h('button', { type: 'button', className: 'btn fleet-apply', onclick: () => ctx.setRepair(code, Number(list.value)) }, t('Apply fleet'))));
  }

  // ---------------- A depot ----------------

  let shown = null; // { id, day, chart }: the picture of the day is drawn again only every ten minutes

  // How many are inside from four in the morning to four the next.
  function stockGraph(id, now0) {
    const [H, TOP, BOTTOM] = [74, 6, 58];
    const from = Math.floor((now0 - FLEET.day) / DAY) * DAY + FLEET.day;
    const slot = Math.floor(now0 / 600);
    if (shown?.id === id && shown.slot === slot) return shown.svg.cloneNode(true);
    const X = (time) => 2 + ((time - from) / DAY) * (W - 4);
    const inside = [];
    for (let x = 0; x <= DAY; x += 600) inside.push((ctx.fleet.stockAt(from + x).get(id) ?? []).reduce((sum, v) => sum + v.inside, 0));
    const max = Math.max(1, ...inside);
    const Y = (n) => BOTTOM - (n / max) * (BOTTOM - TOP);
    let d = `M${f1(X(from))},${BOTTOM}`;
    inside.forEach((n, i) => (d += `L${f1(X(from + i * 600))},${f1(Y(n))}`));
    const svg = graph('depot-day', H, t('Inside through the day: {min} to {max}', { min: Math.min(...inside), max }),
      `<path class="area" d="${d}L${f1(X(from + DAY))},${BOTTOM}Z"/><path class="edge" d="${d.replace(/^M[^L]+L/, 'M')}"/><line class="axis" x1="2" x2="${W - 2}" y1="${BOTTOM}" y2="${BOTTOM}"/><text class="top" x="4" y="${TOP + 8}">${max}</text>${hours(from, from + DAY, X, now0, TOP, BOTTOM, H)}`);
    shown = { id, slot, svg };
    return svg.cloneNode(true);
  }

  const moves = (id, now0, out) => {
    const list = ctx.fleet.movesFrom(id, now0, out, 4);
    return h('section', {},
      h('h3', {}, t(out ? 'Next out' : 'Next in')),
      list.length
        ? h('ol', { className: 'rider-steps' }, list.map((x) => {
            const { stops } = x.trip.svc.profile;
            const running = ctx.vehicle(x.key);
            const name = t('{vehicle} {n}', { vehicle: vehicleName(vehicleOf(x.line)), n: x.n });
            const later = Math.floor(x.at / DAY) > Math.floor(now0 / DAY) ? h('span', { className: 'muted' }, t('tomorrow'), ' ') : null;
            return row(x.at, '', later, badge(x.line.code), ' ', running ? h('button', { type: 'button', className: 'link', dataset: { trip: x.key } }, name) : name,
              h('span', { className: 'muted' }, out ? ` → ${stops[0].station.name} ${hhmm(x.trip.start)}` : ` ← ${stops.at(-1).station.name} ${hhmm(x.trip.end)}`));
          }))
        : h('p', { className: 'muted' }, t('None in the next hours.')));
  };

  function renderDepotLive(id) {
    const now0 = ctx.now();
    const byLine = new Map(); // (the patterns of a line together)
    for (const { g, inside, trains } of ctx.fleet.stockAt(now0).get(id) ?? []) {
      const x = byLine.get(g.line) ?? byLine.set(g.line, { inside: 0, trains: 0 }).get(g.line);
      x.inside += inside;
      x.trains += trains;
    }
    const all = [...byLine.values()];
    const inside = all.reduce((sum, x) => sum + x.inside, 0);
    const trains = all.reduce((sum, x) => sum + x.trains, 0);
    return [
      h('div', { className: 'stats-grid' }, stat(t('Inside now'), String(inside)), stat(t('Out on the line'), String(trains - inside))),
      h('ul', { className: 'depot-lines' }, [...byLine].map(([line, x]) =>
        h('li', {}, h('button', { type: 'button', className: 'line-link', dataset: { line: line.code }, title: line.name, ariaLabel: line.name }, badge(line.code), line.code !== lineLabel(line.code) && [...byLine.keys()].some((x) => x !== line && lineLabel(x.code) === lineLabel(line.code)) ? h('span', { className: 'muted' }, stationName(line.stationIds.at(-1))) : null),
          h('div', { className: 'bar' }, h('div', { className: 'bar-fill', style: { width: `${x.trains ? (x.inside / x.trains) * 100 : 0}%`, background: line.color } })),
          h('span', { className: 'num' }, t('{n} of {total}', { n: x.inside, total: x.trains }))))),
      moves(id, now0, true),
      moves(id, now0, false),
      h('section', {}, h('h3', {}, t('Inside through the day')), stockGraph(id, now0)),
    ];
  }

  function showDepot(id) {
    const depot = ctx.depots.depots[id];
    const lines = ctx.fleet.linesOf(id);
    hub.liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({ title: depotName(depot), badges: uniqueByLabel(lines).map(badge), sub: t(depot.tracks?.length ? 'Where its trains are kept when they aren’t needed' : 'Where its buses are kept when they aren’t needed'), back: true }),
      hub.liveEl,
      h('p', { className: 'p-note muted' }, t('Which train goes in or out when follows from the timetable: at each end of a line the first one in is the first one out, and one that would wait long goes to the depot.')),
    );
    patch(hub.liveEl, renderDepotLive(id));
  }
}
