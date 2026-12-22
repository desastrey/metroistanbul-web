// The İETT panels (sidePanel.js): a bus line stop by stop, { kind: 'bus', code, busId, way, pattern },
// and a bus stop, { kind: 'stop', stop } (busnet.js's number of it). All of it İETT's timetable, in the
// traffic of the hour a bus sets off (sim/busnet.js, sim/busTimes.js).
//
// A line:
//   - this bus (busId: one clicked on the map, busFleet.js): its next stop and when it gets to its
//     last, with Follow; the list below then has its own times, the stops behind it faded;
//   - how often one comes now, the buses on the way and today's, how much longer than at a weekday
//     noon a trip takes now, and how many rail passengers took one this hour (sim/buses.js);
//   - one way or the other (way), its busiest variant or another one (pattern): every stop, how far
//     along it is, the rail stations beside it, the next bus there and the one after, of any variant;
//   - buses an hour today, one way up and the other down, and how long a trip takes by the hour it
//     sets off.
// A stop: the next buses of every line that calls there, the stations around it, the other stops of
// its name.
//
// createBusViews(deps) -> { line: { head(v), actions(v), live(v), pick(v), way(v), charts(v), notes() },
//   stop: { head(v), actions(v), live(v), notes(v) }, rows }: vehicles.js puts them together and keeps
// all but head, actions and notes up to date (pick on its own: a list being chosen from must not be
// drawn again under the pointer). deps are the side panel's own helpers. rows(list, now0, { more }) -> departures as the station panel shows them (boardAt's list).

import { busRoom } from '../sim/buses.js';
import { busNet, busTitle } from '../sim/busnet.js';
import { boardAt, busesOn, callsGap, departures, lineCalls, metresOf, nextCalls, shownWay, stationsAt } from '../sim/busTimes.js';
import { walkLinks } from '../sim/points.js';
import { DAY } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { formatCount, formatEta } from './labels.js';
import { readable } from './chartKeys.js';
import { signed } from './dom.js';
import { lang, t, tn, weekdayName } from './i18n.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const hhmm = (x) => formatClock(x).slice(0, 5);
const pad2 = (n) => String(n).padStart(2, '0');
const mins = (s) => Math.max(1, Math.round(s / 60));
const weekdayOf = (x) => ((Math.floor(x / DAY) % 7) + 7) % 7;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const byCode = (a, b) => a.localeCompare(b, 'tr', { numeric: true });
const SOON = 8; // lines in a list of departures; the others as badges,
const MORE = 30; // so many of them at most
const WALK_TO_RAIL = 900; // s: the stations near a stop

