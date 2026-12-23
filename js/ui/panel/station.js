// A station's view: who is waiting, the next departures, its entrances and platforms.

import { metresBetween } from '../../sim/points.js';
import { nextArrivals } from '../../sim/scheduler.js';
import { lang, t } from '../i18n.js';
import { formatCount, formatEta, lineLabel, transferLabel, uniqueByLabel } from '../labels.js';
import { insideStation, passengerMode, railWays } from '../railViews.js';
import { h, hhmm, ico, loadColor, patch, shortName, signed } from './parts.js';

export function createStationView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    renderStationLive, sharedStation, showStation, siteSection,
  });
  const {
    badge, ctx, facilitiesSection, handlers, header, lineByCode, lineEnd, liveNotice, network, passengers, ridershipSection, seaNotice, services,
    setRoot, stationLink, stations, timedNotice, worksNotice,
  } = hub;

  // ---------------- Station ----------------

  // Its name and lines, to send with its link.
  function sharedStation(station) {
    return { title: station.name, text: `${station.name} · ${uniqueByLabel(station.lines).map(lineLabel).join(', ')}` };
  }

  function renderStationLive(station) {
    const now0 = ctx.now();
    const count = passengers.waitingCount.get(station.id);
    const level = passengers.crowdLevel(station.id);
    const queues = new Map(passengers.waitingByService(station.id).map((q) => [q.svcId, q.count]));
    const status = level >= 1 ? t('Crowded — not everyone fits on the next train') : level >= 0.5 ? t('Busy') : null;

    // One row per line direction that departs from here; trains of all service patterns
    // in that direction are merged, and short-turn trains show where they end.
    const rows = [];
    for (const code of station.lines) {
      const byDir = new Map();
      for (const svc of services.filter((s) => s.line.code === code)) {
        const i = svc.stopIndex.get(station.id);
        if (i === undefined || i === svc.profile.stops.length - 1) continue;
        if (!byDir.has(svc.dirKey)) byDir.set(svc.dirKey, []);
        for (const a of nextArrivals(svc, i, now0, 3)) byDir.get(svc.dirKey).push({ ...a, svc, i });
      }
      for (const [dirKey, list] of byDir) {
        const arrivals = list.sort((x, y) => x.departIn - y.departIn).slice(0, 3);
        const { svc: firstSvc } = arrivals[0];
        const end = firstSvc.loop ? null : lineEnd(firstSvc.line, firstSvc.dir);
        const first = arrivals[0];
        // A train at its first stop is always empty (people board as it leaves), so skip the load there.
        const firstLoad = first.running && first.i > 0 ? passengers.loadOf(first.tripId) / passengers.capacityOf(first.svc) : null;
        // A row as on a departure board, always two lines: the line, where its next train goes
        // and when, large on the right; under them the people waiting, the two trains after it
        // (with where they go, if elsewhere), and one word on the next train. (In the order it is
        // read out in; css puts each in its place.)
        const noDot = (text) => text.replace(/^\s*·\s*/, '');
        const note = (a) => {
          const parts = [];
          if (end && a.svc.terminus !== end) parts.push(noDot(t(' · to {name}', { name: a.svc.terminus.name })));
          if (a.extra) parts.push(t('Extra service · simulation'));
          if (a.late >= 60) parts.push(noDot(t(' · {n} min late', { n: Math.round(a.late / 60) })));
          return parts.join(' · ');
        };
        const when = (a) => (a.arriveIn > 3600 ? hhmm(now0 + a.arriveIn) : formatEta(a.arriveIn <= 0 ? a.departIn : a.arriveIn));
        const trip = (a) => (a.running ? { dataset: { trip: a.tripId } } : {});
        const atPlatform = first.arriveIn <= 0;
        const soon = atPlatform || first.arriveIn < 90;
        const goesTo = first.svc.terminus;
        const later = arrivals.slice(1);
        const together = end && later.length > 1 && later.every((a) => a.svc.terminus === later[0].svc.terminus && a.svc.terminus !== goesTo);
        const firstNote = note(first);
        const full = firstLoad !== null ? t('{p}% full', { p: Math.round(firstLoad * 100) }) : null;
        const cap = first.late >= 60
          ? h('span', { className: 'arr-cap late' }, noDot(t(' · {n} min late', { n: Math.round(first.late / 60) })))
          : full
            ? h('span', { className: 'arr-cap arr-load', style: { color: loadColor(firstLoad) } }, full)
            : atPlatform ? h('span', { className: 'arr-cap at' }, t('at platform')) : null;
        const firstTitle = [atPlatform ? t('at platform') : null, firstNote, full].filter(Boolean).join(' · ');
        const queue = queues.get(dirKey) ?? 0;
        const waits = t('{n} waiting', { n: formatCount(queue) });
        rows.push(
          h(
            'li',
            { className: 'arr' },
            h('span', { className: 'arr-line' }, badge(code)),
            h('div', { className: 'arr-dir', title: firstSvc.loop ? undefined : goesTo.name }, signed(firstSvc.loop ? t('↻ loop') : `→ ${shortName(goesTo.name)}`)),
            h(
              first.running ? 'button' : 'div',
              { type: first.running ? 'button' : undefined, className: `arr-when${soon ? ' soon' : ''}${first.late >= 60 ? ' late' : ''}`, title: firstTitle || undefined, ...trip(first) },
              h('span', { className: 'arr-eta' }, atPlatform ? h('i', { className: 'arr-dot', ariaHidden: 'true' }) : null, when(first)),
              ' ',
              first.extra && first.late < 60 ? h('span', { className: 'arr-cap' }, t('Extra trip')) : cap,
            ),
            h(
              'div',
              { className: 'arr-meta' },
              // A later train: its time, and where it goes if not where the next one does (once,
              // before the times, if they all go there).
              together ? h('span', { className: 'arr-other' }, `${shortName(later[0].svc.terminus.name)}:`) : null,
              later.map((a) => {
                const extra = note(a);
                const other = end && !together && a.svc.terminus !== goesTo ? h('span', { className: 'arr-other' }, shortName(a.svc.terminus.name)) : null;
                return h(a.running ? 'button' : 'span', { type: a.running ? 'button' : undefined, className: `chip${a.late >= 60 ? ' late' : ''}`, title: extra || undefined, ...trip(a) }, h('span', {}, when(a)), ' ', other);
              }),
            ),
            h('span', { className: 'arr-waiting muted', title: waits }, h('span', { ariaHidden: 'true' }, ico('follow'), formatCount(queue)), h('span', { className: 'sr-only' }, waits)),
          ),
        );
      }
    }

    return [
      seaNotice(station.lines),
      liveNotice(station.lines, true),
      worksNotice(station.lines),
      timedNotice(station.lines, station),
      h('section', { className: 'p-first' },
        h('h3', {}, t('Waiting passengers')),
        h('div', { className: `p-waiting${level >= 1 ? ' crowded' : ''}` }, formatCount(count)),
        status ? h('div', { className: 'p-status' }, status) : null,
      ),
      h('section', {}, h('h3', {}, t('Next trains')), h('ul', { className: 'arrivals' }, rows)),
      hub.busesHere(station),
      facilitiesSection(station),
      hub.parkingSection(station),
      ridershipSection(station, now0),
    ];
  }

  function lineSection(station, code) {
    const line = lineByCode.get(code);
    const ids = line.stationIds;
    const i = ids.indexOf(station.id);
    const neighbors = [];
    const n = ids.length;
    if (line.loop) {
      // One-way loop: only "next", wrapping round to the start.
      neighbors.push([t('Next'), stations.get(ids[(i + 1) % n])]);
    } else {
      if (i > 0) neighbors.push([t('Previous'), stations.get(ids[i - 1])]);
      if (i < n - 1) neighbors.push([t('Next'), stations.get(ids[i + 1])]);
    }
    return h(
      'div',
      { className: 'p-line' },
      h('div', { className: 'p-line-head' }, badge(code), h('span', { className: 'p-line-name' }, line.name)),
      h('div', { className: 'p-meta' }, t('Station {i} of {n}', { i: i + 1, n: ids.length })),
      h('div', { className: 'p-neighbors' }, neighbors.map(([label, st]) => h('span', {}, `${label}: `, stationLink(st)))),
    );
  }

  // "Şişli · business district" / "New station (what-if) · Ümraniye".
  function stationSub(station) {
    const area = passengers.areaOf?.(station.id);
    let kind = '';
    if (area) {
      if (area.jobs >= 4) kind = t(' · business district');
      else if (area.jobs >= 2.5) kind = t(' · homes and jobs');
      else if (area.homes >= 400 && area.jobs < 2) kind = t(' · mostly residential');
    }
    return [station.id.startsWith('new-') ? t('New station (what-if)') : null, area ? `${area.district}${kind}` : null].filter(Boolean).join(' · ') || null;
  }

  // Transfers to a separate station nearby (walkingTransfers in lines.json, what-if lines).
  function walkSection(station) {
    const walks = (network.walks ?? [])
      .filter((w) => w.between.includes(station.id))
      .map((w) => ({ other: stations.get(w.between.find((id) => id !== station.id)), seconds: w.seconds }))
      .filter((w) => w.other);
    if (!walks.length) return null;
    return h(
      'section',
      {},
      h('h3', {}, t('Transfers on foot')),
      h('ul', { className: 'walk-transfers' },
        walks.map((w) =>
          h('li', {},
            h('span', { className: 'p-badges' }, uniqueByLabel(w.other.lines).map(badge)),
            stationLink(w.other),
            h('span', { className: 'muted' }, t(' · {n} min walk', { n: Math.max(1, Math.round(w.seconds / 60)) })),
          ),
        ),
      ),
    );
  }

  function siteSection(station) {
    const site = ctx.siteOf(station.id);
    if (!site) return null;
    const { entrances, platforms } = site;
    return h('details', { className: 'site-list' },
      h('summary', { className: 'site-summary' }, t('Entrances and platforms')),
      h('p', { className: 'p-note muted' }, t('Nearby on OpenStreetMap · {g} entrances · {p} platform shapes. Coverage varies.', { g: entrances.length, p: platforms.length })),
      h('div', { className: 'chips' },
        h('button', { type: 'button', className: 'chip', onclick: () => ctx.zoomToSite(station) }, t('Zoom to station')),
        [...entrances].sort((a, b) => a[2].localeCompare(b[2], lang, { numeric: true })).map(([lng, lat, ref, name]) => {
          const point = { lng, lat };
          const angle = Math.atan2((lng - station.lng) * Math.cos(station.lat * Math.PI / 180), lat - station.lat);
          const arrow = '↑↗→↘↓↙←↖'[(Math.round(angle * 4 / Math.PI) + 8) % 8];
          const label = name || [t('Entrance'), ref || arrow].join(' ');
          return h('button', { type: 'button', className: 'chip', onclick: () => ctx.zoomToSite(point) },
            label, ' · ', t('{n} m', { n: Math.round(metresBetween(station, point)) }));
        }),
      ),
    );
  }

  function showStation(station) {
    const ways = railWays(services, station);
    hub.liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({ title: station.name, badges: uniqueByLabel(station.lines).map(badge), sub: stationSub(station), back: true, star: station, share: sharedStation(station) }),
      h(
        'div',
        { className: 'p-routes' },
        h('button', { type: 'button', className: 'btn btn-primary btn-icon', onclick: () => handlers.onRoute?.({ from: station.id }) }, ico('from'), t('Route from here')),
        h('button', { type: 'button', className: 'btn btn-icon', onclick: () => handlers.onRoute?.({ to: station.id }) }, ico('to'), t('Route to here')),
      ),
      h(
        'div',
        { className: 'p-tools' },
        h('button', { type: 'button', className: 'tool', onclick: () => handlers.onReach?.(station) }, ico('reach'), t('Travel times')),
        h('button', { type: 'button', className: 'tool', onclick: () => handlers.onMeet?.({ ids: [station.id, null] }) }, ico('meet'), t('Meet up')),
        h('button', { type: 'button', className: 'tool', onclick: () => handlers.onBoard?.(station) }, ico('board'), t('Departure board')),
      ),
      ways.length ? h('div', { className: 'station-modes' },
        h('button', { type: 'button', className: 'btn rv-ride', onclick: () => passengerMode(station, ctx) }, ico('passengers'), t('Passenger mode')),
        h('button', { type: 'button', className: 'btn rv-inside', onclick: () => insideStation(station, ways, ctx) }, ico('station'), t('Inside station'))) : null,
      siteSection(station),
      hub.liveEl,
      h('section', {}, h('h3', {}, t('Lines')), station.lines.map((code) => lineSection(station, code))),
      walkSection(station),
      station.transfers.size
        ? h('section', {}, h('h3', {}, t('Other transfers')), h('div', { className: 'chips' }, [...station.transfers].map((code) => h('span', { className: 'chip' }, transferLabel(code)))))
        : null,
      hub.closeSection(station),
    );
    patch(hub.liveEl, renderStationLive(station));
  }
}
