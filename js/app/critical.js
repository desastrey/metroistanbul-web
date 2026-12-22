// Critical stretches: the closures that would cost most (sim/critical.js).

import { dayKey } from '../sim/calendar.js';
import { t as tr } from '../ui/i18n.js';
import { formatCount } from '../ui/labels.js';
import { DAY } from './page.js';
import { expose } from '../share.js';

export function createCritical(hub) {
  // What the other parts use of this one.
  expose(hub, {
    get critShown() { return critShown; },
    get critical() { return critical; },
    get crossings() { return crossings; },
  });
  const {
    bounds, clock, closedNowAll, estimate, frameBox, geometry, LINE_MIN_SPAN, map, network, setClosures,
  } = hub;

  // ---- Critical stretches: the closures that would cost most (sim/critical.js) ----
  // Found in the estimates worker for the simulated day of the week (once per kind of day),
  // from the overview; drawn on the map over the faded lines, coloured by the hours a closure
  // would cost a day, with a legend that takes them away again.
  const CRIT_LIMITS = [5000, 15000, 40000, 80000]; // hours a day between the ramp's five steps
  const critLegend = document.getElementById('critical-legend');
  const critRuns = new Map(); // kind of day -> { status, progress, result, onChange }
  let critShown = null; // { result, focus } drawn on the map
  const dayKind = () => dayKey(Math.floor(clock.time / DAY));
  const critKey = (s) => `${s.code}|${s.k}`;
  // The track of a stretch on the geographic map (straight between its stations without one).
  function critPoints(s) {
    const line = network.lines.find((l) => l.code === s.code);
    const track = line && geometry.geo.track.get(line)?.[s.k];
    if (track) return track;
    return [s.a, s.b].map((id) => geometry.geo.pos.get(id)).filter(Boolean).map((p) => [p.x, p.y]);
  }
  const critical = {
    limits: CRIT_LIMITS,
    // The search for the day on the clock: { status: 'idle' | 'running' | 'done' | 'failed',
    // progress (0–1), result }.
    state: () => critRuns.get(dayKind()) ?? { status: 'idle', progress: 0, result: null },
    // Start it (if it hasn't been for this kind of day); onChange(state) on progress and at the end.
    run(onChange) {
      const key = dayKind();
      let run = critRuns.get(key);
      if (!run) {
        run = { status: 'running', progress: 0, result: null, onChange: null };
        critRuns.set(key, run);
        const dayStart = Math.floor(clock.time / DAY) * DAY;
        estimate('critical', { dayStart }, (p) => {
          run.progress = p;
          run.onChange?.(run);
        }).then((r) => {
          run.status = r ? 'done' : 'failed';
          run.result = r;
          if (r) critical.show(r);
          run.onChange?.(run);
        });
      }
      run.onChange = onChange ?? run.onChange;
      return run;
    },
    shown: () => critShown,
    // Draw a result on the map (null: take it away); focus: a stretch to ring.
    show(result, focus = null) {
      critShown = result ? { result, focus } : null;
      if (result && crossings.shown) {
        // (one or the other: both fade the map)
        crossings.show(null);
        hub.panel?.crossMapOff();
      }
      if (result && hub.accessShown) hub.accessMapCtl.show(null);
      map.showCritical(
        result ? result.stretches.map((s) => ({ key: critKey(s), pts: critPoints(s), level: CRIT_LIMITS.filter((x) => s.hours >= x).length })).filter((it) => it.pts.length > 1) : null,
        focus,
      );
      critLegend.hidden = !result;
    },
    // Show one stretch of the result: drawn ringed, framed beside the panel.
    focus(result, s) {
      critical.show(result, critKey(s));
      const pts = critPoints(s);
      const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const [x, y] of pts) {
        b.minX = Math.min(b.minX, x);
        b.maxX = Math.max(b.maxX, x);
        b.minY = Math.min(b.minY, y);
        b.maxY = Math.max(b.maxY, y);
      }
      for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
        const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
        b[lo] -= grow;
        b[hi] += grow;
      }
      frameBox(b);
    },
    // Close it for a what-if (the page is rebuilt with it, and the full estimate of what it costs).
    close: (s) => setClosures([...closedNowAll, { line: s.code.replace(/P\d+$/, ''), a: s.a, b: s.b }]),
  };
  {
    const ticks = critLegend.querySelector('.crit-ticks');
    ticks.replaceChildren(...CRIT_LIMITS.map((x, i) => Object.assign(document.createElement('span'), { textContent: String(x / 1000), style: `left: ${(i + 1) * 20}%` })));
    critLegend.querySelector('.crit-off').addEventListener('click', () => {
      critical.show(null);
      if (hub.panel.view().kind === 'overview') hub.panel.show({ kind: 'overview' });
    });
  }

  // Bosphorus crossings on the map (the overview's section, sim/crossings.js): arrows between
  // the districts trips go between, the widest FLOW_SCALE … as wide as the most.
  const flowLegend = document.getElementById('flow-legend');
  const crossings = {
    shown: false,
    // items: [{ from, to (areas: { name, lat, lng }), n (people), dir, title }]; perHour: n is an hour.
    show(items, perHour = true) {
      crossings.shown = Boolean(items);
      if (items && critShown) critical.show(null);
      if (items && hub.accessShown) hub.accessMapCtl.show(null);
      const most = Math.max(1, ...(items ?? []).map((f) => f.n));
      map.showFlows(
        items?.map((f) => ({ a: bounds.project(f.from.lng, f.from.lat), b: bounds.project(f.to.lng, f.to.lat), share: f.n / most, dir: f.dir, title: f.title })) ?? null,
      );
      flowLegend.hidden = !items;
      if (items) {
        const n = formatCount(Math.round(most / 100) * 100);
        flowLegend.querySelector('.flow-scale').textContent = tr(perHour ? 'Widest: {n} an hour' : 'Widest: {n} people', { n });
      }
    },
  };
  flowLegend.querySelector('.crit-off').addEventListener('click', () => {
    crossings.show(null);
    hub.panel.crossMapOff();
  });
}
