// The map's tiles in the 3D view: streets, satellite, terrain. As basemap.js has them for the flat map,
// but each part of the view in the size its distance needs: small tiles near, few big ones far off.
//
// createTiles(gl, { ground, project, area, streets, redraw }) ->
//   { update(layers, camera), draw(at, light), clear(), moving(now) }

import { texture } from './gl.js';
import { tileLat, tileLng, withoutForeignNames } from '../basemap.js';

const SIDE = 256; // px of a tile's picture (one drawn here, on a screen of small pixels: twice that)
const SHARP = 1.35; // a picture is stretched by this much at most
const COARSE = 8; // the zoom level the search starts from
const AT_ONCE = 10; // tiles on their way at the same time
const UPLOADS = 3; // given to the graphics card a frame
const FAR = 2.6; // how far off tiles are still drawn (camera's w: 1 in the middle)
const FADE = 220; // ms

export function createTiles(gl, { ground, project, fixed, area, streets, onPhone, redraw }) {
  const SPARE = onPhone ? 14 : 36; // pictures kept besides those in view (1.3 MB each)
  const tiles = new Map(); // key -> { key, layer, z, x, y, box, texture, state, seen, since, stop }
  let layers = [];
  let wanted = []; // [[tile, …] a layer], the nearest first
  let arrived = []; // pictures waiting for the graphics card
  let frame = 0;
  let coming = 0;
  let era = 0; // counts the pictures that came or went

  const boxOf = (z, x, y) => {
    const n = 2 ** z;
    const [x0, y0] = project(tileLng(x, n), tileLat(y, n));
    const [x1, y1] = project(tileLng(x + 1, n), tileLat(y + 1, n));
    return [x0 - fixed.x, y0 - fixed.y, x1 - x0, y1 - y0];
  };
  const [west, north] = project(area.west, area.north);
  const [east, south] = project(area.east, area.south);
  const outside = ([x, y, w, h]) => x > east - fixed.x || x + w < west - fixed.x || y > south - fixed.y || y + h < north - fixed.y;
  const keyOf = (id, z, x, y) => `${id}/${z}/${x}/${y}`;

  function tileAt(l, side, z, x, y) {
    const key = keyOf(l.id, z, x, y);
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { key, layer: l.layer, side, z, x, y, box: boxOf(z, x, y), texture: null, state: 'new', seen: 0, since: 0, stop: null }));
    return t;
  }

  async function fetched(t) {
    const { layer, z, x, y } = t;
    if (layer.render) {
      t.stop = () => streets.cancel(z, x, y, layer.render);
      return streets.render(z, x, y, layer.render, t.side, { bitmap: true });
    }
    const at = (yy) => layer.url.replace('{z}', z).replace('{x}', x).replace('{y}', yy);
    const stop = new AbortController();
    t.stop = () => stop.abort();
    const r = await fetch(at(y), { signal: stop.signal });
    if (!r.ok) return null;
    const picture = await createImageBitmap(await r.blob());
    if (z < (layer.foreignFrom ?? Infinity)) return picture;
    const cleaned = await withoutForeignNames(picture, at(y), y + 1 < 2 ** z ? at(y + 1) : null);
    if (!cleaned) return picture;
    const again = await createImageBitmap(await (await fetch(cleaned)).blob());
    URL.revokeObjectURL(cleaned);
    return again;
  }
  function load(t) {
    t.state = 'coming';
    coming++;
    fetched(t)
      .catch(() => null)
      .then((picture) => {
        coming--;
        t.stop = null;
        if (t.state === 'coming') {
          if (picture) {
            t.state = 'here';
            arrived.push([t, picture]);
          } else t.state = 'empty'; // (no streets there, or no such tile)
        } else picture?.close?.();
        redraw();
      });
  }
  function drop(t) {
    if (t.state === 'coming') t.stop?.();
    t.state = 'gone';
    if (t.texture) gl.deleteTexture(t.texture);
    t.texture = null;
    tiles.delete(t.key);
    era++;
  }

  // What is drawn in place of a tile that isn't here yet: its part of a bigger one that is, or the
  // smaller ones in it. [[tile, the part of the map it is drawn on]]
  function standIns(id, t) {
    for (let k = 1; k <= 4; k++) {
      const q = tiles.get(keyOf(id, t.z - k, t.x >> k, t.y >> k));
      if (q?.texture) return [[q, t.box]];
    }
    return [0, 1, 2, 3].flatMap((k) => {
      const q = tiles.get(keyOf(id, t.z + 1, 2 * t.x + (k & 1), 2 * t.y + (k >> 1)));
      return q?.texture ? [[q, q.box]] : [];
    });
  }

  // The tiles of a layer the view needs: parts of the map halved until each picture is about as
  // big on the screen as it is.
  function search(l, camera) {
    const { layer } = l;
    const out = [];
    const least = layer.minZoom ?? 0;
    const side = layer.render && camera.dpr > 1.2 ? 2 * SIDE : SIDE;
    const go = (z, x, y) => {
      const box = boxOf(z, x, y);
      if (outside(box)) return;
      const w = camera.sees(box); // how far off its nearest point is; 0: out of view
      if (!w || w > FAR) return;
      const px = (box[2] / camera.upp) * (camera.scale / w) * camera.dpr;
      if (z < layer.maxZoom && (z < COARSE || px > side * SHARP)) {
        for (let k = 0; k < 4; k++) go(z + 1, 2 * x + (k & 1), 2 * y + (k >> 1));
        return;
      }
      if (z >= least) out.push([w, z, x, y]);
    };
    const n = 2 ** COARSE;
    const lng = (v) => Math.floor(((v + 180) / 360) * n);
    const lat = (v) => Math.floor(((1 - Math.log(Math.tan((v * Math.PI) / 180) + 1 / Math.cos((v * Math.PI) / 180)) / Math.PI) / 2) * n);
    for (let x = lng(area.west); x <= lng(area.east); x++) for (let y = lat(area.north); y <= lat(area.south); y++) go(COARSE, x, y);
    out.sort((a, b) => a[0] - b[0]);
    return out.map(([, z, x, y]) => tileAt(l, side, z, x, y));
  }

  return {
    // list: basemap.js layers(), with an id each.
    update(list, camera) {
      frame++;
      layers = list.filter(({ layer }) => !layer.render || streets.available);
      wanted = layers.map((l) => search(l, camera));
      const now = new Set();
      for (const row of wanted) for (const t of row) {
        t.seen = frame;
        now.add(t);
      }
      // Those on their way that aren't needed any more make room for the others.
      for (const t of tiles.values()) if (t.state === 'coming' && !now.has(t)) drop(t);
      const next = wanted.flat().filter((t) => t.state === 'new');
      for (const t of next) {
        if (coming >= AT_ONCE) break;
        load(t);
      }
      const most = [...now].filter((t) => t.state !== 'empty').length + SPARE;
      const pictures = [...tiles.values()].filter((t) => t.texture);
      if (pictures.length > most) {
        const old = pictures.filter((t) => t.seen < frame).sort((a, b) => a.seen - b.seen);
        for (const t of old.slice(0, pictures.length - most)) drop(t);
      }
      if (tiles.size > 1500) for (const t of [...tiles.values()]) if (t.state === 'empty' && t.seen < frame) drop(t);
    },
    // Pictures that have come, a few a frame.
    upload(now) {
      for (const [t, picture] of arrived.splice(0, UPLOADS)) {
        if (t.state === 'here') {
          gl.activeTexture(gl.TEXTURE0);
          t.texture = texture(gl, picture);
          era++;
          t.state = 'ready';
          t.since = now;
        }
        picture.close?.();
      }
    },
    // The layers at 'under' | 'mid' | 'over'; look(layer) -> { alpha, bright, contrast, multiply }.
    draw(at, now, look) {
      layers.forEach((l, i) => {
        if (l.at !== at || !wanted[i]) return;
        const how = look(l);
        if (how.alpha < 0.01) return;
        const list = [];
        const lay = (t, part, alpha) => {
          t.seen = frame;
          list.push([t.texture, t.box, part, alpha]);
        };
        for (const t of wanted[i]) {
          const f = t.state === 'ready' ? Math.min(1, (now - t.since) / FADE) : 0;
          if (f < 1 && t.state !== 'empty') {
            if (t.era !== era) [t.stand, t.era] = [standIns(l.id, t), era];
            for (const [q, part] of t.stand) lay(q, part, 1 - f);
          }
          if (f > 0) lay(t, t.box, f);
        }
        if (how.multiply) gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
        ground.many(list, { alpha: how.alpha, bright: how.bright, contrast: how.contrast, lit: true });
        if (how.multiply) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      });
    },
    moving: (now) => arrived.length > 0 || wanted.some((row) => row.some((t) => t.state === 'ready' && now - t.since < FADE)),
    // All drawn again (the theme changed), or none kept (the 3D view closed). which: a test of a layer.
    clear(which = () => true) {
      for (const t of [...tiles.values()]) if (which(t.layer)) drop(t);
      arrived = arrived.filter(([t, picture]) => t.state !== 'gone' || void picture.close?.());
    },
  };
}
