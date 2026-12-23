// Side panel (bottom sheet on narrow screens) with these views:
//   overview  — network-wide passenger statistics, busiest stations, fullest trains
//   station   — waiting passengers, next train arrivals, lines and neighbors
//   train     — a vehicle: line, direction, occupancy, next station, its day
//   depot     — how many vehicles are in it, the next ones out and in
//   line      — a line's trains, service and stations
//   bus       — an İETT bus line (busPanel.js), and a bus of it
//   stop      — an İETT bus stop: its next buses
//   route     — journey planner
//   reach     — travel times from a station (and, in a what-if scenario, time saved)
//   meet      — the fairest station for 2–4 people to meet
//
// Each view has a static part (built once) and a live part that refresh() re-renders
// a few times per second, changing only what is different (dom.js patch): links in it stay
// clickable, and the focus and a screen reader stay where they are.
//
// The focus (keyboard, screen readers) goes with the views: to a new one's title, back to the
// link another was opened from, and out of the panel to where it had been before.

import { onOwn } from '../sim/points.js';
import { findSign, signOf } from './dom.js';
import { t } from './i18n.js';
import { byKeys, lastTarget, typing } from './keyboard.js';
import { formatCount, lineLabel } from './labels.js';
import { createNotices } from './panel/notices.js';
import { createOverview } from './panel/overview.js';
import { createFleetView } from './panel/fleet.js';
import { createLineView } from './panel/line.js';
import { createDrawView } from './panel/draw.js';
import { createStationView } from './panel/station.js';
import { createOverviewTools } from './panel/tools.js';
import { createVehicleViews } from './panel/vehicles.js';
import { createRouteView } from './panel/route.js';
import { createRouteWays } from './panel/routeWays.js';
import { createReachView } from './panel/reach.js';
import { createMeetView } from './panel/meet.js';
import { createNearView } from './panel/near.js';
import { h, keepFocus, patch } from './panel/parts.js';

/**
 * ctx: {
 *   network, services, passengers,
 *   now(): sim time, trains(): current train list (from simulation.trainsAt)
 * }
 * handlers: { onSelectStation(station) (brought into view), onSelectTrain(id: of a trip or a
 * vehicle), onSelectDepot(id), onSelectBus(code, busId), onSelectStop(stop: busnet.js), onOverview(), onClose() }
 */
