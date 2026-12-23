// The meeting point: the place where the slowest of 2–4 people arrives first.

import { carTrip } from '../sim/car.js';
import { sideOf } from '../sim/crossings.js';
import { createParkRide } from '../sim/parkRide.js';
import { allTheWay, isPoint, metresBetween as pointMetres, onWater, sameSide, WALK_FAR, walkLinks, walkSeconds } from '../sim/points.js';
import { t as tr } from '../ui/i18n.js';
import { hideTooltip } from './page.js';
import { expose } from '../share.js';

export function createMeeting(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    clearOverlays, fillRouteAt, locatePoint, makePoint, meetCandidates, openMeet, openRoute, pointAt, selectDepot, selectStation, selectTrain, showMeetRoutes,
    showReach,
  });
  expose(hub, {
    get meetSpotList() { return meetSpotList; }, set meetSpotList(v) { meetSpotList = v; },
    get placePoint() { return placePoint; },
    get savedEnd() { return savedEnd; },
    get placeToSave() { return placeToSave; },
    get parkRide() { return parkRide; },
    get routePicking() { return routePicking; },
    get meetPicking() { return meetPicking; },
  });
  const {
    bounds, clearFocus, clock, geometry, isRealTime, map, network, parkSpaces, pastYear, planner, plannerFor, reachTimes, revealPoint, setPanelOpen,
    showToast, trains, updateReachMap, updateTimeMap,
  } = hub;

  // ---- Meeting point: the place where the slowest of 2–4 people arrives first ----
  // A station, or one of the places people meet (data/meetspots.json: squares, landmarks,
  // shopping centres, parks, the seaside), walked to from the stations around it.
  const MEET_RESULTS = 6;
  const meetFair = (a, b) => a.worst - b.worst || a.total - b.total;
  // The places, as points ({ lat, lng, label, x, y…, spot: { id, kind }, links }), with the
  // stations within walking distance (made when first asked for: makePoint needs the map); and with
  // those reached without steps, for a step-free meeting. null: to be made again.
  let meetSpotList = null; // { any, free }
  function meetSpots(stepFree = false) {
    meetSpotList ??= {};
    return (meetSpotList[stepFree ? 'free' : 'any'] ??= (hub.meetSpotsData?.spots ?? []).map((s) => ({ ...makePoint(s.lat, s.lng, s.name), spot: { id: `spot:${s.id}`, kind: s.kind }, links: walkLinks(network.stations, s, stepFree) })).filter((p) => p.links.length));
  }
  // A meeting place by the id the panel keeps: a station id as it is, a place's point.
  const meetPlace = (id) => (typeof id === 'string' && id.startsWith('spot:') ? meetSpots().find((p) => p.spot.id === id) ?? null : id);
  const SHORT_WALK = 6 * 60; // s from the station: "Little walking"
  // ids: where each person starts, a station id or a point (sim/points.js).
  // opts: { t (setting off, default now), fewChanges, side (EUROPE / ASIA, or null: either),
  //   kinds (Set of place kinds, or null: all), shortWalk (places near a station only), stepFree,
  //   avoid (planner.js: the stations with a lift out of order; never where one starts),
  //   keep (a station's or a place's id to have in the lists wherever it comes, if all can get there) }.
  // -> { all (the best stations and places together), stations, places }: [{ id, times, worst,
  //    total, place? (a place's point), walk? ({ id, seconds }: from its nearest station) }].
  function meetCandidates(ids, { t = clock.time, fewChanges = false, side = null, kinds = null, shortWalk = false, stepFree = false, avoid = null, keep = null } = {}) {
    const plan = plannerFor({ fewChanges, stepFree });
    const all = ids.map((id) => (!fewChanges && t === clock.time && !isPoint(id) && id === hub.reach?.id && stepFree === hub.reach.stepFree && avoid === hub.reach.avoid ? reachTimes(id) : plan.reach(id, t, undefined, { avoid })));
    const onSide = (p) => side === null || sideOf(p.lat, p.lng) === side;
    const out = [];
    for (const [sid, first] of all[0]) {
      const times = [first, ...all.slice(1).map((m) => m.get(sid))];
      if (times.some((x) => x === undefined)) continue;
      if (!onSide(network.stations.get(sid))) continue;
      out.push({ id: sid, times, worst: Math.max(...times), total: times.reduce((a, b) => a + b, 0) });
    }
    out.sort(meetFair);
    // Stations with the same name (Sirkeci on Marmaray, T1 and the pier) count once.
    const seen = new Set();
    // (the first n, and the one to keep)
    const top = (list, n) => list.filter((c, i) => i < n || c.id === keep);
    const stations = top(out.filter((c) => {
      const name = network.stations.get(c.id).name;
      return c.id === keep || (!seen.has(name) && seen.add(name));
    }), MEET_RESULTS);
    // A place: by train to a station near it and the walk from there, or on foot all the way.
    const places = [];
    for (const p of meetSpots(stepFree)) {
      if (!onSide(p) || (kinds && !kinds.has(p.spot.kind)) || (shortWalk && p.links[0].seconds > SHORT_WALK)) continue;
      const times = all.map((m, i) => {
        let best = Infinity;
        for (const l of p.links) if (m.has(l.id)) best = Math.min(best, m.get(l.id) + l.seconds);
        const from = isPoint(ids[i]) ? ids[i] : network.stations.get(ids[i]);
        const metres = from && sameSide(from, p) ? pointMetres(from, p) : Infinity;
        if (metres <= WALK_FAR) best = Math.min(best, allTheWay(from, p, 'walk', undefined, stepFree)?.seconds ?? (stepFree ? Infinity : walkSeconds(metres)));
        return best;
      });
      if (times.some((x) => x === Infinity)) continue;
      places.push({ id: p.spot.id, place: p, walk: p.links[0], times, worst: Math.max(...times), total: times.reduce((a, b) => a + b, 0) });
    }
    places.sort(meetFair);
    const half = MEET_RESULTS / 2;
    return { all: [...top(stations, half), ...top(places, half)].sort(meetFair), stations, places: top(places, MEET_RESULTS) };
  }
  // plans: everyone's journey there (the panel's, set off now or arriving by a time).
  function showMeetRoutes(ids, focus, plans = null) {
    const place = meetPlace(focus);
    plans ??= place ? ids.filter((id) => id !== place).map((id) => planner.plan(id, place, clock.time)) : [];
    plans = plans.filter(Boolean);
    map.showRoute(plans);
    map.showRouteEnds({ starts: ids.filter(isPoint), to: isPoint(place) ? place : null });
    map.setSelected(isPoint(place) ? null : focus);
    trains.redraw();
    hub.scheduleUrlUpdate();
  }
  function openMeet(next = {}) {
    hideTooltip();
    map.showReach(null);
    hub.reach = null;
    clearFocus();
    trains.setSelected(null);
    map.setSelected(null);
    hub.panel.show({ kind: 'meet', ...next });
    setPanelOpen(true);
  }
  function clearOverlays() {
    hub.sites?.focus(null);
    setTimeout(() => updateTimeMap(), 0); // leaving the travel-time view: back to the map's own shape
    map.showRoute(null);
    map.showRouteEnds(null);
    map.showReach(null);
    hub.reach = null;
    trains.redraw();
  }
  function showReach(station) {
    setTimeout(() => updateTimeMap(), 0); // after the panel shows the new start station
    if (hub.accessShown) hub.accessMapCtl.show(null); // (one or the other: both colour the stations)
    hideTooltip();
    clearFocus();
    trains.setSelected(null);
    map.setSelected(null);
    map.showRoute(null);
    hub.panel.show({ kind: 'reach', station });
    updateReachMap();
    trains.redraw();
    setPanelOpen(true);
    hub.scheduleUrlUpdate();
  }

  // A point off the network as a route's start or end (sim/points.js): where it is on the
  // real map, and its nearest station and how far from it, to place it on other shapes.
  // named: a place found by name (its label is its name, kept in links: points.js formatPoint).
  function makePoint(lat, lng, label = 'Point on the map', { named = false } = {}) {
    const [x, y] = bounds.project(lng, lat);
    let near = null;
    let best = Infinity;
    for (const s of network.stations.values()) {
      const m = pointMetres({ lat, lng }, s);
      if (m < best) [best, near] = [m, s.id];
    }
    const g = near && geometry.geo.pos.get(near);
    return { lat, lng, label, named, x, y, near: g ? near : null, dx: g ? x - g.x : 0, dy: g ? y - g.y : 0 };
  }
  // A place found by name, or one of one's own without a name, as a point.
  const placePoint = (p) => (p.name ? makePoint(p.lat, p.lng, p.name, { named: true }) : makePoint(p.lat, p.lng));
  // One of one's own places (data/saved.js) as an end of a journey (null: a station this network
  // hasn't got), and an end as a place to save.
  const savedEnd = (x) => (typeof x === 'string' ? (network.stations.has(x) ? x : null) : x && placePoint({ ...x, name: x.label }));
  const placeToSave = (end) => (isPoint(end) ? { lat: end.lat, lng: end.lng, label: end.named ? end.label : null } : end);
  // Park and ride: by car to a car park near a station, then by train.
  const parkRide = pastYear ? null : createParkRide({
    stations: network.stations,
    parks: () => hub.parks,
    drive: (a, b, t) => carTrip(hub.traffic, a, b, t),
    plan: (from, to, t, opts) => plannerFor(opts).plan(from, to, t, opts),
    reach: (from, t) => planner.reach(from, t),
    point: (park) => makePoint(park.lat, park.lng, park.name),
    // (known only for right now: with the clock at another time, who knows)
    full: (park) => {
      const now = isRealTime() ? parkSpaces.of(park.id) : null;
      return Boolean(now) && (now.free === 0 || !now.open);
    },
  });
  // The point at a place on screen, or null (and a word why) on the water.
  function pointAt(clientX, clientY) {
    const w = hub.viewport.toWorld(clientX, clientY);
    const [lng, lat] = bounds.unproject(w.x, w.y);
    if (onWater(hub.coastline?.rings, lat, lng)) {
      showToast(tr('That’s on the water: pick a place on land.'));
      return null;
    }
    return makePoint(lat, lng);
  }
  // The route planner is open (and the map shows where points are): a click on the map puts
  // the place there at an end (panel.routeEndFor), not while a journey is played or followed.
  const routePicking = () => hub.panel?.view().kind === 'route' && hub.pointsHere() && !hub.guide?.active() && !hub.player?.playing();
  // The meeting point is open with someone's start still to choose: a click on the map is
  // where they are.
  const meetPicking = () => hub.panel?.view().kind === 'meet' && hub.panel.meetOpen() && hub.pointsHere();
  // A click (event) on the map while picking: its point fills the open end (or person).
  function fillRouteAt(e) {
    if (!e) return false;
    if (meetPicking()) {
      const point = pointAt(e.clientX, e.clientY);
      if (point) hub.panel.fillMeet(point);
      return true;
    }
    if (!routePicking()) return false;
    const point = pointAt(e.clientX, e.clientY);
    if (point) hub.panel.setRouteEnd(hub.panel.routeEndFor(hub.pressedEnd), point);
    return true;
  }
  // Where the person is, as a point (null if the browser can't or may not tell).
  function locatePoint() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) {
        showToast(tr('This browser can’t tell where you are.'));
        resolve(null);
        return;
      }
      showToast(tr('Finding where you are…'));
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve(makePoint(pos.coords.latitude, pos.coords.longitude, 'My location')),
        (err) => {
          showToast(err.code === 1 ? tr('Location access was refused.') : tr('Couldn’t find where you are.'));
          resolve(null);
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
      );
    });
  }

  function openRoute(ends = {}) {
    hideTooltip();
    map.showReach(null);
    hub.reach = null;
    clearFocus();
    trains.setSelected(null);
    map.setSelected(null);
    hub.panel.show({ kind: 'route', ...ends });
    setPanelOpen(true);
  }

  // reveal: bring it into view (not when restoring a shared link, which has its own view).
  // end: the route end whose box had the cursor (a station clicked on the map: pressedEnd).
  function selectStation(station, { reveal = true, end = null } = {}) {
    hideTooltip();
    // While planning a route, clicking a station puts it at an end instead (panel.routeEndFor).
    if (hub.panel.view().kind === 'route') {
      hub.panel.fillRoute(station.id, end);
      return;
    }
    if (hub.panel.view().kind === 'meet') {
      hub.panel.fillMeet(station.id);
      return;
    }
    // In the travel-time view, clicking a station starts from there.
    if (hub.panel.view().kind === 'reach') {
      showReach(station);
      return;
    }
    clearFocus();
    trains.setSelected(null);
    map.setSelected(station.id);
    clearOverlays();
    hub.panel.show({ kind: 'station', station });
    setPanelOpen(true);
    if (reveal) revealPoint(station.x, station.y);
    hub.scheduleUrlUpdate();
  }

  // A vehicle, by its trip or its own key (sim/fleet.js): its view goes on with it to its next trips.
  function selectTrain(id) {
    const vehicle = hub.vehicleById(id)?.unit ?? id;
    hideTooltip();
    clearOverlays();
    clearFocus();
    map.setSelected(null);
    trains.setSelected(vehicle);
    hub.panel.show({ kind: 'train', vehicle });
    setPanelOpen(true);
  }

  // A depot (data/depots.json), brought into view when it was picked in the panel.
  function selectDepot(id, { reveal = false } = {}) {
    hideTooltip();
    clearOverlays();
    clearFocus();
    map.setSelected(null);
    trains.setSelected(null);
    hub.panel.show({ kind: 'depot', depot: id });
    setPanelOpen(true);
    if (reveal) hub.zoomToDepot(id);
  }
}
