// Near me: the closest stations and their next trains, and the buses from the stops around.

import { nextArrivals } from '../../sim/scheduler.js';
import { t } from '../i18n.js';
import { formatEta } from '../labels.js';
import { h, hhmm, patch, shortName, signed } from './parts.js';

export function createNearView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    departureRows, departuresFrom, renderNearLive, showNear,
  });
  const {
    badge, ctx, handlers, header, lineEnd, services, setRoot,
  } = hub;

  // ---------------- Near me ----------------
  // The stations soonest on foot (view.stations: app/nearMe.js stationsNear) and the next
  // trains from each, then the İETT buses from the stops around them (view.here), by their
  // timetables at Istanbul's time now (not live data).
  const STOPS_NEAR = [400, 1000]; // m in a straight line: the bus stops, or else those further

  function showNear(v) {
    hub.liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({ title: t('Near me'), sub: v.accuracy > 150 ? t('Your position is known to about {n} m', { n: Math.round(v.accuracy / 50) * 50 }) : t('Closest stations'), back: true }),
      h('p', { className: 'near-note' }, t('Times are by schedule at the time in Istanbul now, not live: Metro İstanbul’s and Şehir Hatları’s own for their lines, an estimate for the others. A crossed-out train leaves before you could walk there.')),
      v.stations.some((x) => x.street) ? h('p', { className: 'p-note muted' }, t('The walks are along the streets and paths, to the middle of the station.')) : null,
      hub.liveEl,
    );
    patch(hub.liveEl, renderNearLive(v));
  }

  // Next departures from a station, one entry per line direction: { code, svc, end, list: [{ departIn }] }.
  function departuresFrom(station, now0, n = 3) {
    const out = [];
    for (const code of station.lines) {
      const byDir = new Map();
      for (const svc of services.filter((s) => s.line.code === code)) {
        const i = svc.stopIndex.get(station.id);
        if (i === undefined || i === svc.profile.stops.length - 1) continue;
        if (!byDir.has(svc.dirKey)) byDir.set(svc.dirKey, []);
        for (const a of nextArrivals(svc, i, now0, n)) byDir.get(svc.dirKey).push({ ...a, svc });
      }
      for (const list of byDir.values()) {
        list.sort((x, y) => x.departIn - y.departIn);
        const svc = list[0].svc;
        out.push({ code, svc, end: svc.loop ? null : lineEnd(svc.line, svc.dir), list: list.slice(0, n) });
      }
    }
    return out;
  }

  // Those as rows, the next two of each way; crossed out: gone before a walk of so many minutes.
  function departureRows(deps, now0, walk = 0) {
    if (!deps.length) return h('span', { className: 'muted' }, t('No more trains today.'));
    return h('ul', { className: 'near-deps' }, deps.map((dep) =>
      h('li', {},
        badge(dep.code),
        h('span', { className: 'near-dir', title: dep.end?.name }, signed(dep.end ? `→ ${shortName(dep.end.name)}` : t('↻ loop'))),
        h('span', { className: 'near-times' },
          // The next two within the hour (or the first one, whenever it is).
          dep.list.filter((a, j) => j === 0 || a.departIn <= 3600).slice(0, 2).map((a) => {
            const label = a.departIn > 3600 ? t('at {time}', { time: hhmm(now0 + a.departIn) }) : formatEta(Math.max(0, a.departIn));
            const gone = a.departIn < walk * 60 ? t('leaves before you can walk there') : null;
            return h('span', { className: `near-eta${gone ? ' missed' : ''}`, title: gone }, label, gone ? h('span', { className: 'sr-only' }, ` (${gone})`) : null);
          })))));
  }

  function nearBuses(here) {
    for (const metres of STOPS_NEAR) {
      const rows = here && hub.busesNear(here, metres, { from: true });
      if (rows) {
        return h('section', {}, h('h3', {}, t('İETT buses')), rows,
          h('p', { className: 'p-note muted' }, t('From the bus stops within {n} m of you (İETT’s schedule, in traffic).', { n: metres })));
      }
    }
    return null;
  }

  function renderNearLive(v) {
    const now0 = ctx.now();
    return [
      h(
        'ul',
        { className: 'near-list' },
        v.stations.map(({ station, metres, seconds }) => {
          const walk = Math.max(1, Math.round(seconds / 60));
          const dist = metres < 1000 ? t('{n} m', { n: Math.round(metres / 10) * 10 }) : t('{n} km', { n: (metres / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) });
          return h(
            'li',
            {},
            h('button', { type: 'button', className: 'near-name link-button', onclick: () => handlers.onSelectStation?.(station) }, station.name),
            h('span', { className: 'muted' }, t('{d} · about {w} min on foot', { d: dist, w: walk })),
            departureRows(departuresFrom(station, now0), now0, walk),
          );
        }),
      ),
      nearBuses(v.here),
    ];
  }
}
