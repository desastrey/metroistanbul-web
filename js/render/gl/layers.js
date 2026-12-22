// What the flat map draws in SVG over the ground, for the 3D view: the lines from their points
// (mapRenderer.js parts), every other layer read from its elements (reader.js) whenever it changes.
// Each is strips, areas, round marks, pictures and signs, drawn in the order the map has them.
//
// createLayers(gl, { svg, parts, fixed, strips, shapes, ground, sprites, reader, picture, redraw }) ->
//   { note(records, root), restyle(), relight(), refresh(), step(dt), draw(…), tracks(…), … }

import { texture } from './gl.js';

// Not read: drawn by the scene itself, by labels.js, or only there to be pressed.
const APART = ['water', 'places', 'light', 'lines', 'line-glows', 'line-hits', 'stations', 'diagram-names', 'names', 'line-badges', 'crowd-labels', 'scene-probe', 'ground-hit'];
const KINDS = 3; // rows of a line in the batch of tracks: its edge or casing, itself, the gap between its two tracks
// Signs that aren't always there, over everything: the depots' give way, landmarks are under the vehicles.
const SIGNS = {
  'depot-marks': { rank: 1005, room: 1, far: 1.8 },
  landmarks: { solid: true, light: true, rank: 200, level: 1, far: 2.2 },
};
const HEAT = { 'heat-low': [0.96, 0.77, 0.09, 1], 'heat-mid': [0.94, 0.54, 0.14, 1], 'heat-high': [0.9, 0.22, 0.23, 1] };

