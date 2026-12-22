// Time–distance graph (a Marey chart) of one line, for its panel (sidePanel.js): the line's
// stations down the side, spaced as they are along the track, time across, and every trip
// as a line from station to station as it runs: steep where it moves, level where it stands
// at a platform or is held. The past and the next part of an hour around the clock, a dot
// for each vehicle now. Delays are the ones known by now (an incident still to come isn't
// shown); a vehicle stopped by a breakdown is drawn in red where it stands, the ones held
// behind it in amber. Trips are a pure function of time (scheduler.js), so what is drawn is
// exactly what ran and what is timetabled to run.

import { forEachTrip, realTime, shiftsOf } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { chartKeys } from './chartKeys.js';
import { h, patch } from './dom.js';
import { t } from './i18n.js';
import { vehicleName, vehicleOf } from './labels.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const hhmm = (s) => formatClock(s).slice(0, 5);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// The time across the graph, in seconds; two thirds before the clock, one after.
export const MAREY_SPANS = [900, 1800, 3600, 7200, 10800];
const SPAN_KEY = 'metroistanbul.mareySpan';
let span = (() => {
  try {
    const v = Number(localStorage.getItem(SPAN_KEY));
    return MAREY_SPANS.includes(v) ? v : 3600;
  } catch {
    return 3600;
  }
})();

const W = 288; // the panel's width inside its padding (css .side-panel)
const GUTTER = 76; // station names
const TURN = 9; // how far a turn bows out (half of it shows)
const PAD = { r: 4, t: 8, b: 19 };
const LABEL_GAP = 11; // px between two station names, at least

