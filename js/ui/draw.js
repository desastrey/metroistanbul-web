// "Draw a line": click on the map to put down the stops of a new line, then run it.
//
// Clicking near a station in service uses that station (a transfer); clicking anywhere
// else puts a new stop there. Clicking the last stop again takes it away. The line is
// drawn as it grows (mapRenderer.js showDraft), with a dashed piece to the pointer.
// Running it puts it in the link (data/drawn.js, &draw=) and rebuilds the page, where it
// runs like a line under construction (scenario.js).
//
// createDrawMode({ svg, map, viewport, network, bounds, onChange }) -> {
//   active(), start(drawn?), stop(), state(), undo(), remove(i), clear(), setKind(kind), stats()
// }

import { DEFAULT_DWELL, SPEED_KMH } from '../sim/config.js';
import { DRAWN_COLOR, drawnLength } from '../data/drawn.js';

const SNAP_PX = 16; // a click this close to a station uses the station
const WALK_M = 500; // a new stop this close to a station in service gets a walking transfer (scenario.js)
const MAX_STOPS = 40;

function metres(a, b) {
  const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111320;
  const dy = (b.lat - a.lat) * 110574;
  return Math.hypot(dx, dy);
}

export function createDrawMode({ svg, map, viewport, network, bounds, onChange = () => {} }) {
  let on = false;
  let kind = 'metro';
  let stops = []; // [{ id?, name?, lat, lng }]
  let pointer = null; // { x, y } in world units, for the dashed piece to the pointer
  let frame = null;

  // Stations in service (not ones added by a what-if line, which the link can't name).
  const stations = [...network.stations.values()].filter((s) => !s.id.startsWith('new-'));

  function render() {
    frame = null;
    if (!on) {
      map.showDraft([]);
      return;
    }
    const pts = stops.map((s) => {
      const [x, y] = s.id ? [network.stations.get(s.id).x, network.stations.get(s.id).y] : bounds.project(s.lng, s.lat);
      return { x, y, existing: Boolean(s.id) };
    });
    map.showDraft(pts, pointer, DRAWN_COLOR);
  }
  const redraw = () => {
    if (!frame) frame = requestAnimationFrame(render);
  };
  const changed = () => {
    redraw();
    onChange();
  };

  // The station in service under the pointer, if any.
  function stationAt(p) {
    const max = SNAP_PX * viewport.unitsPerPixel();
    let best = null;
    let d = max;
    for (const s of stations) {
      const k = Math.hypot(s.x - p.x, s.y - p.y);
      if (k < d) [best, d] = [s, k];
    }
    return best;
  }

  function add(p) {
    const st = stationAt(p);
    const last = stops.at(-1);
    // The last stop again: take it away.
    if (last && ((st && last.id === st.id) || (!st && !last.id && Math.hypot(...bounds.project(last.lng, last.lat).map((v, i) => v - [p.x, p.y][i])) < SNAP_PX * viewport.unitsPerPixel()))) {
      stops.pop();
      return changed();
    }
    if (stops.length >= MAX_STOPS) return;
    if (st) {
      if (stops.some((s) => s.id === st.id)) return; // already on the line
      stops.push({ id: st.id, name: st.name, lat: st.lat, lng: st.lng });
    } else {
      const [lng, lat] = bounds.unproject(p.x, p.y);
      stops.push({ lat, lng });
    }
    changed();
  }

  // Clicks on the map while drawing add stops (and nothing else: no station panels, trains).
  svg.addEventListener(
    'click',
    (e) => {
      if (!on || viewport.didMove()) return;
      e.stopPropagation();
      add(viewport.toWorld(e.clientX, e.clientY));
    },
    true,
  );
  svg.addEventListener('pointermove', (e) => {
    if (!on || !stops.length || e.pointerType === 'touch') return;
    pointer = viewport.toWorld(e.clientX, e.clientY);
    redraw();
  });
  svg.addEventListener('pointerleave', () => {
    if (!on || !pointer) return;
    pointer = null;
    redraw();
  });
  window.addEventListener('keydown', (e) => {
    if (!on || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === 'Backspace' || ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      api.undo();
    }
  });

  const api = {
    active: () => on,
    // Start drawing, optionally from a line drawn before ({ kind, stops } from the link).
    start(drawn = null) {
      on = true;
      pointer = null;
      if (drawn) {
        kind = drawn.kind;
        stops = drawn.stops
          .map((s) => {
            if (!s.id) return { lat: s.lat, lng: s.lng };
            const st = network.stations.get(s.id);
            return st ? { id: st.id, name: st.name, lat: st.lat, lng: st.lng } : null;
          })
          .filter(Boolean);
      }
      changed();
    },
    stop() {
      if (!on) return;
      on = false;
      pointer = null;
      render();
    },
    state: () => ({ kind, stops: stops.map((s) => ({ ...s })) }),
    undo() {
      stops.pop();
      changed();
    },
    remove(i) {
      stops.splice(i, 1);
      changed();
    },
    clear() {
      stops = [];
      changed();
    },
    setKind(k) {
      kind = k;
      changed();
    },
    // { km, minutes (end to end), stops, newStops, transfers (stations in service, or a
    //   short walk from one) }
    stats() {
      const km = drawnLength(stops);
      const minutes = stops.length > 1 ? (km / SPEED_KMH[kind]) * 60 + ((stops.length - 2) * DEFAULT_DWELL) / 60 : 0;
      let transfers = 0;
      for (const s of stops) {
        if (s.id) transfers++;
        else if (stations.some((st) => metres(s, st) <= WALK_M)) transfers++;
      }
      return { km, minutes, stops: stops.length, newStops: stops.filter((s) => !s.id).length, transfers };
    },
  };
  return api;
}
