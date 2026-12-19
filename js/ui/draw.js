// "Draw a line": click on the map to put down the stops of new lines, then run them.
//
// Clicking near a station in service, or a new stop of another line drawn, uses that one (a
// transfer); clicking anywhere else puts a new stop there. A stop is moved by dragging it, and
// clicking (or dragging) the track between two puts one in there; clicking the last stop again
// takes it away. Several lines can be drawn (data/drawn.js MAX_DRAWN): one at a time is worked on
// (cur), the others stay on the map. They are drawn as they grow (mapRenderer.js showDraft), with a
// dashed piece to the pointer. Running them puts them in the link (data/drawn.js, &draw=) and
// rebuilds the page, where they run like lines under construction (scenario.js).
//
// createDrawMode({ svg, map, viewport, network, bounds, onChange }) -> {
//   active(), start(lines?, cur?), stop(), state(): { lines: [{ kind, name?, stops }], cur },
//   select(n), addLine(line?), removeLine(n), setKind(kind), renameLine(name),
//   remove(i), rename(i, name), reverse(), undo(), canUndo(), clear(), stats()
// }  (stops, kind, names: of the line being worked on)

import { DEFAULT_DWELL, SPEED_KMH } from '../sim/config.js';
import { DRAWN_COLORS, drawnLength, MAX_DRAWN, samePlace, tidyName } from '../data/drawn.js';

const SNAP_PX = 16; // a click this close to a station uses the station
const STOP_PX = 12; // a press this close to a stop of the line takes hold of it
const TRACK_PX = 8; // and this close to its track, puts a stop in there
const TOUCH = 1.7; // (a finger: that much further)
const DRAG_PX = 4; // a press moves what it holds once it has gone this far
const WALK_M = 500; // a new stop this close to a station in service gets a walking transfer (scenario.js)
const MAX_STOPS = 40;
const MAX_UNDO = 100;

function metres(a, b) {
  const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111320;
  const dy = (b.lat - a.lat) * 110574;
  return Math.hypot(dx, dy);
}

