// Draws the map into the SVG: sea, place names, crowd heat map, lines under
// construction, lines, stations, trains (layer only) and labels.
// Sizes that should stay constant on screen are scaled by units-per-pixel in
// setScale(); call it whenever the view changes.

import { CROWD_TINT_FROM, LABEL_ZOOM, PLAIN_ZOOM, lineWidthAt } from '../sim/config.js';
import { busRoad } from '../sim/busFleet.js';
import { busNet } from '../sim/busnet.js';
import { legStreetPath, onOwn } from '../sim/points.js';
import { t as tr } from '../ui/i18n.js';
import { lineLabel, textOn } from '../ui/labels.js';
import { smoothSegs } from '../model/path.js';
import { createCellField } from './cellField.js';
import { BLANK } from './viewport.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const LABEL_FONT = 11; // px, waiting-passenger counts
const BUSY_LEVEL = 0.5; // crowd level from which a station's waiting count shows (1 = full)
// Station names in two sizes: transfer stations (where people change lines) larger and
// bolder than the rest, so the main nodes read first (css: .station-name.major).
const NAME_FONT = 11; // px, station names
const MAJOR_NAME_FONT = 12.5; // px, transfer stations
const nameFont = (s) => (s.isTransfer ? MAJOR_NAME_FONT : NAME_FONT);
const PLACE_FONT = 12; // px, district names
const WATER_FONT = 13; // px, sea / strait names
const UNITS_PER_DEGREE = 10000;

// Screen radius in pixels, at a line width of 5 px; lineWidth() grows them with the lines.
const RADIUS = { station: 3.5, transfer: 6.5, hitMin: 11 };
// Line width on screen by zoom: thin over the whole city, bolder close up (css: --lw); from
// ZOOM.splitTracks wider still, as two tracks (one each way) with a gap down the middle.
const lineWidth = (zoom) => (zoom >= ZOOM.splitTracks ? 12 : lineWidthAt(zoom));
// Close up, these kinds of line are drawn as their two tracks (css .line-mid: the gap between
// them, MID of the line's width) and vehicles keep to the right-hand one of their way.
const SPLIT_TYPES = new Set(['metro', 'marmaray', 'tram', 'bus']);
const MID = 0.18;
// Interchanges: lw * 0.55 + 2.5 (css .walk-link uses the same, so a pill joining two of
// them is as wide as the circles); 5.25 px at a 5 px line.
// On the plain map (PLAIN_ZOOM) other stations, and piers with nothing but boats, are small
// dots that fit on their line.
const radiusFor = (s, lw, plain, terminal) => {
  if (terminal && plain) return lw * 0.55 + 1;
  if (plain && (!s.isTransfer || s.pier)) return Math.max(1.6, lw * 0.36);
  return s.isTransfer ? Math.min(7.5, lw * 0.55 + (plain ? 1.8 : 2.5)) : RADIUS.station + (lw - 5) * 0.5;
};

// Zoom levels (1 = whole network fits) at which things appear.
const ZOOM = {
  regularStations: 1.8, // below this only interchanges, termini, hubs and the selection
  transferNames: 2.4, // names of transfer stations (the busiest first, without overlapping)
  allNames: 6, // names of every station
  crowdedCounts: 2, // waiting counts of overcrowded stations show from here, of busy ones from LABEL_ZOOM
  allCounts: 14, // and of every station from here
  districtsUntil: 9, // district names fade out when this close
  reliefUntil: 7, // relief and land cover fade further from here (css .zoom-close)
  splitTracks: 10, // lines drawn as two tracks, one each way (css .tracks-split)
};
// Zoomed out further than ZOOM.transferNames no station was named, and the overview had no
// names but the districts'. These are, as far as they fit, the first first: the busiest
// interchanges (İstanbulkart entries, April 2024: Yenikapı 229k a weekday, Üsküdar 171k,
// Mecidiyeköy 114k + 82k) and places the city is known by, then the ends of the map.
// Their dots are drawn at any zoom (css .hub).
const HUBS = ['yenikapi', 'uskudar', 'sisli-mecidiyekoy', 'kadikoy', 'taksim', 'levent', 'sogutlucesme', 'bakirkoy', 'kartal', 'halkali', 'istanbul-havalimani', 'sabiha-gokcen'];
const HUB_RANK = new Map(HUBS.map((id, i) => [id, i]));

// Relief shading of the land (tools/build_hillshade.py): grey, 128 = flat, over this box.
// The same box is as far as the map can be panned (viewport.js panLimit) and as far as the
// terrain and satellite tiles are loaded (basemap.js): Istanbul and a little around it.
export const HILLSHADE = { href: 'data/hillshade.jpg', phone: 'data/hillshade-phone.jpg', south: 40.55, west: 28.3, north: 41.45, east: 29.9 };
// Forests, fields and the built-up city (tools/build_landcover.py), over the same box.
const LANDCOVER = { href: 'data/landcover.webp', phone: 'data/landcover-phone.webp' };
// A phone gets both at half the size (2000 pixels across): 2.2 MB less to download, and 24 MB of
// memory for the two once decoded instead of 95, which had iPhones close the page at times.
export const ON_PHONE = Math.min(window.screen?.width || Infinity, window.screen?.height || Infinity) <= 500;
const SHARED_EDGE = 1.5; // px between lines drawn side by side on shared track (line width + this)
const LINE_HIT = 14; // px, click target width for lines

