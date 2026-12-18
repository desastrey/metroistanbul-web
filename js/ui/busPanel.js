// The İETT bus panel (sidePanel.js view { kind: 'bus', code, busId }): one bus line as far as
// the simulation knows it, its links between rail stations (data/buses.json, sim/buses.js).
//
//   - this bus (busId: one clicked on the map, busFleet.js): where it is, its next station and
//     when it gets to its last, with Follow;
//   - how often one comes now, the buses on the way, today's, how much longer than at a weekday
//     noon traffic makes a trip now, and how many rail passengers took one this hour;
//   - each way: the rail stations it passes (within 300 m), how far along at this hour's pace,
//     and the next bus there and the one after (İETT's timetable, stretched by the traffic);
//     with All stops (remembered), its bus stops between them by name too (data/busstops.json,
//     ctx.busStopsOf(link): fetched the first time, the rail stations alone until it comes);
//   - buses an hour today, one way up and the other down, and how long a trip takes by the
//     hour it sets off.
//
// createBusView(deps) -> { head(v), actions(v), live(v), charts(v), notes() }: sidePanel.js puts
// them together (live and charts kept up by refresh()). deps are sidePanel.js's own helpers.
//
// busNextStop(link, stops, dep, t) -> { q, in } | null: the stop of its path (stops: busStopsOf)
// a bus that left the first station at dep comes to next at t, and the seconds until it does.
//
// busTitle("KADIKÖY - KİRAZLITEPE") -> "Kadıköy – Kirazlıtepe" (İETT gives names in capitals).
// busLinks(network, code) -> its links, outbound ("G") first.

