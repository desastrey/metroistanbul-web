// The schematic map (render/schematic.js): the change to it and back, and its layouts.

import { schematicInput, schematicLayout, schematicLayoutAsync } from '../render/schematic.js';
import { refreshGeometry } from '../sim/scheduler.js';
import { DIAGRAM_NAMES, svg } from './page.js';
import { expose } from '../share.js';

export function createSchematicMap(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    morphTo, prepareSchematic, setSchematic,
  });
  expose(hub, {
    get geometry() { return geometry; },
    get segIds() { return segIds; },
    get schematicOn() { return schematicOn; },
    get schematicWait() { return schematicWait; }, set schematicWait(v) { schematicWait = v; },
    get shape() { return shape; },
    get baseGeometry() { return baseGeometry; },
  });
  const {
    basemap, bounds, boundsOf, geoHome, map, network, railIds, sim, stillFitted,
  } = hub;

  // ---- Schematic map: the same network drawn as a diagram (render/schematic.js) ----
  // Both geometries are kept; switching moves stations and tracks from one to the other
  // (animated), and trains follow (refreshGeometry).
  const geometry = {
    geo: { pos: new Map([...network.stations].map(([id, st]) => [id, { x: st.x, y: st.y }])), track: new Map(network.lines.map((l) => [l, l.track ?? null])) },
    schematic: null, // computed the first time it is shown
  };
  const segIds = (l) => (l.loop ? [...l.stationIds, l.stationIds[0]] : l.stationIds);
  // The diagram as laid out (schematic.js): each line's stretches along its paths.
  const schematicFrom = ({ pos, paths, sea }) => ({
    pos,
    sea,
    track: new Map(
      network.lines.map((l) => {
        const ids = segIds(l);
        return [l, ids.slice(1).map((b, i) => {
          const a = ids[i];
          const pts = paths.get(a < b ? `${a}|${b}` : `${b}|${a}`);
          return a < b ? pts : [...pts].reverse();
        })];
      }),
    ),
  });
  // Laid out from the geographic map, whatever the map shows now (mid-morph, or on the
  // travel-time map, the stations are elsewhere).
  const geoInput = () => schematicInput(network, geometry.geo.pos, new Map(network.lines.map((l) => [l, l.rawTrack ?? null])), hub.coastline?.rings.map((r) => r.map(([lng, lat]) => bounds.project(lng, lat))),
    // (The Golden Horn is too narrow there for its name; see DIAGRAM_NAMES.)
    (hub.places?.water ?? []).filter((p) => p.name !== 'Haliç').map((p) => {
      const [x, y] = bounds.project(...(DIAGRAM_NAMES[p.name] ?? [p.lng, p.lat]));
      return { name: p.name, x, y, angle: p.angle ?? 0 };
    }));
  function schematicGeometry() {
    geometry.schematic ??= schematicFrom(schematicLayout(geoInput()));
    return geometry.schematic;
  }
  // The layout takes a while (~1 s): it is worked out in a worker (schematic.worker.js),
  // a little after start-up, so the first switch to the diagram is instant and the map
  // never stops meanwhile.
  let schematicJob = null;
  function prepareSchematic() {
    schematicJob ??= schematicLayoutAsync(geoInput()).then((laid) => {
      geometry.schematic ??= schematicFrom(laid);
    });
    return schematicJob;
  }
  // A polyline resampled to k points evenly along its length (for the animation).
  function resample(pts, k) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const total = cum.at(-1) || 1;
    const out = [];
    let j = 1;
    for (let q = 0; q < k; q++) {
      const target = (q / (k - 1)) * total;
      while (j < pts.length - 1 && cum[j] < target) j++;
      const f = (target - cum[j - 1]) / (cum[j] - cum[j - 1] || 1);
      out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * f, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * f]);
    }
    return out;
  }
  const MORPH_MS = 650;
  const MORPH_POINTS = 24;
  let schematicOn = false;
  let schematicWait = false; // switched on before its layout was ready
  let morphId = 0;
  // What the map shows now: 'geo' | 'schematic' | 'time' (travel-time map, see below).
  let shape = 'geo';
  const hidesSea = (kind) => kind !== 'geo';
  function applyGeometry(g, kind) {
    for (const [id, p] of g.pos) Object.assign(network.stations.get(id), p);
    for (const l of network.lines) l.track = g.track.get(l) ?? undefined;
    map.setGeometry(hidesSea(kind));
    if (kind === 'schematic') map.setDiagramSea(g.sea);
    svg.classList.toggle('diagram', kind === 'schematic');
    refreshGeometry(sim.services);
  }
  // Where stations and tracks are right now (also halfway through a morph).
  const snapshot = () => ({
    pos: new Map([...network.stations].map(([id, st]) => [id, { x: st.x, y: st.y }])),
    track: new Map(network.lines.map((l) => [l, l.track ?? null])),
  });
  // Move stations, tracks and trains to geometry `to` (kind: 'geo' | 'schematic' | 'time').
  function morphTo(to, kind, { animate = true } = {}) {
    shape = kind;
    basemap.setPaused(hidesSea(kind)); // no terrain or satellite tiles under a diagram
    document.getElementById('scale-bar').hidden = kind !== 'geo';
    const from = snapshot();
    const id = ++morphId;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reduced) {
      svg.classList.remove('morphing');
      applyGeometry(to, kind);
      hub.scheduleUrlUpdate();
      return;
    }
    // Each track segment of both geometries as the same number of points, to blend.
    const straight = (g, l, i) => {
      const ids = segIds(l);
      return [[g.pos.get(ids[i]).x, g.pos.get(ids[i]).y], [g.pos.get(ids[i + 1]).x, g.pos.get(ids[i + 1]).y]];
    };
    const pairs = network.lines.map((l) =>
      segIds(l)
        .slice(1)
        .map((_, i) => [resample(from.track.get(l)?.[i] ?? straight(from, l, i), MORPH_POINTS), resample(to.track.get(l)?.[i] ?? straight(to, l, i), MORPH_POINTS)]),
    );
    const t0 = performance.now();
    svg.classList.add('morphing');
    svg.classList.remove('diagram');
    const step = () => {
      if (id !== morphId) return;
      // performance.now(), not the frame's timestamp: that can be earlier than t0, which
      // would run the blend backwards and throw stations far off the map.
      const p = Math.min(1, Math.max(0, (performance.now() - t0) / MORPH_MS));
      const e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2; // ease in-out
      if (p >= 1) {
        svg.classList.remove('morphing');
        applyGeometry(to, kind);
        hub.scheduleUrlUpdate();
        return;
      }
      const lerp = (a, b) => a + (b - a) * e;
      for (const [sid, a] of from.pos) {
        const b = to.pos.get(sid);
        Object.assign(network.stations.get(sid), { x: lerp(a.x, b.x), y: lerp(a.y, b.y) });
      }
      network.lines.forEach((l, li) => {
        l.track = pairs[li].map(([a, b]) => a.map((pa, q) => [lerp(pa[0], b[q][0]), lerp(pa[1], b[q][1])]));
      });
      map.setGeometry(hidesSea(kind));
      refreshGeometry(sim.services);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  // The map's own shape (geographic or schematic), what the travel-time map returns to.
  const baseGeometry = () => (schematicOn ? schematicGeometry() : geometry.geo);
  function setSchematic(on, { animate = true } = {}) {
    if (on === schematicOn) return;
    schematicOn = on;
    document.getElementById('schematic-toggle').setAttribute('aria-pressed', String(on));
    // What *Fit* shows on this map; what was fitted to the screen on the other is on this one too.
    const refit = stillFitted() ? hub.fitted.again : null;
    hub.homeBounds = on ? boundsOf([...railIds].map((id) => schematicGeometry().pos.get(id))) : geoHome;
    if (shape === 'time') return; // stays on the travel-time map; returns to this later
    morphTo(baseGeometry(), on ? 'schematic' : 'geo', { animate });
    refit?.(animate);
  }
}
