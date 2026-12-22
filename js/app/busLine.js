// An İETT bus line: its panel, and its way both ways on the map.

import { busLinks } from '../ui/busPanel.js';
import { hideTooltip } from './page.js';
import { expose } from '../share.js';

export function createBusLine(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    leaveBus, selectBus, showOverview,
  });
  expose(hub, {
    get busShown() { return busShown; },
    get shownBuses() { return shownBuses; }, set shownBuses(v) { shownBuses = v; },
  });
  const {
    clearFocus, clearOverlays, frameBox, LINE_MIN_SPAN, map, network, setPanelOpen, trains,
  } = hub;

  // ---- An İETT bus line (ui/busPanel.js): its panel, its way both ways on the map as a route
  // (map.showRoute: along its streets, the rail stations it passes picked out) and its buses at
  // full strength over the faded map, drawn even with the bus layer off (vehicles()). busId: one
  // of its buses, clicked on the map (busFleet.js ids). frame: the map shows the whole line.
  let busShown = null; // the line whose way is on the map
  let shownBuses = []; // the buses drawn last (vehicles(); following one: vehicleById)
  const busPlans = new Map(); // code -> [{ legs: [a bus leg] }] each way, kept for map.legRoad's cache
  function busPlansOf(code) {
    if (!busPlans.has(code)) {
      busPlans.set(
        code,
        busLinks(network, code).map((link) => ({
          busLine: code,
          legs: [{ kind: 'bus', link, code, from: link.stops[0][0], to: link.stops.at(-1)[0], stops: link.stops.map(([id]) => id) }],
        })),
      );
    }
    return busPlans.get(code);
  }
  function selectBus(code, busId = null, { frame = true } = {}) {
    const plans = busPlansOf(code);
    if (!plans.length) return;
    hideTooltip();
    if (busShown !== code) clearOverlays();
    clearFocus();
    map.setSelected(null);
    trains.setSelected(busId);
    hub.panel.show({ kind: 'bus', code, busId });
    busShown = code;
    trains.setFocusLine(`bus:${code}`);
    map.showRoute(plans, { ends: false });
    setPanelOpen(true);
    if (frame) {
      const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const p of plans) {
        for (const id of p.legs[0].stops) {
          const st = network.stations.get(id);
          b.minX = Math.min(b.minX, st.x);
          b.maxX = Math.max(b.maxX, st.x);
          b.minY = Math.min(b.minY, st.y);
          b.maxY = Math.max(b.maxY, st.y);
        }
      }
      for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
        const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
        b[lo] -= grow;
        b[hi] += grow;
      }
      frameBox(b);
    }
    hub.scheduleUrlUpdate();
  }
  // Leaving the bus panel (sidePanel.js show): its way and the focus on its buses go.
  function leaveBus() {
    if (!busShown) return;
    busShown = null;
    trains.setFocusLine(hub.focusedLine);
    if (map.routeIsBus?.()) map.showRoute(null);
  }

  function showOverview() {
    clearFocus();
    clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
    hub.panel.show({ kind: 'overview' });
    hub.scheduleUrlUpdate();
  }
}