import { busBoard, busBoardAt, busesInHour, busPace, busRoom } from '../sim/buses.js';
import { DAY } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { formatCount, formatEta } from './labels.js';
import { t, tn, tp, weekdayName } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const hhmm = (x) => formatClock(x).slice(0, 5);
const pad2 = (n) => String(n).padStart(2, '0');
const mins = (s) => Math.max(1, Math.round(s / 60));
const weekdayOf = (x) => ((Math.floor(x / DAY) % 7) + 7) % 7;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function busTitle(name) {
  if (!name) return null;
  return name
    .toLocaleLowerCase('tr')
    .replace(/(^|[\s/.(-])(\p{L})/gu, (_, a, c) => a + c.toLocaleUpperCase('tr'))
    .replace(/ - /g, ' – ');
}

export function busNextStop(link, stops, dep, t) {
  if (!stops) return null;
  const pace = busPace(link, dep);
  const e = (t - dep) / pace; // (seconds along at a weekday noon)
  const q = stops.secs.findIndex((s) => s > e);
  return q < 0 ? null : { q, in: (stops.secs[q] - e) * pace };
}

// Every stop each way or the rail stations alone (remembered).
const STOPS_KEY = 'metroistanbul.busStops';
let allStops = (() => {
  try {
    return localStorage.getItem(STOPS_KEY) === '1';
  } catch {
    return false;
  }
})();
function setAllStops(on) {
  allStops = on;
  try {
    localStorage.setItem(STOPS_KEY, on ? '1' : '0');
  } catch {
    // (not remembered)
  }
}

const DIR_ORDER = { G: 0, D: 1 };
export const busLinks = (network, code) => (network.buses ?? []).filter((l) => l.code === code).sort((a, b) => (DIR_ORDER[a.dir] ?? 2) - (DIR_ORDER[b.dir] ?? 2));

// Minutes between its buses around time t: the departures from its first station within half an
// hour either side (İETT's timetable), or null with fewer than two.
export function busGap(link, t) {
  const times = [];
  for (let b = busBoard(link, 0, t - 1800, 3600); b && b.time <= t + 1800 && times.length < 40; b = busBoard(link, 0, b.time + 1, 3600)) times.push(b.time);
  return times.length >= 2 ? (times.at(-1) - times[0]) / (times.length - 1) / 60 : null;
}

export function createBusView({ h, header, stat, stationLink, stationBadges, busBadge, count, pct, loadColor, ctx, handlers, refresh }) {
  const { stations } = ctx.network;
  const lastOf = (link) => stations.get(link.stops.at(-1)[0]);
  const dirName = (link) => `→ ${lastOf(link).name}`;
  const nameOf = (code) => busTitle(ctx.busNames?.()[code]) ?? t('İETT bus {code}', { code });
  // (the panel's own links, worked out once a view)
  let cached = { code: null, links: [] };
  const linksOf = (code) => {
    if (cached.code !== code) cached = { code, links: busLinks(ctx.network, code) };
    return cached.links;
  };

  function head(v) {
    const links = linksOf(v.code);
    const ids = new Set(links.flatMap((l) => l.stops.map(([id]) => id)));
    return header({
      title: nameOf(v.code),
      badges: [busBadge(v.code, false)],
      sub: t('İETT bus · {n} rail stations on its way', { n: ids.size }),
      back: true,
    });
  }

  function actions(v) {
    if (!v.busId) return null;
    const on = ctx.following?.() === v.busId;
    return h(
      'div',
      { className: 'p-actions' },
      h(
        'button',
        {
          type: 'button',
          className: `btn${on ? ' on' : ''}`,
          ariaPressed: String(on),
          onclick: () => {
            handlers.onFollow?.(on ? null : v.busId);
            handlers.onSelectBus?.(v.code, v.busId, { frame: false });
          },
        },
        t(on ? 'Stop following' : 'Follow this bus'),
      ),
    );
  }

  // ---- Live: this bus, now, and each way ----

  function thisBus(v, buses, now0) {
    if (!v.busId) return null;
    const bus = buses.find((b) => b.id === v.busId);
    if (!bus) return h('section', { className: 'p-first' }, h('h3', {}, t('This bus')), h('p', { className: 'muted' }, t('This vehicle has finished its trip.')));
    const last = lastOf(bus.link);
    const slower = busPace(bus.link, bus.dep) - 1;
    // Its next bus stop, when that isn't the next station's.
    const stops = ctx.busStopsOf?.(bus.link);
    const stop = busNextStop(bus.link, stops, bus.dep, now0);
    const before = stop && stop.q < (stops.rail.get(bus.next.id) ?? -1);
    return h(
      'section',
      { className: 'p-first' },
      h('h3', {}, t('This bus')),
      h('div', { className: 'p-next' }, dirName(bus.link)),
      h('div', {}, tp('Between {a} and {b}', { a: stationLink(bus.at), b: stationLink(bus.next) })),
      before ? h('div', { className: 'p-meta' }, t('Next stop: {name} · {eta}', { name: busTitle(stops.names[stop.q]), eta: formatEta(stop.in) })) : null,
      h('div', { className: 'p-meta' }, t(before ? 'Next station: {name} · {eta}' : 'Next: {name} · {eta}', { name: bus.next.name, eta: formatEta(bus.nextIn) })),
      h(
        'div',
        { className: 'p-meta' },
        t('At {name} at {time}', { name: last.name, time: hhmm(bus.arrive) }) + (slower >= 0.05 ? t(' · {p}% slower than at noon in traffic', { p: Math.round(slower * 100) }) : ''),
      ),
    );
  }

  // "Now: a bus every 6 min" / "Not running now · first bus at Sat 06:10".
  function status(links, now0) {
    const gaps = links.map((l) => busGap(l, now0)).filter((g) => g !== null);
    const soon = links.map((l) => busBoard(l, 0, now0, 2 * DAY)?.time).filter((x) => x !== undefined);
    // (running now: buses either side of now, the next one within half an hour)
    if (gaps.length && soon.some((x) => x - now0 <= 1800)) return h('p', { className: 'p-status' }, t('Now: a {vehicle} every {n} min', { vehicle: t('bus'), n: Math.max(1, Math.round(Math.min(...gaps))) }));
    const firsts = soon;
    if (!firsts.length) return h('p', { className: 'p-status closed' }, t('Not running now · first {vehicle} not in the next two days', { vehicle: t('bus') }));
    const first = Math.min(...firsts);
    const day = weekdayOf(first) !== weekdayOf(now0) ? `${weekdayName(weekdayOf(first))} ` : '';
    return h('p', { className: 'p-status closed' }, t('Not running now · first {vehicle} at {time}', { vehicle: t('bus'), time: `${day}${hhmm(first)}` }));
  }

  function figures(code, links, buses, now0) {
    const today = links.reduce((sum, l) => {
      const start = Math.floor(now0 / DAY) * DAY;
      let n = 0;
      for (let hr = 0; hr < 24; hr++) n += busesInHour(l, start + hr * 3600);
      return sum + n;
    }, 0);
    // Traffic: how much longer than at a weekday noon a bus leaving now takes (the slower way).
    const pace = Math.max(...links.map((l) => busPace(l, now0)));
    const traffic = Math.round((pace - 1) * 100);
    // Rail passengers who took it this hour (real people: the room they took × the room).
    const riders = links.reduce((sum, l) => sum + ctx.passengers.busFill(l, now0) * busRoom(l, now0), 0);
    return h(
      'div',
      { className: 'stats-grid' },
      stat(t('Buses on the way'), count(`bus.${code}.on`, buses.length)),
      stat(t('Buses today, both ways'), formatCount(today)),
      stat(t('Trip time vs. a weekday noon'), traffic > 0 ? t('+{p}%', { p: traffic }) : traffic < 0 ? t('−{p}%', { p: -traffic }) : '±0'),
      stat(t('Rail passengers this hour'), count(`bus.${code}.riders`, Math.round(riders / 5) * 5)),
    );
  }

  // One way: its rail stations down a line, each with how far along it is at this hour's pace
  // and the next two buses there.
  function direction(link, v, buses, now0) {
    const pace = busPace(link, now0);
    const gap = busGap(link, now0);
    const first = busBoard(link, 0, now0, 2 * DAY);
    const fill = ctx.passengers.busFill(link, now0);
    const meta = [
      gap !== null && first && first.time - now0 <= 1800
        ? t('a bus every {n} min now', { n: Math.max(1, Math.round(gap)) })
        : first
          ? t('next from {name} at {time}', { name: stations.get(link.stops[0][0]).name, time: `${weekdayOf(first.time) !== weekdayOf(now0) ? `${weekdayName(weekdayOf(first.time))} ` : ''}${hhmm(first.time)}` })
          : t('no bus in the next two days'),
      t('{n} min end to end', { n: mins(link.stops.at(-1)[1] * pace) }),
    ].join(' · ');
    // The bus clicked, if it goes this way: shown at the station it comes to next (with every
    // stop, at the stop).
    const mine = v.busId ? buses.find((b) => b.id === v.busId && b.link === link) : null;
    const stops = ctx.busStopsOf?.(link);
    const railAt = stops ? link.stops.map(([id]) => stops.rail.get(id)) : null;
    const known = railAt && railAt.every((q, i) => q !== undefined && (i === 0 || q > railAt[i - 1]));
    const every = known && allStops;
    const myStop = every && mine ? busNextStop(link, stops, mine.dep, now0) : null;
    const base = link.stops[0][1]; // (a first station closed: from the next)
    const off = (sec) => `+${mins((sec - base) * pace)}`;
    const when = (b) => (b.time - now0 > 3600 ? hhmm(b.time) : formatEta(b.time - now0));
    const whenCell = (next, after) =>
      h(
        'div',
        { className: `bs-when${next && next.time - now0 < 90 ? ' soon' : ''}` },
        h('span', { className: 'bs-eta' }, next ? when(next) : '—'),
        after ? h('span', { className: 'bs-then' }, t('then {time}', { time: when(after) })) : null,
      );
    const thisBusTag = (eta) => h('span', { className: 'bs-this' }, t('this bus · {eta}', { eta: formatEta(eta) }));
    const stationRow = (i) => {
      const st = stations.get(link.stops[i][0]);
      const next = busBoard(link, i, now0, 3 * 3600);
      const after = next ? busBoard(link, i, next.time + 1, 3 * 3600) : null;
      const here = every ? myStop?.q === railAt[i] : mine && mine.next === st;
      const stopName = every ? busTitle(stops.names[railAt[i]]) : null;
      return h(
        'li',
        { className: `bs-row${here ? ' bs-here' : ''}` },
        h('span', { className: 'bs-off' }, i === 0 ? '' : off(link.stops[i][1])),
        h('span', { className: 'bs-dot', ariaHidden: 'true' }),
        h(
          'div',
          { className: 'bs-name' },
          stationLink(st),
          h('span', { className: 'p-badges' }, stationBadges(st)),
          stopName && stopName.toLocaleLowerCase('tr') !== st.name.toLocaleLowerCase('tr') ? h('span', { className: 'bs-stop-of' }, t('stop: {name}', { name: stopName })) : null,
          here ? thisBusTag(every ? myStop.in : mine.nextIn) : null,
        ),
        whenCell(next, after),
      );
    };
    // A bus stop between stations (every stop shown).
    const stopRow = (q) => {
      const next = busBoardAt(link, stops.secs[q], now0, 3 * 3600);
      const after = next ? busBoardAt(link, stops.secs[q], next.time + 1, 3 * 3600) : null;
      const here = myStop?.q === q;
      return h(
        'li',
        { className: `bs-row bs-stop${here ? ' bs-here' : ''}` },
        h('span', { className: 'bs-off' }, off(stops.secs[q])),
        h('span', { className: 'bs-dot', ariaHidden: 'true' }),
        h('div', { className: 'bs-name' }, h('span', {}, busTitle(stops.names[q])), here ? thisBusTag(myStop.in) : null),
        whenCell(next, after),
      );
    };
    // The stops between two stations, folded: "5 stops", opening every stop.
    const gapRow = (n) =>
      h(
        'li',
        { className: 'bs-row bs-gap' },
        h('span', { className: 'bs-off' }),
        h('span', { className: 'bs-dot', ariaHidden: 'true' }),
        h(
          'button',
          {
            type: 'button',
            className: 'bs-more',
            onclick: () => {
              setAllStops(true);
              refresh?.();
            },
          },
          tn(n, '{n} stop', '{n} stops'),
        ),
      );
    const rows = [];
    if (every) {
      for (let q = railAt[0], i = 0; q <= railAt.at(-1); q++) {
        if (q === railAt[i]) for (; q === railAt[i]; i++) rows.push(stationRow(i));
        else rows.push(stopRow(q));
      }
    } else {
      link.stops.forEach((_, i) => {
        rows.push(stationRow(i));
        const n = known && i < railAt.length - 1 ? railAt[i + 1] - railAt[i] - 1 : 0;
        if (n > 0) rows.push(gapRow(n));
      });
    }
    const toggle = known
      ? h(
          'button',
          {
            type: 'button',
            className: 'bs-toggle',
            ariaPressed: String(every),
            onclick: () => {
              setAllStops(!allStops);
              refresh?.();
            },
          },
          every ? t('Stations only') : t('All {n} stops', { n: railAt.at(-1) - railAt[0] + 1 }),
        )
      : null;
    return h(
      'section',
      {},
      h('div', { className: 'bs-head' }, h('h3', { className: 'bs-dir' }, dirName(link)), toggle),
      h('p', { className: 'p-meta bs-meta' }, meta),
      fill >= 1
        ? h('p', { className: 'p-meta bs-full' }, t('Full for rail passengers this hour: those who don’t fit go another way.'))
        : fill > 0.05
          ? h('div', { className: 'bs-fill', title: t('{p}% of its room for rail passengers taken this hour', { p: Math.round(fill * 100) }) },
              h('div', { className: 'bar' }, h('div', { className: 'bar-fill', style: { width: `${Math.min(100, fill * 100)}%`, background: loadColor(fill) } })),
              h('span', { className: 'muted' }, t('{p}% of its room for rail passengers taken this hour', { p: Math.round(fill * 100) })),
            )
          : null,
      h('ol', { className: `bus-stops${every ? ' every' : ''}` }, rows),
    );
  }

  function live(v) {
    const now0 = ctx.now();
    const links = linksOf(v.code);
    if (!links.length) return [h('p', { className: 'muted' }, t('This bus line isn’t in the simulation.'))];
    const buses = ctx.busesOf?.(v.code) ?? [];
    return [thisBus(v, buses, now0), status(links, now0), figures(v.code, links, buses, now0), ...links.map((l) => direction(l, v, buses, now0))];
  }

  // ---- Charts: today hour by hour ----

  // Buses an hour today: the first way up, the other down (or one way, up), a line at now.
  function tripsChart(links, now0) {
    const W = 288;
    const H = links.length > 1 ? 92 : 56;
    const pad = { l: 2, r: 2, t: 4, b: 14 };
    const start = Math.floor(now0 / DAY) * DAY;
    const per = links.map((l) => Array.from({ length: 24 }, (_, hr) => busesInHour(l, start + hr * 3600)));
    const max = Math.max(1, ...per.flat());
    const bw = (W - pad.l - pad.r) / 24;
    const X = (hr) => pad.l + hr * bw;
    const mid = links.length > 1 ? pad.t + (H - pad.t - pad.b) / 2 : H - pad.b;
    const half = links.length > 1 ? (H - pad.t - pad.b) / 2 - 1 : H - pad.t - pad.b;
    const nowH = (now0 - start) / 3600;
    let cols = '';
    for (let hr = 0; hr < 24; hr++) {
      const tip = [`${pad2(hr)}:00–${pad2((hr + 1) % 24)}:00`, ...links.map((l, k) => `${dirName(l)}: ${formatCount(per[k][hr])}`)].join(' · ');
      const up = (per[0][hr] / max) * half;
      const down = links.length > 1 ? (per[1][hr] / max) * half : 0;
      cols += `<g class="bc-hr${hr === Math.floor(nowH) ? ' now' : ''}"><rect class="hit" x="${X(hr).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - pad.b}"/>`;
      if (up > 0) cols += `<rect class="bc-a" x="${(X(hr) + 1).toFixed(1)}" y="${(mid - up).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${up.toFixed(1)}" rx="1.5"/>`;
      if (down > 0) cols += `<rect class="bc-b" x="${(X(hr) + 1).toFixed(1)}" y="${(mid + 1).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${down.toFixed(1)}" rx="1.5"/>`;
      cols += `<title>${esc(tip)}</title></g>`;
    }
    const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${pad2(hr)}</text>`).join('');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'bus-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Buses an hour today'));
    svg.innerHTML = `${cols}<line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${mid.toFixed(1)}" y2="${mid.toFixed(1)}"/><line class="now-line" x1="${X(nowH).toFixed(1)}" x2="${X(nowH).toFixed(1)}" y1="${pad.t}" y2="${H - pad.b}"/>${ticks}`;
    return svg;
  }

  // Minutes end to end by the hour a bus sets off today: a step line each way (the second dashed).
  function paceChart(links, now0) {
    const W = 288;
    const H = 70;
    const pad = { l: 30, r: 4, t: 8, b: 14 };
    const start = Math.floor(now0 / DAY) * DAY;
    const per = links.map((l) => Array.from({ length: 24 }, (_, hr) => (l.stops.at(-1)[1] * busPace(l, start + hr * 3600)) / 60));
    const all = per.flat();
    const lo = Math.floor(Math.min(...all) * 0.9);
    const hi = Math.max(lo + 5, Math.ceil(Math.max(...all)));
    const bw = (W - pad.l - pad.r) / 24;
    const X = (hr) => pad.l + hr * bw;
    const Y = (m) => pad.t + (1 - (m - lo) / (hi - lo)) * (H - pad.t - pad.b);
    const nowH = (now0 - start) / 3600;
    const lines = per
      .map((vals, k) => {
        const d = vals.map((m, hr) => `${hr ? 'H' : 'M'}${X(hr).toFixed(1)}${hr ? '' : `,${Y(m).toFixed(1)}`}V${Y(m).toFixed(1)}H${X(hr + 1).toFixed(1)}`).join('');
        return `<path class="pc-line pc-${k ? 'b' : 'a'}" d="${d}"/>`;
      })
      .join('');
    const hr0 = Math.min(23, Math.floor(nowH));
    const dots = per.map((vals, k) => `<circle class="pc-dot pc-${k ? 'b' : 'a'}" cx="${(X(hr0) + bw / 2).toFixed(1)}" cy="${Y(vals[hr0]).toFixed(1)}" r="3"/>`).join('');
    let hits = '';
    for (let hr = 0; hr < 24; hr++) {
      const tip = [`${pad2(hr)}:00`, ...links.map((l, k) => `${dirName(l)}: ${t('{n} min', { n: Math.round(per[k][hr]) })}`)].join(' · ');
      hits += `<rect class="hit" x="${X(hr).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - pad.b}"><title>${esc(tip)}</title></rect>`;
    }
    const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${pad2(hr)}</text>`).join('');
    const yTicks = [hi, lo].map((m) => `<text class="tick" x="${pad.l - 4}" y="${(Y(m) + 3.5).toFixed(1)}" text-anchor="end">${esc(t('{n} min', { n: m }))}</text><line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(m).toFixed(1)}" y2="${Y(m).toFixed(1)}"/>`).join('');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'bus-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Trip time by the hour it sets off'));
    svg.innerHTML = `${yTicks}${lines}<line class="now-line" x1="${X(nowH).toFixed(1)}" x2="${X(nowH).toFixed(1)}" y1="${pad.t}" y2="${H - pad.b}"/>${dots}${hits}${ticks}`;
    return svg;
  }

  const key = (links, cls) =>
    h('div', { className: 'bc-key' }, links.map((l, k) => h('span', {}, h('i', { className: `${cls}-${k ? 'b' : 'a'}`, ariaHidden: 'true' }), dirName(l))));

  function charts(v) {
    const links = linksOf(v.code);
    if (!links.length) return [];
    const now0 = ctx.now();
    return [
      h(
        'section',
        {},
        h('h3', {}, t('Buses an hour today ({day})', { day: weekdayName(weekdayOf(now0)) })),
        tripsChart(links, now0),
        key(links, 'bc'),
      ),
      h('section', {}, h('h3', {}, t('Trip time by the hour it sets off')), paceChart(links, now0), key(links, 'pc')),
    ];
  }

  const notes = () =>
    h(
      'p',
      { className: 'p-note muted' },
      t('Times from İETT’s timetable (GTFS), stretched by İBB’s traffic for the hour a bus sets off (April 2024). Its stops from the first rail station on its way to the last, the stations within 300 m of a stop with their lines: in the simulation people take it between those stations where it is clearly quicker than the train, as many as its buses have room for on top of their own riders.'),
    );

  return { head, actions, live, charts, notes };
}