// line: the line; services: its services (all patterns, both ways); stations: Map id → station; fleet: the vehicles'
// rosters (sim/fleet.js): a vehicle's trip is joined to its next one where it turns round.
export function createMarey({ line, services, stations, fleet = null }) {
  const ids = line.stationIds;
  const n = ids.length;
  const loop = Boolean(line.loop);
  const rows = loop ? n + 1 : n; // a loop comes back to its first station at the bottom
  const at = (i) => stations.get(ids[i % n]);

  // Height: about 8 px a station, within 170–340.
  const H = Math.round(Math.min(340, Math.max(170, rows * 8))) + PAD.t + PAD.b;
  const plotTop = PAD.t;
  const plotBottom = H - PAD.b;
  const plotLeft = GUTTER;
  const plotRight = W - PAD.r;

  // Stations down the side as far apart as along the line (straight from one to the next).
  const dist = [0];
  for (let i = 1; i < rows; i++) {
    const a = at(i - 1);
    const b = at(i);
    dist.push(dist[i - 1] + Math.max(1e-9, Math.hypot(b.x - a.x, b.y - a.y)));
  }
  const total = dist[rows - 1] || 1;
  const rowY = dist.map((d) => plotTop + (d / total) * (plotBottom - plotTop));

  // Each service's stops as rows of the graph (a loop's last stop, back at the first, is the bottom row).
  const index = new Map(ids.map((id, i) => [id, i]));
  const svcs = services.map((svc) => {
    let prev = -1;
    const ys = svc.profile.stops.map((s) => {
      let i = index.get(s.station.id);
      if (i === undefined) return null;
      if (loop && i < prev) i += n;
      prev = i;
      return rowY[Math.min(i, rows - 1)];
    });
    return { svc, ys };
  });
  const bySvc = new Map(svcs.map((s) => [s.svc, s]));

  // Where a trip is (y) at nominal e seconds into its profile.
  function yAt({ svc, ys }, e) {
    const { stops } = svc.profile;
    let a = 0;
    while (a < stops.length - 1 && stops[a + 1].arrive <= e) a++;
    if (a === stops.length - 1 || e <= stops[a].depart) return ys[a];
    const f = (e - stops[a].depart) / Math.max(1e-9, stops[a + 1].arrive - stops[a].depart);
    return ys[a] === null || ys[a + 1] === null ? null : ys[a] + f * (ys[a + 1] - ys[a]);
  }

  // A trip as [time, y] points and the stretches it stands held ([t0, t1, y, broken]).
  function tripShape(s, start, shifts) {
    const { stops } = s.svc.profile;
    const own = shifts ? shifts.filter((x) => !x.depot) : [];
    // (Kept in the depot: the whole trip starts later, and isn't drawn waiting at its first stop.)
    if (shifts) for (const x of shifts) if (x.depot) start += x.delay;
    const es = [];
    for (const st of stops) es.push(st.arrive, st.depart);
    for (const x of own) es.push(x.from);
    es.sort((a, b) => a - b);
    const pts = [];
    const held = [];
    let last = -1;
    for (const e of es) {
      if (e === last) continue;
      last = e;
      const y = yAt(s, e);
      if (y === null) continue;
      let before = start + e;
      let broken = false;
      for (const x of own) if (x.from < e) before += x.delay;
      let after = before;
      for (const x of own) {
        if (x.from === e) {
          after += x.delay;
          broken ||= Boolean(x.broken);
        }
      }
      pts.push([before, y]);
      if (after > before) {
        pts.push([after, y]);
        held.push([before, after, y, broken]);
      }
    }
    return { pts, held };
  }

  // ---- DOM ----
  const select = document.createElement('select');
  select.className = 'lp-period';
  select.setAttribute('aria-label', t('Time shown'));
  for (const s of MAREY_SPANS) {
    const o = document.createElement('option');
    o.value = String(s);
    o.textContent = s < 3600 ? t('{n} min', { n: s / 60 }) : t('{n} h', { n: s / 3600 });
    select.append(o);
  }
  select.value = String(span);
  select.addEventListener('change', () => {
    span = Number(select.value);
    try {
      localStorage.setItem(SPAN_KEY, String(span));
    } catch {}
    built = null;
    update(lastNow, lastTrains, true);
  });

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'marey');
  svg.setAttribute('role', 'img');
  // A pale line (the Metrobüs's yellow) mixed with the ink, so its thin lines show on the panel.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(line.color.slice(i, i + 2), 16) / 255);
  const pale = /^#[0-9a-f]{6}$/i.test(line.color) && 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
  svg.style.color = pale ? `color-mix(in srgb, ${line.color} 60%, var(--ink))` : line.color;
  const read = document.createElement('div');
  read.className = 'marey-read';
  // Over it, the slider that goes from trip to trip with the keyboard (chartKeys.js), as they leave.
  const keys = h('div', { className: 'marey-keys' });
  let byStart = []; // the trips' keys, in that order

  // Station names in the gutter: the ends first, then the interchanges, then the rest, each
  // where it doesn't come closer than LABEL_GAP to one already placed.
  const order = [...Array(rows).keys()].sort((a, b) => rank(a) - rank(b) || a - b);
  function rank(i) {
    if (i === 0 || i === rows - 1) return 0;
    const st = at(i);
    return st.lines.length > 1 || st.transfers?.size ? 1 : 2;
  }
  const labelled = [];
  for (const i of order) {
    if (labelled.some((j) => Math.abs(rowY[j] - rowY[i]) < LABEL_GAP)) continue;
    labelled.push(i);
  }
  const short = (name) => (name.length > 14 ? `${name.slice(0, 13).trimEnd()}…` : name);
  const frame = [
    `<defs><clipPath id="marey-clip-${esc(line.code)}"><rect x="${plotLeft}" y="0" width="${plotRight - plotLeft}" height="${H}"/></clipPath></defs>`,
    ...rowY.map((y, i) => `<line class="row${labelled.includes(i) ? ' named' : ''}" x1="${plotLeft}" x2="${plotRight}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`),
    ...labelled.map((i) => `<text class="st${rank(i) < 2 ? ' major' : ''}" x="${plotLeft - 5}" y="${(rowY[i] + 3.2).toFixed(1)}" data-station="${esc(at(i).id)}"><title>${esc(at(i).name)}</title>${esc(short(at(i).name))}</text>`),
  ].join('');

  let built = null; // { key, wall }: what is drawn
  let trips = new Map(); // drawn trip key → { s, k, start, shifts, running }
  let hover = null;
  let lastNow = 0;
  let lastTrains = [];

  function update(now, trainsNow, force = false) {
    lastNow = now;
    lastTrains = trainsNow;
    if (!svg.isConnected && !force) return;
    const plotW = plotRight - plotLeft;
    const a0 = now - (span * 2) / 3;
    const b0 = now + span / 3;
    // Drawn again when the clock has moved a pixel, or after a second (a new breakdown).
    const key = Math.floor(now / (span / plotW));
    const wall = performance.now();
    if (!force && built && built.key === key && wall - built.wall < 1000) return;
    built = { key, wall };
    const X = (time) => plotLeft + ((time - a0) / span) * plotW;
    const running = new Set(trainsNow.map((tr) => tr.id));

    trips = new Map();
    const paths = [];
    const turns = [];
    const holds = [];
    for (const s of svcs) {
      const { svc } = s;
      const back = svc.profile.duration + (svc.maxDelay ?? 0);
      forEachTrip(svc, a0 - back, b0, (k, start) => {
        const id = `${svc.id}-${k}`;
        const shifts = svc.maxDelay ? shiftsOf(svc, k, now) : null;
        if (start + realTime(shifts, svc.profile.duration) < a0) return;
        const { pts, held } = tripShape(s, start, shifts);
        if (pts.length < 2 || pts[0][0] > b0) return;
        const d = `M${pts.map(([tm, y]) => `${X(tm).toFixed(1)},${y.toFixed(1)}`).join('L')}`;
        const live = running.has(id);
        trips.set(id, { s, k, start, shifts, live });
        paths.push(`<g class="trip${live ? ' live' : ''}${id === hover ? ' on' : ''}" data-key="${id}"${live ? ` data-trip="${id}"` : ''}><path class="hit" d="${d}"/><path class="tr" d="${d}"/></g>`);
        // Round to its next trip: a bow outside the end of the line, as wide as it waits there.
        const next = fleet?.after(svc, k, start);
        if (next && !loop) {
          const [x0, y0] = [X(pts.at(-1)[0]), pts.at(-1)[1]];
          const x1 = X(next.start);
          if (x1 > plotLeft && x0 < plotRight && x1 >= x0) turns.push(`M${x0.toFixed(1)},${y0.toFixed(1)}q${((x1 - x0) / 2).toFixed(1)},${y0 < (plotTop + plotBottom) / 2 ? -TURN : TURN} ${(x1 - x0).toFixed(1)},0`);
        }
        for (const [t0, t1, y, broken] of held) {
          if (t1 < a0 || t0 > b0) continue;
          holds.push(`<line class="held${broken ? ' broken' : ''}" x1="${X(t0).toFixed(1)}" x2="${X(t1).toFixed(1)}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`);
        }
      });
    }

    // The clock: what is still to come is veiled; a dot for each vehicle on the line now.
    const xn = X(now);
    const dots = [];
    for (const tr of trainsNow) {
      const s = bySvc.get(tr.service);
      if (!s) continue;
      const y = yAt(s, tr.elapsed);
      if (y === null) continue;
      const cls = tr.held ? (tr.held.broken ? ' broken' : ' held') : '';
      dots.push(`<circle class="now-dot${cls}" cx="${xn.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/>`);
    }
    // Thinner, fainter lines where many vehicles run at once (the Metrobüs: hundreds), so
    // gaps and holds still show in the weave: by vehicles now per px of height.
    const dens = trainsNow.length / (plotBottom - plotTop);
    const f = dens > 0.2 ? 0.2 / dens : 1;
    svg.style.setProperty('--trip-w', `${Math.max(0.5, 1.3 * Math.sqrt(f)).toFixed(2)}px`);
    svg.style.setProperty('--trip-o', Math.max(0.45, Math.sqrt(f)).toFixed(2));
    const step = span <= 900 ? 300 : span <= 1800 ? 600 : span <= 3600 ? 900 : span <= 7200 ? 1800 : 3600;
    const ticks = [];
    for (let tm = Math.ceil(a0 / step) * step; tm <= b0; tm += step) {
      const x = X(tm);
      ticks.push(`<line class="grid" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${plotTop}" y2="${plotBottom}"/>`);
      if (x > plotLeft + 14 && x < plotRight - 14 && Math.abs(x - xn) > 22) ticks.push(`<text class="tick" x="${x.toFixed(1)}" y="${H - 3}">${hhmm(tm)}</text>`);
    }
    svg.innerHTML =
      frame +
      ticks.join('') +
      `<g clip-path="url(#marey-clip-${esc(line.code)})"><path class="turns" d="${turns.join('')}"/>${paths.join('')}` +
      `<rect class="future" x="${xn.toFixed(1)}" y="${plotTop - 2}" width="${(plotRight - xn).toFixed(1)}" height="${plotBottom - plotTop + 4}"/>${holds.join('')}</g>` +
      `<line class="now-line" x1="${xn.toFixed(1)}" x2="${xn.toFixed(1)}" y1="${plotTop - 2}" y2="${plotBottom}"/>` +
      dots.join('') +
      `<text class="tick now" x="${xn.toFixed(1)}" y="${H - 3}">${hhmm(now)}</text>`;
    const label = t('Time–distance graph of {line}: {n} trips between {from} and {to}', { line: line.name, n: trips.size, from: hhmm(a0), to: hhmm(b0) });
    svg.setAttribute('aria-label', label);
    byStart = [...trips.keys()].sort((a, b) => trips.get(a).start - trips.get(b).start);
    patch(keys, byStart.length ? [chartKeys({
      name: 'marey', label, count: byStart.length, start: byStart.findLastIndex((id) => trips.get(id).start <= now), idAt: (i) => byStart[i],
      textAt: (i) => {
        const { head, way, late, live } = aboutTrip(trips.get(byStart[i]));
        return [head.replace(/^(.*?)[→↻] /, '$1'), way, late, live ? t('Enter opens the vehicle') : null].filter(Boolean).join(' · ');
      },
      onRead: (i) => pointAt(i === null ? null : byStart[i]),
      onPick: (i) => svg.querySelector(`[data-trip="${CSS.escape(byStart[i])}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    })] : []);
    showRead();
  }

  // What there is to say of a trip: whose it is and where to, when it leaves its first stop and
  // reaches its last, how late, and whether its vehicle is on it now.
  function aboutTrip(tr) {
    const { svc } = tr.s;
    const { stops, duration } = svc.profile;
    const dep = tr.start + realTime(tr.shifts, stops[0].depart);
    const arr = tr.start + realTime(tr.shifts, duration);
    const late = Math.round((arr - (tr.start + duration)) / 60);
    const n = fleet?.ofTrip(svc, tr.k, tr.start)?.n;
    return {
      head: (n ? `${t('{vehicle} {n}', { vehicle: vehicleName(vehicleOf(line)), n })} ` : '') + (svc.loop ? t('↻ loop') : `→ ${svc.terminus.name}`),
      way: `${stops[0].station.name} ${hhmm(dep)} – ${stops.at(-1).station.name} ${hhmm(arr)}`,
      late: late > 0 ? t('{n} min late', { n: late }) : null,
      live: tr.live,
    };
  }

  // The trip pointed at, under the graph.
  function showRead() {
    const tr = hover && trips.get(hover);
    if (!tr) return patch(read, [h('span', { className: 'muted' }, t('Point at a line to see its trip.'))]);
    const { head, way, late, live } = aboutTrip(tr);
    patch(read, [
      h('b', {}, head),
      h('span', {}, ` · ${way}`),
      late ? h('span', { className: 'late' }, ` · ${late}`) : null,
      live ? h('span', { className: 'muted' }, ` · ${keys.contains(document.activeElement) ? t('Enter opens the vehicle') : t('click for the vehicle')}`) : null,
    ]);
  }
  function pointAt(id) {
    if (id === hover) return;
    svg.querySelector('.trip.on')?.classList.remove('on');
    hover = id;
    if (id) svg.querySelector(`[data-key="${CSS.escape(id)}"]`)?.classList.add('on');
    showRead();
  }
  svg.addEventListener('pointerover', (e) => pointAt(e.target.closest?.('[data-key]')?.dataset.key ?? null));
  svg.addEventListener('pointerleave', () => pointAt(null));

  const section = document.createElement('section');
  section.className = 'marey-sec';
  const top = document.createElement('div');
  top.className = 'lp-top';
  const h3 = document.createElement('h3');
  h3.textContent = t('Time–distance graph');
  top.append(h3, select);
  const note = document.createElement('p');
  note.className = 'p-note muted';
  note.textContent = t('Each line is one vehicle going down the stations as time goes on: steep while it runs, level while it stands; a bow at an end is one turning round for its next trip. Red where one has broken down, amber where one is held behind it. Right of the clock, the schedule still to come.');
  svg.setAttribute('aria-hidden', 'true');
  section.append(top, h('div', { className: 'chart-read' }, svg, keys), read, note);

  return { el: section, update };
}