function el(name, attrs = {}) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// Text with a halo (an outline in the map's colour, so it reads over lines and the map):
// a <g> holding the halo as one <text> and the letters as a second one on top. A single
// <text> with `paint-order: stroke` drew the outline over the letters in Safari's 3D view
// (thick dark names with a thin light core). The object stands in for one text element:
// setAttribute goes to both (font-size to the group, inherited), textContent too.
// A text's width in px at a font size, in the map's typeface (css body), bold. San Francisco
// spaces its letters wider the smaller the font, and goes by the size the map gives it, in the
// map's units (upp of them a pixel): close up names are up to a fifth wider than zoomed out.
const widths = new Map(); // "size|text" -> width / size
let measure = null;
function textWidth(text, size, upp = 1) {
  const at = Math.round(Math.min(100, Math.max(4, size * upp)));
  const key = `${at}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    measure ??= document.createElement('canvas').getContext('2d');
    measure.font = `700 ${at}px -apple-system, system-ui, "Segoe UI", Roboto, sans-serif`;
    if (widths.size > 20000) widths.clear();
    widths.set(key, (w = measure.measureText(text).width / at));
  }
  return w * size;
}

function haloText(attrs = {}) {
  const { class: cls = '', ...rest } = attrs;
  const g = el('g', { class: cls });
  const halo = el('text', { ...rest, class: 'halo' });
  const ink = el('text', { ...rest, class: 'ink' });
  g.append(halo, ink);
  return {
    node: g,
    style: g.style,
    classList: g.classList,
    setAttribute(k, v) {
      if (k === 'font-size') g.setAttribute(k, v);
      else {
        halo.setAttribute(k, v);
        ink.setAttribute(k, v);
      }
    },
    get textContent() {
      return ink.textContent;
    },
    set textContent(v) {
      halo.textContent = v;
      ink.textContent = v;
    },
  };
}

// Equirectangular projection around the network's mean latitude.
// Good enough at city scale; y grows downward like the screen.
// Sets s.x / s.y on every station; returns the bounds and the projection
// (so other layers, like the sea, line up with the stations).
export function projectStations(stations) {
  const all = [...stations.values()];
  const lat0 = all.reduce((sum, s) => sum + s.lat, 0) / all.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const project = (lng, lat) => [lng * k * UNITS_PER_DEGREE, -lat * UNITS_PER_DEGREE];
  const unproject = (x, y) => [x / (k * UNITS_PER_DEGREE), -y / UNITS_PER_DEGREE];
  // One world unit is 1/10000 of a degree of latitude (~11.1 m), in both directions.
  const metresPerUnit = 111320 / UNITS_PER_DEGREE;
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, project, unproject, metresPerUnit };

  for (const s of all) {
    [s.x, s.y] = project(s.lng, s.lat);
    bounds.minX = Math.min(bounds.minX, s.x);
    bounds.maxX = Math.max(bounds.maxX, s.x);
    bounds.minY = Math.min(bounds.minY, s.y);
    bounds.maxY = Math.max(bounds.maxY, s.y);
  }
  return bounds;
}

// Station fill for a crowd level: none below CROWD_TINT_FROM, then yellow → orange → red at 1, in
// steps that can hardly be told apart (each change has the map painted again).
export function crowdColor(level) {
  if (level < CROWD_TINT_FROM) return null;
  const t = Math.round(12 * Math.min(1, (level - CROWD_TINT_FROM) / (1 - CROWD_TINT_FROM))) / 12;
  const hue = Math.round(50 * (1 - t)); // 50 = yellow, 0 = red
  const light = Math.round(62 - 12 * t);
  return `hsl(${hue} 92% ${light}%)`;
}

// Travel-time map ("how far can I get"): colour by minutes from the start station.
export const REACH_BANDS = [
  { max: 10, color: '#1a9850' },
  { max: 20, color: '#66bd63' },
  { max: 30, color: '#a6d96a' },
  { max: 45, color: '#fee08b' },
  { max: 60, color: '#fdae61' },
  { max: 90, color: '#f46d43' },
  { max: 120, color: '#d73027' },
];
export const reachBand = (seconds) => REACH_BANDS.findIndex((b) => seconds <= b.max * 60);

// What-if comparison: minutes saved against today's network (Infinity: out of reach today).
export const SAVED_BANDS = [
  { min: 20, color: '#3f007d', label: '20+ min faster' },
  { min: 10, color: '#6a51a3', label: '10–20 min faster' },
  { min: 5, color: '#9e9ac8', label: '5–10 min faster' },
  { min: 2, color: '#cbc9e2', label: '2–5 min faster' },
  { min: -Infinity, color: '#a3a3a3', label: 'About the same' },
];
export const savedBand = (seconds) => SAVED_BANDS.findIndex((b) => seconds >= b.min * 60);

const segKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// Offset a polyline sideways by `d` world units (positive = left of its direction).
function offsetPolyline(pts, d) {
  if (!d) return pts;
  return pts.map((p, j) => {
    const a = pts[Math.max(0, j - 1)];
    const b = pts[Math.min(pts.length - 1, j + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return [p[0] + (dy / len) * d, p[1] - (dx / len) * d];
  });
}

const fmt = (pts) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

/**
 * options:
 *   onHover(station, dotEl) / onHover(null), onClick(station), onLineClick(code, event)
 *   onLoadHover(segment | null), onLoadClick(segment): pointing at / clicking a load band (showLoad)
 *   coastline: { rings }, project: from projectStations
 *   construction: [{ code, name, color, segments: [[[lng, lat]]], stations: [{ name, lat, lng }] }]
 *   places: { districts: [{ name, lat, lng }], water: [{ name, lat, lng, angle }] }
 */
// population: { districtName: { homes (thousands) } } (demand.json), for the night city lights.
export function renderMap(svg, network, { onHover, onClick, onLineClick, onLoadHover, onLoadClick, coastline, project, construction = [], places = null, landmarks = [], population = null, linkRoad = null } = {}) {
  const { lines, stations } = network;
  const colorOf = new Map(lines.map((l) => [l.code, l.color]));

  svg.replaceChildren();

  // Gradients for the crowd heat map.
  const defs = el('defs');
  for (const [id, color] of [['heat-low', '#f5c518'], ['heat-mid', '#f08a24'], ['heat-high', '#e5383b']]) {
    const g = el('radialGradient', { id });
    g.append(el('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': '0.6' }));
    g.append(el('stop', { offset: '60%', 'stop-color': color, 'stop-opacity': '0.22' }));
    g.append(el('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': '0' }));
    defs.append(g);
  }

  // ---- Sea (land is the SVG background), over the land cover and the relief shading
  const waterLayer = el('g', { class: 'water' });
  // Web map tiles for the terrain and satellite styles (basemap.js): under the land cover,
  // and over the land cover and the sea (below). Empty with the standard style.
  const tilesUnder = el('g', { class: 'tiles tiles-under' });
  const tilesOver = el('g', { class: 'tiles tiles-over' });
  waterLayer.append(tilesUnder);
  // The whole map and a degree round it (the night's shade and the sun's light, below).
  const wide = { x: 0, y: 0, width: 0, height: 0 };
  if (project) {
    const [vx, vy] = project(HILLSHADE.west - 1, HILLSHADE.north + 1);
    const [wx, wy] = project(HILLSHADE.east + 1, HILLSHADE.south - 1);
    Object.assign(wide, { x: vx, y: vy, width: wx - vx, height: wy - vy });
  }
  if (project) {
    const [x0, y0] = project(HILLSHADE.west, HILLSHADE.north);
    const [x1, y1] = project(HILLSHADE.east, HILLSHADE.south);
    for (const [cls, href] of [['landcover', ON_PHONE ? LANDCOVER.phone : LANDCOVER.href], ['hillshade', ON_PHONE ? HILLSHADE.phone : HILLSHADE.href]]) {
      const image = el('image', { class: cls, x: x0, y: y0, width: x1 - x0, height: y1 - y0, preserveAspectRatio: 'none' });
      waterLayer.append(image);
      // Each is 4000 × 2981 pixels (on a computer): decoded away from the page first (decode()), then shown.
      // Given to the map at once, it was decoded while the page drew its first picture,
      // which then came ~0.2 s later (Safari) and the map stood still meanwhile. Fetched
      // once, as a blob both use (the picture and the map each asked for the file).
      fetch(href)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
        .then((blob) => URL.createObjectURL(blob))
        .catch(() => href)
        .then((url) => {
          const pic = new Image();
          pic.src = url;
          return (pic.decode?.() ?? Promise.resolve()).catch(() => {}).then(() => image.setAttribute('href', url));
        });
    }
  }
  // The streets the app draws (basemap.js, streets.js): over the land cover and the relief,
  // under the city lights and the sea.
  const tilesMid = el('g', { class: 'tiles tiles-mid' });
  waterLayer.append(tilesMid);
  // City lights at night, under the sea so they only show on land (see cityLights below).
  const lightsImage = project ? el('image', { class: 'city-lights', preserveAspectRatio: 'none' }) : null;
  if (lightsImage) waterLayer.append(lightsImage);
  // Sun or moon on the water: the sea again, filled with a gradient from the side the light
  // comes from (setLight).
  const glint = el('linearGradient', { id: 'sea-glint' });
  // Bright on the light's side, still a soft sheen across the middle (where the city is).
  const glintStops = [el('stop', { offset: '0' }), el('stop', { offset: '0.6' }), el('stop', { offset: '1' })];
  glint.append(...glintStops);
  defs.append(glint);
  let glintPath = null;
  // Weather at sea (setSeaWeather): a pale veil on the water in fog; whitecaps where a gale
  // blows, faded out at the edge of its area (a soft ellipse round the piers it reaches).
  let seaFog = null;
  let seaFoam = null;
  const foam = el('pattern', { id: 'foam', patternUnits: 'userSpaceOnUse', width: 1, height: 1 });
  // Whitecaps: small crests scattered over a FOAM_PX tile (a fixed pseudo-random spread, so
  // the tiles don't read as a grid), each a short arc tipped by the wind.
  const foamMarks = el('path', {
    class: 'foam-marks',
    d: (() => {
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      let d = '';
      for (let i = 0; i < 16; i++) {
        const x = rnd() * 84;
        const y = rnd() * 84;
        const w = 3 + rnd() * 5;
        d += `M${x.toFixed(1)} ${y.toFixed(1)}q${(w / 2).toFixed(1)} ${(-w * 0.45).toFixed(1)} ${w.toFixed(1)} ${(w * 0.1).toFixed(1)}`;
      }
      return d;
    })(),
  });
  const foamBox = el('g');
  foamBox.append(foamMarks);
  foam.append(foamBox);
  const galeGrad = el('radialGradient', { id: 'gale-fade' });
  galeGrad.append(el('stop', { offset: '0.55', 'stop-color': '#fff' }), el('stop', { offset: '1', 'stop-color': '#000' }));
  const galeMask = el('mask', { id: 'gale-area', maskUnits: 'userSpaceOnUse' }); // (its box: setSeaWeather)
  const galeArea = el('ellipse', { fill: 'url(#gale-fade)' });
  galeMask.append(galeArea);
  defs.append(foam, galeGrad, galeMask);
  const FOAM_PX = 90; // pattern tile on screen
  const placeFoam = () => {
    const s = FOAM_PX * upp;
    foam.setAttribute('width', s);
    foam.setAttribute('height', s);
    foamBox.setAttribute('transform', `scale(${upp})`);
  };
  if (coastline && project) {
    const d = coastline.rings
      .map((ring) => 'M' + ring.map(([lng, lat]) => project(lng, lat).map((v) => v.toFixed(1)).join(',')).join('L') + 'Z')
      .join('');
    waterLayer.append(el('path', { class: 'sea', d, 'fill-rule': 'evenodd' }));
    // Shallow water along the shore: the coast drawn again as two wide strokes in a paler
    // water (css .shore-*, widths in metres), clipped to the sea so only their half on the
    // water shows.
    const seaClip = el('clipPath', { id: 'sea-clip' });
    seaClip.append(el('path', { d, 'clip-rule': 'evenodd' }));
    defs.append(seaClip);
    const shore = el('g', { class: 'sea-shore', 'clip-path': 'url(#sea-clip)' });
    shore.append(el('path', { class: 'shore-wide', d }), el('path', { class: 'shore-near', d }));
    waterLayer.append(shore);
    glintPath = el('path', { class: 'sea-glint', d, 'fill-rule': 'evenodd', fill: 'url(#sea-glint)' });
    waterLayer.append(glintPath);

    // Broken streaks below bridge lamps and around piers. Batch by colour and
    // distance from the lamp so the whole layer needs only six static paths.
    const reflections = el('g', { class: 'reflections', 'clip-path': 'url(#sea-clip)' });
    const metre = Math.abs(project(29, 41)[1] - project(29, 41.01)[1]) / 1113;
    const streaks = Array(6).fill('');
    function reflect(x, y, cool, phase) {
      for (let i = 0; i < 18; i++) {
        const wave = Math.sin(phase * 31 + i * 17);
        const width = (12 + i * 1.9 + 8 * wave) * metre;
        const left = x + wave * i * metre - width / 2;
        const top = y + (i * 15 + wave * 4) * metre;
        streaks[(cool ? 3 : 0) + Math.floor(i / 6)] += `M${left.toFixed(3)} ${top.toFixed(3)}h${width.toFixed(3)}`;
      }
    }
    for (const lm of landmarks) {
      if (lm.kind !== 'bridge') continue;
      const [x, y] = project(lm.from[1], lm.from[0]);
      const [u, v] = project(lm.to[1], lm.to[0]);
      for (let i = 1; i < 16; i++) reflect(x + (u - x) * i / 16, y + (v - y) * i / 16, i % 5 !== 0, i);
    }
    const piers = new Set(lines.filter((l) => l.type === 'ferry').flatMap((l) => l.stationIds));
    for (const id of piers) {
      const { lng, lat } = stations.get(id);
      const [x, y] = project(lng, lat);
      for (let i = -2; i <= 2; i++) reflect(x + i * 48 * metre, y - 100 * metre, false, i);
    }
    streaks.forEach((d, i) => reflections.append(el('path', {
      d, stroke: i < 3 ? '#ffd28a' : '#9deaff', opacity: [0.86, 0.48, 0.22][i % 3],
      'stroke-width': 8 * metre, 'stroke-linecap': 'round', fill: 'none',
    })));
    waterLayer.append(reflections);
    seaFog = el('path', { class: 'sea-fog', d, 'fill-rule': 'evenodd' });
    seaFoam = el('g', { class: 'sea-foam', mask: 'url(#gale-area)' });
    // (the water darkened a little under a gale, then the crests)
    seaFoam.append(el('path', { class: 'sea-churn', d, 'fill-rule': 'evenodd' }), el('path', { d, 'fill-rule': 'evenodd', fill: 'url(#foam)', class: 'sea-crests' }));
    waterLayer.append(seaFog, seaFoam);
  }
  // Tiles over the land cover and the sea: relief shading (terrain), place names (satellite,
  // where the sea is drawn over the imagery to hide its sun glare and patchwork).
  waterLayer.append(tilesOver);

  // ---- City lights: warm specks scattered where people live, drawn once into an image over
  // the hillshade's box. Each district scatters lights around its centre in proportion to
  // its residents (demand.json), and every station a small cluster (streets are lit around
  // them). A fixed random seed keeps the pattern the same on every visit. Shown at night
  // (setLight), screened onto the land.
  function cityLights() {
    if (!lightsImage || !places?.districts) return;
    const W = 1600;
    const H = Math.round((W * (HILLSHADE.north - HILLSHADE.south)) / ((HILLSHADE.east - HILLSHADE.west) * Math.cos((41 * Math.PI) / 180)));
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    const pxX = (lng) => ((lng - HILLSHADE.west) / (HILLSHADE.east - HILLSHADE.west)) * W;
    const pxY = (lat) => ((HILLSHADE.north - lat) / (HILLSHADE.north - HILLSHADE.south)) * H;
    const pxPerKm = W / ((HILLSHADE.east - HILLSHADE.west) * 111.32 * Math.cos((41 * Math.PI) / 180));
    let seed = 20240601;
    const rand = () => {
      // mulberry32
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
    // One soft speck, drawn once and stamped everywhere.
    const speck = document.createElement('canvas');
    speck.width = speck.height = 16;
    const sc = speck.getContext('2d');
    const g = sc.createRadialGradient(8, 8, 0, 8, 8, 8);
    g.addColorStop(0, 'rgba(255, 214, 140, 1)');
    g.addColorStop(0.3, 'rgba(255, 190, 110, 0.55)');
    g.addColorStop(1, 'rgba(255, 170, 90, 0)');
    sc.fillStyle = g;
    sc.fillRect(0, 0, 16, 16);
    ctx.globalCompositeOperation = 'lighter';
    const stamp = (x, y, size, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.drawImage(speck, x - size / 2, y - size / 2, size, size);
    };
    // Keep individual lamps sharp at street scale. Use a single path under
    // the sea, with the same district distribution as the diffuse glow.
    const lamps = [];
    for (const d of places.districts) {
      const homes = population?.[d.name]?.homes ?? 100;
      const n = Math.round(homes / 2);
      const sigma = (1.6 + Math.sqrt(homes) / 12) * pxPerKm;
      const cx = pxX(d.lng);
      const cy = pxY(d.lat);
      stamp(cx, cy, sigma * 4, 0.14);
      for (let i = 0; i < n; i++) {
        const x = cx + gauss() * sigma;
        const y = cy + gauss() * sigma;
        stamp(x, y, 4 + rand() * 6, 0.22);
        stamp(x, y, 2.2, 0.85);
        const [u, v] = project(HILLSHADE.west + x / W * (HILLSHADE.east - HILLSHADE.west),
          HILLSHADE.north - y / H * (HILLSHADE.north - HILLSHADE.south));
        lamps.push(`M${u.toFixed(2)} ${v.toFixed(2)}h0.01`);
      }
    }
    for (const st of stations.values()) {
      const cx = pxX(st.lng);
      const cy = pxY(st.lat);
      for (let i = 0; i < 6; i++) stamp(cx + gauss() * 0.5 * pxPerKm, cy + gauss() * 0.5 * pxPerKm, 3 + rand() * 3, 0.3 + rand() * 0.3);
    }
    lightsImage.after(el('path', { class: 'city-lamps', d: lamps.join(''), fill: 'none',
      stroke: '#ffdd97', 'stroke-linecap': 'round', 'stroke-width': 1.65, 'vector-effect': 'non-scaling-stroke' }));
    const [x0, y0] = project(HILLSHADE.west, HILLSHADE.north);
    const [x1, y1] = project(HILLSHADE.east, HILLSHADE.south);
    canvas.toBlob((blob) => {
      if (!blob) return;
      lightsImage.setAttribute('href', URL.createObjectURL(blob));
      for (const [k, v] of Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })) lightsImage.setAttribute(k, v);
    });
  }
  // Not needed until dark: made after the first paint.
  setTimeout(cityLights, 300);

  // ---- Place names (districts, water)
  const diagramSea = el('path', { class: 'diagram-sea', 'fill-rule': 'evenodd' }); // the schematic map's (setDiagramSea)
  const diagramNames = el('g', { class: 'diagram-names' });
  const placeLayer = el('g', { class: 'places' });
  const placeTexts = [];
  const districtNames = []; // placed by layoutNames, clear of the lines where it can
  if (places && project) {
    for (const p of places.districts ?? []) {
      const [x, y] = project(p.lng, p.lat);
      // (a halo in the land's colour, so the letters read over the relief shading)
      const t = haloText({ class: 'district', x, y, 'text-anchor': 'middle' });
      const name = p.name.toLocaleUpperCase('tr');
      t.textContent = name;
      placeLayer.append(t.node);
      const label = { t, x, y, size: PLACE_FONT, spacing: 2.4, name };
      placeTexts.push(label);
      districtNames.push(label);
    }
    for (const p of places.water ?? []) {
      const [x, y] = project(p.lng, p.lat);
      const t = el('text', { class: 'water-label', x, y, 'text-anchor': 'middle' });
      t.textContent = p.name;
      placeLayer.append(t);
      placeTexts.push({ t, x, y, size: WATER_FONT, spacing: 2.2, angle: p.angle ?? 0 });
    }
  }

  // ---- Landmarks: towers, mosques, palaces (small symbols at a constant size on screen)
  // and bridges (lines across the water). From LANDMARK_ZOOM; names when closer.
  const LANDMARK_ZOOM = 2.5;
  const LANDMARK_NAMES = 7;
  const SYMBOLS = {
    tower: 'M-3 0V-13H3V0Z M-4.5-13L0-21L4.5-13Z',
    mosque: 'M-7 0V-6A7 7 0 0 1 7-6V0Z M-11 0V-15L-10-19L-9-15V0Z M9 0V-15L10-19L11-15V0Z',
    palace: 'M-11 0V-8H11V0Z M-12-8L0-13L12-8Z M-7 0V-5H-5V0Z M-1 0V-5H1V0Z M5 0V-5H7V0Z',
  };
  const landmarkLayer = el('g', { class: 'landmarks' });
  const landmarkMarks = [];
  if (project) {
    for (const lm of landmarks) {
      if (lm.kind === 'bridge') {
        const [x1, y1] = project(lm.from[1], lm.from[0]);
        const [x2, y2] = project(lm.to[1], lm.to[0]);
        const line = el('line', { class: 'lm-bridge', x1, y1, x2, y2 });
        const title = el('title');
        title.textContent = lm.name;
        line.append(title);
        landmarkLayer.append(line);
        continue;
      }
      const [x, y] = project(lm.lng, lm.lat);
      const g = el('g', { class: 'lm' });
      const shape = el('path', { class: 'lm-shape', d: SYMBOLS[lm.kind] ?? SYMBOLS.tower });
      const title = el('title');
      title.textContent = lm.name;
      shape.append(title);
      const label = haloText({ class: 'lm-name', x: 0, y: 11, 'text-anchor': 'middle' });
      label.textContent = lm.name;
      g.append(shape, label.node);
      landmarkLayer.append(g);
      landmarkMarks.push({ g, label, name: lm.name, x, y });
    }
  }
  const placeLandmarks = () => {
    landmarkLayer.classList.toggle('far', zoom < LANDMARK_ZOOM);
    landmarkLayer.classList.toggle('named', zoom >= LANDMARK_NAMES);
    if (zoom < LANDMARK_ZOOM) return;
    for (const m of landmarkMarks) m.g.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${upp})`);
  };

  // ---- Travel-time map rings (minutes from the start station), under everything else
  const ringLayer = el('g', { class: 'time-rings' });
  let ringLabels = []; // { t, x, y }
  const placeRingLabels = () => {
    for (const r of ringLabels) {
      r.t.setAttribute('font-size', 11 * upp);
      r.t.setAttribute('y', r.y - 4 * upp);
    }
  };

  // ---- Crowd heat map (under the lines)
  const heatLayer = el('g', { class: 'heat' });
  const heatSpots = new Map(); // station id -> { c, px }
  let heatOn = false;

  // ---- Lines under construction: dashed, under the operating lines
  const constructionLayer = el('g', { class: 'construction' });
  // Busiest İETT bus routes (data/buses.json, View menu): thin lines under the rail lines.
  const busLayer = el('g', { class: 'bus-routes' }); // (drawn by busRoutes.js)
  const constructionStops = [];
  if (project) {
    construction.forEach((c) => {
      const g = el('g', { class: 'c-project', 'data-project': c.code });
      for (const seg of c.segments) {
        const [curve] = smoothSegs([seg.map(([lng, lat]) => project(lng, lat))]);
        g.append(el('polyline', { class: 'c-line', points: fmt(curve), stroke: c.color }));
      }
      for (const st of c.stations) {
        const [x, y] = project(st.lng, st.lat);
        const dot = el('circle', { class: 'c-station', cx: x, cy: y, stroke: c.color });
        const title = el('title');
        title.textContent = tr('{station} · {line} (under construction)', { station: st.name, line: c.name });
        dot.append(title);
        g.append(dot);
        constructionStops.push(dot);
      }
      constructionLayer.append(g);
    });
  }

  // At night (and a little on the dark map) each rail line glows: two wide, faint strokes in
  // its colour under all the lines (css .line-glow, faded in with --city-lights).
  const glowLayer = el('g', { class: 'line-glows' });
  const lineLayer = el('g', { class: 'lines' });
  const hitLayer = el('g', { class: 'line-hits' });
  // Planned journey, drawn over the lines (but under stations).
  const carLayer = el('g', { class: 'car-way' }); // the journey's way by car (sidePanel.js "Other ways")
  const routeLayer = el('g', { class: 'route' });
  const routeEndLayer = el('g', { class: 'route-ends' }); // points off the network a route starts or ends at
  const parkLayer = el('g', { class: 'route-parks' }); // car parks of park and ride (over the station beside one)
  const reachLayer = el('g', { class: 'reach' });
  const accessLayer = el('g', { class: 'access' }); // the access map (showAccess)
  const homesLayer = el('g', { class: 'access-homes' }); // where people live, by it (showHomes)
  const reachGroundLayer = el('g', { class: 'access-homes' }); // … or how long it takes to them (showReachGround)
  const stationLayer = el('g', { class: 'stations' });
  // Geographic map: dotted walks only within one station complex. The diagram
  // shows all walks, joining nearby stations with a bar unless one is a pier.
  const COMPLEX_M = 400;
  const walkLayer = el('g', { class: 'walk-links' });
  const walkEls = (network.walks ?? []).map((w) => {
    const [a, b] = w.between.map((id) => stations.get(id));
    const metres = Math.hypot((a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180), (a.lat - b.lat) * 111320);
    // (To a pier: dotted on the schematic map, css .to-pier.)
    const pier = [a, b].some((s) => !network.lines.some((l) => l.type !== 'ferry' && l.stationIds.includes(s.id)));
    const cls = (metres <= COMPLEX_M ? ' complex' : '') + (pier ? ' to-pier' : '');
    // Outer and inner strokes for the dots or the bar.
    const links = [el('line', { class: `walk-link${cls}` }), el('line', { class: `walk-link-inner${cls}` })];
    walkLayer.append(...links);
    return { a, b, links };
  });
  const placeWalks = () => {
    for (const { a, b, links } of walkEls) {
      for (const link of links) {
        link.setAttribute('x1', a.x);
        link.setAttribute('y1', a.y);
        link.setAttribute('x2', b.x);
        link.setAttribute('y2', b.y);
      }
    }
  };
  placeWalks();
  const nameLayer = el('g', { class: 'names' });
  // Trains sit on top so they stay visible while stopped at a station.
  // Waiting-passenger counts, above everything so they stay readable.
  const labelLayer = el('g', { class: 'crowd-labels' });
  // A line being drawn (js/ui/draw.js), over everything but the names.
  const draftLayer = el('g', { class: 'draft' });
  let draftStops = []; // circles, resized with the zoom
  // Closed stations and stretches (data/closures.js): the old track dashed, a red ✕ on it.
  const closureLayer = el('g', { class: 'closures' });
  const criticalLayer = el('g', { class: 'critical' }); // critical stretches (sim/critical.js)
  const flowLayer = el('g', { class: 'flows' }); // Bosphorus crossings between districts (showFlows)
  const loadLayer = el('g', { class: 'load-bands' }); // a line's load profile (showLoad), under the line
  const closureMarkLayer = el('g', { class: 'closures closure-marks' }); // over the vehicles (overlay)
  let closureMarks = []; // { g, x, y }: kept the same size on screen
  // The light of the hour (setLight): the night's shade and the warm sun over the ground only.
  // Laid over the whole map they tinted the lines too (the grey Marmaray was brown at 08:30).
  const lightLayer = el('g', { class: 'light' });
  const sunGradient = el('linearGradient', { id: 'sun-light', y1: '0.5', y2: '0.5' });
  const sunStops = [el('stop', { offset: '0' }), el('stop', { offset: '1' })];
  sunGradient.append(...sunStops);
  defs.append(sunGradient);
  for (const cls of ['night-shade', 'sun-light']) {
    const r = el('rect', { class: cls });
    for (const [k, v] of Object.entries(wide)) r.setAttribute(k, v);
    lightLayer.append(r);
  }
  // The ground as something to press in the 3D view, where the map itself isn't drawn (css .gl).
  const groundHit = el('rect', { class: 'ground-hit', ...wide });
  svg.append(defs, groundHit, waterLayer, diagramSea, diagramNames, placeLayer, landmarkLayer, lightLayer, homesLayer, reachGroundLayer, ringLayer, heatLayer, busLayer, constructionLayer, loadLayer, glowLayer, walkLayer, lineLayer, closureLayer, criticalLayer, flowLayer, hitLayer, accessLayer, reachLayer, carLayer, routeLayer, routeEndLayer, stationLayer, parkLayer, draftLayer);
  const placeClosureMarks = () => {
    const small = zoom < PLAIN_ZOOM ? 0.75 : 1;
    for (const m of closureMarks) m.g.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${upp * small})`);
    for (const m of [...(eventMark ? [eventMark] : []), ...(hereMark ? [hereMark] : [])]) m.g.setAttribute('transform', `translate(${m.x} ${m.y}) scale(${upp})`);
  };
  // Station names and counts go in a second SVG over the vehicles' canvas, so a passing
  // train never hides them. It copies the map's viewBox, preview transform and classes
  // (css rules on .map.<mode> apply to it too). Only what changed: written again, even the same
  // viewBox has Safari lay out every name, and while the map is moved this runs every frame.
  const overlay = document.createElementNS(SVG_NS, 'svg');
  overlay.setAttribute('aria-hidden', 'true');
  const mirror = () => {
    for (const a of ['viewBox', 'style', 'preserveAspectRatio', 'class']) {
      const own = svg.getAttribute(a);
      const v = a === 'class' ? `${own ?? ''} map-overlay` : own;
      if (v === overlay.getAttribute(a)) continue;
      if (v === null) overlay.removeAttribute(a);
      else overlay.setAttribute(a, v);
    }
  };
  mirror();
  new MutationObserver(mirror).observe(svg, { attributes: true, attributeFilter: ['viewBox', 'style', 'class', 'preserveAspectRatio'] });
  // An event day's venue (events.js): a star in a circle and its name, over the vehicles.
  const eventLayer = el('g', { class: 'event-venue' });
  let eventMark = null; // { g, x, y }
  // "You are here" (near me): a blue dot in a pale ring.
  const hereLayer = el('g', { class: 'here' });
  let hereMark = null;
  overlay.append(closureMarkLayer, eventLayer, hereLayer, nameLayer, labelLayer);
  (svg.parentElement ?? svg).append(overlay); // after the canvas: drawn over it
  const sizeDraft = () => {
    for (const { c, r } of draftStops) c.setAttribute('r', r * upp);
  };

  // ---- Shared track: lines using the same station-to-station segment are drawn side by side.
  let lw = 5; // line width on screen (px)
  let cssLw = null; // (as the css has it: --lw)
  let lineGap = lw + SHARED_EDGE;
  let split = false; // drawn as two tracks (ZOOM.splitTracks)
  const typeOf = new Map(lines.map((l) => [l.code, l.type]));
  const segmentsOf = (line) => {
    const ids = line.loop ? [...line.stationIds, line.stationIds[0]] : line.stationIds;
    return ids.slice(1).map((b, i) => [ids[i], b]);
  };
  const usersOf = new Map(); // segKey -> [line codes]
  for (const line of lines) {
    for (const [a, b] of segmentsOf(line)) {
      const k = segKey(a, b);
      if (!usersOf.has(k)) usersOf.set(k, []);
      if (!usersOf.get(k).includes(line.code)) usersOf.get(k).push(line.code);
    }
  }
  // Side offset (in multiples of lineGap) of a line on a segment from a to b: each line keeps
  // its side all along, as the first line there runs (by the stations' ids the two changed
  // sides from one segment to the next).
  const firstWay = new Map(); // segKey -> the station its first line comes from
  for (const line of lines) for (const [a, b] of segmentsOf(line)) if (!firstWay.has(segKey(a, b))) firstWay.set(segKey(a, b), a);
  const offsetIndex = (code, a, b) => {
    const users = usersOf.get(segKey(a, b));
    if (!users || users.length < 2) return 0;
    return (users.indexOf(code) - (users.length - 1) / 2) * (firstWay.get(segKey(a, b)) === a ? 1 : -1);
  };

  // Drawing data per line: segments in world coordinates and their offsets. Recomputed by
  // layoutGeometry() when the geometry changes (geographic ↔ schematic, see setGeometry).
  const segsOf = (line) =>
    segmentsOf(line).map(([a, b], i) => {
      const pts = line.track?.[i] ?? [
        [stations.get(a).x, stations.get(a).y],
        [stations.get(b).x, stations.get(b).y],
      ];
      return { pts, o: offsetIndex(line.code, a, b) };
    });
  const drawn = lines.map((line) => {
    const segs = segsOf(line);
    return { line, segs, shifted: segs.some((s) => s.o) };
  });

  // Track between two adjacent stations of a line, in travel order: "a>b" -> points.
  const pairPts = new Map(); // line code -> Map
  function layoutPairs() {
    for (const d of drawn) {
      const m = new Map();
      segmentsOf(d.line).forEach(([a, b], i) => {
        m.set(`${a}>${b}`, d.segs[i].pts);
        if (!d.line.loop) m.set(`${b}>${a}`, [...d.segs[i].pts].reverse());
      });
      pairPts.set(d.line.code, m);
    }
  }
  layoutPairs();

  // ---- Load bands (showLoad): beside a line, a band each way between two stations, as wide
  // as the passengers it carries (the busiest LOAD_WIDTH line widths), on the right-hand side
  // of its direction of travel.
  const LOAD_WIDTH = 2.4;
  let load = null; // { code, d (drawn), els: [[band each way] per segment], widths, focus }
  function placeLoad() {
    if (!load) return;
    // Outside the focused line and its edge (1.2 × the line width + 2.5 px each side), with a gap.
    const inner = 0.6 * lw + 3.5;
    load.d.segs.forEach((s, i) => {
      load.els[i].forEach((e, dir) => {
        const w = (load.widths[i * 2 + dir] ?? 0) * LOAD_WIDTH * lw;
        if (w < 0.5) {
          e.setAttribute('visibility', 'hidden');
          return;
        }
        e.removeAttribute('visibility');
        // The track runs the way of direction 0: its right-hand side is a negative offset.
        const side = dir === 0 ? -1 : 1;
        e.setAttribute('points', fmt(offsetPolyline(s.pts, (s.o * lineGap + side * (inner + w / 2)) * upp)));
        e.style.strokeWidth = `${w.toFixed(1)}px`;
      });
    });
  }
  loadLayer.addEventListener('pointerover', (e) => {
    const band = e.target.closest?.('[data-seg]');
    if (band) onLoadHover?.(Number(band.dataset.seg));
  });
  loadLayer.addEventListener('pointerleave', () => onLoadHover?.(null));
  loadLayer.addEventListener('click', (e) => {
    const band = e.target.closest?.('[data-seg]');
    if (!band) return;
    e.stopPropagation();
    onLoadClick?.(Number(band.dataset.seg));
  });

  // ---- Flows (showFlows): an arrow from one place to another, as wide as what goes along it,
  // bowed to its right so the two ways between the same places don't overlap; the head and the
  // gaps at both ends keep their size on screen (placeFlows on zoom).
  const FLOW_MAX = 16; // px, the widest
  const FLOW_GAP = 10; // px clear of the places at both ends
  let flows = null; // [{ a, b, w (px), els: [casing, body, head] }]
  function placeFlows() {
    for (const f of flows ?? []) {
      const [ax, ay] = f.a;
      const [bx, by] = f.b;
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy) || 1;
      // Control point a fifth of the way out to the right of travel (y down: right is (-dy, dx)).
      const cx = (ax + bx) / 2 - (dy / len) * len * 0.2;
      const cy = (ay + by) / 2 + (dx / len) * len * 0.2;
      const at = (t) => [(1 - t) ** 2 * ax + 2 * (1 - t) * t * cx + t * t * bx, (1 - t) ** 2 * ay + 2 * (1 - t) * t * cy + t * t * by];
      const gap = Math.min(0.3, (FLOW_GAP * upp) / len);
      const head = (f.w * 0.9 + 7) * upp;
      const [ex, ey] = at(1 - gap);
      const [px, py] = at(1 - gap - 0.02);
      const tl = Math.hypot(ex - px, ey - py) || 1;
      const ux = (ex - px) / tl;
      const uy = (ey - py) / tl;
      const bxh = ex - ux * head; // base of the head
      const byh = ey - uy * head;
      const [sx, sy] = at(gap);
      const d = `M${sx.toFixed(1)},${sy.toFixed(1)}Q${cx.toFixed(1)},${cy.toFixed(1)} ${bxh.toFixed(1)},${byh.toFixed(1)}`;
      const hw = (f.w / 2 + 4) * upp;
      const tri = `M${ex.toFixed(1)},${ey.toFixed(1)}L${(bxh - uy * hw).toFixed(1)},${(byh + ux * hw).toFixed(1)}L${(bxh + uy * hw).toFixed(1)},${(byh - ux * hw).toFixed(1)}Z`;
      f.els[0].setAttribute('d', d);
      f.els[1].setAttribute('d', d);
      f.els[2].setAttribute('d', tri);
    }
  }

  const pointsFor = (d, upp) =>
    fmt(d.segs.flatMap((s, i) => {
      const pts = offsetPolyline(s.pts, s.o * lineGap * upp);
      return i === 0 ? pts : pts.slice(1);
    }));

  const lineEls = [];
  for (const d of drawn) {
    const { line } = d;
    const points = pointsFor(d, 1);
    const els = [];
    if (line.type !== 'bus' && line.type !== 'ferry') {
      for (const k of ['outer', 'inner']) {
        const glow = el('polyline', { class: `line-glow glow-${k}`, points, stroke: line.color, 'data-line': line.code });
        glowLayer.append(glow);
        els.push(glow);
      }
    }
    // Bus rapid transit gets a dark casing so it reads differently from rail;
    // other land routes get a contrasting edge so they cross over the
    // lines drawn earlier with a small gap.
    if (line.type !== 'bus' && line.type !== 'ferry') {
      const edge = el('polyline', { class: `line line-edge edge-${line.type}`, points, 'data-line': line.code });
      lineLayer.append(edge);
      els.push(edge);
    } else {
      const casing = el('polyline', { class: `line casing casing-${line.type}`, points, 'data-line': line.code });
      lineLayer.append(casing);
      els.push(casing);
    }
    const pl = el('polyline', { class: `line type-${line.type}`, points, stroke: line.color, 'data-line': line.code });
    // Dark colours (the ones with white badge text) need more contrast on dark land.
    if (line.type === 'ferry' || textOn(line.color) === '#fff') {
      pl.classList.add('deep-color');
      pl.style.setProperty('--line-color', line.color);
    }
    lineLayer.append(pl);
    els.push(pl);
    // Close up: the gap between its two tracks (shown by css from ZOOM.splitTracks).
    if (SPLIT_TYPES.has(line.type)) {
      const mid = el('polyline', { class: `line line-mid mid-${line.type}`, points, 'data-line': line.code });
      lineLayer.append(mid);
      els.push(mid);
    }
    // Wide invisible stroke so a line is easy to click.
    const hit = el('polyline', { class: 'line-hit', points, 'data-line': line.code });
    hit.addEventListener('click', (e) => {
      e.stopPropagation();
      onLineClick?.(line.code, e);
    });
    hitLayer.append(hit);
    els.push(hit);
    lineEls.push({ d, els });
  }

  // ---- Stations
  // A station on track that lines share side by side (M1A and M1B, Yenikapı – Otogar) is
  // drawn as a pill across them, as interchanges are on a printed map, rather than a circle
  // narrower than the lines: { n (lines side by side), ends: [[drawn, segment, 0 | 1 (the
  // station is its start | end)]] of the first line using each shared segment, axis }.
  const sideBySide = new Map();
  for (const d of drawn) {
    if (d.line.type === 'ferry') continue; // (piers: the lanes fan out, not side by side)
    segmentsOf(d.line).forEach(([a, b], i) => {
      const users = usersOf.get(segKey(a, b));
      if (users.length < 2 || users[0] !== d.line.code) return;
      for (const [id, end] of [[a, 0], [b, 1]]) {
        if (!sideBySide.has(id)) sideBySide.set(id, { n: 0, ends: [], axis: [1, 0] });
        const p = sideBySide.get(id);
        p.n = Math.max(p.n, users.length);
        p.ends.push([d, i, end]);
      }
    });
  }
  // The way along the track at such a station (world units, unit length): from the station to
  // a point PILL_REACH along each shared segment, in the line's direction, averaged where
  // the shared stretch runs through.
  const PILL_REACH = 5; // world units (~55 m), past a mapped track's small kinks
  function pillAxis(p) {
    let ux = 0;
    let uy = 0;
    for (const [d, i, end] of p.ends) {
      const pts = end ? [...d.segs[i].pts].reverse() : d.segs[i].pts;
      const [x0, y0] = pts[0];
      let [x1, y1] = pts[pts.length - 1];
      for (const [x, y] of pts) {
        if (Math.hypot(x - x0, y - y0) >= PILL_REACH) {
          [x1, y1] = [x, y];
          break;
        }
      }
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const sign = end ? -1 : 1; // (pts reversed: back to the line's direction)
      ux += (sign * (x1 - x0)) / len;
      uy += (sign * (y1 - y0)) / len;
    }
    const len = Math.hypot(ux, uy);
    return len ? [ux / len, uy / len] : [1, 0];
  }
  // How far a station's mark reaches from its middle on screen: d.hx, d.hy (px).
  function sizeDot(d) {
    const [ux, uy] = d.pill?.axis ?? [0, 0];
    const half = d.pill ? ((d.pill.n - 1) / 2) * lineGap : 0; // centre of the outer lines
    d.hx = Math.abs(uy) * half + d.r;
    d.hy = Math.abs(ux) * half + d.r;
    return half;
  }
  // Size it for the zoom: a circle of radius d.r, or the pill across lines side by side, d.r
  // round its ends.
  function placeDot(d) {
    const { s } = d;
    const half = sizeDot(d);
    if (!d.pill) {
      d.dot.setAttribute('r', d.r * upp);
      return;
    }
    const [ux, uy] = d.pill.axis;
    const hw = (half + d.r) * upp;
    const hh = d.r * upp;
    const angle = (Math.atan2(ux, -uy) * 180) / Math.PI; // across the track
    for (const [k, v] of Object.entries({ x: s.x - hw, y: s.y - hh, width: 2 * hw, height: 2 * hh, rx: hh, transform: `rotate(${angle.toFixed(2)} ${s.x} ${s.y})` })) d.dot.setAttribute(k, v);
  }

  // Regular stations first so transfer stations sit on top.
  // A line-coloured ring caps each end. Interchanges keep their shared symbol.
  const ends = new Set(lines.filter((l) => !l.loop && l.type !== 'ferry').flatMap((l) => [l.stationIds[0], l.stationIds.at(-1)]));
  const ferryCodes = new Set(lines.filter((l) => l.type === 'ferry').map((l) => l.code));
  for (const s of stations.values()) s.pier = s.lines.every((code) => ferryCodes.has(code));
  const ordered = [...stations.values()].sort((a, b) => Number(a.isTransfer) - Number(b.isTransfer));
  const dots = [];
  const groups = new Map();
  let selectedId = null;

  for (const s of ordered) {
    const terminal = !s.isTransfer && ends.has(s.id);
    const g = el('g', { class: `station${terminal ? ' terminal' : ''}${s.isTransfer ? ' transfer' : ''}${HUB_RANK.has(s.id) ? ' hub' : ''}${s.pier ? ' pier' : ''}`, 'data-id': s.id, 'data-lines': s.lines.join(' ') });
    const hit = el('circle', { class: 'hit', cx: s.x, cy: s.y });
    const pill = sideBySide.get(s.id) ?? null;
    const dot = pill ? el('rect', { class: 'dot pill' }) : el('circle', { class: 'dot', cx: s.x, cy: s.y });
    if (!s.isTransfer) dot.setAttribute('stroke', colorOf.get(s.lines[0]));
    g.append(hit, dot);
    stationLayer.append(g);

    const r = radiusFor(s, 5);
    if (pill) pill.axis = pillAxis(pill);
    // Name labels: bigger interchanges win when labels would overlap.
    const priority = s.pier ? 0 : s.lines.length * 10 + s.transfers.size + (s.isTransfer ? 5 : 0);
    dots.push({ s, g, hit, dot, pill, terminal, r, hx: r, hy: r, label: null, name: null, priority, count: 0, level: 0 });

    g.addEventListener('pointerenter', () => {
      g.classList.add('hover');
      onHover?.(s, dot);
    });
    g.addEventListener('pointerleave', () => {
      g.classList.remove('hover');
      onHover?.(null);
    });
    g.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick?.(s);
    });
    groups.set(s.id, g);
  }
  const dotById = new Map(dots.map((d) => [d.s.id, d]));
  const markless = () => ['reach-mode', 'access-mode', 'history-preview', 'intro'].some((c) => svg.classList.contains(c)) || Boolean(svg.closest('.journey-play'));

  // ---- Line badges: a line's name in its colour at each of its ends (one on a loop), as on a
  // printed map; by their colours alone M1A and M1B, or M3 and T5, were hard to tell apart.
  // In the overlay, over the vehicles; placed by layoutNames (placeBadges), out of the end
  // along the line where there is room. Not for ferries (dozens of lanes ending at the piers)
  // nor a line shown under another's name (M2's Seyrantepe shuttle).
  const BADGE_FONT = 11; // px
  const BADGE_H = 18; // px
  const BADGE_REACH = 10; // world units (~110 m) along the track, for its way out of the end
  const BADGE_REACH_PX = 20; // and at least this far on screen (zoomed out, 110 m is a pixel)
  const BADGE_STEP_PX = 34; // a badge moved aside or out (another is there) at most this much
  const BADGE_ONCE_PX = 130; // ends nearer than this on screen: one badge for the line
  const BADGE_GAP_PX = 6; // and it touches its station, or a badge touching it, within this
  // Gap between two boxes ({ x0, x1, y0, y1 }; 0 if they meet).
  const boxGap = (a, b) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
  const TYPE_ORDER = { metro: 0, marmaray: 0, bus: 1, tram: 2, funicular: 3, cablecar: 4 }; // first placed first
  const badgeLayer = el('g', { class: 'line-badges' });
  nameLayer.before(badgeLayer);
  const badges = []; // { line, d (drawn), end: 0 | 1, id (station), w (px), g }
  {
    const codes = new Set(lines.map((l) => l.code));
    const seen = new Set();
    for (const d of [...drawn].sort((a, b) => (TYPE_ORDER[a.line.type] ?? 5) - (TYPE_ORDER[b.line.type] ?? 5))) {
      const { line } = d;
      const label = lineLabel(line.code);
      if (line.type === 'ferry' || !d.segs.length || seen.has(label) || (label !== line.code && codes.has(label))) continue;
      seen.add(label);
      const w = Math.round(textWidth(label, BADGE_FONT) + 12);
      const ids = line.stationIds;
      for (const [id, end] of line.loop ? [[ids[0], 0]] : [[ids[0], 0], [ids.at(-1), 1]]) {
        const g = el('g', { class: 'line-badge', 'data-line': line.code });
        g.append(el('rect', { x: -w / 2, y: -BADGE_H / 2, width: w, height: BADGE_H, rx: BADGE_H / 2, fill: line.color }));
        const text = el('text', { y: BADGE_FONT * 0.36, 'text-anchor': 'middle', 'font-size': BADGE_FONT, fill: textOn(line.color) });
        text.textContent = label;
        g.append(text);
        badgeLayer.append(g);
        badges.push({ line, d, end, id, w, g });
      }
    }
  }
  // The way out of a line at its end (unit, world): from a point BADGE_REACH along the track
  // to the end station.
  function badgeWay(b) {
    const { segs } = b.d;
    const pts = b.end ? [...segs[segs.length - 1].pts].reverse() : segs[0].pts;
    const [x0, y0] = pts[0];
    let [x1, y1] = pts[pts.length - 1];
    const reach = Math.max(BADGE_REACH, BADGE_REACH_PX * upp);
    for (const [x, y] of pts) {
      if (Math.hypot(x - x0, y - y0) >= reach) {
        [x1, y1] = [x, y];
        break;
      }
    }
    const len = Math.hypot(x1 - x0, y1 - y0);
    return len ? [(x0 - x1) / len, (y0 - y1) / len] : [1, 0];
  }
  // Out along the way, else turned off it by up to 80°; off stations, other badges and, as
  // far as it can, the lines. Closer in, where another is there (Yenikapı ends M1A, M1B and
  // M2), also beside it or one further out, as long as that is a short step (BADGE_STEP_PX:
  // a wide badge a whole length away looked like another line's). With no such place (the
  // centre, zoomed out) it isn't shown.
  const BADGE_TURNS = [[0, 0], [40, 1], [-40, 1], [80, 2], [-80, 2]]; // degrees, penalty
  const BADGE_MAX_COST = 8; // the turn, the steps out and the cells of line under it
  // Zoomed out (as long as only the hubs are named) only the metro's, Marmaray's and the
  // Metrobüs's: the trams', funiculars' and cable cars' ends crowd the centre.
  const MAIN_TYPES = new Set(['metro', 'marmaray', 'bus']);
  function placeBadges(dotBoxes, names, lineCost) {
    const out = [];
    const taken = boxGrid();
    const atStation = new Map(); // station id -> the badges placed there (boxes)
    const all = zoom >= ZOOM.transferNames || focusCode;
    for (const b of badges) {
      const st = dotById.get(b.id);
      if (!st || hiddenLines.has(b.line.code) || (focusCode && focusCode !== b.line.code) || !(all || MAIN_TYPES.has(b.line.type))) {
        b.g.style.display = 'none';
        continue;
      }
      const sx = st.s.x / upp;
      const sy = st.s.y / upp;
      const rad = Math.max(st.hx, st.hy) + 2;
      const stBox = { x0: sx - st.hx, x1: sx + st.hx, y0: sy - st.hy, y1: sy + st.hy };
      const near = atStation.get(b.id) ?? [];
      // A short line (a cable car) is named once: its two badges covered it.
      const other = b.end === 1 && !focusCode ? badges.find((o) => o.line === b.line && o.end === 0) : null;
      const st0 = other && other.g.style.display !== 'none' ? dotById.get(other.id) : null;
      if (st0 && Math.hypot(st0.s.x - st.s.x, st0.s.y - st.s.y) / upp < BADGE_ONCE_PX) {
        b.g.style.display = 'none';
        continue;
      }
      const [ox, oy] = badgeWay(b);
      let best = null;
      for (const [deg, pen] of BADGE_TURNS) {
        const a = (deg * Math.PI) / 180;
        const ux = ox * Math.cos(a) - oy * Math.sin(a);
        const uy = ox * Math.sin(a) + oy * Math.cos(a);
        const e = (Math.abs(ux) * b.w) / 2 + (Math.abs(uy) * BADGE_H) / 2; // half its size that way
        const f = (Math.abs(uy) * b.w) / 2 + (Math.abs(ux) * BADGE_H) / 2; // and across it
        const along = 2 * e + 3;
        const across = 2 * f + 3;
        const steps = [[0, 0]];
        if (zoom >= ZOOM.transferNames) {
          if (along <= BADGE_STEP_PX) steps.push([along, 0]);
          if (across <= BADGE_STEP_PX) steps.push([0, across], [0, -across]);
        }
        for (const [out, side] of steps) {
          const dist = rad + e + out;
          const cx = sx + ux * dist - uy * side;
          const cy = sy + uy * dist + ux * side;
          const box = { x0: cx - b.w / 2, x1: cx + b.w / 2, y0: cy - BADGE_H / 2, y1: cy + BADGE_H / 2 };
          if (dotBoxes.hit(box) || names.hit(box) || taken.hit(box)) continue;
          // Not apart from its station (past its name, say): it would read as another's.
          if (boxGap(box, stBox) > BADGE_GAP_PX && !near.some((o) => boxGap(box, o) <= BADGE_GAP_PX)) continue;
          const cost = pen + (out || side ? 1.5 : 0) + lineCost(box);
          if (!best || cost < best.cost) best = { cx, cy, box, cost };
        }
        if (best && best.cost === 0) break;
      }
      if (!best || best.cost > BADGE_MAX_COST) {
        b.g.style.display = 'none';
        continue;
      }
      const { box } = best;
      taken.add({ x0: box.x0 - 2, x1: box.x1 + 2, y0: box.y0 - 2, y1: box.y1 + 2 });
      atStation.set(b.id, [...near, box]);
      out.push(box);
      b.g.style.display = '';
      b.g.setAttribute('transform', `translate(${(best.cx * upp).toFixed(1)} ${(best.cy * upp).toFixed(1)}) scale(${upp})`);
    }
    return out;
  }

  let upp = 1;
  let zoom = 1;
  let seen = true; // the page draws the map (not the 3D view: setSeen)
  let scaled = 0;
  let counted = 0;
  let placedUpp = 1;
  let hiddenLines = new Set();
  let focusCode = null;
  const stationHidden = (s) => s.lines.every((code) => hiddenLines.has(code));

  // Two rings spreading out of the selected station, one after the other.
  const pulse = el('g', { class: 'pulses' });
  const rings = [el('circle', { class: 'pulse' }), el('circle', { class: 'pulse late' })];
  pulse.append(...rings);
  const placePulse = () => {
    const d = selectedId && dots.find((x) => x.s.id === selectedId);
    if (!d) {
      pulse.remove();
      return;
    }
    for (const c of rings) {
      c.setAttribute('cx', d.s.x);
      c.setAttribute('cy', d.s.y);
      c.setAttribute('r', (Math.max(d.hx, d.hy) + 3) * upp);
    }
    if (!pulse.isConnected) stationLayer.prepend(pulse);
  };

  // ---- Waiting-passenger counts
  // Beside the station's corner where no name, station or other count is (countSpot, when the
  // names are laid out and when a count gets longer); a count with no such place isn't shown,
  // unless people crowd there.
  let around = null; // what layoutNames put where: { upp, names, dots, counts (boxGrids), lineCost }
  function countSpot(d) {
    d.countAt = { dx: d.hx + 3, dy: -d.hy - 3, anchor: 'start' };
    if (!around) return;
    const sx = d.s.x / around.upp;
    const sy = d.s.y / around.upp;
    const w = textWidth(d.label.textContent, LABEL_FONT, upp) + 2;
    const h = LABEL_FONT * 0.8; // digits, from their baseline up
    const [gx, gy] = [d.hx + 3, d.hy + 3];
    let best = null;
    const spots = [
      ['start', gx, -gy], ['end', -gx, -gy], ['start', gx, gy + h], ['end', -gx, gy + h],
      ['middle', 0, -gy - 1], ['middle', 0, gy + h + 1], ['start', gx + 1, h / 2], ['end', -gx - 1, h / 2],
    ];
    spots.forEach(([anchor, dx, dy], i) => {
      const x0 = sx + dx - (anchor === 'start' ? 0 : anchor === 'end' ? w : w / 2);
      const b = { x0: x0 - 1, x1: x0 + w + 1, y0: sy + dy - h - 1, y1: sy + dy + 1 };
      const over = around.names.hit(b) || around.counts.hit(b) || around.dots.hit(b);
      const cost = i * 0.5 + around.lineCost(b) + (over ? 1000 : 0);
      if (!best || cost < best.cost) best = { dx, dy, anchor, b, cost, over };
    });
    d.countAt = best;
    if (!best.over) around.counts.add(best.b);
  }
  function placeCount(d) {
    if (!d.countAt) countSpot(d);
    d.label.setAttribute('x', d.s.x + d.countAt.dx * upp);
    d.label.setAttribute('y', d.s.y + d.countAt.dy * upp);
    d.label.setAttribute('text-anchor', d.countAt.anchor);
    d.label.setAttribute('font-size', LABEL_FONT * upp);
  }

  // Only where people pile up (a number by every station was noise), all of them close up.
  const countShows = (d) =>
    d.count > 0 &&
    !stationHidden(d.s) &&
    ((d.level >= 1 && zoom >= ZOOM.crowdedCounts) || (d.level >= BUSY_LEVEL && zoom >= LABEL_ZOOM) || zoom >= ZOOM.allCounts);
  function updateCount(d) {
    if (!seen) return;
    if (!countShows(d)) {
      if (d.label) d.label.style.display = 'none';
      return;
    }
    if (!d.label) {
      d.label = haloText({ class: 'crowd-label' });
      labelLayer.append(d.label.node);
    }
    const text = String(d.count);
    if (d.label.textContent !== text) {
      if (d.label.textContent?.length !== text.length) d.countAt = null;
      d.label.textContent = text;
    }
    if (!d.countAt) placeCount(d);
    d.label.style.display = d.countAt.over && d.level < 1 ? 'none' : '';
    d.label.classList.toggle('crowded', d.level >= 1);
    d.label.classList.toggle('busy', d.level >= BUSY_LEVEL && d.level < 1);
  }

  // ---- Station names, shown by zoom level without overlapping
  // Each name goes right of its station, or left, above or below: wherever it overlaps
  // fewer lines (and no other name or station). Stations a few steps apart with the same
  // name (Taksim on M2 and F1, Kabataş and Kabataş İskelesi) are named once.
  let laidOutAt = null;
  let trackPts = null; // world points every few units along every line, for the line test
  const TRACK_STEP = 4; // world units
  function trackPoints() {
    if (trackPts) return trackPts;
    const out = [];
    for (const d of drawn) {
      for (const seg of d.segs) {
        for (let i = 1; i < seg.pts.length; i++) {
          const [x0, y0] = seg.pts[i - 1];
          const [x1, y1] = seg.pts[i];
          const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / TRACK_STEP));
          for (let k = 0; k < n; k++) out.push(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n);
        }
      }
    }
    trackPts = Float32Array.from(out);
    return trackPts;
  }
  const baseName = (name) => name.toLocaleLowerCase('tr').replace(/\s+(iskelesi|i̇skelesi)$/u, '').trim();
  const SAME_NAME_PX = 70;

  // Zoomed out, a station whose dot would touch a more important one's on screen is left out
  // (the centre's interchanges lay in a heap: Eminönü, Sirkeci, Karaköy, their piers); the
  // selected one and those of a focused line always show, and from ZOOM.allNames every one.
  const MERGE_GAP = 2; // px between dots
  const showDot = (d) =>
    zoom >= ZOOM.regularStations || d.s.isTransfer || d.terminal || HUB_RANK.has(d.s.id) || d.s.id === selectedId || (focusCode && d.s.lines.includes(focusCode));
  function mergeDots() {
    const merge = zoom < ZOOM.allNames;
    const rank = (d) => (d.s.id === selectedId ? 2000 : 0) + (focusCode && d.s.lines.includes(focusCode) ? 1000 : 0) + d.priority;
    const byImportance = [...dots].sort((a, b) => rank(b) - rank(a));
    const CELL = 24; // px; dots are at most ~8 px across here
    const grid = new Map();
    for (const d of byImportance) {
      const drawn = !stationHidden(d.s) && showDot(d);
      const sx = d.s.x / upp;
      const sy = d.s.y / upp;
      const cx = Math.floor(sx / CELL);
      const cy = Math.floor(sy / CELL);
      let hide = false;
      if (merge && drawn && rank(d) < 1000) {
        for (let i = cx - 1; i <= cx + 1 && !hide; i++) {
          for (let j = cy - 1; j <= cy + 1 && !hide; j++) {
            for (const k of grid.get(i * 1e6 + j) ?? []) {
              if (Math.hypot(k.sx - sx, k.sy - sy) < k.r + Math.max(d.hx, d.hy) + MERGE_GAP) {
                hide = true;
                break;
              }
            }
          }
        }
      }
      d.merged = hide;
      d.g.classList.toggle('merged', hide);
      if (!drawn || hide) continue;
      const key = cx * 1e6 + cy;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push({ sx, sy, r: Math.max(d.hx, d.hy) });
    }
    // An interchange pill with a station left out would join a dot to nothing: out too.
    const mergedIds = new Set(dots.filter((d) => d.merged).map((d) => d.s.id));
    for (const { a, b, links } of walkEls) {
      const out = mergedIds.has(a.id) || mergedIds.has(b.id) || stationHidden(a) || stationHidden(b);
      for (const link of links) link.classList.toggle('merged', out);
    }
  }

  // Boxes on screen (px, { x0, x1, y0, y1 }) for others to keep off, bucketed GRID px a side so
  // a test looks only at the few nearby (a list was gone through whole for every test).
  function boxGrid(GRID = 40) {
    const cells = new Map();
    const each = (b, fn) => {
      for (let i = Math.floor(b.x0 / GRID); i <= Math.floor(b.x1 / GRID); i++) {
        for (let j = Math.floor(b.y0 / GRID); j <= Math.floor(b.y1 / GRID); j++) if (fn(i * 1e6 + j)) return true;
      }
      return false;
    };
    return {
      add(b) {
        each(b, (k) => {
          const c = cells.get(k);
          if (c) c.push(b);
          else cells.set(k, [b]);
        });
      },
      hit: (r) => each(r, (k) => cells.get(k)?.some((p) => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0)),
    };
  }

  function layoutNames() {
    mergeDots();
    if (!seen) return; // (gl/labels.js places them)
    const showAll = zoom >= ZOOM.allNames;
    const showTransfers = zoom >= ZOOM.transferNames;
    const placed = boxGrid(); // names (kept apart by pad)
    const dotBoxes = boxGrid(); // stations and line badges (names just mustn't cover them)
    // A focused line (selected in the panel) names all its stations at any zoom, and only
    // those: the other lines are faded anyway.
    // The selected station is named at any zoom, before the others.
    const shown = focusCode
      ? (d) => d.s.lines.includes(focusCode)
      : (d) => showAll || (showTransfers ? d.s.isTransfer && !d.s.pier : HUB_RANK.has(d.s.id));
    const first = (d) => (d.s.id === selectedId ? 1 : 0);
    const order = (d) => (!showTransfers && HUB_RANK.has(d.s.id) ? 1000 - HUB_RANK.get(d.s.id) : d.priority);
    const candidates = dots
      .filter((d) => !stationHidden(d.s) && !d.merged && (shown(d) || d.s.id === selectedId))
      .sort((a, b) => first(b) - first(a) || order(b) - order(a));
    // Screen cells (CELL px) that a line passes through.
    const CELL = 5;
    const cells = new Set();
    const pts = trackPoints();
    for (let i = 0; i < pts.length; i += 2) cells.add(Math.floor(pts[i] / upp / CELL) * 1e6 + Math.floor(pts[i + 1] / upp / CELL));
    const lineCost = (b) => {
      let n = 0;
      for (let cx = Math.floor(b.x0 / CELL); cx <= Math.floor(b.x1 / CELL); cx++) {
        for (let cy = Math.floor(b.y0 / CELL); cy <= Math.floor(b.y1 / CELL); cy++) if (cells.has(cx * 1e6 + cy)) n++;
      }
      return n;
    };
    // Every drawn station's dot is kept clear, not just those of named ones.
    const drawnDot = (d) => !stationHidden(d.s) && !d.merged && showDot(d);
    for (const d of dots) {
      if (!drawnDot(d)) continue;
      const sx = d.s.x / upp;
      const sy = d.s.y / upp;
      dotBoxes.add({ x0: sx - d.hx, x1: sx + d.hx, y0: sy - d.hy, y1: sy + d.hy });
    }
    // The bars between an interchange's stations: a name goes on one only if it must.
    const bars = boxGrid();
    const onDiagram = svg.classList.contains('schematic');
    for (const { a, b, links } of walkEls) {
      if (links[0].classList.contains('merged') || !links[0].classList.contains('complex') || (onDiagram && links[0].classList.contains('to-pier'))) continue;
      const [ax, ay, bx, by] = [a.x / upp, a.y / upp, b.x / upp, b.y / upp];
      const r = onDiagram ? Math.min(7.5, lw * 0.55 + 2.5) : 2;
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 6));
      for (let k = 0; k <= n; k++) {
        const [x, y] = [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
        bars.add({ x0: x - r, x1: x + r, y0: y - r, y1: y + r });
      }
    }
    // Zoomed out, names keep a little more space between them so the map stays calm.
    const pad = focusCode || zoom >= PLAIN_ZOOM ? 2 : showAll ? 6 : 14;
    const named = new Map(); // base name -> [screen points]
    const where = new Map(); // dot -> { dx, dy, anchor } in px from the station
    for (const d of candidates) {
      const sx = d.s.x / upp;
      const sy = d.s.y / upp;
      const key = baseName(d.s.name);
      if ((named.get(key) ?? []).some(([x, y]) => Math.hypot(x - sx, y - sy) < SAME_NAME_PX)) continue;
      const f = nameFont(d.s);
      const w = textWidth(d.s.name, f, upp) + 4;
      const h = f * 1.25;
      const gx = d.hx + 3; // (a pill across lines is wider one way than the other)
      const gy = d.hy + 3;
      const options = [
        { pen: 0, anchor: 'start', dx: gx + 1, dy: f * 0.36, box: { x0: sx + gx, x1: sx + gx + w, y0: sy - f * 0.7, y1: sy + f * 0.6 } },
        { pen: 1, anchor: 'end', dx: -gx - 1, dy: f * 0.36, box: { x0: sx - gx - w, x1: sx - gx, y0: sy - f * 0.7, y1: sy + f * 0.6 } },
        { pen: 2, anchor: 'middle', dx: 0, dy: -gy - f * 0.3, box: { x0: sx - w / 2, x1: sx + w / 2, y0: sy - gy - h, y1: sy - gy } },
        { pen: 2.5, anchor: 'middle', dx: 0, dy: gy + f * 0.95, box: { x0: sx - w / 2, x1: sx + w / 2, y0: sy + gy, y1: sy + gy + h } },
      ];
      // The selected station is named even where every place covers another's dot (zoomed
      // out among the centre's stations it had none, and no name): such a place last. So
      // are the hubs zoomed out (Üsküdar and Kadıköy among their piers).
      const selected = d.s.id === selectedId || (!showTransfers && HUB_RANK.has(d.s.id));
      let best = null;
      for (const o of options) {
        const b = o.box;
        const overDot = dotBoxes.hit(b);
        if ((overDot && !selected) || placed.hit({ x0: b.x0 - pad, x1: b.x1 + pad, y0: b.y0 - pad / 2, y1: b.y1 + pad / 2 })) continue;
        const cost = o.pen + 2 * lineCost(b) + (bars.hit(b) ? 200 : 0) + (overDot ? 1000 : 0);
        if (!best || cost < best.cost) best = { ...o, cost, upp };
        if (cost === 0) break;
      }
      if (!best) continue;
      placed.add(best.box);
      where.set(d, best);
      if (!named.has(key)) named.set(key, []);
      named.get(key).push([sx, sy]);
    }
    // The lines' badges after the names, off them as off the stations; the districts' names
    // keep off the badges.
    for (const b of placeBadges(dotBoxes, placed, (box) => lineCost(box) + (bars.hit(box) ? 20 : 0))) dotBoxes.add(b);
    // The waiting counts, clear of all these; the districts' names keep off them too.
    around = { upp, names: placed, dots: dotBoxes, counts: boxGrid(), lineCost };
    for (const d of dots) {
      d.countAt = null;
      if (!d.label || d.label.style.display === 'none') continue;
      placeCount(d);
      if (d.countAt.over && d.level < 1) d.label.style.display = 'none';
      else if (d.countAt.b) dotBoxes.add(d.countAt.b);
    }
    if (zoom < ZOOM.districtsUntil) placeDistricts(placed, dotBoxes, lineCost);
    // Landmark names (10 px, centred under their symbol) give way to station names and dots.
    if (zoom >= LANDMARK_NAMES) {
      for (const m of landmarkMarks) {
        const sx = m.x / upp;
        const sy = m.y / upp;
        const half = (textWidth(m.name, 10) + 4) / 2;
        const b = { x0: sx - half, x1: sx + half, y0: sy + 1, y1: sy + 14 };
        m.label.style.display = placed.hit(b) || dotBoxes.hit(b) ? 'none' : '';
      }
    }
    for (const d of dots) d.nameAt = where.get(d) ?? null;
    drawNames();
    laidOutAt = zoom;
  }

  // The names in view, and as far round it as the map is moved before it is drawn again (viewport.js):
  // Safari lays out every text of the map at each redraw, those out of sight too.
  function drawNames() {
    const { x, y, width, height } = svg.viewBox.baseVal;
    const [mx, my] = [width * BLANK, height * BLANK];
    for (const d of dots) {
      const at = d.nameAt;
      const [cx, cy] = [d.s.x / at?.upp, d.s.y / at?.upp]; // (its box is in px of the zoom it was placed at)
      const near =
        at &&
        d.s.x + (at.box.x1 - cx) * upp > x - mx &&
        d.s.x + (at.box.x0 - cx) * upp < x + width + mx &&
        d.s.y + (at.box.y1 - cy) * upp > y - my &&
        d.s.y + (at.box.y0 - cy) * upp < y + height + my;
      if (!near) {
        if (d.name && d.nameDrawn) d.name.style.display = 'none';
        d.nameDrawn = null;
        continue;
      }
      if (d.nameDrawn?.at === at && d.nameDrawn.upp === upp) continue; // (the map was only moved)
      if (!d.name) {
        d.name = haloText({ class: 'station-name' });
        d.name.textContent = d.s.name;
        nameLayer.append(d.name.node);
      }
      d.name.setAttribute('x', d.s.x + at.dx * upp);
      d.name.setAttribute('y', d.s.y + at.dy * upp);
      d.name.setAttribute('text-anchor', at.anchor);
      d.name.classList.toggle('major', d.s.isTransfer || d.s.id === selectedId); // (bold)
      d.name.setAttribute('font-size', nameFont(d.s) * upp);
      if (!d.nameDrawn) d.name.style.display = '';
      d.nameDrawn = { at, upp };
    }
  }

  // District names sit under the lines, where a line through the letters made them hard to
  // read. Each goes to the place nearest its district's centre that no line crosses, clear of
  // station names, stations and the other districts' names: up to DISTRICT_FAR px off, and
  // no further than DISTRICT_FAR_M on the ground, so it stays in its district. With no such
  // place it isn't shown at this zoom (some of the centre's, zoomed out).
  const DISTRICT_FAR = 70;
  const DISTRICT_FAR_M = 2500;
  const DISTRICT_SHIFT = [];
  for (let dx = -70; dx <= 70; dx += 7) for (let dy = -70; dy <= 70; dy += 7) if (Math.hypot(dx, dy) <= DISTRICT_FAR) DISTRICT_SHIFT.push([dx, dy]);
  DISTRICT_SHIFT.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  function placeDistricts(placed, dotBoxes, lineCost) {
    const taken = boxGrid();
    const far = DISTRICT_FAR_M / 11.1 / upp; // (a unit is ~11.1 m)
    for (const p of districtNames) {
      const sx = p.x / upp;
      const sy = p.y / upp;
      // Capitals of PLACE_FONT px spaced by p.spacing; the box from cap height to baseline,
      // a little more for İ's dot and Ş's cedilla.
      const w = p.name.length * (PLACE_FONT * 0.66 + p.spacing);
      let best = null;
      for (const [dx, dy] of DISTRICT_SHIFT) {
        if (Math.hypot(dx, dy) > far) break;
        const x = sx + dx;
        const y = sy + dy;
        const b = { x0: x - w / 2, x1: x + w / 2, y0: y - PLACE_FONT * 0.9, y1: y + PLACE_FONT * 0.25 };
        if (placed.hit(b) || dotBoxes.hit(b) || taken.hit(b)) continue;
        if (lineCost({ x0: b.x0 - 2, x1: b.x1 + 2, y0: b.y0 - 2, y1: b.y1 + 2 })) continue;
        best = { dx, dy, b };
        break;
      }
      p.t.classList.toggle('off', !best);
      if (!best) continue;
      taken.add({ x0: best.b.x0 - 12, x1: best.b.x1 + 12, y0: best.b.y0 - 6, y1: best.b.y1 + 6 });
      p.t.setAttribute('x', p.x + best.dx * upp);
      p.t.setAttribute('y', p.y + best.dy * upp);
    }
  }

  // ---- Heat map
  function heatFor(d) {
    let spot = heatSpots.get(d.s.id);
    const show = heatOn && d.count >= 75 && !stationHidden(d.s);
    if (!show) {
      if (spot) spot.c.style.display = 'none';
      return;
    }
    if (!spot) {
      spot = { c: el('circle', { class: 'heat-spot', cx: d.s.x, cy: d.s.y }), px: 0 };
      heatLayer.append(spot.c);
      heatSpots.set(d.s.id, spot);
    }
    spot.px = Math.min(70, 10 + Math.sqrt(d.count) * 1.8);
    spot.c.setAttribute('r', spot.px * upp);
    spot.c.setAttribute('fill', `url(#${d.level >= 1 ? 'heat-high' : d.level >= 0.5 ? 'heat-mid' : 'heat-low'})`);
    spot.c.style.display = '';
  }

  function routeMarkers() {
    for (const c of routeLayer.querySelectorAll('.route-marker')) c.setAttribute('r', 8 * upp);
    for (const g of parkLayer.querySelectorAll('.route-park')) g.setAttribute('transform', `translate(${g.dataset.x} ${g.dataset.y}) scale(${upp})`);
    // A bus line's stops: from about 30 px apart (300 m at ~1 unit a pixel; a unit is ~11 m).
    routeLayer.classList.toggle('stops-far', upp > 1);
    for (const c of routeLayer.querySelectorAll('.route-busstop')) c.setAttribute('r', (c.classList.contains('mine') ? 5 : 3) * upp);
    for (const c of routeEndLayer.querySelectorAll('.route-marker')) c.setAttribute('r', 8 * upp);
    for (const c of reachLayer.querySelectorAll('.route-marker')) c.setAttribute('r', 8 * upp);
    for (const c of reachLayer.querySelectorAll('.reach-dot')) c.setAttribute('r', 4.5 * upp);
  }
  let reachSig = null; // band per station, to skip redrawing when nothing changed
  let lastRoute = null; // what showRoute / showReach last drew, to redraw on a geometry change
  let routeStarts = null; // the stations where a train is boarded on it (a Set; null: no route)
  let lastRouteMarks = true; // (its ends marked)
  let lastEnds = null; // what showRouteEnds last drew
  let roadCache = new WeakMap(); // leg -> its way along the streets (api.legRoad)
  // A point off the network ({ x, y, near, dx, dy }, main.js): on the real map where it is; on
  // another shape (schematic) as far from its nearest station as it is on the real map.
  const pointPos = (p) => {
    const s = p.near && stations.get(p.near);
    return s ? [s.x + p.dx, s.y + p.dy] : [p.x, p.y];
  };
  let lastReach = null;
  let lastAccess = null; // [bands, cls] of the access map
  let homes = null; // (cellField.js)
  let reachGround = null;
  let version = 0; // one more each time the stations or the tracks move

  function applyFocus() {
    svg.classList.toggle('focus-mode', Boolean(focusCode));
    for (const { d, els } of lineEls) for (const e of els) e.classList.toggle('focused', d.line.code === focusCode);
    for (const d of dots) d.g.classList.toggle('on-focus', Boolean(focusCode) && d.s.lines.includes(focusCode));
    layoutNames(); // a focused line shows all its station names
  }

  const api = {
    // The SVG elements drawing a line (casing, stroke, click target), for the history drawn (ui/intro.js).
    lineElements: (code) => lineEls.filter(({ d }) => d.line.code === code).flatMap(({ els }) => els),

    // Rings around `center` ({ x, y }): [{ r, label }] in world units; null clears.
    showRings(center, rings) {
      ringLayer.replaceChildren();
      ringLabels = [];
      if (!center) return;
      for (const { r, label } of rings) {
        ringLayer.append(el('circle', { class: 'time-ring', cx: center.x, cy: center.y, r }));
        const t = haloText({ class: 'time-ring-label', x: center.x, y: center.y - r, 'text-anchor': 'middle' });
        t.textContent = label;
        ringLayer.append(t.node);
        ringLabels.push({ t, x: center.x, y: center.y - r });
      }
      placeRingLabels();
    },

    // The schematic map's sea (schematicSea.js), shown while the map is it (css .diagram).
    setDiagramSea(sea) {
      diagramSea.setAttribute('d', (sea?.rings ?? []).map((r) => `M${r.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`).join(''));
      if (diagramNames.childNodes.length) return;
      for (const { name, x, y, angle } of sea?.names ?? []) {
        const text = el('text', { class: 'water-label', x, y, 'text-anchor': 'middle', 'font-size': WATER_FONT * upp, 'letter-spacing': 2.2 * upp });
        text.textContent = name;
        if (angle) text.setAttribute('transform', `rotate(${angle} ${x} ${y})`);
        diagramNames.append(text);
        placeTexts.push({ t: text, x, y, size: WATER_FONT, spacing: 2.2, angle });
      }
    },

    // Stations or tracks moved (geographic ↔ schematic): redraw everything in place.
    // schematic: hide the sea, place names and lines under construction.
    setGeometry(schematic) {
      version++;
      svg.classList.toggle('schematic', schematic);
      // Dotted walks pass under the tracks. Diagram links join the station rings above them.
      const aboveWalks = schematic ? stationLayer : lineLayer;
      if (walkLayer.nextSibling !== aboveWalks) aboveWalks.before(walkLayer);
      roadCache = new WeakMap();
      for (const d of drawn) d.segs = segsOf(d.line);
      layoutPairs();
      placeLoad();
      trackPts = null;
      for (const { d, els } of lineEls) {
        const pts = pointsFor(d, upp);
        for (const e of els) e.setAttribute('points', pts);
      }
      for (const d of dots) {
        for (const c of d.pill ? [d.hit] : [d.hit, d.dot]) {
          c.setAttribute('cx', d.s.x);
          c.setAttribute('cy', d.s.y);
        }
        if (d.pill) {
          d.pill.axis = pillAxis(d.pill);
          placeDot(d);
        }
        if (d.label) placeCount(d);
        const spot = heatSpots.get(d.s.id);
        if (spot) {
          spot.c.setAttribute('cx', d.s.x);
          spot.c.setAttribute('cy', d.s.y);
        }
      }
      placeWalks();
      placePulse();
      layoutNames();
      if (lastRoute) api.showRoute(lastRoute, { ends: lastRouteMarks });
      if (lastEnds) api.showRouteEnds(lastEnds);
      if (lastReach) {
        reachSig = null;
        api.showReach(...lastReach);
      }
      if (lastAccess) api.showAccess(...lastAccess);
    },

    // Lines being drawn: [{ color, stops: [{ x, y, existing, held (being dragged) }] }], each joined
    // by straight track. cur: the one being worked on, over the others, which are fainter;
    // next: { x, y } (the pointer), joined to its last stop by a dashed piece; ghost: { x, y }, where
    // a new stop would go in on its track. None clears.
    showDraft(lines, { cur = 0, next = null, ghost = null } = {}) {
      draftLayer.replaceChildren();
      draftStops = [];
      svg.classList.toggle('draft-mode', lines.some((l) => l.stops.length > 0));
      const draw = ({ color, stops }, on) => {
        const g = el('g', { class: on ? 'draft-on' : 'draft-off' });
        if (stops.length > 1) g.append(el('polyline', { class: 'draft-line', points: fmt(stops.map((s) => [s.x, s.y])), stroke: color }));
        if (on && next && stops.length) g.append(el('line', { class: 'draft-next', x1: stops.at(-1).x, y1: stops.at(-1).y, x2: next.x, y2: next.y, stroke: color }));
        stops.forEach((s, i) => {
          const end = i === 0 || i === stops.length - 1;
          const c = el('circle', { class: `draft-stop${s.existing ? ' existing' : ''}`, cx: s.x, cy: s.y, stroke: color, ...(s.existing ? {} : { fill: color }) });
          g.append(c);
          draftStops.push({ c, r: s.held ? 9 : end ? 7 : 5.5 });
        });
        if (on && ghost) {
          const c = el('circle', { class: 'draft-stop draft-ghost', cx: ghost.x, cy: ghost.y, stroke: color });
          g.append(c);
          draftStops.push({ c, r: 6 });
        }
        draftLayer.append(g);
      };
      lines.forEach((l, i) => i !== cur && draw(l, false));
      if (lines[cur]) draw(lines[cur], true);
      sizeDraft();
    },

    // A leg of a journey (plan) along its streets, [x, y] map units: a bus on its route
    // (busFleet.busRoad), a walk or a ride by bicycle along the streets (points.js
    // legStreetPath), the car to a car park along the roads (parkRide.js). On the real map
    // only: null on the schematic or travel-time map, while they morph, or with no road known
    // (then straight). Kept per leg until the map changes shape or clearRoads() (the streets
    // loaded).
    legRoad(leg, plan) {
      if (!project || !leg || svg.classList.contains('schematic') || svg.classList.contains('morphing')) return null;
      if (roadCache.has(leg)) return roadCache.get(leg);
      let road = null;
      if (leg.kind === 'bus') road = leg.link ? (linkRoad?.(leg) ?? null) : busRoad(busNet(), leg.pattern, leg.i, leg.j, project);
      else if (leg.kind === 'car') road = leg.path?.map(([lat, lng]) => project(lng, lat)) ?? null;
      else if (plan) road = legStreetPath(leg, plan, stations)?.map(([lat, lng]) => project(lng, lat)) ?? null;
      roadCache.set(leg, road);
      return road;
    },
    clearRoads() {
      roadCache = new WeakMap();
      if (lastRoute) api.showRoute(lastRoute, { ends: lastRouteMarks });
    },

    // The same journey by car along the roads ([[lat, lng]], sim/roadgraph.js), under the
    // journey's own; null clears (and so does clearing the route). Only on the real map (CSS).
    showCarWay(path) {
      carLayer.replaceChildren();
      if (!path?.length) return;
      const points = fmt(path.map(([lat, lng]) => project(lng, lat)));
      carLayer.append(el('polyline', { class: 'car-casing', points }), el('polyline', { class: 'car-line', points }));
    },

    // The route on the map is an İETT bus line's way (main.js selectBus: plans with busLine).
    routeIsBus: () => (Array.isArray(lastRoute) ? lastRoute : [lastRoute]).some((p) => p?.busLine),

    routeStarts: () => routeStarts,
    // Draw a planned journey (from planner.plan) and fade everything else; null clears.
    // An array draws several journeys (e.g. everyone's way to a meeting point). ends: false
    // leaves out the start and end marks (an İETT bus line both ways, the bus panel).
    // The box round the journey shown ({ minX, maxX, minY, maxY }, world units), or null.
    routeBox() {
      const b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      for (const way of routeLayer.querySelectorAll('polyline')) {
        for (const p of way.points) {
          b.minX = Math.min(b.minX, p.x);
          b.maxX = Math.max(b.maxX, p.x);
          b.minY = Math.min(b.minY, p.y);
          b.maxY = Math.max(b.maxY, p.y);
        }
      }
      return b.minX <= b.maxX ? b : null;
    },

    showRoute(planOrPlans, { ends: marks = true } = {}) {
      lastRoute = planOrPlans;
      lastRouteMarks = marks;
      routeLayer.replaceChildren();
      parkLayer.replaceChildren();
      const plans = (Array.isArray(planOrPlans) ? planOrPlans : [planOrPlans]).filter((p) => p?.legs?.length);
      svg.classList.toggle('route-mode', plans.length > 0);
      routeStarts = plans.length ? new Set(plans.flatMap((p) => p.legs.filter((l) => l.kind === 'ride').map((l) => l.stops[0]))) : null;
      for (const d of dots) d.g.classList.remove('on-route');
      if (!plans.length) {
        carLayer.replaceChildren();
        return;
      }
      // (A point off the network is START or END in a plan's legs, plan.points has it.)
      let plan = null;
      const pos = (id) => (plan?.points?.[id] ? pointPos(plan.points[id]) : [stations.get(id).x, stations.get(id).y]);
      const onRoute = new Set();
      const parkMarks = [];
      for (const [leg, p] of plans.flatMap((p) => p.legs.map((leg) => [leg, p]))) {
        plan = p;
        if (onOwn(leg)) {
          // (along the streets on the real map, once they're loaded: points.js legStreetPath)
          const points = fmt(api.legRoad(leg, plan) ?? [pos(leg.from), pos(leg.to)]);
          if (leg.kind === 'car') {
            // To the car park, marked with a P.
            routeLayer.append(el('polyline', { class: 'route-casing', points }));
            const [x, y] = pos(leg.to);
            parkMarks.push([x, y]);
          }
          routeLayer.append(el('polyline', { class: `route-${leg.kind}`, points }));
          onRoute.add(leg.from).add(leg.to);
          continue;
        }
        // An İETT bus: on the real map along its street, from stop to stop; on the schematic one
        // straight (a line in its panel: through the rail stations on its way, leg.via).
        if (leg.kind === 'bus') {
          const road = api.legRoad(leg, plan);
          if (leg.faint) {
            // (streets only other variants of the line in the panel take)
            if (road) routeLayer.append(el('polyline', { class: 'route-bus route-busline faint', points: fmt(road) }));
            continue;
          }
          const points = fmt(road ?? (leg.via?.length > 1 ? leg.via : leg.link ? leg.stops : [leg.from, leg.to]).map(pos));
          // (a bus line's way in its panel: lighter, under its own buses)
          const line = plan.busLine ? ' route-busline' : '';
          routeLayer.append(el('polyline', { class: `route-casing${line}`, points }));
          routeLayer.append(el('polyline', { class: `route-bus${line}`, points }));
          // Its stops, close in (routeMarkers); a journey's own two at any scale.
          if (road) {
            leg.stops.forEach((id, k) => {
              const [x, y] = pos(id);
              const mine = !plan.busLine && (k === 0 || k === leg.stops.length - 1);
              routeLayer.append(el('circle', { class: `route-busstop${mine ? ' mine' : ''}`, cx: x, cy: y }));
            });
          }
          for (const id of leg.via ?? [leg.from, leg.to]) onRoute.add(id);
          continue;
        }
        const m = pairPts.get(leg.line.code);
        const pts = leg.stops.slice(1).flatMap((b, k) => {
          const seg = m.get(`${leg.stops[k]}>${b}`) ?? [pos(leg.stops[k]), pos(b)];
          return k === 0 ? seg : seg.slice(1);
        });
        const points = fmt(pts);
        routeLayer.append(el('polyline', { class: 'route-casing', points }));
        routeLayer.append(el('polyline', { class: 'route-ride', points, stroke: leg.line.color }));
        leg.stops.forEach((id) => onRoute.add(id));
      }
      for (const d of dots) d.g.classList.toggle('on-route', onRoute.has(d.s.id));
      // (Points are marked by showRouteEnds.)
      const ends = new Map(marks ? plans.map((p) => [p.legs[0].from, 'route-start']) : []);
      if (marks) for (const p of plans) ends.set(p.legs.at(-1).to, 'route-end');
      for (const id of ends.keys()) if (!stations.has(id)) ends.delete(id);
      for (const [id, cls] of ends) {
        const [x, y] = pos(id);
        const c = el('circle', { class: `route-marker ${cls}`, cx: x, cy: y });
        routeLayer.append(c);
      }
      for (const [x, y] of parkMarks) {
        const g = el('g', { class: 'route-park', 'data-x': x, 'data-y': y });
        const letter = el('text', { x: 0, y: 5 });
        letter.textContent = 'P';
        g.append(el('rect', { x: -10, y: -10, width: 20, height: 20, rx: 5 }), letter);
        parkLayer.append(g);
      }
      routeMarkers();
    },

    // A route's ends that are points off the network: { from, to, starts: [] } (a point or
    // anything else, left out), marked whether or not there is a route yet; null clears.
    showRouteEnds(ends) {
      lastEnds = ends;
      routeEndLayer.replaceChildren();
      // (starts: more points to start from, the people meeting somewhere)
      const marks = [...(ends?.starts ?? []).map((p) => [p, 'route-start']), [ends?.from, 'route-start'], [ends?.to, 'route-end']];
      for (const [p, cls] of marks) {
        if (!p || typeof p !== 'object') continue;
        const [x, y] = pointPos(p);
        routeEndLayer.append(el('circle', { class: `route-marker route-point ${cls}`, cx: x, cy: y }));
      }
      routeMarkers();
    },

    // Travel-time map: times = Map(stationId -> seconds from origin), null clears.
    // Track between two reached stations takes the colour of the later one.
    // scale: { bands: [{ color }], band(value) -> index } to colour other values
    // (e.g. minutes saved); higher band indexes win on shared track.
    showReach(origin, times, scale = null) {
      lastReach = times ? [origin, times, scale] : null;
      svg.classList.toggle('reach-mode', Boolean(times));
      if (!times) {
        reachLayer.replaceChildren();
        reachGround?.clear();
        reachSig = null;
        return;
      }
      const bands = scale?.bands ?? REACH_BANDS;
      const bandOf = scale?.band ?? reachBand;
      const band = (id) => (times.has(id) ? bandOf(times.get(id)) : -1);
      const sig = `${scale ? 's' : 't'}${origin}:${[...stations.keys()].map(band).join(',')}`;
      if (sig === reachSig) return;
      reachSig = sig;
      const segs = [];
      for (const d of drawn) {
        if (hiddenLines.has(d.line.code)) continue;
        segmentsOf(d.line).forEach(([a, b], i) => {
          const ba = band(a);
          const bb = band(b);
          if (ba < 0 || bb < 0) return;
          const color = bands[Math.max(ba, bb)].color;
          segs.push(el('polyline', { class: 'reach-seg', points: fmt(d.segs[i].pts), stroke: color }));
        });
      }
      const dotsOut = [];
      for (const d of dots) {
        const b = band(d.s.id);
        if (b < 0 || stationHidden(d.s)) continue;
        dotsOut.push(el('circle', { class: 'reach-dot', cx: d.s.x, cy: d.s.y, fill: bands[b].color }));
      }
      const o = stations.get(origin);
      reachLayer.replaceChildren(...segs, ...dotsOut, el('circle', { class: 'route-marker route-start', cx: o.x, cy: o.y }));
      routeMarkers();
    },

    // Under it, on the ground (as showHomes, below), until showReach(null).
    showReachGround(cells, band, colors) {
      reachGround ??= createCellField(reachGroundLayer, project);
      reachGround.show(cells, band, colors);
    },
    reachGroundShown: () => reachGroundLayer.childElementCount > 0,

    // The access map (main.js): bands = Map(stationId -> band index), drawn as the travel-time
    // map is (track between two stations in the higher band of the two) with css classes
    // `${cls}-${band}` (.acc-0 … for the share of the workplaces within reach, .gain-0 … for
    // what a what-if adds), so each theme has its own colours; null takes it away.
    showAccess(bands, cls = 'acc') {
      lastAccess = bands ? [bands, cls] : null;
      svg.classList.toggle('access-mode', Boolean(bands));
      accessLayer.replaceChildren();
      if (!bands) return;
      const band = (id) => bands.get(id) ?? -1;
      const segs = [];
      for (const d of drawn) {
        if (hiddenLines.has(d.line.code)) continue;
        segmentsOf(d.line).forEach(([a, b], i) => {
          const k = Math.max(band(a), band(b));
          if (band(a) < 0 || band(b) < 0) return;
          segs.push(el('polyline', { class: `reach-seg ${cls}-${k}`, points: fmt(d.segs[i].pts) }));
        });
      }
      const dotsOut = [];
      for (const d of dots) {
        const k = band(d.s.id);
        if (k < 0 || stationHidden(d.s)) continue;
        dotsOut.push(el('circle', { class: `reach-dot ${cls}-${k}`, cx: d.s.x, cy: d.s.y }));
      }
      accessLayer.replaceChildren(...segs, ...dotsOut);
    },

    // Under it, on the ground: where people live (cells: sim/access.js), each cell in the colour of
    // its band; without cells takes it away.
    showHomes(cells, band, colors) {
      homes ??= createCellField(homesLayer, project);
      if (cells) homes.show(cells, band, colors);
      else homes.clear();
    },

    // Side offset in px (relative to the direction of travel) of `code` between two stations.
    // Close up (two tracks drawn), also onto the right-hand track of the way it is going.
    // A station's mark as drawn, for the vehicles' canvas (trainRenderer.js stationMark): its
    // centre (world), radius and, for a pill across lines side by side, the half length to its
    // outer lines' centres and the way along the track (px); null when it isn't drawn (zoomed
    // out, left out among others, on hidden lines; the travel-time and access maps, a past
    // year, a journey playing).
    stationMark(id) {
      const d = dotById.get(id);
      if (!d || stationHidden(d.s) || d.merged || markless()) return null;
      if (!showDot(d)) return null;
      return {
        x: d.s.x,
        y: d.s.y,
        r: d.r,
        half: d.pill ? ((d.pill.n - 1) / 2) * lineGap : 0,
        axis: d.pill?.axis ?? null,
        stroke: d.s.isTransfer ? null : colorOf.get(d.s.lines[0]),
      };
    },

    sideOffset(code, fromId, toId) {
      if (!fromId || !toId) return 0;
      const shared = offsetIndex(code, fromId, toId) * lineGap;
      const type = typeOf.get(code);
      if (!split || !SPLIT_TYPES.has(type)) return shared;
      const width = type === 'bus' ? lw * 0.8 : lw; // (css: the Metrobüs is drawn narrower)
      return shared - (width * (1 + MID)) / 4;
    },

    // hidden: Set of construction project indexes to hide.
    setHiddenConstruction(hidden) {
      for (const g of constructionLayer.children) g.classList.toggle('is-hidden', hidden.has(g.dataset.project));
    },

    // Weather at sea now (main.js): null, or { kind: 'fog' | 'lodos' | 'poyraz', lines: codes
    // whose boats stay at the pier (drawn dashed and faint), area: { cx, cy, rx, ry } where a
    // gale's whitecaps show (world units) }.
    setSeaWeather(w) {
      const stopped = new Set(w?.lines ?? []);
      for (const { d, els } of lineEls) for (const e of els) e.classList.toggle('weather-stopped', stopped.has(d.line.code));
      svg.classList.toggle('sea-fog-on', w?.kind === 'fog');
      svg.classList.toggle('sea-gale-on', Boolean(w && w.kind !== 'fog' && w.area));
      if (w?.area) {
        galeArea.setAttribute('cx', w.area.cx);
        galeArea.setAttribute('cy', w.area.cy);
        galeArea.setAttribute('rx', w.area.rx);
        galeArea.setAttribute('ry', w.area.ry);
        galeMask.setAttribute('x', w.area.cx - w.area.rx);
        galeMask.setAttribute('y', w.area.cy - w.area.ry);
        galeMask.setAttribute('width', 2 * w.area.rx);
        galeMask.setAttribute('height', 2 * w.area.ry);
      }
    },

    // Hide lines (and stations served only by hidden lines). The simulation keeps running.
    setHiddenLines(hidden) {
      hiddenLines = hidden;
      for (const e of [...glowLayer.children, ...lineLayer.children, ...hitLayer.children]) e.classList.toggle('is-hidden', hidden.has(e.dataset.line));
      for (const d of dots) {
        d.g.classList.toggle('is-hidden', stationHidden(d.s));
        if (d.label) updateCount(d);
        heatFor(d);
      }
      layoutNames();
    },

    // Emphasise one line (others fade); null clears.
    // Light of the hour: night 0 (day) … 1; warm 0 … 1 near sunrise / sunset, `color` its
    // tint and `east` true at sunrise. Lights the city at night, and puts a sheen on the
    // water from the side of the sun (or a cool moonlight from the south at night).
    setLight({ night = 0, warm = 0, color = '#ffb36b', east = true } = {}) {
      // The lights go out while the sky is bright at sunrise and sunset (still on at 08:30 in
      // December they speckled the dark map brown).
      svg.style.setProperty('--city-lights', Math.max(0, night - warm * 0.4).toFixed(2));
      svg.style.setProperty('--night', night.toFixed(2));
      svg.style.setProperty('--warm', warm.toFixed(2));
      // Strongest on the sun's side of the map.
      sunGradient.setAttribute('x1', east ? '1' : '0');
      sunGradient.setAttribute('x2', east ? '0' : '1');
      sunStops.forEach((st, i) => {
        st.setAttribute('stop-color', color);
        st.setAttribute('stop-opacity', i ? '0.45' : '1');
      });
      let a;
      if (warm >= night * 0.5) {
        // Sun low over the horizon: bright on its side of the map, fading across.
        glint.setAttribute('x1', east ? '1' : '0');
        glint.setAttribute('x2', east ? '0' : '1');
        glint.setAttribute('y1', '0.5');
        glint.setAttribute('y2', '0.5');
        for (const st of glintStops) st.setAttribute('stop-color', color);
        a = warm * 0.32;
      } else {
        // Moonlight from the south.
        glint.setAttribute('x1', '0.5');
        glint.setAttribute('x2', '0.5');
        glint.setAttribute('y1', '1');
        glint.setAttribute('y2', '0');
        for (const st of glintStops) st.setAttribute('stop-color', '#c9d8ff');
        a = night * 0.25;
      }
      glintStops[0].setAttribute('stop-opacity', a.toFixed(3));
      glintStops[1].setAttribute('stop-opacity', (a * 0.3).toFixed(3));
      glintStops[2].setAttribute('stop-opacity', '0');
      glintPath?.style.setProperty('display', a < 0.01 ? 'none' : '');
    },

    // items: [{ name, pts: [[x, y], ...] (a closed stretch's track) | at: [x, y] (a station),
    //   label?: a name written beside the ✕ (a station not open yet),
    //   later?: not shut at this time of day: faint }].
    showClosures(items) {
      closureLayer.replaceChildren();
      closureMarkLayer.replaceChildren();
      closureMarks = [];
      for (const it of items) {
        let at = it.at;
        if (it.pts) {
          const points = fmt(it.pts);
          if (!it.later) closureLayer.append(el('polyline', { class: 'closed-edge', points }));
          closureLayer.append(el('polyline', { class: it.later ? 'closed-track later' : 'closed-track', points }));
          // The ✕ halfway along the stretch.
          const len = it.pts.slice(1).reduce((sum, q, i) => sum + Math.hypot(q[0] - it.pts[i][0], q[1] - it.pts[i][1]), 0);
          let left = len / 2;
          at = it.pts[0];
          for (let i = 1; i < it.pts.length; i++) {
            const [ax, ay] = it.pts[i - 1];
            const [bx, by] = it.pts[i];
            const d = Math.hypot(bx - ax, by - ay);
            if (d >= left && d > 0) {
              at = [ax + ((bx - ax) * left) / d, ay + ((by - ay) * left) / d];
              break;
            }
            left -= d;
          }
        }
        const g = el('g', { class: `closed-mark${it.label ? ' closed-station' : ''}${it.later ? ' later' : ''}` });
        const title = el('title', {});
        title.textContent = it.name;
        g.append(title, el('circle', { r: 8 }), el('path', { d: 'M-3.5-3.5L3.5 3.5M3.5-3.5L-3.5 3.5' }));
        if (it.label) {
          const name = haloText({ class: 'closed-name', x: 12, y: 4 });
          name.textContent = it.label;
          g.append(name.node);
        }
        closureMarkLayer.append(g);
        closureMarks.push({ g, x: at[0], y: at[1] });
      }
      placeClosureMarks();
    },

    // A line's load profile (sidePanel.js): { code, widths: [segment × 2 + direction], 0–1 of
    // the busiest,
    // titles likewise (hover text), focus: a segment to keep while the rest fade, or null }.
    // null takes the bands away.
    showLoad(spec) {
      if (!spec) {
        loadLayer.replaceChildren();
        load = null;
        return;
      }
      if (!load || load.code !== spec.code) {
        loadLayer.replaceChildren();
        const d = drawn.find((x) => x.line.code === spec.code);
        if (!d) {
          load = null;
          return;
        }
        const els = d.segs.map((_, i) =>
          (d.line.loop ? [0] : [0, 1]).map(() => {
            const e = el('polyline', { class: 'load-band', stroke: d.line.color, 'data-seg': i });
            e.append(el('title'));
            loadLayer.append(e);
            return e;
          }),
        );
        load = { code: spec.code, d, els, widths: null, focus: undefined };
      }
      const moved = !load.widths || spec.widths.some((w, k) => Math.abs(w - load.widths[k]) > 0.003);
      load.widths = spec.widths;
      if (moved) placeLoad();
      load.els.forEach((pair, i) =>
        pair.forEach((e, dir) => {
          const text = spec.titles?.[i * 2 + dir] ?? '';
          if (e.firstChild.textContent !== text) e.firstChild.textContent = text;
        }),
      );
      if (spec.focus !== load.focus) {
        load.focus = spec.focus;
        loadLayer.classList.toggle('has-focus', spec.focus !== null);
        load.els.forEach((pair, i) => pair.forEach((e) => e.classList.toggle('on', i === spec.focus)));
      }
    },

    // Arrows between places: items [{ a: [x, y], b: [x, y], share (0–1 of the widest), dir
    // (0 or 1: its colour, .flow-0 / .flow-1), title }]; null takes them away.
    showFlows(items) {
      flowLayer.replaceChildren();
      flows = null;
      svg.classList.toggle('flows-mode', Boolean(items?.length));
      if (!items?.length) return;
      // Thin ones over wide ones.
      flows = [...items]
        .sort((x, y) => y.share - x.share)
        .map((it) => {
          const w = Math.max(1.5, it.share * FLOW_MAX);
          const g = el('g', { class: `flow flow-${it.dir}` });
          const casing = el('path', { class: 'flow-casing' });
          const body = el('path', { class: 'flow-body' });
          casing.style.strokeWidth = `${(w + 3).toFixed(1)}px`;
          body.style.strokeWidth = `${w.toFixed(1)}px`;
          const head = el('path', { class: 'flow-head' });
          const title = el('title');
          title.textContent = it.title ?? '';
          g.append(casing, body, head, title);
          flowLayer.append(g);
          return { a: it.a, b: it.b, w, els: [casing, body, head] };
        });
      placeFlows();
    },

    // Critical stretches (sim/critical.js): items [{ key, pts: [[x, y], ...] (the stretch's
    // track), level: 0–4 }] drawn over the faded lines, worst on top, thicker and (on the
    // light map) darker; focus: the key of one to ring. null takes them away.
    showCritical(items, focus = null) {
      criticalLayer.replaceChildren();
      svg.classList.toggle('critical-mode', Boolean(items));
      if (!items) return;
      const order = [...items].sort((a, b) => a.level - b.level || (a.key === focus) - (b.key === focus));
      for (const it of order) {
        const points = fmt(it.pts);
        const g = el('g', { class: `crit crit-${it.level}${it.key === focus ? ' focus' : ''}` });
        g.append(el('polyline', { class: 'crit-edge', points }), el('polyline', { class: 'crit-line', points }));
        criticalLayer.append(g);
      }
    },

    // venue: { name, x, y } for an event day, null to take it away.
    showEvent(venue) {
      eventLayer.replaceChildren();
      eventMark = null;
      if (!venue) return;
      const g = el('g', { class: 'event-mark' });
      const star = 'M0-6.5L1.9-2.1L6.6-1.9L2.9 1.1L4.1 5.7L0 3.1L-4.1 5.7L-2.9 1.1L-6.6-1.9L-1.9-2.1Z';
      const label = haloText({ class: 'event-name', x: 17, y: 5 });
      label.textContent = venue.name;
      label.setAttribute('font-size', 13);
      g.append(el('circle', { class: 'event-glow', r: 22 }), el('circle', { r: 12 }), el('path', { d: star }), label.node);
      eventLayer.append(g);
      eventMark = { g, x: venue.x, y: venue.y };
      placeClosureMarks();
    },

    // where: { x, y } of the person using the map, null to take the dot away.
    showHere(where) {
      hereLayer.replaceChildren();
      hereMark = null;
      if (!where) return;
      const g = el('g', { class: 'here-mark' });
      g.append(el('circle', { class: 'here-ring', r: 16 }), el('circle', { class: 'here-dot', r: 7 }));
      hereLayer.append(g);
      hereMark = { g, x: where.x, y: where.y };
      placeClosureMarks();
    },

    setFocusLine(code) {
      focusCode = code;
      applyFocus();
    },

    setHeatMap(on) {
      heatOn = on;
      for (const d of dots) heatFor(d);
    },

    setLandmarksVisible(on) {
      landmarkLayer.classList.toggle('is-hidden', !on);
    },

    // What the 3D view draws from (gl/layers.js, gl/labels.js): the lines' points and elements, the
    // stations' marks, the texts, and how the map shows them now.
    parts: {
      lines: lineEls, dots, badges, places: placeTexts, landmarks: landmarkMarks, overlay,
      hubs: HUB_RANK, zooms: ZOOM, landmarkZooms: { symbols: LANDMARK_ZOOM, names: LANDMARK_NAMES },
      get version() { return version; }, // how often the lines have changed shape
      get scaled() { return scaled; }, // … the zoom has changed
      get counted() { return counted; }, // … the people waiting have
      get gap() { return lineGap; },
      get widths() { return cssLw ? lw / cssLw : 1; }, // the lines' widths now, by what the css says
      get upp() { return upp; },
      get placedUpp() { return placedUpp; }, // the one the sizes of the elements were set for
      get zoom() { return zoom; },
      get selected() { return selectedId; },
      get focus() { return focusCode; },
      shows: (d) => !stationHidden(d.s) && !d.merged && Boolean(showDot(d)),
      lineHidden: (code) => hiddenLines.has(code),
      stationHidden,
      countShows,
      crowdKind: (d) => (d.level >= 1 ? 'crowded' : d.level >= BUSY_LEVEL ? 'busy' : ''),
      nameSize: (d) => nameFont(d.s),
      baseName,
      mainTypes: MAIN_TYPES,
    },

    // Whether the page draws the map: while the 3D view does, no names and counts are laid out here
    // (they are at the next setScale).
    setSeen(on) {
      seen = on;
      laidOutAt = null;
    },

    // Where basemap.js puts its tiles.
    tileLayers: { under: tilesUnder, mid: tilesMid, over: tilesOver },

    setPlacesVisible(on) {
      placeLayer.classList.toggle('is-hidden', !on);
    },

    // counts: Map(stationId -> waiting), levels: Map(stationId -> crowd level, 1 = full train).
    setCrowding(counts, levels) {
      for (const d of dots) {
        const count = counts.get(d.s.id) ?? 0;
        const level = levels.get(d.s.id) ?? 0;
        if (count === d.count && level === d.level) continue;
        d.count = count;
        d.level = level;
        counted++;
        const color = crowdColor(level) ?? '';
        if (color !== d.color) d.dot.style.fill = d.color = color;
        updateCount(d);
        heatFor(d);
      }
    },

    setSelected(id) {
      if (selectedId) groups.get(selectedId)?.classList.remove('selected');
      selectedId = id;
      if (id) groups.get(id)?.classList.add('selected');
      placePulse();
      layoutNames(); // (its name shows at any zoom)
    },

    // rough: only what the 3D view draws from (viewport.js follow).
    setScale(unitsPerPixel, zoomLevel = 1, rough = false) {
      const zoomChanged = Math.abs(zoomLevel - zoom) > 1e-9 || unitsPerPixel !== upp;
      upp = unitsPerPixel;
      zoom = zoomLevel;
      svg.classList.toggle('zoom-far', zoom < ZOOM.regularStations);
      svg.classList.toggle('zoom-plain', zoom < PLAIN_ZOOM);
      svg.classList.toggle('zoom-unnamed', zoom < ZOOM.allNames);
      split = zoom >= ZOOM.splitTracks;
      svg.classList.toggle('tracks-split', split);
      const w = Math.round(lineWidth(zoom) * 4) / 4;
      if (w !== lw) {
        lw = w;
        lineGap = lw + SHARED_EDGE;
      }
      scaled++;
      for (const d of dots) d.r = radiusFor(d.s, lw, zoom < PLAIN_ZOOM, d.terminal);
      svg.classList.toggle('zoom-close', zoom >= ZOOM.reliefUntil);
      if (rough) {
        dots.forEach(sizeDot);
        mergeDots();
        return;
      }
      placedUpp = upp;
      if (lw !== cssLw) {
        cssLw = lw;
        svg.style.setProperty('--lw', lw);
      }
      dots.forEach(placeDot);
      placePulse();
      for (const c of constructionStops) c.setAttribute('r', 3.5 * upp);
      for (const d of dots) {
        d.hit.setAttribute('r', Math.max(Math.max(d.hx, d.hy) + 4, d.r + 5, RADIUS.hitMin) * upp);
        if (seen && d.label) placeCount(d);
        updateCount(d);
      }
      for (const spot of heatSpots.values()) spot.c.setAttribute('r', spot.px * upp);
      placeRingLabels();
      placeLandmarks();
      placeFoam();
      routeMarkers();
      sizeDraft();
      placeClosureMarks();
      placeLoad(); // bands keep their width and place beside the line on screen
      placeFlows();
      // Lines on shared track keep a constant on-screen gap.
      for (const { d, els } of lineEls) {
        if (!d.shifted) continue;
        const pts = pointsFor(d, upp);
        for (const e of els) e.setAttribute('points', pts);
      }
      for (const e of hitLayer.children) e.style.strokeWidth = `${LINE_HIT}px`;
      // Place names keep a constant on-screen size; districts fade out when close.
      placeLayer.classList.toggle('close-up', zoom >= ZOOM.districtsUntil);
      for (const p of placeTexts) {
        p.t.setAttribute('font-size', p.size * upp);
        p.t.setAttribute('letter-spacing', p.spacing * upp);
        if (p.angle) p.t.setAttribute('transform', `rotate(${p.angle} ${p.x} ${p.y})`);
      }
      if (zoomChanged || laidOutAt === null || Math.abs(zoom / laidOutAt - 1) > 0.02) layoutNames();
      else if (seen) drawNames();
    },
  };
  return api;
}
