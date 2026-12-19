// Timeline preview: the network of another year drawn over the map while the timeline
// slider moves (the simulation itself only switches years when the slider is let go, see
// js/ui/timeline.js). Lines and stations come from networkInYear() (js/data/history.js),
// in geographic positions; what opened in the year shown is drawn brighter, appearing.
// Strokes keep their width on screen at any zoom (vector-effect: non-scaling-stroke);
// stations are zero-length round-capped strokes, so they stay round dots too.

import { smoothSegs } from '../model/path.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs = {}) => {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};
const fmt = (pts) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

export function createHistoryLayer(svg, project) {
  const layer = el('g', { class: 'history-layer' });
  svg.append(layer);

  // Segments of a line: [{ a, b, pts }] in world coordinates.
  function segments(line, track) {
    const sts = line.loop ? [...line.stations, line.stations[0]] : line.stations;
    const segs = sts.slice(1).map((b, i) => {
      const a = sts[i];
      const geo = track?.[i] ?? [
        [a.lng, a.lat],
        [b.lng, b.lat],
      ];
      return { a: a.id, b: b.id, pts: geo.map(([lng, lat]) => project(lng, lat)) };
    });
    if (line.type === 'ferry') return segs;
    const curves = smoothSegs(segs.map((s) => s.pts), line.loop); // (as loader.js attachTracks)
    return segs.map((s, i) => ({ ...s, pts: curves[i] }));
  }

  return {
    // net: networkInYear() result; null hides the preview.
    show(net) {
      layer.replaceChildren();
      svg.classList.toggle('history-preview', Boolean(net));
      if (!net) return;
      const fresh = new Map(net.opened.map((o) => [o.code, o]));
      const lineGroup = el('g');
      const newGroup = el('g', { class: 'hp-new' });
      const seen = new Map(); // station id -> { x, y, lines }
      for (const line of net.data.lines) {
        const segs = segments(line, net.tracks[line.code]);
        const all = segs.flatMap((s, i) => (i === 0 ? s.pts : s.pts.slice(1)));
        if (line.type !== 'ferry' && line.type !== 'bus') lineGroup.append(el('polyline', { class: 'hp-edge', points: fmt(all) }));
        lineGroup.append(el('polyline', { class: `hp-line hp-${line.type}`, points: fmt(all), stroke: line.color }));
        // What opened this year: the whole line, or the segments touching its new stations.
        const o = fresh.get(line.code);
        if (o) {
          const ids = new Set(o.stations);
          for (const s of segs) {
            if (!o.whole && !ids.has(s.a) && !ids.has(s.b)) continue;
            const p = el('polyline', { class: 'hp-glow', points: fmt(s.pts), stroke: line.color, pathLength: '1' });
            newGroup.append(p);
          }
        }
        for (const s of line.stations) {
          const [x, y] = project(s.lng, s.lat);
          const st = seen.get(s.id) ?? { x, y, lines: 0, fresh: false };
          st.lines++;
          if (o && (o.whole || o.stations.includes(s.id))) st.fresh = true;
          seen.set(s.id, st);
        }
      }
      const dots = el('g', { class: 'hp-stations' });
      for (const st of seen.values()) {
        const d = `M${st.x.toFixed(1)} ${st.y.toFixed(1)}h0`;
        const big = st.lines > 1;
        dots.append(el('path', { class: `hp-dot-ring${big ? ' big' : ''}${st.fresh ? ' fresh' : ''}`, d }));
        dots.append(el('path', { class: `hp-dot${big ? ' big' : ''}`, d }));
      }
      layer.append(lineGroup, newGroup, dots);
    },
  };
}
