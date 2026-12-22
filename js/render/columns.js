// Crowd columns for the 3D view (gl/scene.js): a column stands on each station, as tall as the crowd
// waiting there (square root, so big stations don't hide everything), coloured like the station
// crowd tints (blue when calm, yellow → red when people don't fit on the next train).
//
// createColumns({ stations, counts, level, only }) -> { setVisible(on), list(camera, width) }
//   counts(): Map(stationId -> waiting); level(id): crowd level (1 = a full train);
//   only(): the stations to have one, a Set, or null for all (a route on the map: where one gets on);
//   list: [{ x, y (world), tall, across (px), color }] for the stations in view.

import { crowdColor } from './mapRenderer.js';

const MIN_WAITING = 5; // no column for fewer people waiting
// Height per √(waiting) in the middle of the view, the most, and the width, in px.
const WIDE = { perRoot: 5.2, most: 180, across: 6 };
// On a narrow screen (a phone) the columns stood in one another, and over the names and trains: they are
// lower and thinner there, and of those standing close together only the biggest is drawn.
const PHONE = { below: 700, perRoot: 2.7, most: 80, across: 4, apart: 26 };
const STAY = 1.4; // one drawn already counts as this much bigger, so that two alike don't take turns
const CALM = '#5ec8ff';

export function createColumns({ stations, counts, level, only }) {
  let on = true;
  let shown = new Set(); // stations with a column, on a phone
  return {
    setVisible(v) {
      on = v;
    },
    // camera.at(x, y) -> [px, px, how far off] of a point of the map, or null when out of view.
    list(camera, width) {
      if (!on) return [];
      let list = [];
      const some = only();
      for (const [id, n] of counts()) {
        if (n < MIN_WAITING || (some && !some.has(id))) continue;
        const { x, y } = stations.get(id);
        const p = camera.at(x, y);
        if (p) list.push({ id, x, y, p, n });
      }
      const look = width < PHONE.below ? PHONE : WIDE;
      if (look === PHONE) {
        const rank = (c) => c.n * (shown.has(c.id) ? STAY : 1);
        list.sort((a, b) => rank(b) - rank(a));
        const kept = [];
        for (const c of list) {
          const apart = PHONE.apart * Math.min(1.5, Math.max(0.6, 1 / c.p[2]));
          if (!kept.some((k) => Math.abs(k.p[0] - c.p[0]) < apart && Math.abs(k.p[1] - c.p[1]) < apart)) kept.push(c);
        }
        shown = new Set(kept.map((c) => c.id));
        list = kept;
      }
      return list.map(({ id, x, y, n }) => ({ x, y, tall: Math.min(look.most, look.perRoot * Math.sqrt(n)), across: look.across, color: crowdColor(level(id)) ?? CALM }));
    },
  };
}
