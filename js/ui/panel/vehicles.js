// The views of a train, an İETT bus line, a bus stop (busPanel.js) and a passenger followed.

import { carLoads } from '../../model/train.js';
import { carCount } from '../../render/trainRenderer.js';
import { busNet } from '../../sim/busnet.js';
import { boardAt, RAIL_NEAR } from '../../sim/busTimes.js';
import { createBusViews } from '../busPanel.js';
import { t, tp } from '../i18n.js';
import { formatCount, formatEta, incidentLabel, lineLabel, uniqueByLabel, vehicleName, vehicleOf } from '../labels.js';
import { driveTrain } from '../railViews.js';
import { h, hhmm, ico, loadColor, patch, pct, signed } from './parts.js';
import { expose } from '../../share.js';

export function createVehicleViews(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    busesHere, busesNear, renderRiderLive, showBus, showBusStop, showRider, showTrain, stopLink, updateBus, updateTrain,
  });
  expose(hub, {
    get busViews() { return busViews; },
  });
  const {
    badge, busBadge, count, ctx, fleetCard, handlers, header, passengers, refresh, setRoot, stat, stationLink, stations, svcById,
  } = hub;

  // ---------------- Train ----------------
  // A vehicle by its key (sim/fleet.js), or by its trip where it has none: on a trip, or between two of them.

  // What its head and buttons show changes with this.
  const stateOf = (tr) => (tr ? (tr.idle ? `${tr.idle} ${tr.service.id}` : tr.id) : '');
  let shownState = '';

  // Between two trips, on its way from or to the depot, or in it.
  function renderIdle(id, tr, now0) {
    const day = ctx.fleet.day(id);
    if (!day) return [h('p', { className: 'muted' }, t('This vehicle has finished its trip.'))];
    const next = day.trips.find((x) => x.start > now0);
    const first = next && next.svc.profile.stops[0].station;
    const leaving = next ? h('div', { className: 'p-next' }, signed(`→ ${next.svc.terminus.name}`), h('span', { className: 'muted' }, ` · ${hhmm(next.start)} · ${formatEta(next.start - now0)}`)) : null;
    let state;
    if (tr?.idle === 'waiting') {
      state = [h('h3', {}, t('Between two trips')), h('div', {}, tp('At {station}, nobody on board', { station: stationLink(tr.at) })),
        tr.away >= 1 ? h('div', { className: 'p-meta' }, t('Stands aside until the one before it has left.')) : null, leaving];
    } else if (tr?.idle === 'out') {
      state = [h('h3', {}, t('Running empty')), h('div', {}, ...tp('From {depot} to {station}', { depot: hub.depotLink(tr.depot), station: stationLink(first) })), leaving];
    } else if (tr) {
      const back = day.spans.find((x) => x.to > now0);
      state = [h('h3', {}, t('Running empty')), h('div', {}, ...tp('To {depot}', { depot: hub.depotLink(tr.depot) })),
        back ? h('div', { className: 'p-meta' }, t('In it at {time}', { time: hhmm(back.to) })) : null];
    } else {
      const out = day.spans.find((x) => x.from > now0);
      const depot = out?.depot ?? day.spans.at(-1).depotIn;
      state = [h('h3', {}, t('In the depot')), depot ? h('div', {}, hub.depotLink(depot)) : null,
        h('div', { className: 'p-meta' }, out ? t('Out again at {time}', { time: hhmm(out.from) }) : t('It has done its trips for the day.'))];
    }
    return [h('section', { className: 'p-first' }, state), hub.daySection(id, now0)];
  }

  function renderTrainLive(id) {
    const tr = ctx.vehicle(id);
    if (!tr || tr.idle) return renderIdle(id, tr, ctx.now());
    const cap = passengers.capacityOf(tr.service);
    const load = passengers.loadOf(tr.id);
    const ratio = load / cap;
    const cars = carCount(tr.line);
    const stops = tr.service.profile.stops;

    const now0 = ctx.now();
    const inc = tr.broken ? ctx.incidents?.ofTrip(tr.id, now0) : null;
    // Broken down, held up behind a breakdown, or running late.
    let alert = null;
    if (inc) {
      alert = h('div', { className: 'p-alert broken' },
        h('strong', {}, signed(`⚠ ${incidentLabel(inc.kind)}`)),
        h('div', {}, t('Stopped {place} · moves on in {eta}', { place: inc.next ? t('between {a} and {b}', { a: inc.at.name, b: inc.next.name }) : t('at {station}', { station: inc.at.name }), eta: formatEta(tr.resumesIn) })),
        h('button', { type: 'button', className: 'btn', dataset: { resolve: String(inc.id) } }, t('Clear the fault now')),
      );
    } else if (tr.held?.slow) {
      alert = h('div', { className: 'p-alert late' },
        h('strong', {}, t('Waiting longer at the station: trains running late')),
        h('div', {}, t('Moves on in {eta} · {n} min late', { eta: formatEta(tr.resumesIn), n: Math.max(1, Math.round(tr.late / 60)) })),
      );
    } else if (tr.held) {
      alert = h('div', { className: 'p-alert held' },
        h('strong', {}, t('Held up by a breakdown ahead')),
        h('div', {}, t('Moves on in {eta} · {n} min late', { eta: formatEta(tr.resumesIn), n: Math.max(1, Math.round(tr.late / 60)) })),
      );
    } else if (tr.late >= 60) {
      alert = h('div', { className: 'p-alert late' }, t(ctx.incidents?.affectingAt(now0).some((i) => i.kind === 'slow' && i.line === tr.line) ? 'Running {n} min late' : 'Running {n} min late after a breakdown', { n: Math.round(tr.late / 60) }));
    }

    const status =
      tr.state === 'dwelling'
        ? tr.next
          ? tp('Stopped at {station} · leaves {eta}', { station: stationLink(tr.at), eta: formatEta(tr.departIn) })
          : tp('Arrived at terminus {station}', { station: stationLink(tr.at) })
        : tp('Between {a} and {b}', { a: stationLink(tr.at), b: stationLink(tr.next) });

    return [
      alert,
      tr.boardingDelay && tr.state === 'dwelling' ? h('strong', { className: 'dispatch-active' }, t('Extra boarding time · {n} s', { n: tr.boardingDelay })) : null,
      tr.extra ? h('strong', { className: 'dispatch-active' }, t('Extra service · simulation')) : null,
      h('section', { className: 'p-first' },
        h('h3', {}, t('Occupancy')),
        cars ? h('div', { className: 'car-list' },
          h('div', { className: 'p-meta' }, t('Estimated by car · rear → front')),
          h('div', { className: 'car-strip', role: 'img', ariaLabel: carLoads(load, cap, cars).map((car, i) => `${cars - i}: ${pct(car.ratio * 100)}`).join(', ') }, carLoads(load, cap, cars).map((car, i) =>
            h('div', { title: car.load + ' / ' + car.capacity, style: { borderColor: loadColor(car.ratio) } },
              h('small', {}, String(cars - i)), h('b', {}, pct(car.ratio * 100))))),
          h('div', { className: 'p-meta' }, Math.round((tr.speed ?? 0) * 3.6) + ' km/h · ', tr.doors > 0 ? t('Doors open') : t('Doors closed'))) : null,
        h('div', { className: 'occ' }, h('span', { className: 'occ-num' }, pct(ratio * 100)), h('span', { className: 'muted' }, t('{load} / {cap} passengers', { load: formatCount(load), cap: formatCount(cap) }))),
        h('div', { className: 'bar' }, h('div', { className: 'bar-fill', style: { width: `${Math.min(100, ratio * 100)}%`, background: loadColor(ratio) } })),
      ),
      h('section', {},
        h('h3', {}, t('Next station')),
        tr.next
          ? h('div', {},
              h('div', { className: 'p-next' }, stationLink(tr.next), h('span', { className: 'muted' }, ` · ${formatEta(tr.nextIn)}`)),
              h('div', { className: 'p-meta' }, t('{n} passengers getting off', { n: formatCount(passengers.alightingAt(tr.id, tr.next.id)) })),
            )
          : h('p', { className: 'muted' }, t('End of the line.')),
      ),
      h('section', {},
        h('h3', {}, t('Position')),
        h('div', {}, status),
        h('div', { className: 'p-meta' }, t('Stop {i} of {n}', { i: tr.stopIndex + 1, n: stops.length })),
      ),
      hub.daySection(tr.unit, now0, tr.id),
      // Make it break down, to see the delays spread behind it.
      tr.held || !tr.next
        ? null
        : h('section', {},
            h('h3', {}, t('Simulate a breakdown')),
            h('div', { className: 'breakdown-row' },
              [5, 15, 30].map((m) => h('button', { type: 'button', className: 'chip', dataset: { breakdown: String(m * 60), trip2: tr.id } }, t('{n} min', { n: m }))),
            ),
            h('p', { className: 'p-note muted' }, t('It stops where it is; the vehicles behind wait at the stations before it.')),
          ),
    ];
  }

  // The same view as time goes on: again from its head when its vehicle has begun another trip.
  function updateTrain(id) {
    if (stateOf(ctx.vehicle(id)) !== shownState) showTrain(id);
    else patch(hub.liveEl, renderTrainLive(id));
  }

  function showTrain(id) {
    const tr = ctx.vehicle(id);
    const day = ctx.fleet.day(id);
    const svc = tr?.service ?? day?.trips[0].svc ?? svcById.get(id.slice(0, id.lastIndexOf('-')));
    const { line } = svc;
    const n = tr?.number ?? day?.n;
    const riding = tr && !tr.idle;
    const following = ctx.following?.() === id;
    shownState = stateOf(tr);
    hub.liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({
        title: n ? hub.vehicleTitle(line, n) : `${lineLabel(line.code)} ${vehicleName(vehicleOf(line))}`,
        color: line.color,
        badges: [badge(line.code)],
        sub: svc.loop
          ? line.name + t(' · one-way loop')
          : riding ? t('{name} · toward {to}', { name: svc.pattern && svc.pattern !== line.name ? svc.pattern : line.name, to: svc.terminus.name }) : line.name,
        back: true,
      }),
      fleetCard(line),
      riding && svc.profile.stops[tr.stopIndex].meters > 0 ? h('button', { type: 'button', className: 'btn rv-drive',
        onclick: () => driveTrain(svc, tr.stopIndex, ctx) }, t('Driver mode') + ' · ' + tr.at.name) : null,
      tr ? h(
        'div',
        { className: 'p-actions' },
        h(
          'button',
          {
            type: 'button',
            className: `btn${following ? ' on' : ''}`,
            ariaPressed: String(following),
            onclick: () => {
              handlers.onFollow?.(following ? null : id);
              showTrain(id);
            },
          },
          t(following ? 'Stop following' : 'Follow this vehicle'),
        ),
      ) : null,
      hub.liveEl,
    );
    patch(hub.liveEl, renderTrainLive(id));
  }

  // ---------------- İETT bus lines and stops (busPanel.js) ----------------

  let busV = null;
  let busParts = null; // { pick, way, charts }: a line's parts besides liveEl
  const busViews = () =>
    (busV ??= createBusViews({
      h, header, stat, stationLink, stopLink, busBadge, count, ico, ctx, handlers,
      stationBadges: (st) => uniqueByLabel(st.lines).map(badge),
      refresh: () => refresh(),
    }));
  // A bus stop by its name (or other words): its panel.
  function stopLink(stop, text = null) {
    const net = busNet();
    return h('button', { type: 'button', className: 'link', dataset: { stop: String(stop) } }, text ?? net.title(net.name[stop]));
  }

  function showBus(v) {
    const b = busViews().line;
    hub.liveEl = h('div', { className: 'p-live' });
    busParts = { pick: h('div', { className: 'bs-pick' }), way: h('div'), charts: h('div', { className: 'bus-charts' }) };
    setRoot(b.head(v), b.actions(v), hub.liveEl, h('section', {}, busParts.pick, busParts.way), busParts.charts, b.notes());
    updateBus(v);
  }
  function updateBus(v) {
    const b = busViews().line;
    patch(hub.liveEl, b.live(v));
    for (const [part, el] of Object.entries(busParts)) patch(el, b[part](v));
  }
  function showBusStop(v) {
    const b = busViews().stop;
    hub.liveEl = h('div', { className: 'p-live' });
    setRoot(b.head(v), b.actions(v), hub.liveEl, b.notes(v));
    patch(hub.liveEl, b.live(v));
  }

  // The next İETT buses at the stops around a place, each way of each line at the nearest of them:
  // rows as on the departure board, or null: none. Worked out again as the clock moves on.
  let board = { key: null };
  function busesNear(place, metres, opts = {}) {
    const net = busNet();
    if (!net) return null;
    const now0 = ctx.now();
    const key = `${place.lat},${place.lng},${Math.floor(now0 / 10)}`;
    if (board.key !== key || board.net !== net) {
      const stops = net.near(place.lat, place.lng, metres).map((x) => x.stop);
      board = { key, net, stops, list: stops.length ? boardAt(net, stops, now0, { n: 2 }) : [] };
    }
    return board.list.length ? busViews().rows(board.list, now0, opts) : null;
  }
  // The station panel's.
  function busesHere(station) {
    const rows = busesNear(station, RAIL_NEAR, { from: true });
    if (!rows) return null;
    return h('section', {}, h('h3', {}, t('İETT buses')), rows,
      h('p', { className: 'p-note muted' }, t('From the bus stops within 300 m of the station (İETT’s schedule, in traffic).')));
  }

  // ---------------- Following a passenger ----------------
  // One of the simulated people (sim/passengers.js track): where they are now, and their
  // journey so far as it happened (waits, rides, changes, walks), with what is still to come.

  function showRider() {
    const p = ctx.rider.get();
    hub.liveEl = h('div', { className: 'p-live' });
    const sub = p ? `${stations.get(p.origin)?.name ?? ''} → ${stations.get(p.dest)?.name ?? ''}` : '';
    setRoot(
      header({ title: t('A passenger'), sub, back: true }),
      h('div', { className: 'p-actions' },
        h('button', { type: 'button', className: 'btn rider-follow', onclick: () => { ctx.rider.setFollowing(!ctx.rider.following()); refresh(); } }, t('Keep in view')),
        h('button', { type: 'button', className: 'btn', onclick: () => ctx.rider.start() }, t('Another passenger')),
      ),
      hub.liveEl,
    );
    patch(hub.liveEl, renderRiderLive());
  }

  const stationName = (id) => stations.get(id)?.name ?? '';
  // Where the passenger is now and what they are doing, in a sentence (with badges).
  function riderNow(p, last, now0) {
    const so = (t0) => hub.mins(now0 - t0);
    switch (last.kind) {
      case 'wait':
        return [
          h('div', { className: 'rider-state' }, ...tp('Waiting at {station}', { station: stationLink(stations.get(last.at)) })),
          h('div', { className: 'muted' }, badge(last.line), ' ', t('for {n} min so far', { n: so(last.t) })),
        ];
      case 'board': {
        const v = ctx.rider.vehicle(last.trip);
        const fill = v ? Math.round(ctx.rider.fill(v) * 100) : null;
        return [
          h('div', { className: 'rider-state' }, badge(last.line), ' ', last.toward ? t('toward {to}', { to: stationName(last.toward) }) : t('Loop')),
          h('div', { className: 'muted' },
            t('Gets off at {station}', { station: stationName(last.to) }),
            v?.next ? ` · ${t('next: {name} in {n} min', { name: v.next.name, n: hub.mins(Math.max(0, v.nextIn)) })}` : '',
            fill !== null ? ` · ${t('{p}% full', { p: fill })}` : '',
          ),
        ];
      }
      case 'walk':
        return [h('div', { className: 'rider-state' }, t('Walking to {station}', { station: stationName(last.to) })), h('div', { className: 'muted' }, t('{n} min to go', { n: hub.mins(Math.max(0, last.until - now0)) }))];
      case 'bus':
        return [h('div', { className: 'rider-state' }, busBadge(last.code), ' ', t('İETT bus to near {station}', { station: stationName(last.to) })), h('div', { className: 'muted' }, t('{n} min to go', { n: hub.mins(Math.max(0, last.until - now0)) }))];
      case 'arrived':
        return [h('div', { className: 'rider-state done' }, t('Arrived at {station}', { station: stationName(p.dest) })), h('div', { className: 'muted' }, t('{n} min door to door (station to station)', { n: hub.mins(last.t - p.born) }))];
      case 'gaveUp':
        return [h('div', { className: 'rider-state gave-up' }, t('Gave up at {station}', { station: stationName(last.at) })), h('div', { className: 'muted' }, t('No train or boat came in time: they went another way (a taxi, a walk) and leave the simulation.'))];
      default:
        return [h('div', { className: 'rider-state' }, t('At {station}', { station: stationName(last.at) }))];
    }
  }

  // One line of the journey so far.
  function riderStep(e, prev) {
    const at = (txt, ...rest) => h('li', { className: `rider-step rs-${e.kind}` }, h('span', { className: 'num' }, hhmm(e.t)), h('span', {}, txt, ...rest));
    switch (e.kind) {
      case 'start':
        return at(t('Sets off from {station}', { station: stationName(e.at) }), e.joined ? h('span', { className: 'muted' }, ` · ${t('followed from {time}', { time: hhmm(e.joined) })}`) : null);
      case 'wait':
        return prev?.kind === 'start' && prev.at === e.at ? null : at(t('Waits at {station}', { station: stationName(e.at) }), ' ', badge(e.line));
      case 'board': {
        const waited = prev?.kind === 'wait' ? hub.mins(e.t - prev.t) : null;
        return at(badge(e.line), ' ', e.toward ? t('toward {to}', { to: stationName(e.toward) }) : t('Loop'), waited !== null ? h('span', { className: 'muted' }, ` · ${t('after {n} min waiting', { n: waited })}`) : null);
      }
      case 'alight':
        return at(t('Gets off at {station}', { station: stationName(e.at) }), prev?.kind === 'board' ? h('span', { className: 'muted' }, ` · ${t('{n} min on board', { n: hub.mins(e.t - prev.t) })}`) : null);
      case 'walk':
        return at(t('Walks to {station}', { station: stationName(e.to) }), h('span', { className: 'muted' }, ` · ${t('about {n} min', { n: hub.mins(e.until - e.t) })}`));
      case 'bus':
        return at(busBadge(e.code), ' ', t('İETT bus to near {station}', { station: stationName(e.to) }));
      case 'busFull':
        return at(t('Bus {code} full: another way', { code: e.code }));
      case 'rerouted':
        return at(t('Boats canceled at {station}: another way', { station: stationName(e.at) }));
      case 'arrived':
        return at(h('strong', {}, t('Arrives at {station}', { station: stationName(e.at) })));
      case 'gaveUp':
        return at(t('Gives up at {station}', { station: stationName(e.at) }));
      default:
        return null;
    }
  }

  function renderRiderLive() {
    const p = ctx.rider.get();
    if (!p) return [h('p', { className: 'muted' }, t('Nobody followed now (time was moved). Pick another passenger.'))];
    const now0 = ctx.now();
    const last = p.log.at(-1);
    const done = last.kind === 'arrived' || last.kind === 'gaveUp';
    const steps = p.log.map((e, i) => riderStep(e, p.log[i - 1])).filter(Boolean);
    // Still to come: the legs of their route after the current one.
    const ahead = done ? [] : p.route.slice(p.leg + 1);
    const rides = p.log.filter((e) => e.kind === 'board').length;
    const waited = p.log.reduce((sum, e, i) => (e.kind === 'board' && p.log[i - 1]?.kind === 'wait' ? sum + (e.t - p.log[i - 1].t) : sum), 0);
    for (const b of document.querySelectorAll('.rider-follow')) {
      b.classList.toggle('on', ctx.rider.following());
      b.ariaPressed = String(ctx.rider.following());
    }
    return [
      h('section', { className: 'rider-now' }, riderNow(p, last, now0)),
      h('div', { className: 'stats-grid rider-stats' },
        h('div', { className: 'stat' }, h('div', { className: 'stat-value' }, t('{n} min', { n: hub.mins((done ? last.t : now0) - p.born) })), h('div', { className: 'stat-label' }, done ? t('Journey') : t('On the way'))),
        h('div', { className: 'stat' }, h('div', { className: 'stat-value' }, t('{n} min', { n: hub.mins(waited) })), h('div', { className: 'stat-label' }, t('Time waiting'))),
        h('div', { className: 'stat' }, h('div', { className: 'stat-value' }, String(Math.max(0, rides - 1))), h('div', { className: 'stat-label' }, t('Changes'))),
      ),
      h('section', {}, h('h3', {}, t('So far')), h('ol', { className: 'rider-steps' }, steps)),
      ahead.length
        ? h('section', {}, h('h3', {}, t('Still to come')), h('ol', { className: 'rider-steps ahead' },
            ahead.map((l) => h('li', { className: 'rider-step' }, h('span', {}), l.walk
              ? h('span', {}, l.bus ? [busBadge(l.bus), ' ', t('İETT bus to near {station}', { station: stationName(l.to) })] : t('Walk to {name}', { name: stationName(l.to) }))
              : h('span', {}, badge(l.line), ' ', t('to {station}', { station: stationName(l.to) }))))))
        : null,
      h('p', { className: 'p-note muted' }, t('One of the simulated people: where they set off comes from real boardings by hour and where they go from İBB’s transport model, their way from the fastest journey at the time, crowding and breakdowns included.')),
    ];
  }
}
