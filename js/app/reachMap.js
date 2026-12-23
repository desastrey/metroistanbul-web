// Travel times from a station on the map, and the workplaces and people within reach.

import { REACH_BANDS, reachBand, SAVED_BANDS, savedBand } from '../render/mapRenderer.js';
import { accessCurve, cellTimes, linkCells } from '../sim/access.js';
import { ACCESS_CUT } from '../sim/accessMap.js';
import { busNet } from '../sim/busnet.js';
import { timesOf } from '../sim/planner.js';
import { t as tr } from '../ui/i18n.js';
import { expose } from '../share.js';

export function createReachMap(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    accessFrom, accessNote, reachNote, reachTimes, updateReachMap,
  });
  expose(hub, {
    get reach() { return reach; }, set reach(v) { reach = v; },
    get accessCells() { return accessCells; }, set accessCells(v) { accessCells = v; },
    get accessBuf() { return accessBuf; }, set accessBuf(v) { accessBuf = v; },
  });
  const {
    clock, map, minuteNow, network, pastYear, plannerFor,
  } = hub;

  // ---- Travel-time map from a station (recomputed each simulated minute) ----
  // (step-free, and round the lifts out of order, as the route planner is: ui/panel/routeWays.js)
  let reach = null; // { id, stepFree, avoid, minute, all (planner.reachAll), times: Map(stationId -> seconds) }
  function reachFrom(id) {
    const minute = minuteNow();
    const stepFree = Boolean(hub.panel?.stepFree());
    const avoid = hub.panel?.avoiding() ?? null;
    // (made again once the buses are in)
    if (reach?.id === id && reach.stepFree === stepFree && reach.avoid === avoid && reach.minute === minute && reach.all.net === busNet()) return reach;
    const all = plannerFor({ stepFree }).reachAll(id, clock.time, undefined, { avoid });
    return (reach = { id, stepFree, avoid, minute, all, times: timesOf(all) });
  }
  function reachTimes(id) {
    return reachFrom(id).times;
  }
  function reachNote(station) {
    if (hub.panel?.view().kind !== 'reach' || !reach) return null;
    if (station.id === reach.id) return tr('Start');
    const s = reach.times.get(station.id);
    if (s === undefined) return tr(reach.stepFree ? 'Over 2 hours away, or not step-free' : 'Over 2 hours away');
    let note = tr('{n} min from {name}', { n: Math.max(1, Math.round(s / 60)), name: network.stations.get(reach.id).name });
    if (hub.whatIf) {
      const saved = hub.whatIf.reachSaved(reach.id).get(station.id);
      if (pastYear) {
        if (saved >= 60 && saved !== Infinity) note += tr(' · {n} min faster today', { n: Math.round(saved / 60) });
      } else if (saved === Infinity) note += tr(' · not possible today');
      else if (saved >= 60) note += tr(' · {n} min faster than today', { n: Math.round(saved / 60) });
    }
    return note;
  }
  // ---- Workplaces and people within reach of the travel-time view's start (sim/access.js;
  // data/access.bin, fetched once the map is up) ----
  let accessCells = null;
  let accessBuf = null; // its bytes, for the access map in the worker
  let accessMemo = null; // { all (what it was worked out from), value: { now, base } }
  function accessFrom(id) {
    if (!accessCells) return null;
    const { all: reached } = reachFrom(id);
    if (accessMemo?.all === reached) return accessMemo.value;
    const curve = (stations, all) => accessCurve(accessCells, linkCells(accessCells, stations, all.net), all, network.stations.get(id));
    const now = curve(network.stations, reached);
    const base = hub.whatIf ? curve(hub.whatIf.baseStations, hub.whatIf.reachBase(id)) : null;
    accessMemo = { all: reached, value: { now, base } };
    return accessMemo.value;
  }
  // A station's share on the access map, for its name on the map.
  function accessNote(station) {
    const a = hub.accessMapCtl.of(station.id);
    if (!a) return null;
    const pc = (x) => tr('{p}%', { p: Math.round(x * 100) });
    let note = tr('{p} of the workplaces within {n} min', { p: pc(a.share), n: ACCESS_CUT });
    if (a.other !== null) note += ' · ' + tr('today {p}', { p: pc(a.other) });
    return note;
  }
  function updateReachMap() {
    const v = hub.panel.view();
    if (v.kind !== 'reach') return;
    if (hub.panel.reachMode() === 'saved') map.showReach(v.station.id, hub.whatIf.reachSaved(v.station.id), { bands: SAVED_BANDS, band: savedBand });
    else map.showReach(v.station.id, reachTimes(v.station.id));
    groundOf(v.station.id);
  }
  // The ground in the same colours: to where people live, on foot from the stations and stops.
  const LIMIT = REACH_BANDS.at(-1).max * 60;
  let groundFor = null; // { all, mode, cells } it was drawn for
  function groundOf(id) {
    const { all } = reachFrom(id);
    const mode = hub.panel.reachMode();
    if (!accessCells || (map.reachGroundShown() && groundFor?.all === all && groundFor.mode === mode && groundFor.cells === accessCells)) return;
    groundFor = { all, mode, cells: accessCells };
    const from = network.stations.get(id);
    const timesTo = (stations, reached) => cellTimes(accessCells, linkCells(accessCells, stations, reached.net), reached, from, LIMIT);
    const now = timesTo(network.stations, all);
    if (mode !== 'saved') return map.showReachGround(accessCells, (i) => reachBand(now[i]), REACH_BANDS.map((b) => b.color));
    const base = timesTo(hub.whatIf.baseStations, hub.whatIf.reachBase(id));
    const [slow, quick] = pastYear ? [now, base] : [base, now]; // (a past year: against today)
    map.showReachGround(accessCells, (i) => (quick[i] === Infinity ? -1 : savedBand(Math.max(0, slow[i] - quick[i]))), SAVED_BANDS.map((b) => b.color));
  }
}
