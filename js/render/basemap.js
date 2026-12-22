// Map styles drawn from web map tiles under the network (View menu → Map style):
//   standard  — the app's own map (coastline, land cover, relief shading), and zoomed in its
//               streets, drawn here (streets.js: tiles the app draws itself, `render`)
//   clean     — the same without relief and with the land cover faint (css .map-clean): flat
//               land, so the lines stand out
//   terrain   — Esri World Topographic Map, with the app's forests and fields and Esri's
//               relief shading laid over it: roads, place names, parks, hills
//   satellite — Esri World Imagery with place names
//
// Tiles are web-Mercator squares; each one is an <image> placed by its corners in the
// map's own projection (an equirectangular one, mapRenderer.js projectStations). Within a
// tile the two differ by a few metres at most, far less than a pixel.
//
// update(view, { lead }) runs whenever the map settles after a move, and every so often
// while it pans (following a vehicle, dragging): it loads the tiles the view needs at the
// zoom that matches the screen, plus a coarse layer three zoom levels up as a backdrop
// while they come in (over a wider area, so a pan never shows bare ground). lead: [dx, dy]
// world units the view is expected to move soon; tiles that way are loaded ahead. Tiles
// of the previous zoom stay until the new ones have loaded, so zooming never flashes blank.
//
// A tile goes on the map only once it has downloaded and been decoded (decode(), away from
// the page). Put on the map at once, Safari drew the map again for every piece of every
// tile coming in (each frame ~38 ms while they did, after a zoom or a pan) and decoded
// those already at hand in the frame that drew the map sharp (60–120 ms).

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const esri = (service) => `${ESRI}/${service}/MapServer/tile/{z}/{y}/{x}`;
import { t as tr } from '../ui/i18n.js';

const ESRI_CREDIT = () => `${tr('Map tiles')} © <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a>`;

