// The access map: every station, and where people live, coloured by the workplaces within reach
// (sim/accessMap.js).

import { ACCESS_CUT } from '../sim/accessMap.js';
import { t as tr } from '../ui/i18n.js';
import { expose } from '../share.js';

export function createAccessView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    showHomes,
  });
  expose(hub, {
    get accessShown() { return accessShown; },
    get accessMapCtl() { return accessMapCtl; },
  });
  const {
    clock, critical, crossings, estimate, map, pastYear, trains,
  } = hub;

  // ---- The access map (the overview's section, sim/accessMap.js): every station and every place
  // people live in coloured by the share of the workplaces within ACCESS_CUT minutes of it,
  // leaving at the time it was made for, and the average over everyone, worked out in the
  // estimates worker; in a what-if or a past year also on today's network, and the map can show
  // what the change adds ----
  const ACCESS_LIMITS = [0.1, 0.2, 0.3, 0.4, 0.5]; // share of the workplaces between the bands
  const GAIN_LIMITS = [0.01, 0.02, 0.05, 0.1]; // what a what-if adds, in shares
  const accessLegend = document.getElementById('access-legend');
  let accessRun = { status: 'idle', progress: 0, result: null, onChange: null };
  let accessShown = null; // 'share' | 'gain' | null
  const bandOf = (limits, v) => limits.filter((x) => v >= x).length;
  // A station's share on today's network (a new one: from a walk to today's stations).
  const accessBase = (r, id) => r.base.stations[id] ?? r.base.points?.[id];
  const accessMapCtl = {
    cut: ACCESS_CUT,
    shareLimits: ACCESS_LIMITS,
    gainLimits: GAIN_LIMITS,
    ready: () => Boolean(hub.accessBuf) && (Boolean(hub.busBuf) || hub.noBuses),
    // { status: 'idle' | 'running' | 'done' | 'failed', progress (0–1), result: { now, base } }.
    state: () => accessRun,
    // Work it out for the time on the clock (again if asked after an earlier one); onChange(state)
    // on progress and at the end.
    run(onChange, again = false) {
      if (accessRun.status !== 'running' && (accessRun.status === 'idle' || again)) {
        const run = { status: 'running', progress: 0, result: null, onChange: null };
        accessRun = run;
        estimate('access', { t: clock.time, cells: hub.accessBuf, buses: hub.busBuf }, (p) => {
          run.progress = p;
          run.onChange?.(run);
        }).then((r) => {
          run.status = r ? 'done' : 'failed';
          run.result = r;
          if (r && accessRun === run) accessMapCtl.show(accessShown ?? 'share');
          run.onChange?.(run);
        });
      }
      accessRun.onChange = onChange ?? accessRun.onChange;
      return accessRun;
    },
    shown: () => accessShown,
    // 'share': stations by the share within reach; 'gain': by what a what-if adds (a past year:
    // what today's network adds); null takes it away.
    show(mode) {
      const r = accessRun.result;
      accessShown = r && mode && (mode === 'share' || r.base) ? mode : null;
      if (accessShown) {
        if (hub.critShown) critical.show(null);
        if (crossings.shown) {
          crossings.show(null);
          hub.panel?.crossMapOff();
        }
      }
      let bands = null;
      if (accessShown === 'share') bands = new Map(Object.entries(r.now.stations).map(([id, v]) => [id, bandOf(ACCESS_LIMITS, v)]));
      else if (accessShown === 'gain') {
        // (a station new in the what-if: against what someone living there reaches today)
        const gain = (id) => (pastYear ? accessBase(r, id) - r.now.stations[id] : r.now.stations[id] - accessBase(r, id));
        bands = new Map(Object.keys(r.now.stations).filter((id) => accessBase(r, id) !== undefined).map((id) => [id, bandOf(GAIN_LIMITS, gain(id))]));
      }
      map.showAccess(bands, accessShown === 'gain' ? 'gain' : 'acc');
      showHomes();
      accessLegend.hidden = !accessShown;
      if (accessShown) {
        const gain = accessShown === 'gain';
        accessLegend.querySelector('.acc-title').textContent = gain
          ? tr(pastYear ? 'Added by today’s network, within {n} min (points)' : 'Added by {names}, within {n} min (points)', { n: ACCESS_CUT, names: hub.whatIf.names })
          : tr('Workplaces within {n} min (%)', { n: ACCESS_CUT });
        const limits = gain ? GAIN_LIMITS : ACCESS_LIMITS;
        const cls = gain ? 'gain' : 'acc';
        accessLegend.querySelector('.acc-ramp').replaceChildren(...[0, ...limits].map((_, i) => Object.assign(document.createElement('i'), { className: `${cls}-${i}` })));
        const n = limits.length + 1;
        accessLegend.querySelector('.crit-ticks').replaceChildren(
          ...limits.map((x, i) => Object.assign(document.createElement('span'), { textContent: String(Math.round(x * 100)), style: `left: ${((i + 1) / n) * 100}%` })),
        );
      }
      trains.redraw();
    },
    // The share within reach of a station, for its name on the map: { share, gain? } or null.
    of(id) {
      const r = accessRun.result;
      if (!accessShown || !r || !(id in r.now.stations)) return null;
      return { share: r.now.stations[id], other: r.base ? (accessBase(r, id) ?? null) : null };
    },
  };
  // The ground in the same colours, those of the theme (drawn again when it changes: main.js).
  function showHomes() {
    if (!accessShown) return map.showHomes(null);
    const { now, base } = accessRun.result;
    const [cls, limits] = accessShown === 'gain' ? ['gain', GAIN_LIMITS] : ['acc', ACCESS_LIMITS];
    const value = accessShown === 'share' ? (i) => now.homes[i] : (i) => (pastYear ? base.homes[i] - now.homes[i] : now.homes[i] - base.homes[i]);
    const css = getComputedStyle(document.documentElement);
    const colors = [0, ...limits].map((_, k) => css.getPropertyValue(`--${cls}-${k}`).trim());
    map.showHomes(hub.accessCells, (i) => {
      const v = value(i);
      return v >= 0 || v < 0 ? bandOf(limits, v) : -1;
    }, colors);
  }
  accessLegend.querySelector('.crit-off').addEventListener('click', () => {
    accessMapCtl.show(null);
    if (hub.panel.view().kind === 'overview') hub.panel.show({ kind: 'overview' });
  });
}