export function createDrawMode({ svg, map, viewport, network, bounds, onChange = () => {} }) {
  const blank = () => ({ kind: 'metro', name: undefined, stops: [] });
  let on = false;
  let lines = [blank()]; // stops: [{ id?, name?, lat, lng }] (a station in service has its own name)
  let cur = 0;
  let past = []; // earlier { lines, cur }, for undo
  let pointer = null; // { x, y } in world units, for the dashed piece to the pointer
  let ghost = null; // where a press on the track would put a stop in
  // What a press holds: { id (pointer), i (the stop, or -1 until it is put in after `after`), own (the
  // stop's name, if it was given one), along (stops of other lines at the same place, moved
  // with it), x, y, moved, was (the lines before) }.
  let drag = null;
  let swallow = false; // the click that ends a press handled here
  let frame = null;

  // Stations in service (not ones added by a what-if line, which the link can't name).
  const stations = [...network.stations.values()].filter((s) => !s.id.startsWith('new-'));
  const stops = () => lines[cur].stops;
  const place = (s) => {
    if (s.id) return network.stations.get(s.id);
    const [x, y] = bounds.project(s.lng, s.lat);
    return { x, y };
  };
  const fromStation = (st) => ({ id: st.id, name: st.name, lat: st.lat, lng: st.lng });
  const copy = () => ({ lines: lines.map((l) => ({ ...l, stops: l.stops.map((s) => ({ ...s })) })), cur });

  function render() {
    frame = null;
    if (!on) {
      map.showDraft([]);
      return;
    }
    map.showDraft(
      lines.map((l, n) => ({ color: DRAWN_COLORS[n], stops: l.stops.map((s, i) => ({ x: place(s).x, y: place(s).y, existing: Boolean(s.id), held: n === cur && drag?.moved && drag.i === i })) })),
      { cur, next: drag || ghost ? null : pointer, ghost },
    );
  }
  const redraw = () => {
    if (!frame) frame = requestAnimationFrame(render);
  };
  const changed = () => {
    redraw();
    onChange();
  };
  // Does something to the lines, which undo takes back.
  function change(fn, was = copy()) {
    fn();
    past.push(was);
    if (past.length > MAX_UNDO) past.shift();
    ghost = null;
    changed();
  }

  // What a stop at p would be: a station in service, or another line's new stop, if one is
  // near; null for a place of its own.
  function snap(p, px = SNAP_PX) {
    let best = null;
    let d = px * viewport.unitsPerPixel();
    const near = (x, y, make) => {
      const k = Math.hypot(x - p.x, y - p.y);
      if (k < d) [best, d] = [make, k];
    };
    for (const st of stations) near(st.x, st.y, () => fromStation(st));
    lines.forEach((l, n) => {
      if (n === cur) return;
      for (const s of l.stops) if (!s.id && !drag?.along.includes(s)) near(place(s).x, place(s).y, () => ({ ...s }));
    });
    return best?.() ?? null;
  }
  const sameStop = (a, b) => (a.id ? a.id === b.id : samePlace(a, b));
  // A stop at p, or null where the line has that station already (but: the stop held).
  function stopAt(p, held = -1) {
    const s = snap(p);
    if (s) return stops().some((x, i) => i !== held && sameStop(x, s)) ? null : s;
    const [lng, lat] = bounds.unproject(p.x, p.y);
    return { lat, lng };
  }

  // The stop of the line under the pointer (-1: none), and the track between two of them:
  // { after (the stop before it), x, y } or null.
  function heldAt(p, far) {
    let best = -1;
    let d = STOP_PX * far * viewport.unitsPerPixel();
    stops().forEach((s, i) => {
      const k = Math.hypot(place(s).x - p.x, place(s).y - p.y);
      if (k <= d) [best, d] = [i, k];
    });
    return best;
  }
  function trackAt(p, far) {
    if (stops().length >= MAX_STOPS) return null;
    let best = null;
    let d = TRACK_PX * far * viewport.unitsPerPixel();
    for (let i = 0; i + 1 < stops().length; i++) {
      const [a, b] = [place(stops()[i]), place(stops()[i + 1])];
      const [vx, vy] = [b.x - a.x, b.y - a.y];
      const len2 = vx * vx + vy * vy;
      const f = len2 ? Math.min(1, Math.max(0, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2)) : 0;
      const [x, y] = [a.x + f * vx, a.y + f * vy];
      const k = Math.hypot(x - p.x, y - p.y);
      if (k <= d) [best, d] = [{ after: i, x, y }, k];
    }
    return best;
  }

  // A press on a stop or on the track is ours: the map doesn't pan with it.
  svg.addEventListener(
    'pointerdown',
    (e) => {
      swallow = false;
      if (!on) return;
      if (drag) return cancelDrag(); // a second finger: a pinch
      if (e.button !== 0) return;
      const p = viewport.toWorld(e.clientX, e.clientY);
      const far = e.pointerType === 'touch' ? TOUCH : 1;
      const i = heldAt(p, far);
      const track = i < 0 ? trackAt(p, far) : null;
      if (i < 0 && !track) return;
      e.stopPropagation();
      svg.setPointerCapture(e.pointerId);
      const held = stops()[i];
      const along = held ? lines.flatMap((l, n) => (n === cur ? [] : l.stops.filter((s) => samePlace(s, held)))) : [];
      drag = { id: e.pointerId, i, after: track?.after, own: held?.id ? undefined : held?.name, along, x: e.clientX, y: e.clientY, moved: false, was: copy() };
      swallow = true;
    },
    true,
  );
  svg.addEventListener(
    'pointermove',
    (e) => {
      if (!on) return;
      const p = viewport.toWorld(e.clientX, e.clientY);
      if (drag) {
        if (e.pointerId !== drag.id) return;
        e.stopPropagation();
        if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_PX) return;
        drag.moved = true;
        ghost = null;
        const s = stopAt(p, drag.i);
        if (!s) return;
        if (drag.i < 0) {
          drag.i = drag.after + 1;
          stops().splice(drag.i, 0, s);
        } else {
          // (Its name stays with it, except on a station that has one.)
          if (!s.id && !s.name && drag.own) s.name = drag.own;
          for (const x of [stops()[drag.i], ...drag.along]) {
            for (const key of Object.keys(x)) delete x[key];
            Object.assign(x, s);
          }
        }
        return changed();
      }
      if (e.pointerType === 'touch' || viewport.isDragging()) return;
      pointer = p;
      const i = heldAt(p, 1);
      ghost = i < 0 ? trackAt(p, 1) : null;
      svg.classList.toggle('draft-grab', i >= 0);
      redraw();
    },
    true,
  );
  function cancelDrag() {
    if (!drag) return;
    ({ lines, cur } = drag.was);
    drag = null;
    changed();
  }
  svg.addEventListener('pointerup', (e) => {
    if (!on || !drag || e.pointerId !== drag.id) return;
    const { i, after, moved, was } = drag;
    drag = null;
    if (moved) return change(() => {}, was);
    if (i >= 0) {
      // The last stop again: take it away.
      if (i === stops().length - 1) change(() => stops().pop());
      return;
    }
    const s = stopAt(viewport.toWorld(e.clientX, e.clientY));
    if (s) change(() => stops().splice(after + 1, 0, s));
  });
  svg.addEventListener('pointercancel', cancelDrag);

  // Clicks on the map while drawing add stops (and nothing else: no station panels, trains).
  svg.addEventListener(
    'click',
    (e) => {
      if (!on) return;
      if (swallow) {
        swallow = false;
        e.stopPropagation();
        return;
      }
      if (viewport.didMove()) return;
      e.stopPropagation();
      if (stops().length >= MAX_STOPS) return;
      const s = stopAt(viewport.toWorld(e.clientX, e.clientY));
      if (s) change(() => stops().push(s));
    },
    true,
  );
  svg.addEventListener('pointerleave', () => {
    if (!on || (!pointer && !ghost)) return;
    pointer = ghost = null;
    redraw();
  });
  window.addEventListener('keydown', (e) => {
    if (!on || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    const undo = (e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey);
    if (e.key !== 'Backspace' && !undo) return;
    e.preventDefault();
    if (undo) api.undo();
    else if (stops().length) change(() => stops().pop());
  });

  // Lines as the link has them, with their stations' names and places.
  const read = (list) =>
    list.slice(0, MAX_DRAWN).map((l) => ({
      kind: l.kind,
      name: l.name,
      stops: l.stops
        .map((s) => {
          if (!s.id) return { lat: s.lat, lng: s.lng, ...(s.name ? { name: s.name } : {}) };
          const st = network.stations.get(s.id);
          return st ? fromStation(st) : null;
        })
        .filter(Boolean),
    }));

  const api = {
    active: () => on,
    // Start drawing, optionally from lines drawn before (from the link), working on the nth.
    start(drawn = null, n = 0) {
      on = true;
      pointer = ghost = drag = null;
      if (drawn) {
        lines = read(drawn);
        past = [];
        cur = Math.min(Math.max(0, n), lines.length - 1);
      }
      changed();
    },
    stop() {
      if (!on) return;
      on = false;
      pointer = ghost = drag = null;
      svg.classList.remove('draft-grab');
      render();
    },
    state: copy,
    select(n) {
      if (!lines[n]) return;
      cur = n;
      changed();
    },
    // Another line, empty or one given ({ kind, stops }), in place of an empty one being worked on.
    addLine(line = null) {
      const empty = !stops().length;
      if (!empty && lines.length >= MAX_DRAWN) return false;
      change(() => {
        const next = line ? read([line])[0] : blank();
        if (empty) lines[cur] = next;
        else cur = lines.push(next) - 1;
      });
      return true;
    },
    removeLine(n) {
      change(() => {
        lines.splice(n, 1);
        if (!lines.length) lines.push(blank());
        cur = Math.min(cur > n ? cur - 1 : cur, lines.length - 1);
      });
    },
    renameLine: (name) => change(() => (lines[cur].name = tidyName(name))),
    setKind: (kind) => change(() => (lines[cur].kind = kind)),
    remove: (i) => change(() => stops().splice(i, 1)),
    // A new stop's name (a place two lines share has one).
    rename(i, name) {
      const old = { ...stops()[i] };
      if (old.id) return;
      change(() => {
        for (const l of lines) for (const s of l.stops) if (samePlace(s, old)) s.name = tidyName(name);
      });
    },
    // The other end becomes the one that grows.
    reverse: () => change(() => stops().reverse()),
    undo() {
      if (!past.length) return;
      ({ lines, cur } = past.pop());
      ghost = null;
      changed();
    },
    canUndo: () => past.length > 0,
    clear: () => change(() => (stops().length = 0)),
    // Of the line being worked on: { km, minutes (end to end), stops, newStops, transfers (stations
    //   in service or of another line, or a short walk from one in service) }
    stats() {
      const { kind } = lines[cur];
      const list = stops();
      const km = drawnLength(list);
      const minutes = list.length > 1 ? (km / SPEED_KMH[kind]) * 60 + ((list.length - 2) * DEFAULT_DWELL) / 60 : 0;
      const shared = (s) => lines.some((l, n) => n !== cur && l.stops.some((x) => samePlace(x, s)));
      const transfers = list.filter((s) => s.id || shared(s) || stations.some((st) => metres(s, st) <= WALK_M)).length;
      return { km, minutes, stops: list.length, newStops: list.filter((s) => !s.id).length, transfers };
    },
  };
  return api;
}