// over: drawn above the app's land cover (relief shading, labels); otherwise below it.
// backdrop: false for see-through layers (labels), where the coarse backdrop would show
// through the sharp tiles as huge blurred names.
// names: true — drawn only with place names on (View menu → Place names); false — only
// with them off; left out — always. The topographic map has its names drawn in, so with
// names off terrain uses Esri's plain light grey map instead (no names up to zoom 15; from
// 16 it writes street names, so it stops there and is enlarged closer in), with the
// app's own sea and lakes over it (css: .map-terrain.tiles-no-names .sea).
// foreignFrom: from this zoom on, the seas' names in other languages are wiped off the
// tiles (withoutForeignNames, at the end).
// render: tiles drawn by the app (streets.js) instead of fetched: 'ground' (the streets, under
// the sea, which hides any that stray past the shore) or 'bridges' (over it); minZoom: none
// below that zoom. A style of such layers only is `local`: the app's own sea, relief and
// names stay, and no credit is shown (the attribution names OpenStreetMap).
const STREETS = [
  { render: 'ground', minZoom: 13, maxZoom: 18, cls: 'tiles-streets', backdrop: false, mid: true },
  { render: 'bridges', minZoom: 13, maxZoom: 18, cls: 'tiles-streets', backdrop: false, over: true },
];
export const MAP_STYLES = {
  standard: { local: true, layers: STREETS },
  clean: { local: true, layers: STREETS },
  terrain: {
    layers: [
      { url: esri('World_Topo_Map'), maxZoom: 18, cls: 'tiles-base', names: true },
      { url: esri('Canvas/World_Light_Gray_Base'), maxZoom: 15, cls: 'tiles-base tiles-plain', names: false },
      { url: esri('Elevation/World_Hillshade'), maxZoom: 16, cls: 'tiles-relief', over: true },
    ],
    credit: () => `${ESRI_CREDIT()} — HERE, Garmin, FAO, NOAA, USGS, © OpenStreetMap ${tr('contributors')}`,
  },
  satellite: {
    layers: [
      { url: esri('World_Imagery'), maxZoom: 19, cls: 'tiles-base' },
      // (Close in, where it has streets; before that the app's own district names: css.)
      { url: esri('Reference/World_Boundaries_and_Places'), minZoom: 14, maxZoom: 19, cls: 'tiles-labels', over: true, backdrop: false, names: true, foreignFrom: 13 },
    ],
    credit: () => `${ESRI_CREDIT()} — Maxar, Earthstar Geographics`,
  },
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const EARTH = 156543.034; // metres per pixel of a 256 px tile at zoom 0 on the equator
const BACKDROP = 3; // the backdrop layer is this many zoom levels coarser
const MARGIN = 0.12; // load this fraction of the view's size around it too (0.25 meant ~500 tiles on a retina screen)
const BACKDROP_MARGIN = 0.6; // the backdrop's tiles are big: this much around the view
const MAX_TILES = 300; // per layer and zoom; a safety net, a full-screen view needs ~100
const STALE_MS = 2500; // drop the previous zoom's tiles after this long even if some failed
const FINE = 1; // tiles this many zoom levels closer than the view's go at once

export const tileLng = (x, n) => (x / n) * 360 - 180;
export const tileLat = (y, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
const lngTile = (lng, n) => ((lng + 180) / 360) * n;
const latTile = (lat, n) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
};

// under / mid / over: <g> elements in the map (mapRenderer.js: below the land cover, over it
// and the relief but under the sea, and over the sea).
// project / unproject: from projectStations. svg: the map, for its style classes.
// credit: element for the tiles' attribution (hidden with the standard style).
// area: { west, south, east, north } degrees; no tiles are loaded outside it.
// streets: streets.js's drawer, for the layers with `render` (none drawn without it).
export function createBasemap({ svg, under, mid = under, over, project, unproject, metresPerUnit, credit, area = null, streets = null }) {
  let style = null;
  let lastView = null;
  let namesOn = true;
  let paused = false; // the geographic map is hidden (schematic, travel-time map), or the 3D view draws its own tiles
  const pausedBy = new Set();
  const shown = (layer) => layer.names === undefined || layer.names === namesOn;
  // key -> { img, pic (the picture being fetched and decoded), li (layer index), z, loaded,
  // cleaned (the address of the picture with foreign names wiped off, if any) }
  const tiles = new Map();
  let staleTimer = 0;
  const cosLat = Math.cos((41 * Math.PI) / 180); // Istanbul

  // One <g> per layer, holding one <g> per zoom level, coarser below finer.
  let layerGroups = [];
  function zoomGroup(li, z) {
    const lg = layerGroups[li];
    let g = lg.querySelector(`:scope > g[data-z="${z}"]`);
    if (g) return g;
    g = document.createElementNS(SVG_NS, 'g');
    g.dataset.z = z;
    const after = [...lg.children].find((c) => Number(c.dataset.z) > z);
    lg.insertBefore(g, after ?? null);
    return g;
  }

  // A tile the app draws (streets.js): the picture once drawn, nothing where it has no streets.
  function addDrawnTile(key, li, z, tx, ty) {
    const layer = style.layers[li];
    const n = 2 ** z;
    const [x0, y0] = project(tileLng(tx, n), tileLat(ty, n));
    const [x1, y1] = project(tileLng(tx + 1, n), tileLat(ty + 1, n));
    const e = ((x1 - x0) * 0.5) / 256;
    const img = document.createElementNS(SVG_NS, 'image');
    const t = { img, pic: null, li, z, loaded: false, drawn: [z, tx, ty, layer.render] };
    img.setAttribute('x', x0 - e);
    img.setAttribute('y', y0 - e);
    img.setAttribute('width', x1 - x0 + 2 * e);
    img.setAttribute('height', y1 - y0 + 2 * e);
    img.setAttribute('preserveAspectRatio', 'none');
    const done = () => {
      t.loaded = true;
      t.drawn = null;
      if (tiles.get(key) === t) dropStaleIfReady();
    };
    const live = () => tiles.get(key) === t;
    streets.render(z, tx, ty, layer.render, 256).then((url) => {
      if (!url || !live()) {
        if (url) URL.revokeObjectURL(url);
        if (live()) done();
        return;
      }
      t.cleaned = url;
      const pic = new Image();
      pic.src = url;
      (pic.decode?.() ?? Promise.resolve()).catch(() => {}).then(() => {
        if (!live()) return;
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        img.setAttribute('href', url);
        zoomGroup(li, z).append(img);
      });
    });
    tiles.set(key, t);
  }

  function addTile(key, li, z, tx, ty) {
    const layer = style.layers[li];
    if (layer.render) return addDrawnTile(key, li, z, tx, ty);
    const n = 2 ** z;
    const [x0, y0] = project(tileLng(tx, n), tileLat(ty, n));
    const [x1, y1] = project(tileLng(tx + 1, n), tileLat(ty + 1, n));
    // Overlap neighbours by half a tile pixel: no hairline seams between tiles.
    const e = ((x1 - x0) * 0.5) / 256;
    const img = document.createElementNS(SVG_NS, 'image');
    const url = layer.url.replace('{z}', z).replace('{x}', tx).replace('{y}', ty);
    // (crossorigin on both: so the picture export can read the map's, and so the map's
    // comes from the browser's memory as the decoded picture.)
    const pic = new Image();
    pic.crossOrigin = 'anonymous';
    const t = { img, pic, li, z, loaded: false };
    img.setAttribute('x', x0 - e);
    img.setAttribute('y', y0 - e);
    img.setAttribute('width', x1 - x0 + 2 * e);
    img.setAttribute('height', y1 - y0 + 2 * e);
    img.setAttribute('preserveAspectRatio', 'none');
    img.setAttribute('crossorigin', 'anonymous');
    const done = () => {
      t.loaded = true;
      t.pic = null;
      if (tiles.get(key) === t) dropStaleIfReady(); // not a tile of a style left behind
    };
    const live = () => tiles.get(key) === t && t.pic === pic; // not dropped meanwhile
    const below = ty + 1 < n ? layer.url.replace('{z}', z).replace('{x}', tx).replace('{y}', ty + 1) : null;
    pic.src = url;
    pic
      .decode()
      .then(() => (z >= (layer.foreignFrom ?? Infinity) && live() ? withoutForeignNames(pic, url, below) : null))
      .then(
        (cleaned) => {
          if (!live()) {
            if (cleaned) URL.revokeObjectURL(cleaned);
            return;
          }
          t.cleaned = cleaned;
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          img.setAttribute('href', cleaned ?? url);
          zoomGroup(li, z).append(img);
        },
        () => {
          if (live()) done(); // (no tile there: off the map's edge, or the server failed)
        },
      );
    tiles.set(key, t);
  }

  // A tile off the map; one still on its way stops downloading (panning fast past many tiles).
  function drop(t) {
    if (t.drawn) streets?.cancel(...t.drawn); // (still being drawn)
    if (t.pic) t.pic.removeAttribute('src');
    t.pic = null;
    t.img.remove();
    if (t.cleaned) URL.revokeObjectURL(t.cleaned);
  }

  // Tiles not wanted by the current view, kept until the wanted ones have loaded.
  let wanted = new Set();
  function dropStale() {
    for (const [key, t] of tiles) {
      if (wanted.has(key)) continue;
      drop(t);
      tiles.delete(key);
    }
    for (const lg of layerGroups) for (const g of [...lg.children]) if (!g.children.length) g.remove();
  }
  function dropStaleIfReady() {
    for (const key of wanted) if (!tiles.get(key)?.loaded) return;
    clearTimeout(staleTimer);
    dropStale();
  }

  // view: { x, y, upp, w, h }: top-left world corner, world units per pixel, size in px.
  function update(view, { lead = null } = {}) {
    lastView = view;
    if (!style || !view || paused) return;
    const { x, y, upp, w, h } = view;
    const mpp = upp * metresPerUnit;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ideal = Math.round(Math.log2((EARTH * cosLat * dpr) / mpp) - 0.2);
    const [lx, ly] = lead ?? [0, 0];
    // Corners of the view with a margin (and the way it is going) in degrees, or null
    // outside the area.
    const box = (margin) => {
      let [west, north] = unproject(x - margin * w * upp + Math.min(0, lx), y - margin * h * upp + Math.min(0, ly));
      let [east, south] = unproject(x + (1 + margin) * w * upp + Math.max(0, lx), y + (1 + margin) * h * upp + Math.max(0, ly));
      if (area) {
        west = Math.max(west, area.west);
        east = Math.min(east, area.east);
        south = Math.max(south, area.south);
        north = Math.min(north, area.north);
      }
      return west < east && south < north ? { west, east, south, north } : null;
    };
    const near = box(MARGIN);
    if (!near) return;
    const wide = box(BACKDROP_MARGIN);
    const next = new Set();
    const want = (li, z, { west, east, south, north }) => {
      const n = 2 ** z;
      const tx0 = Math.max(0, Math.floor(lngTile(west, n)));
      const tx1 = Math.min(n - 1, Math.floor(lngTile(east, n)));
      const ty0 = Math.max(0, Math.floor(latTile(north, n)));
      const ty1 = Math.min(n - 1, Math.floor(latTile(south, n)));
      if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > MAX_TILES) return;
      for (let tx = tx0; tx <= tx1; tx++) {
        for (let ty = ty0; ty <= ty1; ty++) {
          const key = `${li}/${z}/${tx}/${ty}`;
          next.add(key);
          if (!tiles.has(key)) addTile(key, li, z, tx, ty);
        }
      }
    };
    const levels = new Map(); // layer -> zoom levels in use now
    style.layers.forEach((layer, li) => {
      if (!shown(layer)) return; // its tiles are dropped once the others have loaded
      if (layer.minZoom && ideal < layer.minZoom) return;
      if (layer.render && !streets?.available) return;
      const z = Math.max(3, Math.min(ideal, layer.maxZoom));
      const zs = [z];
      want(li, z, near);
      if (layer.backdrop !== false) {
        zs.push(Math.max(3, z - BACKDROP));
        want(li, zs[1], wide);
      }
      levels.set(li, zs);
    });
    wanted = next;
    // Tiles of a zoom level still in use that the view has left are off screen: nothing
    // to cover while new ones load, so they go at once (panning would pile them up). So do
    // tiles no longer wanted that haven't come yet: they cover nothing either (zooming out
    // through several levels kept every level's tiles coming, up to ~1,000 at once). And
    // those FINE levels or more closer than the view's: drawn at half their size or less,
    // hundreds of 256 px pictures shrunk again every frame, they took Safari 100–150 ms a
    // frame while zooming out; the coarser levels coming in (and the backdrop) cover instead.
    for (const [key, t] of tiles) {
      const zs = levels.get(t.li);
      const fine = zs && t.z >= zs[0] + FINE;
      if (next.has(key) || (t.loaded && !zs?.includes(t.z) && !fine) || (t.old && !fine)) continue;
      drop(t);
      tiles.delete(key);
    }
    clearTimeout(staleTimer);
    staleTimer = setTimeout(() => dropStale(), STALE_MS);
    dropStaleIfReady();
  }

  function setStyle(id) {
    const next = MAP_STYLES[id] ?? null;
    if (next === style) return;
    style = next;
    clearTimeout(staleTimer);
    for (const t of tiles.values()) drop(t);
    tiles.clear();
    wanted = new Set();
    under.replaceChildren();
    mid.replaceChildren();
    over.replaceChildren();
    layerGroups = (style?.layers ?? []).map((layer) => {
      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', layer.cls);
      (layer.over ? over : layer.mid ? mid : under).append(g);
      return g;
    });
    for (const s of Object.keys(MAP_STYLES)) svg.classList.toggle(`map-${s}`, s === id);
    svg.classList.toggle('map-tiles', Boolean(style) && !style.local);
    if (credit) {
      credit.hidden = !style?.credit;
      credit.innerHTML = style?.credit?.() ?? '';
    }
    update(lastView);
  }

  // Place names on the tiles on or off (View menu → Place names).
  function setNames(on) {
    namesOn = on;
    svg.classList.toggle('tiles-no-names', !on);
    update(lastView);
  }

  // While the geographic map is hidden no tiles are loaded; showing it loads them for the
  // view at once. by: who pauses it (the map's shape, the 3D view), each on its own.
  function setPaused(on, by = 'shape') {
    if (on) pausedBy.add(by);
    else pausedBy.delete(by);
    if (paused === pausedBy.size > 0) return;
    paused = !paused;
    if (!paused) update(lastView);
  }

  // The theme changed: the tiles the app draws are drawn again in its colours (the old ones
  // stay until the new have come).
  let old = 0;
  function redraw() {
    if (!style?.local) return;
    for (const [key, t] of [...tiles]) {
      if (!style.layers[t.li]?.render) continue;
      tiles.delete(key);
      if (!t.loaded) drop(t);
      else {
        t.old = true; // (kept below the new ones until they have come: dropStale)
        tiles.set(`${key}#old${old++}`, t);
      }
    }
    update(lastView);
  }

  // The layers of tiles shown now, for the 3D view (gl/tiles.js): [{ layer, group (its <g>, for its
  // css), at: 'under' | 'mid' | 'over' }]; none while the map has another shape.
  const layers = () =>
    pausedBy.has('shape') ? [] : (style?.layers ?? []).flatMap((layer, i) => (shown(layer) ? [{ layer, group: layerGroups[i], at: layer.over ? 'over' : layer.mid ? 'mid' : 'under' }] : []));

  return { update, setStyle, setNames, setPaused, redraw, layers, active: () => Boolean(style) };
}

