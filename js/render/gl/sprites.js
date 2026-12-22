// Names, numbers, badges and signs for the 3D view: each drawn once with a 2D canvas into one big
// texture, then stood upright on the map at its place, the same size wherever it is. Names that would
// lie over one another give way to the more important one, and come and go gradually.
//
// createSprites(gl) -> { set(group, items), layout(camera), step(dt), draw(level, …) }
//   item: { id, x, y (from the map's fixed point), up (px), key, w, h (px), paint(ctx) (its middle at
//     0, 0), dx, dy (px from its place to its middle), rank (the higher first), solid: always shown,
//     room: px kept free around it, far: how far off it is still shown (1 at the middle of the view),
//     level: 0 under the lines, 1 under the vehicles, 2 over everything (the usual) }

import { buffer, instances, program, vertexArray } from './gl.js';

const SIDE = 2048;
const PAD = 1; // device px kept free around each
const WORDS = 10;

const VERTEX = `
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_at;     // from the map's fixed point; px up; opacity
layout(location = 2) in vec4 a_box;    // px on the screen from there: left, top, width, height
layout(location = 3) in vec4 a_from;
uniform vec2 u_snap;                   // 1: to whole pixels (nothing moves)
out vec2 v_uv;
out float v_alpha;
void main() {
  vec4 p = place(a_at.xy, a_at.z);
  vec2 at = vec2(p.x / p.w * .5 + .5, .5 - p.y / p.w * .5) * size.xy + a_box.xy;
  if (u_snap.x > .5) at = floor(at * view.w + .5) / view.w;
  at += a_corner * a_box.zw;
  gl_Position = vec4(at.x / size.x * 2. - 1., 1. - at.y / size.y * 2., 0., 1.);
  if (p.w <= .02 || a_at.w < .01) gl_Position = vec4(2., 2., 2., 1.);
  v_uv = mix(a_from.xy, a_from.zw, a_corner);
  v_alpha = a_at.w;
}`;
const PIECE = `
uniform sampler2D u_sheet;
in vec2 v_uv;
in float v_alpha;
void main() {
  color = texture(u_sheet, v_uv) * v_alpha;
}`;

// The sheet: rows of pictures as high as one another, and where each is.
function createSheet(gl, dpr) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, SIDE, SIDE);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const places = new Map(); // key -> { u0, v0, u1, v1 }, or null: no room
  let rows = []; // { y, h, x }
  let bottom = 0;
  return {
    texture,
    dpr,
    clear() {
      places.clear();
      rows = [];
      bottom = 0;
    },
    get(key, w, h, paint) {
      const known = places.get(key);
      if (known !== undefined) return known;
      const pw = Math.min(canvas.width, Math.ceil(w * dpr) + 2 * PAD);
      const ph = Math.min(canvas.height, Math.ceil(h * dpr) + 2 * PAD);
      const high = Math.ceil(ph / 6) * 6;
      let row = rows.find((r) => r.h === high && r.x + pw <= SIDE);
      if (!row) {
        if (bottom + high > SIDE) return null; // (full: started again by the caller)
        rows.push((row = { y: bottom, h: high, x: 0 }));
        bottom += high;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pw, ph);
      ctx.setTransform(dpr, 0, 0, dpr, PAD + (w * dpr) / 2, PAD + (h * dpr) / 2);
      ctx.globalAlpha = 1;
      paint(ctx);
      // (an array, not the canvas: a part of one isn't taken by every browser)
      const pixels = ctx.getImageData(0, 0, pw, ph);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, row.x, row.y, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      const at = {
        u0: (row.x + PAD) / SIDE, v0: (row.y + PAD) / SIDE,
        u1: (row.x + PAD + w * dpr) / SIDE, v1: (row.y + PAD + h * dpr) / SIDE,
      };
      row.x += pw;
      places.set(key, at);
      return at;
    },
  };
}