export function createSidePanel(root, ctx, handlers) {
  // What the parts in js/ui/panel/ share: each takes this, and adds what the others use of it.
  const hub = {
    ctx, handlers, refresh, root, show, smooth, stayIn,
    get network() { return network; },
    get services() { return services; },
    get passengers() { return passengers; },
    get stations() { return stations; },
    get lines() { return lines; },
    get lineByCode() { return lineByCode; },
    get svcById() { return svcById; },
    get dirLabel() { return dirLabel; },
    get lineEnd() { return lineEnd; },
    get setRoot() { return setRoot; },
    get view() { return view; },
    get liveEl() { return liveEl; }, set liveEl(v) { liveEl = v; },
    get notesOpen() { return notesOpen; },
    get reducedMotion() { return reducedMotion; },
    get count() { return count; },
  };

  const { network, services, passengers } = ctx;
  const { stations, lines } = network;
  const lineByCode = new Map(lines.map((l) => [l.code, l]));
  const svcById = new Map(services.map((s) => [s.id, s]));
  const dirLabel = (svc) => (svc.loop ? t('↻ loop') : `→ ${svc.terminus.name}`);
  // End of the line in a direction (what the platform sign says), for grouping patterns.
  const lineEnd = (line, dir) => stations.get(dir === 0 ? line.stationIds.at(-1) : line.stationIds[0]);

  // (replaceChildren would turn a null child into the text "null".)
  // (first, the grip a phone's bottom sheet is dragged by: sheet.js; hidden on wide screens)
  const grip = h('div', { className: 'sheet-grip', role: 'button', tabIndex: 0, ariaLabel: t('Resize panel') });
  const setRoot = (...nodes) => {
    const had = root.contains(document.activeElement) && document.activeElement !== grip ? signOf(root, document.activeElement) : null;
    root.replaceChildren(grip, ...nodes.filter(Boolean));
    // (The same view again: the focus back on the control that had it, once all of it is there.)
    if (had) queueMicrotask(() => document.activeElement === document.body && !arriving && (findSign(root, had) ?? titleEl())?.focus({ preventScroll: true }));
  };

  let view = { kind: 'overview' };
  let liveEl = null;
  const NOTES_KEY = 'metroistanbul.overviewNotes';
  let notesOpen = (() => { try { return localStorage.getItem(NOTES_KEY) === '1'; } catch { return false; } })();

  // Counters move smoothly towards new values instead of jumping (refresh runs ~4×/s).
  const shown = new Map();
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function smooth(key, target) {
    const prev = shown.get(key);
    let v = target;
    if (prev !== undefined && !reducedMotion()) {
      v = prev + (target - prev) * 0.45;
      if (Math.abs(target - v) < 1) v = target;
    }
    shown.set(key, v);
    return Math.round(v);
  }
  const count = (key, target) => formatCount(smooth(key, target));

  // Delegated clicks for links inside live content (they get re-rendered).
  root.addEventListener('click', (e) => {
    const st = e.target.closest('[data-station]');
    if (st) return handlers.onSelectStation?.(stations.get(st.dataset.station));
    const tr = e.target.closest('[data-trip]');
    if (tr) return handlers.onSelectTrain?.(tr.dataset.trip);
    const depot = e.target.closest('[data-depot]');
    if (depot) return handlers.onSelectDepot?.(depot.dataset.depot);
    const ln = e.target.closest('[data-line]');
    if (ln) return handlers.onSelectLine?.(ln.dataset.line);
    const bus = e.target.closest('[data-bus]');
    if (bus) return handlers.onSelectBus?.(bus.dataset.bus);
    const stop = e.target.closest('[data-stop]');
    if (stop) return handlers.onSelectStop?.(Number(stop.dataset.stop));
    // Breakdown buttons in the train view (live content).
    const brk = e.target.closest('[data-breakdown]');
    if (brk) return ctx.breakDown?.(brk.dataset.trip2, Number(brk.dataset.breakdown));
    const fix = e.target.closest('[data-resolve]');
    if (fix) return ctx.resolve?.(Number(fix.dataset.resolve));
    // The overview's (i): where its figures come from, shown or not (remembered).
    if (e.target.closest('[data-notes]')) {
      notesOpen = !notesOpen;
      try { localStorage.setItem(NOTES_KEY, notesOpen ? '1' : '0'); } catch {}
      if (view.kind === 'overview' && liveEl) hub.patchOverview();
    }
  });

  createNotices(hub); // js/ui/panel/notices.js

  createFleetView(hub); // js/ui/panel/fleet.js

  createOverview(hub); // js/ui/panel/overview.js

  createLineView(hub); // js/ui/panel/line.js

  createDrawView(hub); // js/ui/panel/draw.js

  createStationView(hub); // js/ui/panel/station.js

  createOverviewTools(hub); // js/ui/panel/tools.js

  createVehicleViews(hub); // js/ui/panel/vehicles.js

  createRouteView(hub); // js/ui/panel/route.js

  createRouteWays(hub); // js/ui/panel/routeWays.js

  createReachView(hub); // js/ui/panel/reach.js

  createMeetView(hub); // js/ui/panel/meet.js

  createNearView(hub); // js/ui/panel/near.js

  // ---------------- Public API ----------------

  // From one view to another the old content leaves as a picture of itself (a copy, inert,
  // over the panel) while the new one comes in: deeper (a station from a line, a train from a
  // station) from the right, back towards the overview from the left. Not for the same view
  // drawn again, a closed panel or reduced motion. Done here, at once, and not with
  // document.startViewTransition, which changes the page a frame later (main.js reads the panel
  // right after show()) and would also freeze the map under it.
  const DEPTH = { overview: 0, line: 1, bus: 1, route: 1, meet: 1, near: 1, draw: 1, rider: 1, station: 2, depot: 2, stop: 2, reach: 3, train: 3 };
  const viewKey = (v) => `${v.kind}:${v.station?.id ?? v.code ?? v.vehicle ?? v.depot ?? v.stop ?? ''}`;
  function ghostOf(next) {
    if (!root.classList.contains('open') || root.children.length < 2 || reducedMotion() || viewKey(view) === viewKey(next)) return null;
    const back = (DEPTH[next.kind] ?? 1) < (DEPTH[view.kind] ?? 1);
    const ghost = document.createElement('div');
    ghost.className = `panel-ghost${back ? ' back' : ''}`;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    const inner = document.createElement('div');
    // (where the content starts: below the grip on phones)
    const first = [...root.children].find((n) => n !== grip && !n.classList.contains('panel-ghost'));
    inner.style.marginTop = `${(first ? first.offsetTop - parseFloat(getComputedStyle(root).paddingTop) : 0) - root.scrollTop}px`;
    for (const node of root.children) {
      if (node.classList.contains('panel-ghost') || node === grip) continue;
      const copy = node.cloneNode(true);
      // (a canvas is copied blank: its picture too)
      const from = node.querySelectorAll('canvas');
      copy.querySelectorAll('canvas').forEach((c, i) => {
        try {
          c.getContext('2d')?.drawImage(from[i], 0, 0);
        } catch {}
      });
      inner.append(copy);
    }
    inner.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    ghost.append(inner);
    root.style.setProperty('--enter-x', back ? '-16px' : '16px');
    return ghost;
  }

  // ---- The focus ----
  const titleEl = () => root.querySelector('.p-name');
  let cameFrom = null; // the control outside the panel that opened it, or a view in it
  const leftAt = new Map(); // view -> the control in it that opened another (dom.js signOf)
  let arriving = null; // { back }: a view just opened, until the focus is in it
  // Before the view changes: does the focus go along? Yes where someone moves about in the panel or
  // with keys (a screen reader too); not out of a field in use elsewhere, nor because the map was
  // clicked, or time went on.
  function leave(next) {
    const at = document.activeElement;
    const from = lastTarget();
    if (!from) return;
    const inside = root.contains(at) || root.contains(from);
    // (The view that is open already: only when it was picked again elsewhere, with keys.)
    if (viewKey(view) === viewKey(next) && (next === view || inside || !byKeys())) return;
    // (Nothing has the focus where a button was clicked in Safari, or a field was left: that one.)
    const control = at !== document.body ? at : from.closest?.('button, a[href], input, select, summary, [tabindex]');
    if (!inside && (next.kind === 'overview' || (next.kind === 'reach' && view.kind === 'reach') || typing(at) || at.matches('input') || (!byKeys() && from.closest?.('.stage')))) return;
    if (root.contains(control)) leftAt.set(viewKey(view), signOf(root, control));
    else if (control) cameFrom = control;
    arriving = { back: byKeys() && (DEPTH[next.kind] ?? 1) < (DEPTH[view.kind] ?? 1) };
  }
  function arrive() {
    if (!arriving || root.inert) return;
    const sign = arriving.back ? leftAt.get(viewKey(view)) : null;
    arriving = null;
    const link = sign && findSign(root, sign);
    if (link) link.focus();
    else titleEl()?.focus({ preventScroll: true });
  }
  // Out of the panel again: to the control it was opened from, else the map.
  function giveBack() {
    const to = cameFrom;
    cameFrom = arriving = null;
    if (to?.isConnected && to.getClientRects().length && !to.closest('[inert]')) to.focus({ preventScroll: true });
    else ctx.focusMap?.();
  }
  // Back to the overview with its button: to go on in the panel.
  function stayIn() {
    cameFrom = null;
  }
  // Esc: to the overview, and out of the panel if the view was opened from outside it.
  function escape() {
    const inside = root.contains(document.activeElement);
    const deep = view.kind !== 'overview';
    if (deep) handlers.onOverview?.();
    if (inside && (cameFrom || !deep)) giveBack();
  }

  function show(next) {
    leave(next);
    const ghost = ghostOf(next);
    if (view.kind === 'draw' && next.kind !== 'draw') handlers.onDrawEnd?.();
    if (view.kind === 'bus' && (next.kind !== 'bus' || next.code !== view.code)) ctx.leaveBus?.(); // (its way and buses on the map)
    if (next.kind !== 'line') ctx.showLoad?.(null); // the load bands go with the line view
    if (next.kind !== 'route') {
      ctx.showRouteEnds?.(null); // and the points a route starts or ends at with the route
      ctx.showCarWay?.(null); // and the car's way
    }
    if (next.kind !== 'overview' && hub.crossOnMap) {
      // (and the crossings' arrows with the overview)
      hub.crossOnMap = false;
      ctx.crossings?.show(null);
    }
    view = next;
    if (view.kind === 'draw') hub.showDraw();
    else if (view.kind === 'station') hub.showStation(view.station);
    else if (view.kind === 'train') hub.showTrain(view.vehicle);
    else if (view.kind === 'depot') hub.showDepot(view.depot);
    else if (view.kind === 'line') hub.showLine(view.code);
    else if (view.kind === 'bus') hub.showBus(view);
    else if (view.kind === 'stop') hub.showBusStop(view);
    else if (view.kind === 'route') hub.showRoute(view);
    else if (view.kind === 'reach') hub.showReach(view.station);
    else if (view.kind === 'meet') hub.showMeet(view);
    else if (view.kind === 'near') hub.showNear(view);
    else if (view.kind === 'rider') hub.showRider();
    else hub.showOverview();
    root.scrollTop = 0;
    // Replay the enter animation on the new content.
    root.classList.remove('view-enter');
    root.classList.toggle('view-move', !!ghost);
    void root.offsetWidth;
    root.classList.add('view-enter');
    if (ghost) {
      root.append(ghost);
      const done = () => ghost.remove();
      ghost.addEventListener('animationend', done, { once: true });
      setTimeout(done, 500);
    }
    arrive();
  }

  function refresh() {
    hub.updateCrossMap(); // (the arrows keep up with the clock while the panel is closed)
    if (!root.classList.contains('open') || !liveEl) return;
    if (view.kind === 'overview' && hub.seaBox) patch(hub.seaBox, hub.seaContent());
    if (view.kind === 'station') patch(liveEl, hub.renderStationLive(view.station));
    else if (view.kind === 'train') hub.updateTrain(view.vehicle);
    else if (view.kind === 'depot') patch(liveEl, hub.renderDepotLive(view.depot));
    else if (view.kind === 'line') {
      patch(liveEl, hub.renderLineLive(lineByCode.get(view.code)));
      hub.updateMarey(lineByCode.get(view.code));
      hub.updateLoad();
    } else if (view.kind === 'bus') hub.updateBus(view);
    else if (view.kind === 'stop') patch(liveEl, hub.busViews().stop.live(view));
    else if (view.kind === 'reach') patch(liveEl, hub.renderReachLive(view.station));
    else if (view.kind === 'draw') hub.updateDraw();
    else if (view.kind === 'near') patch(liveEl, hub.renderNearLive(view));
    else if (view.kind === 'rider') patch(liveEl, hub.renderRiderLive());
    else if (view.kind === 'route') {
      // Missed the planned train? Plan again from now (not while it is being played).
      if (!ctx.isPlaying?.() && !ctx.isGuiding?.() && hub.route.when.mode === 'now' && hub.route.plan && ctx.now() > hub.route.plan.leaveBy) hub.replan(true);
    } else if (view.kind === 'meet') {
      if (!ctx.isPlaying?.() && hub.meet.minute !== Math.floor(ctx.now() / 60)) hub.recomputeMeet(true);
    }
    else {
      hub.patchOverview();
      hub.myPlaces?.live();
      hub.renderCharts();
      hub.updateCross();
    }
  }

  return {
    show,
    refresh,
    // The clock jumped (time slider): plan the route again from the new time.
    timeChanged() {
      // The passengers started over: an hour picked in the load profile has gone.
      if (typeof hub.loadPeriod === 'number') hub.loadPeriod = 'hour';
      if (typeof hub.crossPeriod === 'number') hub.crossPeriod = 'hour';
      hub.crossMapAt = null;
      if (ctx.isPlaying?.() && (view.kind === 'route' || view.kind === 'meet')) return; // (the clock is the journey being played)
      if (ctx.isGuiding?.() && view.kind === 'route') return; // (the live journey keeps its own)
      if (view.kind === 'route') hub.replan(true);
      else if (view.kind === 'meet') hub.recomputeMeet(true);
      else refresh();
    },
    view: () => view,
    // What is on now in words, to send with its link ({ title, text }), or null.
    shared() {
      if (view.kind === 'route') return hub.sharedRoute();
      if (view.kind === 'meet') return hub.sharedMeet();
      if (view.kind === 'station') return hub.sharedStation(view.station);
      if (view.kind === 'reach') return { title: view.station.name, text: t('Travel times from {name}', { name: view.station.name }) };
      if (view.kind === 'line') return { title: lineLabel(view.code), text: lineLabel(view.code) };
      return null;
    },
    // Metro İstanbul said something new about its lines (main.js, data/live.js).
    sitesReady() {
      if (view.kind !== 'station' || !liveEl) return;
      const section = hub.siteSection(view.station);
      if (section) liveEl.before(section);
    },
    liveChanged() {
      if (!liveEl) return;
      if (view.kind === 'overview' && hub.liveBox) { hub.fillLive(); hub.fillLiveTile(); }
      else if (view.kind === 'line' && hub.newsBox) hub.fillLineNews(view.code);
      else if (view.kind === 'station') patch(liveEl, hub.renderStationLive(view.station));
      else if (view.kind === 'route') {
        // (round the lifts out of order: they may be other ones now)
        if (hub.route.stepFree && hub.route.avoidLifts && !ctx.isGuiding?.() && !ctx.isPlaying?.() && hub.route.avoidAt !== (hub.equipment()?.at ?? null)) hub.replan(true);
        else patch(liveEl, hub.renderRouteLive());
      } else if (view.kind === 'reach' && hub.route.stepFree) {
        patch(liveEl, hub.renderReachLive(view.station));
        if (hub.route.avoidLifts) handlers.onReachSteps?.();
      } else if (view.kind === 'meet' && hub.route.stepFree && !ctx.isPlaying?.()) hub.recomputeMeet(true);
    },
    // Home, work, a favourite station or the last searches changed (data/saved.js).
    // Another weather forecast (data/weather.js): what the overview says of it, not under someone typing.
    forecastChanged() {
      if (view.kind !== 'overview' || root.contains(document.activeElement) && document.activeElement.matches('input, select')) return;
      const open = root.querySelector('.ov-tools details.event-day[open] .sum-icon')?.classList[1];
      const top = root.scrollTop;
      hub.showOverview();
      const again = open && root.querySelector(`.ov-tools details.event-day .${open}`)?.closest('details');
      if (again) again.open = true;
      hub.syncTiles();
      root.scrollTop = top;
    },
    savedChanged() {
      if (view.kind === 'overview') { hub.myPlaces?.changed(); hub.syncTiles(); }
      else if (view.kind === 'station') keepFocus(root, () => root.querySelector('.p-star')?.replaceWith(hub.starButton(view.station)));
      else if (view.kind === 'route' && hub.route.inputs) {
        for (const key of ['from', 'to']) if (document.activeElement !== hub.route.inputs[key]) hub.route.inputs[key].value = hub.endName(hub.route[key]);
      }
    },
    // Home, or to work, from where one is ('home' | 'work').
    goTo: (kind) => hub.goTo(kind),
    // The car parks are in (main.js, data/parks.js), or how full they are right now.
    parksReady() {
      if (view.kind === 'route' && !ctx.isGuiding?.() && !ctx.isPlaying?.()) hub.replan(true);
      else this.parksChanged();
    },
    parksChanged() {
      if (!liveEl) return;
      if (view.kind === 'route') patch(liveEl, hub.renderRouteLive());
      else if (view.kind === 'station') patch(liveEl, hub.renderStationLive(view.station));
    },
    // The live journey took another way: show it (no planning again while it runs).
    guidePlan(plan) {
      hub.route.fast = hub.route.plan = plan;
      hub.route.cheap = hub.route.calm = null;
      hub.route.useCheap = hub.route.useCalm = false;
      hub.route.base = undefined;
      if (plan.fare === undefined) plan.fare = plan.legs.some((l) => !onOwn(l)) ? hub.fareOn(plan) : null;
      if (liveEl && view.kind === 'route') patch(liveEl, hub.renderRouteLive());
    },
    guideEnded() {
      if (view.kind === 'route') hub.replan(true);
    },
    // The streets to walk along are in (main.js, sim/walkgraph.js): plan again along them.
    streetsReady() {
      hub.meet.cache?.clear();
      if (view.kind === 'route') hub.replan(true);
      else if (view.kind === 'meet' && liveEl) hub.recomputeMeet(true);
      else if (view.kind === 'near') show({ ...view, stations: ctx.stationsNear(view.here) });
    },
    // İETT's bus lines are in (main.js, sim/busnet.js): plan again with them.
    busesReady() {
      hub.meet.cache?.clear();
      if (view.kind === 'route') hub.replan(true);
      else if (view.kind === 'meet') hub.recomputeMeet(true);
      else refresh();
    },
    // The roads to drive along are in (main.js, sim/roadgraph.js): the car's way along them.
    roadsReady() {
      if (view.kind !== 'route' || !liveEl) return;
      // (park and ride drives along them too: plan it again)
      if ((hub.route.park || hub.route.parkWay) && !ctx.isGuiding?.() && !ctx.isPlaying?.()) return hub.replan(true);
      patch(liveEl, hub.renderRouteLive());
      hub.showCarWay();
    },
    route: () => ({ from: hub.route.from, to: hub.route.to, vias: hub.viaIds(), stepFree: hub.route.stepFree, park: hub.route.park, when: hub.route.when }),
    // The end of the route still to choose ('from', 'to'), or null.
    routeOpenEnd: () => (!hub.route.from ? 'from' : !hub.route.to ? 'to' : null),
    // The end whose box has the cursor ('from', 'to'), or null.
    routeFocusedEnd: () => (view.kind === 'route' && hub.route.inputs ? (['from', 'to'].find((k) => document.activeElement === hub.route.inputs[k]) ?? null) : null),
    // The end a station or place clicked on the map goes to (focused: routeFocusedEnd() as the
    // map was pressed, which takes the cursor out of the box).
    routeEndFor: (focused) => hub.routeEndFor(focused),
    // Put a point or station at one end of the route.
    setRouteEnd: (key, end) => hub.setEndpoint(key, end),
    // Step-free only: the one choice of the route planner, the meeting point and the travel times.
    // (on: a shared link's, not remembered)
    stepFree: () => hub.route.stepFree,
    setStepFree: () => (hub.route.stepFree = true),
    // Whether a line isn't to be boarded or left at a station, its lifts out of order (planner.js avoid), or null.
    avoiding: () => hub.avoiding(),
    reachMode: () => (ctx.whatIf ? hub.reachMode : 'time'),
    // Where each person starts: station ids and points.
    meetIds: () => hub.meet.ids.filter(Boolean),
    // The meeting place chosen (a station's id or a place's), and when (s into the day; null: now).
    meetChoice: () => ({ place: hub.meet.focus, at: hub.meet.when.mode === 'at' ? hub.meet.when.at : null }),
    // Someone's start is still to choose (a click on the map puts a point there).
    meetOpen: () => hub.meet.ids.some((x) => !x),
    // Put a clicked station or point in the next empty person (or add one, or replace the last).
    fillMeet: (id) => hub.fillMeet(id),
    // A station clicked on the map: at the end routeEndFor(focused) picks.
    fillRoute(id, focused = null) {
      hub.setEndpoint(hub.routeEndFor(focused), id);
    },
    isOpen: () => root.classList.contains('open'),
    focus: () => titleEl()?.focus({ preventScroll: true }),
    escape,
    // The crossings' arrows were taken off the map (its legend's ×, or critical stretches shown).
    crossMapOff() {
      hub.crossOnMap = false;
      hub.crossMapAt = null;
      hub.updateCross();
    },
    // A load band on the map pointed at (segment, or null) or clicked: shown in the line's profile.
    hoverLoad(seg) {
      if (!hub.load?.section.isConnected || hub.load.hover === seg) return;
      hub.load.hover = seg;
      hub.updateLoad();
    },
    pinLoad(seg) {
      if (!hub.load?.section.isConnected) return;
      hub.load.pinned = hub.load.pinned === seg ? null : seg;
      hub.updateLoad();
    },
    open() {
      if (root.inert && !arriving && lastTarget() && byKeys() && !typing(document.activeElement)) {
        cameFrom = document.activeElement;
        arriving = { back: false };
      }
      root.classList.add('open');
      root.inert = false;
      refresh();
      arrive();
    },
    close() {
      const had = root.contains(document.activeElement);
      ctx.showLoad?.(null);
      root.classList.remove('open');
      root.inert = true; // not focusable or clickable while slid away
      if (had && byKeys()) giveBack();
    },
  };
}