// ---- The seas' names in other languages, wiped off the satellite map's place names
// Esri's names give the seas around Istanbul their names in the neighbours' languages too,
// from zoom 13 on: "Αιγαίον Πέλαγος / Aigaion Pelagos" (the Aegean) off the historic
// peninsula next to "Marmara Denizi", "Черно море / Cherno more" on the Black Sea (their
// topographic map has only the Turkish names). Each is two lines, the second (in Latin
// letters) in a light blue no Turkish name has: that line and the line above it go,
// letters and dark halo, and the Turkish names (Marmara Denizi, İstanbul Boğazı, the lakes
// and streams, in a deeper blue, one line each) stay. The two lines can fall on two tiles:
// a tile with blue letters near its bottom looks at the top of the tile below.
const TILE = 256;
const UP = 30; // px: the first line reaches this far above the light blue one (26 seen)
const DOWN = 4; // and the light blue line's halo this far below it
const ACROSS = 8; // and either line this far past the other's ends
const EDGE = 24; // a light blue line this close to a side goes on into the next tile
const lightBlue = (r, g, b) => r >= 60 && r <= 120 && g >= 180 && g <= 222 && b >= 225;
const waterBlue = (r, g, b) => r < 120 && g > 120 && b > 180 && b - r > 90;
const plain = new Set(); // tiles found to have no foreign names: not looked at again
let scratch = null;
function pixelsOf(pic) {
  if (!scratch) {
    scratch = document.createElement('canvas');
    scratch.width = scratch.height = TILE;
  }
  const g = scratch.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, TILE, TILE);
  g.drawImage(pic, 0, 0, TILE, TILE);
  return g.getImageData(0, 0, TILE, TILE);
}