export function createSprites(gl, dpr) {
  const paint = program(gl, VERTEX, PIECE);
  const corners = buffer(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
  const data = instances(gl, WORDS, 512);
  const vao = vertexArray(gl, [
    { buffer: corners, stride: 8, attributes: [[0, 2, 0]] },
    { buffer: data.buffer, stride: WORDS * 4, each: 1, attributes: [[1, 4, 0], [2, 4, 16], [3, 4, 32, gl.UNSIGNED_SHORT, true]] },
  ]);
  let sheet = createSheet(gl, dpr);
  const groups = new Map(); // name -> Map(id -> { item, seen (its opacity), want })
  let gone = []; // items taken away, fading
  let order = null; // every item, the most important first

  const all = () => {
    if (!order) {
      order = [...groups.values()].flatMap((g) => [...g.values()]);
      order.sort((a, b) => (b.item.rank ?? 0) - (a.item.rank ?? 0));
    }
    return order;
  };

  return {
    // The device pixels a css pixel changed: everything is drawn again.
    sharpness(to) {
      if (to === sheet.dpr) return;
      gl.deleteTexture(sheet.texture);
      sheet = createSheet(gl, to);
    },
    repaint: () => sheet.clear(),
    // What a group of them is now.
    set(name, items) {
      const was = groups.get(name) ?? new Map();
      const now = new Map();
      for (const item of items) {
        const e = was.get(item.id);
        now.set(item.id, e ? Object.assign(e, { item }) : { item, seen: 0, want: item.solid ? 1 : 0 });
        was.delete(item.id);
      }
      for (const e of was.values()) if (e.seen > 0.05) gone.push(Object.assign(e, { want: 0 }));
      groups.set(name, now);
      order = null;
    },
    // Which are shown: the more important first, each where it touches none shown already.
    // camera.at(x, y, up) -> [px, px, how far] or null when out of view.
    layout(camera, { w, h }) {
      const CELL = 48;
      const cells = new Map();
      const boxes = (x0, y0, x1, y1, fn) => {
        for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
          for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) if (fn(i * 4096 + j)) return true;
        }
        return false;
      };
      for (const e of all()) {
        const { item } = e;
        const p = camera.at(item.x, item.y, item.up ?? 0);
        e.want = 0;
        if (!p || p[2] > (item.far ?? 9)) continue;
        const room = (item.room ?? 3) + (e.seen > 0.5 ? 0 : 2); // (one shown stays more easily)
        const x0 = p[0] + (item.dx ?? 0) - item.w / 2 - room;
        const y0 = p[1] + (item.dy ?? 0) - item.h / 2 - room * 0.5;
        const [x1, y1] = [x0 + item.w + 2 * room, y0 + item.h + room];
        if (x1 < 0 || y1 < 0 || x0 > w || y0 > h) continue;
        const box = [x0, y0, x1, y1];
        const over = boxes(x0, y0, x1, y1, (k) => cells.get(k)?.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]));
        if (over && !item.solid) continue;
        e.want = 1;
        if (item.light) continue; // (nothing keeps off it)
        boxes(x0, y0, x1, y1, (k) => {
          const c = cells.get(k);
          if (c) c.push(box);
          else cells.set(k, [box]);
          return false;
        });
      }
    },
    // dt: ms since the last frame. True while some are still coming or going.
    step(dt) {
      const f = 1 - Math.exp(-dt / 90);
      let moving = false;
      const step = (e) => {
        const d = e.want - e.seen;
        if (Math.abs(d) < 0.02) e.seen = e.want;
        else {
          e.seen += d * f;
          moving = true;
        }
      };
      for (const e of all()) step(e);
      for (const e of gone) step(e);
      gone = gone.filter((e) => e.seen > 0.02);
      return moving;
    },
    // Those of one level. still: nothing moves.
    draw(level, { still, alpha = 1 } = {}) {
      const write = () => {
        data.clear();
        const list = [...gone, ...all()];
        // (the least important first, the others over them)
        for (let i = list.length - 1; i >= 0; i--) {
          const { item, seen } = list[i];
          if (seen < 0.02 || (item.level ?? 2) !== level) continue;
          const at = sheet.get(item.key, item.w, item.h, item.paint);
          if (!at) return false;
          const o = data.next();
          const { f: v, u } = data;
          v[o] = item.x;
          v[o + 1] = item.y;
          v[o + 2] = item.up ?? 0;
          v[o + 3] = seen * (item.alpha ?? 1) * alpha;
          v[o + 4] = (item.dx ?? 0) - item.w / 2;
          v[o + 5] = (item.dy ?? 0) - item.h / 2;
          v[o + 6] = item.w;
          v[o + 7] = item.h;
          u[o + 8] = (Math.round(at.u0 * 65535) + Math.round(at.v0 * 65535) * 65536) >>> 0;
          u[o + 9] = (Math.round(at.u1 * 65535) + Math.round(at.v1 * 65535) * 65536) >>> 0;
        }
        return true;
      };
      if (!write()) {
        sheet.clear();
        write();
      }
      if (!data.n) return;
      data.send();
      paint.use();
      paint.set({ u_snap: [still ? 1 : 0, 0] });
      paint.sampler('u_sheet', 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sheet.texture);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.n);
    },
  };
}

// ---- Texts
const FACE = '-apple-system, system-ui, "Segoe UI", Roboto, sans-serif';
let ruler = null;
const widths = new Map();
export function textWidth(text, size, weight = 700, style = '') {
  const key = `${style}${weight} ${size}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    ruler ??= document.createElement('canvas').getContext('2d');
    ruler.font = `${style}${weight} ${size}px ${FACE}`;
    if (widths.size > 8000) widths.clear();
    widths.set(key, (w = ruler.measureText(text).width));
  }
  return w;
}
// A text with a halo, its middle at 0, 0: { key, w, h, paint } for an item.
export function textSprite(text, { size, color, halo = null, haloWidth = 3.5, weight = 700, spacing = 0, italic = false }) {
  const style = italic ? 'italic ' : '';
  const w = Math.ceil(textWidth(text, size, weight, style) + spacing * text.length + haloWidth * 2 + 2);
  const h = Math.ceil(size * 1.35 + haloWidth);
  return {
    key: `t|${text}|${size}|${color}|${halo}|${haloWidth}|${weight}|${spacing}|${style}`,
    w, h,
    paint(ctx) {
      ctx.font = `${style}${weight} ${size}px ${FACE}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round';
      const y = size * 0.36;
      const draw = (how) => {
        let x = -(w - haloWidth * 2 - 2) / 2;
        if (!spacing) return ctx[how](text, x, y);
        // (each letter on its own: canvas letter spacing isn't in every browser)
        for (const letter of text) {
          ctx[how](letter, x, y);
          x += textWidth(letter, size, weight, style) + spacing;
        }
      };
      if (halo) {
        ctx.strokeStyle = halo;
        ctx.lineWidth = haloWidth;
        draw('strokeText');
      }
      ctx.fillStyle = color;
      draw('fillText');
    },
  };
}