export function createLayers(gl, { svg, parts, fixed, strips, shapes, ground, sprites, reader, picture, skip, redraw }) {
  const { overlay } = parts;
  let list = []; // [{ el, name, batch, marks, areas, pictures, parked, dirty }] in the map's order
  let order = true; // the list itself is to be made again
  let everything = true; // all of them have to be read again
  let lit = false; // the light of the hour is another: the lines' glow and the stations
  const dirty = new Set(); // what else changed: 'lines', 'stations', 'names', 'counts', 'places', 'ground', 'root'
  const pictures = new Map(); // address -> { texture, used }
  let reads = 0;

  // ---- The lines
  const tracks = strips.batch();
  const glows = strips.batch();
  const marks = shapes.list(512); // the stations
  let drawnVersion = -1;
  let drawnScale = -1;
  let drawnCount = -1;
  function linePoints() {
    if (drawnVersion === parts.version) return;
    drawnVersion = parts.version;
    tracks.clear();
    glows.clear();
    parts.lines.forEach(({ d, els }, i) => {
      const strip = (batch, row) => {
        batch.start(row);
        d.segs.forEach(({ pts, o }, s) => {
          for (let k = s ? 1 : 0; k < pts.length; k++) batch.to(pts[k][0] - fixed.x, pts[k][1] - fixed.y, o);
        });
        lengths[i] = batch.stop();
      };
      if (els[0].classList.contains('line-glow')) for (let k = 0; k < 2; k++) strip(glows, i * 2 + k);
      for (let k = 0; k < KINDS; k++) strip(tracks, i * KINDS + k);
    });
    tracks.done();
    glows.done();
  }
  const NOTHING = 0.001; // of a line that draws itself, before it does (map units)
  const UNSEEN = { color: [0, 0, 0, 0], width: 0, upTo: NOTHING };
  const lengths = []; // of the lines, in their order
  const strokeStyle = (l, alpha = 1, k = 1) => ({
    color: [l.stroke[0], l.stroke[1], l.stroke[2], l.stroke[3] * alpha],
    width: l.fixed ? l.width : 0,
    metres: l.fixed ? 0 : l.width * k,
    round: l.round,
    dash: l.dash?.[0] ?? 0,
    gap: l.dash?.[1] ?? 0,
  });
  function lineStyles(at) {
    const first = parts.lines[0]?.els;
    if (!first) return;
    const groups = { glow: null, track: null };
    for (const { els } of parts.lines) {
      for (const e of els) {
        if (e.classList.contains('line-glow')) groups.glow ??= reader.look(e.parentNode, 'lines') ?? { alpha: 0 };
        else if (e.classList.contains('line')) groups.track ??= reader.look(e.parentNode, 'lines') ?? { alpha: 0 };
      }
      if (groups.glow && groups.track) break;
    }
    parts.lines.forEach(({ els }, i) => {
      const glow = els.filter((e) => e.classList.contains('line-glow'));
      const own = els.filter((e) => e.classList.contains('line'));
      const put = (batch, row, e, group) => {
        const l = e && group?.alpha ? reader.look(e, 'line') : null;
        batch.style(row, l ? { ...strokeStyle(l, l.alpha * group.alpha), upTo: l.grows ? lengths[i] : 0 } : UNSEEN, { at });
      };
      for (let k = 0; k < 2; k++) put(glows, i * 2 + k, glow[k], groups.glow);
      for (let k = 0; k < KINDS; k++) put(tracks, i * KINDS + k, own[k], groups.track);
    });
  }

  // ---- The stations' marks
  let chosen = null; // the one selected: { x, y, r, color }, rings spread from it
  function stations() {
    marks.clear();
    chosen = null;
    const group = reader.look(parts.dots[0]?.g.parentNode ?? svg, 'svg');
    if (group) {
      for (const d of parts.dots) {
        if (d.merged || parts.stationHidden(d.s)) continue;
        const g = reader.look(d.g, 'stations');
        const l = g && reader.look(d.dot, d.g.getAttribute('class'));
        if (!l) continue;
        const [ux, uy] = d.pill ? d.pill.axis : [0, 0];
        marks.add(d.s.x - fixed.x, d.s.y - fixed.y, {
          r: d.r * l.bigger, fill: l.fill, edge: l.stroke, line: l.stroke[3] ? l.width : 0, alpha: group.alpha * g.alpha * l.alpha,
          half: d.pill ? ((d.pill.n - 1) / 2) * parts.gap : 0, dir: d.pill ? [-uy, ux] : null,
        });
        if (d.s.id === parts.selected) {
          const pulse = d.g.parentNode.querySelector('.pulse');
          const look = pulse && reader.look(pulse, 'pulses');
          if (look) chosen = { x: d.s.x - fixed.x, y: d.s.y - fixed.y, r: Math.max(d.hx, d.hy) + 3, color: look.stroke };
        }
      }
    }
    marks.send();
  }

  // ---- The others
  function structure() {
    order = false;
    const was = new Map(list.map((l) => [l.el, l]));
    list = [];
    for (const root of [svg, overlay]) {
      for (const el of root.children) {
        const name = el.getAttribute('class') ?? el.tagName;
        if (el.tagName === 'defs' || APART.some((c) => el.classList.contains(c))) continue;
        const l = was.get(el) ?? { el, name, batch: strips.batch(), marks: shapes.list(16), areas: [], pictures: [], parked: [], dirty: true };
        was.delete(el);
        list.push(l);
      }
    }
    for (const l of was.values()) {
      l.batch.free();
      l.marks.free();
      for (const { mesh } of l.areas) mesh.free();
      sprites.set(l.name, []);
    }
  }

  function readLayer(l) {
    l.dirty = false;
    reads++;
    const { batch } = l;
    batch.clear();
    l.marks.clear();
    for (const { mesh } of l.areas) mesh.free();
    l.areas = [];
    l.pictures = [];
    l.parked = [];
    const signs = [];
    const rows = new Map(); // a style -> its row
    const growing = new Map(); // the rows that draw themselves -> { style, how long }
    const areas = new Map(); // a color -> its shapes
    const upp = parts.placedUpp;
    const own = (points) => {
      const out = new Array(points.length);
      for (let i = 0; i < points.length; i += 2) {
        out[i] = points[i] - fixed.x;
        out[i + 1] = points[i + 1] - fixed.y;
      }
      return out;
    };
    const strip = (points, closed, look, alpha, k) => {
      const key = `${look.key}|${alpha}|${k}`;
      let row = rows.get(key);
      if (row === undefined) {
        rows.set(key, (row = rows.size));
        const style = strokeStyle(look, alpha, k);
        batch.style(row, look.grows ? { ...style, upTo: NOTHING } : style, { at: true });
        if (look.grows) growing.set(row, { style, long: 0 });
      }
      batch.start(row);
      for (let i = 0; i < points.length; i += 2) batch.to(points[i], points[i + 1]);
      const long = batch.stop({ closed });
      const g = growing.get(row);
      if (g) g.long = Math.max(g.long, long);
    };
    const area = (rings, color, alpha) => {
      const key = `${color}|${alpha}`;
      const a = areas.get(key);
      if (a) a.shapes.push(rings);
      else areas.set(key, { color: [color[0], color[1], color[2], color[3] * alpha], shapes: [rings] });
    };
    const round = (x, y, r) => Array.from({ length: 96 }, (_, i) => (i % 2 ? y + r * Math.sin(((i - 1) / 96) * 2 * Math.PI) : x + r * Math.cos((i / 96) * 2 * Math.PI)));
    reader.read(l.el, {
      stroke(rings, look, alpha, k, el) {
        for (const { points, closed } of rings) {
          const p = own(points);
          if (el.classList.contains('depot-parked')) l.parked.push([p, look.stroke]);
          else strip(p, closed, look, alpha, k);
        }
      },
      fill(rings, look, alpha) {
        if (look.fill[3]) area(rings.filter((r) => r.length > 5).map(own), look.fill, alpha);
      },
      circle(x, y, r, look, alpha, el, onGround) {
        const [cx, cy] = [x - fixed.x, y - fixed.y];
        if (onGround || el.classList.contains('time-ring')) {
          const ring = round(cx, cy, r);
          if (look.fill[3]) area([ring], look.fill, alpha);
          if (look.stroke[3] && look.width) strip(ring, true, look, alpha, 1);
          return;
        }
        // (its size on the screen doesn't change with the zoom)
        const heat = look.paint && HEAT[/#(heat-\w+)/.exec(look.paint)?.[1]];
        l.marks.add(cx, cy, heat ? { r: r / upp, fill: heat, alpha, soft: 2 } : { r: (r / upp) * look.bigger, fill: look.fill, edge: look.stroke, line: look.stroke[3] ? (look.fixed ? look.width : look.width / upp) : 0, alpha });
      },
      picture(href, [x, y, w, h], alpha) {
        l.pictures.push({ href, box: [x - fixed.x, y - fixed.y, w, h], alpha });
        load(href);
      },
      text(el, look, alpha) {
        const item = textItem(el, look, alpha, upp);
        if (item) signs.push(item);
      },
      sign(g, item) {
        if (skip(g)) return;
        signs.push({ ...item, x: item.x - fixed.x, y: item.y - fixed.y, ...(SIGNS[l.name.split(' ')[0]] ?? { solid: true, light: true, rank: 600 }) });
      },
    }, upp);
    batch.done();
    l.marks.send();
    for (const { color, shapes: list_ } of areas.values()) l.areas.push({ color, mesh: ground.mesh(...list_) });
    const ids = new Set();
    for (const s of signs) {
      while (ids.has(s.id)) s.id += '+';
      ids.add(s.id);
    }
    sprites.set(l.name, signs);
  }
  // A text of the map by itself, standing where it is written.
  function textItem(el, look, alpha, upp) {
    const ink = el.querySelector?.('.ink') ?? el;
    const halo = el.querySelector?.('.halo');
    const text = ink.textContent;
    if (!text) return null;
    const cs = getComputedStyle(ink);
    const size = parseFloat(cs.fontSize) / upp;
    const [x, y] = [Number(ink.getAttribute('x')), Number(ink.getAttribute('y'))];
    const h = halo && getComputedStyle(halo);
    const item = parts.text(text, { size, color: cs.fill, weight: Number(cs.fontWeight) || 400, halo: h && h.stroke !== 'none' ? h.stroke : null, haloWidth: h ? parseFloat(h.strokeWidth) : 0 });
    const dx = { start: item.w / 2, middle: 0, end: -item.w / 2 }[cs.textAnchor] ?? 0;
    return { ...item, id: `${text}|${x.toFixed(1)}`, x: x - fixed.x, y: y - fixed.y, dx, dy: -size * 0.36, alpha, solid: true, rank: 950 };
  }
  function load(href) {
    const p = pictures.get(href);
    if (p) return;
    pictures.set(href, { texture: null });
    picture(href).then((pic) => {
      const q = pictures.get(href);
      if (!q || gl.isContextLost()) return;
      gl.activeTexture(gl.TEXTURE0);
      q.texture = texture(gl, pic);
      redraw();
    }).catch(() => {});
  }
  function unload() {
    const used = new Set(list.flatMap((l) => l.pictures.map((p) => p.href)));
    for (const [href, p] of pictures) {
      if (used.has(href)) continue;
      if (p.texture) gl.deleteTexture(p.texture);
      pictures.delete(href);
    }
  }

  // Which of the map's top groups an element is in.
  const topOf = (node, root) => {
    let n = node;
    while (n && n.parentNode !== root) n = n.parentNode;
    return n;
  };
  const APART_AS = { defs: 'ground', water: 'ground', light: 'ground', stations: 'stations', names: 'names', 'line-badges': 'names', 'crowd-labels': 'counts', places: 'places', 'diagram-names': 'places', lines: 'lines', 'line-glows': 'lines' };

  return {
    // What a MutationObserver saw, of the map (root) or its overlay.
    note(records, root) {
      let last = null;
      for (const r of records) {
        if (r.target === root) {
          if (r.type === 'childList') order = true;
          else dirty.add('root');
          continue;
        }
        if (r.target === last) continue;
        last = r.target;
        const top = topOf(r.target, root);
        if (!top) continue;
        const l = list.find((x) => x.el === top);
        if (l) l.dirty = true;
        else {
          const name = top.tagName === 'defs' ? 'defs' : top.classList && Object.keys(APART_AS).find((c) => top.classList.contains(c));
          if (name) dirty.add(APART_AS[name]);
        }
      }
    },
    // The css may be another: all of them are read again; whole: the elements too.
    restyle(whole = false) {
      everything = true;
      if (whole) order = true;
    },
    relight: () => (lit = true),
    // Whether the page's own element of the map changed (its classes, its style) since this was asked.
    rooted: () => dirty.delete('root'),
    // Brings everything up to date; returns what is left to do for labels.js and scene.js: a set, or null.
    // first: no gliding from one look to another.
    refresh(first = false) {
      if (order) structure();
      const restyled = everything;
      const moved = drawnVersion !== parts.version;
      const scaled = moved || drawnScale !== parts.scaled;
      const counted = drawnCount !== parts.counted;
      if (!restyled && !lit && !scaled && !counted && !dirty.size && !list.some((l) => l.dirty)) return null;
      const what = new Set(restyled ? ['lines', 'stations', 'names', 'counts', 'places', 'ground'] : dirty);
      if (lit) for (const k of ['lines', 'stations', 'ground']) what.add(k);
      if (scaled) for (const k of ['stations', 'names', 'counts']) what.add(k);
      if (counted) what.add('counts');
      if (restyled || lit) reader.begin();
      everything = lit = false;
      dirty.clear();
      drawnScale = parts.scaled;
      drawnCount = parts.counted;
      if (moved) linePoints();
      if (what.has('lines')) lineStyles(first);
      if (what.has('stations')) {
        stations();
        what.add('names'); // (which are left out for a more important one)
      }
      for (const l of list) {
        if (!l.dirty && !restyled) continue;
        readLayer(l);
        if (l.name.startsWith('landmarks')) what.add('ground');
      }
      unload();
      return what;
    },
    // The styles on their way to what they should be; true while they still are.
    step(dt) {
      let moving = tracks.step(dt);
      moving = glows.step(dt) || moving;
      for (const l of list) l.batch.step(dt);
      return moving;
    },
    // The lines (the tracks; also again where something stands before them), the glow under them.
    tracks: (alpha) => tracks.draw({ gap: parts.gap, scale: parts.widths, alpha }),
    glows: () => glows.draw({ gap: parts.gap, scale: parts.widths }),
    stations: (alpha) => shapes.draw(marks, { alpha }),
    // The layers one by one in the map's order: before(name) is called ahead of each.
    draw(before) {
      for (const l of list) {
        before(l.name);
        for (const p of l.pictures) {
          const t = pictures.get(p.href)?.texture;
          if (t) ground.lay(t, p.box, { alpha: p.alpha });
        }
        for (const { mesh, color } of l.areas) ground.fill(mesh, color);
        l.batch.draw();
        shapes.draw(l.marks);
      }
    },
    chosen: () => chosen,
    // The trains standing in the yards: add([x0, y0, x1, y1], color) each.
    parked(add) {
      for (const l of list) for (const [p, color] of l.parked) add(p, color);
    },
    reads: () => reads,
  };
}