// pic: a decoded label tile (anything a canvas can draw), from url; below: the address of the tile under it (or null).
// Resolves to the address of the tile with foreign names wiped off, or null when it has
// none (most; ~0.2 ms each, once).
export async function withoutForeignNames(pic, url, below) {
  if (plain.has(url)) return null;
  try {
    const H = TILE + UP; // rows: the tile's, then the top of the one below
    const lb = new Uint8Array(TILE * H);
    const image = pixelsOf(pic);
    const p = image.data;
    let found = false;
    let low = false; // blue letters near the bottom
    for (let i = 0, k = 0; i < TILE * TILE; i++, k += 4) {
      if (p[k + 3] < 150) continue;
      if (lightBlue(p[k], p[k + 1], p[k + 2])) {
        lb[i] = 1;
        found = true;
      }
      else if (!low && i >= TILE * (TILE - UP) && waterBlue(p[k], p[k + 1], p[k + 2])) low = true;
    }
    let sure = true; // (not if the tile below was wanted and failed)
    if (low && below) {
      const next = new Image();
      next.crossOrigin = 'anonymous';
      next.src = below;
      try {
        await next.decode();
        const q = pixelsOf(next).data;
        for (let i = 0, k = 0; i < TILE * UP; i++, k += 4) {
          if (q[k + 3] >= 150 && lightBlue(q[k], q[k + 1], q[k + 2])) {
            lb[TILE * TILE + i] = 1;
            found = true;
          }
        }
      } catch {
        sure = false; // (no tile below, or it failed: only this tile's lines count)
      }
    }
    if (!found) {
      if (sure) plain.add(url);
      return null;
    }
    // A pixel goes if a light blue one is within ACROSS px along the row and from DOWN px above
    // it to UP px below it: the name's two lines and their halo.
    const near = new Uint8Array(TILE * H); // a light blue pixel within ACROSS px along the row
    const nextX = new Int32Array(TILE + 1);
    // (a name going on into the next tile: over its rows, from its first or last pixel to the
    // side, as its first line's letters can go on past a gap between words in the second)
    let l0 = H, l1 = -1, lx = -1, r0 = H, r1 = -1, rx = TILE;
    for (let y = 0; y < H; y++) {
      nextX[TILE] = 1e9;
      for (let x = TILE - 1; x >= 0; x--) {
        const on = lb[y * TILE + x];
        nextX[x] = on ? x : nextX[x + 1];
        if (on && x <= EDGE) [l0, l1, lx] = [Math.min(l0, y), Math.max(l1, y), Math.max(lx, x)];
        if (on && x >= TILE - 1 - EDGE) [r0, r1, rx] = [Math.min(r0, y), Math.max(r1, y), Math.min(rx, x)];
      }
      for (let x = 0; x < TILE; x++) if (nextX[Math.max(0, x - ACROSS)] <= x + ACROSS) near[y * TILE + x] = 1;
    }
    for (let y = l0; y <= l1; y++) near.fill(1, y * TILE, y * TILE + lx + 1);
    for (let y = r0; y <= r1; y++) near.fill(1, y * TILE + rx, (y + 1) * TILE);
    const nextY = new Int32Array(H + 1);
    let wiped = 0;
    for (let x = 0; x < TILE; x++) {
      nextY[H] = 1e9;
      for (let y = H - 1; y >= 0; y--) nextY[y] = near[y * TILE + x] ? y : nextY[y + 1];
      for (let y = 0; y < TILE; y++) {
        if (nextY[Math.max(0, y - DOWN)] > y + UP) continue;
        const k = (y * TILE + x) * 4;
        // letters (either blue) and the dark halo; white and cream names stay
        if (p[k + 3] && p[k] < 130 && p[k + 2] >= p[k]) {
          p[k] = p[k + 1] = p[k + 2] = p[k + 3] = 0;
          wiped++;
        }
      }
    }
    if (!wiped) return null;
    const out = document.createElement('canvas'); // (not the shared one: other tiles use it meanwhile)
    out.width = out.height = TILE;
    out.getContext('2d').putImageData(image, 0, 0);
    const blob = await new Promise((resolve) => out.toBlob(resolve));
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null; // (the picture couldn't be read: shown as it is)
  }
}
