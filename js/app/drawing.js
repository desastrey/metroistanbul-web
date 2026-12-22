// Drawing a line (ui/draw.js): stops clicked on the map, run as what-if lines.

import { DRAWN_COLORS, drawnCode, drawnCost, drawnIndex, drawnLength, MAX_DRAWN, nameLines } from '../data/drawn.js';
import { createDrawMode } from '../ui/draw.js';
import { t as tr } from '../ui/i18n.js';
import { DAY, hideTooltip, svg } from './page.js';
import { expose } from '../share.js';

export function createDrawing(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    startDraw,
  });
  expose(hub, {
    get drawMode() { return drawMode; },
    get drawCtx() { return drawCtx; },
  });
  const {
    bounds, clearFocus, clearOverlays, clock, drawn, drawnName, drawnRun, estimate, map, network, openedCodes, pastYear, setFollow, setPanelOpen,
    setScenario, showToast, trains,
  } = hub;

  // ---- Draw a line (ui/draw.js): stops clicked on the map, run as what-if lines ----
  const stationNames = new Set([...network.stations.values()].filter((st) => !st.id.startsWith('new-')).map((st) => st.name));
  const drawMode = createDrawMode({ svg, map, viewport: hub.viewport, network, bounds, onChange: () => hub.panel?.refresh() });
  const drawCtx = {
    mode: drawMode,
    colors: DRAWN_COLORS,
    max: MAX_DRAWN,
    names: (lines) => nameLines(lines, hub.places?.districts, stationNames),
    lineName: drawnName,
    isDrawn: (code) => drawnRun.some((p) => p.code === code),
    // A line that runs: { km, cost (million $) }.
    built(code) {
      const line = drawnRun.find((p) => p.code === code);
      if (!line) return null;
      const km = drawnLength(line.stations);
      return { km, cost: drawnCost(line.kind, km) };
    },
    cost: drawnCost,
    // Suggested lines (sim/suggest.js), worked out when asked.
    suggest: (() => {
      let state = { status: 'idle', progress: 0, list: [] };
      return {
        state: () => state,
        async start() {
          if (state.status === 'running') return;
          state = { status: 'running', progress: 0, list: [] };
          hub.panel?.refresh();
          let shownAt = 0;
          const dayStart = Math.floor(clock.time / DAY) * DAY;
          const list = await estimate('suggest', { dayStart, time: clock.time }, (p) => {
            state.progress = p;
            if (p - shownAt >= 0.05) {
              shownAt = p;
              hub.panel?.refresh();
            }
          });
          state = { status: 'done', progress: 1, list: list ?? [] };
          hub.panel?.refresh();
        },
        run(i) {
          const x = state.list[i];
          if (x && drawMode.addLine({ kind: 'metro', stops: x.stops })) drawCtx.run();
        },
        edit(i) {
          const x = state.list[i];
          if (x) drawMode.addLine({ kind: 'metro', stops: x.stops });
        },
      };
    })(),
    // Rebuild the page with the lines of two stops or more (kept in the link), showing the panel
    // of the one worked on.
    run() {
      const { lines, cur } = drawMode.state();
      const ready = lines.filter((l) => l.stops.length > 1);
      if (!ready.length) return;
      setScenario([...openedCodes], ready, drawnCode(Math.max(0, ready.indexOf(lines[cur]))));
    },
    edit: (code) => startDraw(drawn, drawnIndex(code)),
    remove: (code) => setScenario([...openedCodes], drawn.filter((_, n) => n !== drawnIndex(code))),
  };
  // initial: lines to go on with (data/drawn.js), working on the nth.
  function startDraw(initial = null, n = 0) {
    if (pastYear) {
      showToast(tr('Drawing works on today’s network: leave the past year first.'));
      return;
    }
    if (hub.schematicOn) hub.toggleSchematic();
    setFollow(null);
    hideTooltip();
    clearFocus();
    clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
    drawMode.start(initial, n);
    document.getElementById('draw-toggle').setAttribute('aria-pressed', 'true');
    hub.panel.show({ kind: 'draw' });
    setPanelOpen(true);
  }
}
