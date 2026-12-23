// Travel times from a station, and the workplaces and people within reach.

import { REACH_BANDS, reachBand, SAVED_BANDS, savedBand } from '../../render/mapRenderer.js';
import { lang, t, tn } from '../i18n.js';
import { announce } from '../keyboard.js';
import { formatCount } from '../labels.js';
import { readable } from '../chartKeys.js';
import { SVG_NS, h, hhmm, patch } from './parts.js';
import { expose } from '../../share.js';

export function createReachView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    renderReachLive, showReach,
  });
  expose(hub, {
    get reachMode() { return reachMode; },
    get share() { return share; },
  });
  const {
    ctx, handlers, header, mins, setRoot, stations,
  } = hub;

  // ---------------- Travel times from a station ----------------

  // 'time': minutes from the start; 'saved': minutes saved against today's network (what-if).
  let reachMode = 'time';

  // Step-free: the stations with a lift out of order now, and going round them or not (the route
  // planner's own choice: routeWays.js avoiding). Not known which lift it is, so they count unless asked.
  function liftBox(station) {
    const { route } = hub;
    if (!route.stepFree) return null;
    const facilities = hub.facilities();
    const equipment = hub.equipment();
    if (!facilities || !equipment) return ctx.live ? h('p', { className: 'p-note muted' }, t('Which elevators are out of order isn’t known right now.')) : null;
    const ids = new Set(facilities.faults(equipment).filter((x) => x.kind === 'lift' && stations.has(x.id)).map((x) => x.id));
    if (!ids.size) return null;
    const here = ids.has(station.id) ? h('p', { className: 'p-note' }, t('An elevator is out of order at {names}.', { names: station.name })) : null;
    const swap = (on, label) => h('button', { type: 'button', className: 'btn btn-small', onclick: () => {
      route.avoidLifts = on;
      patch(hub.liveEl, renderReachLive(station));
      handlers.onReachSteps?.();
    } }, label);
    if (route.avoidLifts) {
      return h('div', { className: 'lift-round' },
        h('span', { className: 'muted' }, tn(ids.size, 'Avoids {n} station with an elevator out of order', 'Avoids {n} stations with an elevator out of order')),
        ' ', swap(false, t('Don’t go round them')), here);
    }
    return h('section', { className: 'disruptions live-notice lift-notice' },
      h('h3', {}, tn(ids.size, 'An elevator is out of order at {n} station', 'Elevators are out of order at {n} stations')),
      here,
      h('p', { className: 'p-note muted' }, t('Metro İstanbul doesn’t say which elevator it is, so the times count these stations as open.')),
      swap(true, t('Go round these stations')));
  }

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
      liftBox(station),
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
      h('p', { className: 'p-note muted' }, t('The share of the area’s workplaces, and the people living there, reached by the fastest journey leaving now and a walk of up to 15 minutes from a station or bus stop. Workplaces are an estimate: each district’s share, spread by the volume of its non-residential buildings (satellite data, GHSL 2020) and by the places of work mapped in OpenStreetMap. People: GHSL’s population grid, scaled to TÜİK’s district figures.')),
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
    const title = t('Workplaces reached, by minutes from here');
    const readout = readable(svg, {
      name: 'access', label: title, count: jobs.length, xAt: (m) => X(m) / W, start: 45,
      textAt: (m) => t('{n} min', { n: m }) + ' · ' + share(jobs[m]) + (base ? ' · ' + t('today {p}', { p: share(base[m]) }) : ''),
    });
    return h('div', { className: 'chart access-chart-wrap' }, h('div', { className: 'chart-title' }, title), readout, legend, h('div', { className: 'chart-tip', hidden: true }));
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
        h('li', {}, h('span', { className: 'sw', style: { background: 'var(--border)' } }), h('span', {}, t(hub.route.stepFree ? 'Over {n} min, or not step-free' : 'Over {n} min', { n: REACH_BANDS.at(-1).max })), h('span', { className: 'n' }, tn(unreached, '{n} station', '{n} stations'))),
      ),
      hub.route.stepFree ? h('p', { className: 'p-note muted' }, t('Step-free: only lines and buses boarded without steps, with the time the elevators take (an estimate). The walks from the last station to homes and workplaces are as on foot.')) : null,
      liftBox(station),
      accessSection(station),
    ];
  }

  let saidFrom = null; // the station last said (the map, clicked, starts from another)
  function showReach(station) {
    hub.liveEl = h('div', { className: 'p-live' });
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
    const steps = hub.stepFreeRow(() => {
      showReach(station);
      handlers.onReachSteps?.();
    });
    setRoot(header({ title: t('Travel times'), sub: t('From {name}', { name: station.name }), back: true }), shapeSeg, modes, steps, hub.liveEl);
    patch(hub.liveEl, renderReachLive(station));
    if (station !== saidFrom) announce(t('From {name}', { name: station.name }));
    saidFrom = station;
  }
}
