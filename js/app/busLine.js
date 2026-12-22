// İETT's buses on the map (sim/busnet.js, data/busnet.bin, fetched once the map is up): a line's
// panel and its way both ways, a bus stop's panel, the stops close in (render/busStops.js), and with
// the View menu's "Bus routes" the streets the buses take and all of them on their way.

import { createBusRoutes } from '../render/busRoutes.js';
import { createBusStops, STOPS_FROM } from '../render/busStops.js';
import { busesAt, busPlace, linkRoad } from '../sim/busFleet.js';
import { busNet, readBusNet, setBusNet } from '../sim/busnet.js';
import { shownWay, stationsAt } from '../sim/busTimes.js';
import { busStopId, stopOfId } from '../sim/search.js';
import { t as tr } from '../ui/i18n.js';
import { hideTooltip, svg } from './page.js';
import { expose } from '../share.js';

export function createBusLine(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    busesNow, busLegAt, busLinkRoad, drawBusStops, leaveBus, loadBusNet, selectBus, selectStop, showBusRoutes, showBusStops, showBusWay, showOverview, stopPoint,
  });
  expose(hub, {
    get busShown() { return busShown; },
    get noBuses() { return failed; },
    get shownBuses() { return shownBuses; }, set shownBuses(v) { shownBuses = v; },
  });
  const {
    bounds, clearFocus, clearOverlays, clock, frameBox, LINE_MIN_SPAN, map, network, pastYear, revealPoint, setPanelOpen, trains,
  } = hub;

  let busShown = null; // the line whose way is on the map
  let shownBuses = []; // the buses drawn last (main.js vehicles())
  let marks = null; // the stops close in
  let marksOn = true;
  let routes = null; // the streets they take
  let routesOn = false;
  let failed = Boolean(pastYear); // (nothing to show: not loaded, or not that year's)
  let started = false; // (the View menu's saved choice, before that)

  // The bus lines are in (the promise: whether they could be): journeys planned again with them,
  // the stops drawn. Not in a past year, which has its own network of rail only.
  const fetchNet = () => fetch('data/busnet.bin').then((r) => (r.ok ? r.arrayBuffer() : null));
  function loadBusNet() {
    started = true;
    if (pastYear) return Promise.resolve(false);
    return fetchNet()
      .then((buf) => {
        if (!setBusNet(buf)) return notLoaded();
        hub.busBuf = buf;
        routes = createBusRoutes(svg.querySelector('.bus-routes'), busNet(), bounds);
        marks = createBusStops(svg, busNet(), {
          project: bounds.project,
          metresPerUnit: bounds.metresPerUnit,
          select: (stop) => !hub.viewport.didMove() && selectStop(stop, { reveal: false, click: { end: hub.pressedEnd } }),
        });
        drawBusStops();
        hub.reach = null;
        hub.parkRide?.clear();
        // A line or a stop opened by a link: its way on the map too, its panel.
        const view = hub.panel.view();
        const { stop, map: seen } = hub.linkState;
        const asked = view.kind === 'overview' && stop ? busNet().stopOf(stop) : undefined;
        if (view.kind === 'bus' && busNet().lineOf(view.code) !== undefined) selectBus(view.code, null, { frame: view.frame });
        else if (asked !== undefined) selectStop(asked, { reveal: !seen });
        else hub.panel.busesReady();
        return true;
      })
      .catch(notLoaded);
  }
  function notLoaded(err) {
    console.warn('No İETT bus lines:', err ?? 'not in data/busnet.bin');
    failed = true;
    if (routesOn) showBusRoutes(true);
    return false;
  }

  // ---- Bus stops ----
  // One as a point (sim/points.js), for the planner's ends and legs.
  function stopPoint(stop) {
    if (typeof stop === 'string') stop = stopOfId(stop);
    const net = busNet();
    return { ...hub.makePoint(net.lat[stop], net.lng[stop], net.title(net.name[stop]), { named: true }), stop };
  }
  function drawBusStops() {
    if (!marks) return;
    if (routesOn) routes.draw(hub.viewport.visibleBox(0.1), hub.viewport.unitsPerPixel());
    const view = hub.panel?.view();
    marks.draw(hub.viewport.visibleBox(0.1), hub.viewport.unitsPerPixel(), { on: marksOn, chosen: view?.kind === 'stop' ? view.stop : null });
  }
  function showBusStops(on) {
    marksOn = on;
    drawBusStops();
  }
  function showBusRoutes(on) {
    routesOn = on;
    if (on && failed && started) hub.showToast(tr(pastYear ? 'Leave the past year first: this works on today’s network.' : 'Bus routes couldn’t be loaded.'));
    if (!on) routes?.clear();
    drawBusStops();
    trains.update(hub.vehicles());
  }
  // Its panel; one clicked on the map while a journey or a meeting is planned goes to an end of it
  // instead (click: { end }, the route end whose box had the cursor).
  function selectStop(stop, { reveal = true, click = null } = {}) {
    hideTooltip();
    const { kind } = hub.panel.view();
    if (click && kind === 'route') return hub.panel.setRouteEnd(hub.panel.routeEndFor(click.end), stopPoint(stop));
    if (click && kind === 'meet') return hub.panel.fillMeet(stopPoint(stop));
    clearOverlays();
    clearFocus();
    map.setSelected(null);
    trains.setSelected(null);
    hub.panel.show({ kind: 'stop', stop });
    setPanelOpen(true);
    if (reveal) {
      const net = busNet();
      const [x, y] = bounds.project(net.lng[stop], net.lat[stop]);
      const mpp = hub.viewport.unitsPerPixel() * bounds.metresPerUnit;
      // (as close as the stops around it show)
      if (mpp > STOPS_FROM && !hub.viewport.isTilted()) hub.viewport.flyTo(x, y, (hub.viewport.getView().zoom * mpp) / (STOPS_FROM / 2), ...hub.freeMiddle());
      else revealPoint(x, y);
    }
    drawBusStops();
    hub.scheduleUrlUpdate();
  }

  // ---- A line: its panel, its way both ways on the map as a route (map.showRoute: along its
  // streets, with its stops; the streets only its other variants take fainter) and its buses at
  // full strength over the faded map, drawn even with the bus layer off (busesNow). ----
  let kept = { key: null, plans: [] };
  function busPlansOf(view) {
    const net = busNet();
    const s = shownWay(net, view, clock.time);
    if (!s) return [];
    const key = `${view.code}|${s.p}|${s.ways.map((w) => w.patterns[0])}`;
    if (kept.key === key) return kept.plans;
    const { pStart, seqStop, seqHop } = net;
    const count = (p) => pStart[p + 1] - pStart[p];
    const seen = new Set(); // hops drawn already
    const points = {};
    const main = s.ways.map((w) => (w === s.way ? s.p : w.patterns[0]));
    const legs = main.map((p) => {
      const stops = Array.from(seqStop.subarray(pStart[p], pStart[p + 1]));
      for (let k = pStart[p]; k < pStart[p + 1] - 1; k++) seen.add(seqHop[k]);
      for (const stop of stops) points[busStopId(stop)] ??= stopPoint(stop);
      const rail = stationsAt(net, stops, network.stations);
      const via = [...rail].sort((a, b) => a[0] - b[0]).flatMap(([, list]) => list.map((st) => st.id));
      return { kind: 'bus', code: view.code, pattern: p, i: 0, j: count(p) - 1, from: busStopId(stops[0]), to: busStopId(stops.at(-1)), stops: stops.map(busStopId), via };
    });
    for (const p of s.ways.flatMap((w) => w.patterns)) {
      for (let k = 0, i = -1; k < count(p); k++) {
        const hop = k < count(p) - 1 ? seqHop[pStart[p] + k] : null;
        if (hop !== null && !seen.has(hop)) {
          seen.add(hop);
          if (i < 0) i = k;
        } else if (i >= 0) {
          legs.push({ kind: 'bus', code: view.code, pattern: p, i, j: k, faint: true, stops: [] });
          i = -1;
        }
      }
    }
    // (the faint ones under the others)
    kept = { key, plans: [{ busLine: view.code, points, legs: legs.reverse() }] };
    return kept.plans;
  }
  // The way the panel shows, on the map (another one chosen there).
  function showBusWay(view = hub.panel.view()) {
    map.showRoute(busPlansOf(view), { ends: false });
  }

  // busId: one of its buses, clicked on the map (busFleet.js ids). frame: the map shows the whole line.
  function selectBus(code, busId = null, { frame = true } = {}) {
    const net = busNet();
    if (net && net.lineOf(code) === undefined) return;
    hideTooltip();
    if (busShown !== code) clearOverlays();
    clearFocus();
    map.setSelected(null);
    trains.setSelected(busId);
    const view = { kind: 'bus', code, busId, frame };
    hub.panel.show(view);
    busShown = code;
    trains.setFocusLine(`bus:${code}`);
    setPanelOpen(true);
    if (net) {
      showBusWay(view);
      if (frame) frameBus();
    }
    hub.scheduleUrlUpdate();
  }
  // The whole line in view, its way each way (on the schematic map, the stations on it).
  function frameBus() {
    const plan = kept.plans[0];
    const schematic = svg.classList.contains('schematic');
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const add = (x, y) => {
      b.minX = Math.min(b.minX, x);
      b.maxX = Math.max(b.maxX, x);
      b.minY = Math.min(b.minY, y);
      b.maxY = Math.max(b.maxY, y);
    };
    for (const leg of plan.legs) {
      if (leg.faint) continue;
      if (schematic) for (const id of leg.via) add(network.stations.get(id).x, network.stations.get(id).y);
      else for (const id of leg.stops) add(plan.points[id].x, plan.points[id].y);
    }
    if (b.minX > b.maxX) return;
    for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
      const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
      b[lo] -= grow;
      b[hi] += grow;
    }
    frameBox(b);
  }
  // Leaving the bus panel (sidePanel.js show): its way and the focus on its buses go.
  function leaveBus() {
    if (!busShown) return;
    busShown = null;
    trains.setFocusLine(hub.focusedLine);
    if (map.routeIsBus?.()) map.showRoute(null);
  }

  // The buses on the map now: with the bus layer on all of them, with it off those of the line in the
  // panel (code). Only on the real map (the schematic one has no streets), and only those in view (all
  // of them in the 3D view, which shows more than the flat rectangle).
  function busesNow(box) {
    const code = routesOn ? null : busShown;
    const on = (routesOn || code) && !svg.classList.contains('schematic') && !svg.classList.contains('morphing');
    shownBuses = on ? busesAt(busNet(), clock.time, bounds.project, { box, code }) : [];
    return shownBuses;
  }
  // A journey's bus between two stations (network.buses: a past year's, or before the bus lines are
  // in) along its streets, or null: straight. In a past year their file is only read for this.
  let pastRoads = null;
  function busLinkRoad(leg) {
    const net = busNet() ?? pastRoads;
    if (net) return linkRoad(net, leg.link, network.stations.get(leg.from), network.stations.get(leg.to), bounds.project);
    if (pastYear && pastRoads === null) {
      pastRoads = false;
      fetchNet()
        .then((buf) => {
          pastRoads = (buf && readBusNet(buf)) || false;
          map.clearRoads();
        })
        .catch(() => {});
    }
    return null;
  }
  // Where the bus of a journey's leg is (render/journeyPlayer.js), or null: straight.
  function busLegAt(leg, t) {
    const net = busNet();
    if (!net || leg.pattern === undefined || svg.classList.contains('schematic') || svg.classList.contains('morphing')) return null;
    return busPlace(net, leg.pattern, leg.dep, t, bounds.project);
  }

  function showOverview() {
    clearFocus();
    clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
    hub.panel.show({ kind: 'overview' });
    drawBusStops();
    hub.scheduleUrlUpdate();
  }
}