export function createBusViews({ h, header, stat, stationLink, stopLink, stationBadges, busBadge, count, ico, ctx, handlers, refresh }) {
  const { stations } = ctx.network;
  const when = (time, now0) => (time - now0 > 3600 ? hhmm(time) : formatEta(time - now0));
  const dayBefore = (time, now0) => (weekdayOf(time) !== weekdayOf(now0) ? `${weekdayName(weekdayOf(time))} ` : '');
  const nameOf = (net, stop) => net.title(net.name[stop]);
  const stopsOf = (net, p) => Array.from(net.seqStop.subarray(net.pStart[p], net.pStart[p + 1]));
  const headOf = (net, p) => `→ ${net.title(net.pHead[p]) || nameOf(net, net.seqStop[net.pStart[p + 1] - 1])}`;

  // ---------------- Departures ----------------
  // One row a way of a line: its next bus and the ones after. from: the stop it leaves from too.
  function rows(list, now0, { more = 'Also:', from = false, all = false } = {}) {
    const net = busNet();
    const shown = all ? list : list.slice(0, SOON);
    const codes = new Set(shown.map((x) => net.lines[x.line].code));
    const rest = [...new Set(list.slice(shown.length).map((x) => net.lines[x.line].code))].filter((c) => !codes.has(c)).sort(byCode);
    return [
      h('ul', { className: 'arrivals' }, shown.map(({ line, stop, calls, next: [next, ...after] }) =>
        h('li', { className: 'arr' },
          h('span', { className: 'arr-line' }, busBadge(net.lines[line].code)),
          h('div', { className: 'arr-dir' }, signed(headOf(net, (next ?? { pattern: calls[0][0] }).pattern))),
          h('div', { className: `arr-when${next && next.time - now0 < 90 ? ' soon' : ''}` }, h('span', { className: 'arr-eta' }, next ? when(next.time, now0) : '—')),
          h('div', { className: 'arr-meta' },
            after.map((x) => h('span', { className: 'chip' }, when(x.time, now0))),
            from ? h('span', { className: 'arr-other' }, stopLink(stop)) : null)))),
      rest.length
        ? h('p', { className: 'p-meta bus-more' }, t(more), ' ', h('span', { className: 'bus-badges' }, rest.slice(0, MORE).map((c) => busBadge(c)), rest.length > MORE ? h('span', {}, t('and {n} more', { n: rest.length - MORE })) : null))
        : null,
    ];
  }

  // ---------------- A line ----------------

  // What the panel shows of it: the way asked for, or the one of the bus clicked, or the first;
  // the variant asked for, or its busiest today.
  let memo = { key: null };
  function shown(v) {
    const net = busNet();
    const now0 = ctx.now();
    const key = `${v.code}|${v.way}|${v.pattern}|${v.busId}|${Math.floor(now0 / DAY)}`;
    if (memo.key === key && memo.net === net) return memo;
    const s = shownWay(net, v, now0);
    if (!s) return null;
    const stops = stopsOf(net, s.p);
    memo = { key, net, ...s, stops, metres: metresOf(net, s.p), calls: lineCalls(net, s.way.patterns), rail: stationsAt(net, stops, stations) };
    return memo;
  }
  const lastIndex = (net, p) => net.pStart[p + 1] - 1;
  const mineOf = (v, buses) => (v.busId ? buses.find((b) => b.id === v.busId) ?? null : null);
  // How much longer than at a weekday noon a trip setting off then takes.
  function pace(net, p, dep) {
    net.prepare(dep);
    return net.noon[lastIndex(net, p)] > 0 ? net.offset(lastIndex(net, p), dep) / net.noon[lastIndex(net, p)] : 1;
  }
  const railLinks = (code) => (ctx.network.buses ?? []).filter((l) => l.code === code);

  const line = {
    head(v) {
      const net = busNet();
      const l = net?.lines[net.lineOf(v.code) ?? -1];
      const s = shown(v);
      const all = s && new Set(s.ways.flatMap((w) => stopsOf(net, w.patterns[0])));
      return header({
        title: (l && busTitle(l.name)) || t('İETT bus {code}', { code: v.code }),
        badges: [busBadge(v.code, false)],
        sub: s ? t('İETT bus · {n} stops', { n: all.size }) : t('İETT bus'),
        back: true,
      });
    },
    actions(v) {
      if (!v.busId) return null;
      const on = ctx.following?.() === v.busId;
      return h('div', { className: 'p-actions' },
        h('button', {
          type: 'button', className: `btn${on ? ' on' : ''}`, ariaPressed: String(on),
          onclick: () => {
            handlers.onFollow?.(on ? null : v.busId);
            handlers.onSelectBus?.(v.code, v.busId, { frame: false });
          },
        }, t(on ? 'Stop following' : 'Follow this bus')));
    },
    live(v) {
      if (!busNet()) return [h('p', { className: 'muted' }, t('Loading İETT’s bus lines…'))];
      const s = shown(v);
      if (!s) return [h('p', { className: 'muted' }, t('İETT’s schedule has no such bus line.'))];
      const now0 = ctx.now();
      const buses = ctx.busesOf(v.code);
      return [thisBus(v, s, mineOf(v, buses), now0), status(s, now0), figures(v, s, buses, now0)];
    },
    // Which way, and which of its variants that run today.
    pick(v) {
      const s = busNet() && shown(v);
      if (!s) return [];
      const { net, p } = s;
      const now0 = ctx.now();
      const kinds = s.way.patterns.filter((q) => q === p || busesOn(net, q, now0));
      const label = (q) => `${nameOf(net, net.seqStop[net.pStart[q]])} → ${nameOf(net, net.seqStop[lastIndex(net, q)])} · ${tn(lastIndex(net, q) - net.pStart[q] + 1, '{n} stop', '{n} stops')} · ${tn(busesOn(net, q, now0), '{n} bus today', '{n} buses today')}`;
      return [
        s.ways.length > 1
          ? h('div', { className: 'bs-ways', role: 'group', ariaLabel: t('Which way') }, s.ways.map((w) =>
              h('button', { type: 'button', className: `btn${w === s.way ? ' on' : ''}`, ariaPressed: String(w === s.way), onclick: () => choose(v, { way: w.way }) }, signed(headOf(net, w.patterns[0])))))
          : h('h3', { className: 'bs-dir' }, signed(headOf(net, s.way.patterns[0]))),
        kinds.length > 1
          ? h('select', { className: 'lp-period bs-variant', ariaLabel: t('Its variants'), onchange: (e) => choose(v, { pattern: Number(e.target.value) }) },
              kinds.map((q) => h('option', { value: String(q), defaultSelected: q === p }, label(q))))
          : null,
      ];
    },
    way(v) {
      const s = busNet() && shown(v);
      return s ? way(s, v.busId ? mineOf(v, ctx.busesOf(v.code)) : null, ctx.now()) : [];
    },
    charts(v) {
      const s = busNet() && shown(v);
      if (!s) return [];
      const now0 = ctx.now();
      const key = (cls) => h('div', { className: 'bc-key' }, s.ways.slice(0, 2).map((w, k) => h('span', {}, h('i', { className: `${cls}-${k ? 'b' : 'a'}`, ariaHidden: 'true' }), signed(headOf(s.net, w.patterns[0])))));
      return [
        h('section', {}, h('h3', {}, t('Buses an hour today ({day})', { day: weekdayName(weekdayOf(now0)) })), tripsChart(s, now0), key('bc')),
        h('section', {}, h('h3', {}, t('Trip time by the hour it sets off')), paceChart(s, now0), key('pc')),
      ];
    },
    notes: () => h('p', { className: 'p-note muted' }, t('By İETT’s schedule (GTFS, March 2026): it gives when a bus sets off and how long it takes, the times at the stops between are estimated, stretched by İBB’s traffic for that hour (April 2024). Not where the buses really are.')),
    shown,
  };

  function thisBus(v, s, bus, now0) {
    if (!v.busId) return null;
    if (!bus) return h('section', { className: 'p-first' }, h('h3', {}, t('This bus')), h('p', { className: 'muted' }, t('This vehicle has finished its trip.')));
    const { net } = s;
    const stops = stopsOf(net, bus.pattern);
    const slower = pace(net, bus.pattern, bus.dep) - 1;
    const arrive = bus.dep + net.offset(lastIndex(net, bus.pattern), bus.dep);
    return h('section', { className: 'p-first' },
      h('h3', {}, t('This bus')),
      h('div', { className: 'p-next' }, signed(headOf(net, bus.pattern))),
      h('div', { className: 'p-meta' }, bus.state === 'dwelling' ? t('Now at {name}', { name: nameOf(net, stops[bus.i - 1]) }) : t('Next: {name} · {eta}', { name: nameOf(net, stops[bus.i]), eta: formatEta(bus.nextIn) })),
      h('div', { className: 'p-meta' }, t('At {name} at {time}', { name: nameOf(net, stops.at(-1)), time: hhmm(arrive) }) + (slower >= 0.05 ? t(' · {p}% slower than at noon in traffic', { p: Math.round(slower * 100) }) : '')));
  }

  // "Now: a bus every 6 min" / "Not running now · first bus at Sat 06:10" (from the first stops).
  function status(s, now0) {
    const { net } = s;
    const starts = s.ways.map((w) => w.patterns.map((p) => [p, 0]));
    const gaps = starts.map((c) => callsGap(net, c, now0)).filter((g) => g !== null);
    const soon = starts.map((c) => nextCalls(net, c, now0, 1)[0]?.time).filter((x) => x !== undefined);
    if (gaps.length && soon.some((x) => x - now0 <= 1800)) return h('p', { className: 'p-status' }, t('Now: a {vehicle} every {n} min', { vehicle: t('bus'), n: mins(Math.min(...gaps)) }));
    if (!soon.length) return h('p', { className: 'p-status closed' }, t('Not running now · first {vehicle} not in the next two days', { vehicle: t('bus') }));
    const first = Math.min(...soon);
    if (first - now0 <= 3600) return h('p', { className: 'p-status' }, t('Next bus sets off at {time}', { time: hhmm(first) }));
    return h('p', { className: 'p-status closed' }, t('Not running now · first {vehicle} at {time}', { vehicle: t('bus'), time: `${dayBefore(first, now0)}${hhmm(first)}` }));
  }

  function figures(v, s, buses, now0) {
    const { net } = s;
    const today = s.ways.reduce((sum, w) => sum + w.patterns.reduce((a, p) => a + busesOn(net, p, now0), 0), 0);
    const traffic = Math.round((Math.max(...s.ways.map((w) => pace(net, w.patterns[0], now0))) - 1) * 100);
    // Rail passengers who took it this hour (real people: the room they took × the room).
    const links = railLinks(v.code);
    const riders = links.reduce((sum, l) => sum + ctx.passengers.busFill(l, now0) * busRoom(l, now0), 0);
    return h('div', { className: 'stats-grid' },
      stat(t('Buses on the way'), count(`bus.${v.code}.on`, buses.length)),
      stat(s.ways.length > 1 ? t('Buses today, both ways') : t('Buses today'), formatCount(today)),
      stat(t('Trip time vs. a weekday noon'), traffic > 0 ? t('+{p}%', { p: traffic }) : traffic < 0 ? t('−{p}%', { p: -traffic }) : '±0'),
      links.length ? stat(t('Rail passengers this hour'), count(`bus.${v.code}.riders`, Math.round(riders))) : null);
  }

  // Another way or variant: in place, and on the map.
  function choose(v, next) {
    Object.assign(v, { way: undefined, pattern: undefined }, next);
    ctx.showBusWay?.(v);
    refresh?.();
  }

  // One way: its stops down a line, each with how far along it is at this hour's pace and the next
  // two buses there; with a bus picked, when that one is at each.
  function way(s, mine, now0) {
    const { net, p, stops } = s;
    const here = mine && mine.pattern === p ? mine : null;
    const dep = here?.dep ?? now0;
    net.prepare(dep);
    const s0 = net.pStart[p];
    const last = stops.length - 1;
    const at = (i) => net.offset(s0 + i, dep);
    const gap = callsGap(net, s.way.patterns.map((q) => [q, 0]), now0);
    const meta = [
      gap !== null ? t('a bus every {n} min now', { n: mins(gap) }) : null,
      t('{n} min end to end', { n: mins(at(last)) }),
      t('{n} km', { n: (s.metres / 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 }) }),
      tn(stops.length, '{n} stop', '{n} stops'),
    ].filter(Boolean).join(' · ');
    const list = stops.map((stop, i) => {
      const [next, after] = here || i === last ? [] : nextCalls(net, s.calls.get(stop) ?? [], now0, 2, 3 * 3600);
      const rail = s.rail.get(i) ?? [];
      const time = here ? dep + at(i) : null;
      const gone = here && i < here.i;
      const now = here && i === (here.state === 'dwelling' ? here.i - 1 : here.i);
      return h('li', { className: `bs-row${gone ? ' bs-gone' : ''}${now ? ' bs-here' : ''}${rail.length ? ' bs-rail' : ''}` },
        h('span', { className: 'bs-off' }, i === 0 ? null : [h('span', { ariaHidden: 'true' }, `+${mins(at(i))}`), h('span', { className: 'sr-only' }, t('after {n} min', { n: mins(at(i)) }))]),
        h('span', { className: 'bs-dot', ariaHidden: 'true' }),
        h('div', { className: 'bs-name' },
          stopLink(stop),
          rail.slice(0, 3).map((st) => h('span', { className: 'p-badges', title: st.name }, stationBadges(st))),
          now ? h('span', { className: 'bs-this' }, t('this bus · {eta}', { eta: here.state === 'dwelling' ? hhmm(now0) : formatEta(here.nextIn) })) : null),
        here
          ? h('div', { className: 'bs-when' }, h('span', { className: 'bs-eta' }, hhmm(time)))
          : h('div', { className: `bs-when${next && next.time - now0 < 90 ? ' soon' : ''}` },
              i === last ? null : h('span', { className: 'bs-eta' }, next ? when(next.time, now0) : '—'),
              after ? h('span', { className: 'bs-then' }, t('then {time}', { time: when(after.time, now0) })) : null));
    });
    return [h('p', { className: 'p-meta bs-meta' }, meta), h('ol', { className: 'bus-stops' }, list)];
  }

  // ---- Charts: today hour by hour ----

  // How many set off in each hour of the day at t (those past midnight count in the hour they do).
  function hourly(net, patterns, t0) {
    const out = new Array(24).fill(0);
    const start = Math.floor(t0 / DAY) * DAY;
    for (const p of patterns) {
      for (const day of [start - DAY, start]) {
        for (const s of departures(net, p, day)) {
          const hour = Math.floor((day + s - start) / 3600);
          if (hour >= 0 && hour < 24) out[hour]++;
        }
      }
    }
    return out;
  }

  // The first way up, the other down (or one way, up), a line at now.
  function tripsChart(s, now0) {
    const ways = s.ways.slice(0, 2);
    const W = 288;
    const H = ways.length > 1 ? 92 : 56;
    const pad = { l: 2, r: 2, t: 4, b: 14 };
    const per = ways.map((w) => hourly(s.net, w.patterns, now0));
    const max = Math.max(1, ...per.flat());
    const bw = (W - pad.l - pad.r) / 24;
    const X = (hr) => pad.l + hr * bw;
    const mid = ways.length > 1 ? pad.t + (H - pad.t - pad.b) / 2 : H - pad.b;
    const half = ways.length > 1 ? (H - pad.t - pad.b) / 2 - 1 : H - pad.t - pad.b;
    const nowH = (now0 % DAY) / 3600;
    let cols = '';
    const tips = [];
    for (let hr = 0; hr < 24; hr++) {
      const tip = [`${pad2(hr)}:00–${pad2((hr + 1) % 24)}:00`, ...ways.map((w, k) => `${headOf(s.net, w.patterns[0])}: ${formatCount(per[k][hr])}`)].join(' · ');
      tips.push(tip);
      const up = (per[0][hr] / max) * half;
      const down = ways.length > 1 ? (per[1][hr] / max) * half : 0;
      cols += `<g class="bc-hr${hr === Math.floor(nowH) ? ' now' : ''}"><rect class="hit" x="${X(hr).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - pad.b}"/>`;
      if (up > 0) cols += `<rect class="bc-a" x="${(X(hr) + 1).toFixed(1)}" y="${(mid - up).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${up.toFixed(1)}" rx="1.5"/>`;
      if (down > 0) cols += `<rect class="bc-b" x="${(X(hr) + 1).toFixed(1)}" y="${(mid + 1).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${down.toFixed(1)}" rx="1.5"/>`;
      cols += `<title>${esc(tip)}</title></g>`;
    }
    const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${pad2(hr)}</text>`).join('');
    return chart(W, H, 'trips', t('Buses an hour today'), { tips, X, hr: Math.floor(nowH) }, `${cols}<line class="axis" x1="${pad.l}" x2="${W - pad.r}" y1="${mid.toFixed(1)}" y2="${mid.toFixed(1)}"/><line class="now-line" x1="${X(nowH).toFixed(1)}" x2="${X(nowH).toFixed(1)}" y1="${pad.t}" y2="${H - pad.b}"/>${ticks}`);
  }
  // (hours: { tips: what each says, X, hr: the one now }, to go through with the keyboard: chartKeys.js)
  function chart(W, H, name, label, hours, inner) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'bus-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    svg.innerHTML = inner;
    return readable(svg, { name: `bus ${name}`, label, count: 24, textAt: (hr) => hours.tips[hr].replaceAll('→ ', ''), xAt: (hr) => hours.X(hr + 0.5) / W, start: hours.hr });
  }

  // Minutes end to end by the hour a bus sets off today: a step line each way (the second dashed).
  function paceChart(s, now0) {
    const { net } = s;
    const ways = s.ways.slice(0, 2);
    const W = 288;
    const H = 70;
    const pad = { l: 30, r: 4, t: 8, b: 14 };
    const start = Math.floor(now0 / DAY) * DAY;
    const per = ways.map((w) => Array.from({ length: 24 }, (_, hr) => {
      const dep = start + hr * 3600 + 1800;
      net.prepare(dep);
      return net.offset(lastIndex(net, w.patterns[0]), dep) / 60;
    }));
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
    const tips = [];
    for (let hr = 0; hr < 24; hr++) {
      const tip = [`${pad2(hr)}:00`, ...ways.map((w, k) => `${headOf(net, w.patterns[0])}: ${t('{n} min', { n: Math.round(per[k][hr]) })}`)].join(' · ');
      tips.push(tip);
      hits += `<rect class="hit" x="${X(hr).toFixed(1)}" y="0" width="${bw.toFixed(1)}" height="${H - pad.b}"><title>${esc(tip)}</title></rect>`;
    }
    const ticks = [0, 6, 12, 18].map((hr) => `<text class="tick" x="${X(hr).toFixed(1)}" y="${H - 3}">${pad2(hr)}</text>`).join('');
    const yTicks = [hi, lo].map((m) => `<text class="tick" x="${pad.l - 4}" y="${(Y(m) + 3.5).toFixed(1)}" text-anchor="end">${esc(t('{n} min', { n: m }))}</text><line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(m).toFixed(1)}" y2="${Y(m).toFixed(1)}"/>`).join('');
    return chart(W, H, 'pace', t('Trip time by the hour it sets off'), { tips, X, hr: hr0 }, `${yTicks}${lines}<line class="now-line" x1="${X(nowH).toFixed(1)}" x2="${X(nowH).toFixed(1)}" y1="${pad.t}" y2="${H - pad.b}"/>${dots}${hits}${ticks}`);
  }

  // ---------------- A stop ----------------

  // What stands around it: the stations within a walk, the other stops of its name.
  let around = { stop: null };
  function aroundOf(net, stop) {
    if (around.stop === stop && around.net === net) return around;
    const here = { lat: net.lat[stop], lng: net.lng[stop] };
    const others = net.near(here.lat, here.lng, 400).filter((x) => x.stop !== stop && net.name[x.stop] === net.name[stop] && net.atStart[x.stop + 1] > net.atStart[x.stop]).slice(0, 8);
    around = { net, stop, others, rail: walkLinks(stations, here).filter((x) => x.seconds <= WALK_TO_RAIL).sort((a, b) => a.seconds - b.seconds).slice(0, 5) };
    return around;
  }
  const toward = (net, stop) => (net.to[stop] ? t('toward {to}', { to: net.title(net.to[stop]) }) : '');

  const stop = {
    head(v) {
      const net = busNet();
      return header({ title: nameOf(net, v.stop), badges: [h('span', { className: 'badge badge-bus' }, 'İETT')], sub: [t('Bus stop'), toward(net, v.stop)].filter(Boolean).join(' · '), back: true });
    },
    actions(v) {
      const point = () => ctx.stopPoint(v.stop);
      return h('div', { className: 'p-routes' },
        h('button', { type: 'button', className: 'btn btn-primary btn-icon', onclick: () => handlers.onRoute?.({ from: point() }) }, ico('from'), t('Route from here')),
        h('button', { type: 'button', className: 'btn btn-icon', onclick: () => handlers.onRoute?.({ to: point() }) }, ico('to'), t('Route to here')));
    },
    live(v) {
      const net = busNet();
      const now0 = ctx.now();
      const list = boardAt(net, [v.stop], now0, { n: 3, within: DAY });
      const { others, rail } = aroundOf(net, v.stop);
      return [
        h('section', { className: 'p-first' }, h('h3', {}, t('Next buses')),
          list.length ? rows(list, now0, { all: list.length <= 14 }) : h('p', { className: 'muted' }, t('Buses only end here: nobody gets on.'))),
        rail.length
          ? h('section', {}, h('h3', {}, t('Stations nearby')), h('ul', { className: 'walk-transfers' }, rail.map(({ id, seconds }) =>
              h('li', {}, h('span', { className: 'p-badges' }, stationBadges(stations.get(id))), stationLink(stations.get(id)), h('span', { className: 'muted' }, t(' · {n} min walk', { n: mins(seconds) }))))))
          : null,
        others.length
          ? h('section', {}, h('h3', {}, t('Other stops of this name')), h('ul', { className: 'walk-transfers' }, others.map((x) =>
              h('li', {}, stopLink(x.stop, toward(net, x.stop) || nameOf(net, x.stop)), h('span', { className: 'muted' }, `${t('{n} m', { n: Math.max(10, Math.round(x.metres / 10) * 10) })} · ${linesText(net, x.stop)}`)))))
          : null,
      ];
    },
    notes(v) {
      return h('p', { className: 'p-note muted stop-note' }, `${t('İETT’s stop number: {n}.', { n: busNet().code[v.stop] })} ${t('Times by İETT’s schedule (GTFS, March 2026), estimated at the stops on the way and stretched by İBB’s traffic for the hour (April 2024): not where the buses really are.')}`);
    },
  };
  // "19F, 19E, 20" / "27 lines"
  function linesText(net, s) {
    const codes = new Set();
    for (let k = net.atStart[s]; k < net.atStart[s + 1]; k++) if (net.pStart[net.atPattern[k]] + net.atPos[k] < lastIndex(net, net.atPattern[k])) codes.add(net.lines[net.pLine[net.atPattern[k]]].code);
    return codes.size > 4 ? t('{n} lines', { n: codes.size }) : [...codes].sort(byCode).join(', ') || t('last stop');
  }

  return { line, stop, rows, linesText, toward };
}
