// Lines on the ground for the 3D view: strips of triangles built once from their points. The shader
// gives them their width, their place beside other lines on shared track, dashes and round ends, all
// in px, so nothing is built again while the map zooms.
//
// createStrips(gl) -> { batch() }; a batch: start(row), to(x, y, lane), stop({ closed }) (-> how long it
// is), then done(); style(row, { color, width, metres, dash, gap, round, move, upTo }) and draw(ways).
// row: which line of the batch's style table a strip has (several strips can share one).

import { buffer, EDGE, program, vertexArray } from './gl.js';

const FLOATS = 9; // a vertex: x, y, out x, out y, side, lane, along, cap, row
const SHARP = 0.2; // cosine of a turn: sharper ones end the strip and start another, both ends round
const TEXELS = 3; // a style: color; width px, width in map units, moved aside px, round ends; dash, gap, drawn up to
const GROWN = 10; // where the last of these is: a line that draws itself

const VERTEX = `
layout(location = 0) in vec2 a_at;
layout(location = 1) in vec2 a_out;  // to the left of the way it goes; longer in a bend
layout(location = 2) in vec4 a_way;  // which side (-1, 1), lane, way along (map units), end (-1, 0, 1)
layout(location = 3) in float a_row;
uniform highp sampler2D u_styles;
uniform vec4 u_ways;                 // px between lanes, scale of the widths, first row, opacity
uniform vec3 u_hard;                 // 1: no soft edge (each pixel is drawn once); only this row (-1: all); 1: gone where the data end
flat out vec4 v_color;
flat out vec4 v_line;                // half the width, dash, gap (px), round ends
flat out float v_end;                // px along it is drawn to
out vec3 v_p;                        // px across, along, past an end
out vec2 v_at;
void main() {
  int row = int(a_row + u_ways.z + .5);
  vec4 color = texelFetch(u_styles, ivec2(0, row), 0);
  vec4 wide = texelFetch(u_styles, ivec2(1, row), 0);
  vec4 dash = texelFetch(u_styles, ivec2(2, row), 0);
  float upp = view.z;
  float w = (cam * vec4((a_at + view.xy) / upp, 0., 1.)).w;
  float px = near(max(w, .05));
  float half_ = .5 * (wide.x * u_ways.y + wide.y / upp);
  // Never thinner than about a pixel on the screen: fainter instead.
  float least = .55 / px;
  color.a *= u_ways.w * min(1., half_ / least);
  half_ = max(half_, least);
  float reach = half_ + 1.2 / px;
  float past = wide.w > .5 ? reach : 0.;
  vec2 at = a_at + a_out * (a_way.y * u_ways.x + wide.z + a_way.x * reach) * upp;
  at += vec2(-a_out.y, a_out.x) * a_way.w * past * upp;
  gl_Position = place(at, 0.);
  v_at = at;
  if (color.a < .002 || (u_hard.y >= 0. && abs(u_hard.y - a_row) > .5)) gl_Position = vec4(2., 2., 2., 1.);
  v_color = color;
  v_line = vec4(half_, dash.xy, wide.w);
  v_end = dash.z > 0. ? dash.z / upp : 1e9;
  v_p = vec3(a_way.x * reach, a_way.z / upp + a_way.w * past, abs(a_way.w) * past);
}`;

const PIECE = `
flat in vec4 v_color;
flat in vec4 v_line;
flat in float v_end;
in vec3 v_p;
in vec2 v_at;
uniform vec3 u_hard;
${EDGE}
void main() {
  if (v_p.y > v_end) discard;
  float half_ = v_line.x;
  float d = length(vec2(v_p.x, v_p.z));
  float soft = max(fwidth(v_p.x), 1e-4);
  float a = clamp((half_ - d) / soft + .5, 0., 1.);
  if (v_line.y > 0.) {
    float every = v_line.y + v_line.z;
    float t = mod(v_p.y, every);
    float step_ = fwidth(v_p.y);
    float off = t < v_line.y ? 0. : min(t - v_line.y, every - t);
    float on = v_line.w > .5
      ? clamp((half_ - length(vec2(v_p.x, off))) / max(soft, step_ * .7) + .5, 0., 1.)
      : a * clamp(.5 - off / max(step_, 1e-4) + (t < v_line.y ? .5 : 0.), 0., 1.);
    // (dashes too small to tell apart: an even grey)
    float even = a * min(1., (v_line.y + (v_line.w > .5 ? half_ : 0.)) / every);
    a = mix(on, even, smoothstep(.22, .5, step_ / every));
  }
  if (u_hard.x > .5) {
    if (a < .5) discard;
    a = 1.;
  }
  a *= v_color.a * (1. - u_hard.z * outside(v_at));
  if (a < .003) discard;
  color = vec4(hazed(v_color.rgb) * a, a);
}`;

export function createStrips(gl) {
  const paint = program(gl, VERTEX, PIECE);

  function batch() {
    let v = new Float32Array(FLOATS * 2048);
    let n = 0; // vertices
    let ix = new Uint32Array(4096);
    let m = 0; // indices
    let count = 0; // of them, on the graphics card
    let vao = null;
    let points = null;
    let index = null;
    // The strip being made.
    let xs = new Float64Array(1024);
    let ys = new Float64Array(1024);
    let ls = new Float32Array(1024);
    let k = 0;
    let row = 0;
    // Its styles: as they should be, and as they are now on the way there.
    let want = new Float32Array(TEXELS * 4 * 16);
    let now = new Float32Array(TEXELS * 4 * 16);
    let rows = 0;
    let table = null;
    let tableRows = 0;
    let moving = true;

    function pair(x, y, ox, oy, lane, along, cap) {
      if ((n + 2) * FLOATS > v.length) {
        const more = new Float32Array(v.length * 2);
        more.set(v);
        v = more;
      }
      for (let side = -1; side <= 1; side += 2) {
        const o = n++ * FLOATS;
        v[o] = x;
        v[o + 1] = y;
        v[o + 2] = ox;
        v[o + 3] = oy;
        v[o + 4] = side;
        v[o + 5] = lane;
        v[o + 6] = along;
        v[o + 7] = cap;
        v[o + 8] = row;
      }
    }
    // The last pair of vertices joined to the one before it.
    function join() {
      if (m + 6 > ix.length) {
        const more = new Uint32Array(ix.length * 2);
        more.set(ix);
        ix = more;
      }
      const a = n - 4;
      ix[m++] = a;
      ix[m++] = a + 1;
      ix[m++] = a + 2;
      ix[m++] = a + 1;
      ix[m++] = a + 3;
      ix[m++] = a + 2;
    }

    const b = {
      clear() {
        n = m = 0;
      },
      start(r) {
        row = r;
        k = 0;
      },
      to(x, y, lane = 0) {
        if (k && Math.abs(xs[k - 1] - x) < 1e-3 && Math.abs(ys[k - 1] - y) < 1e-3 && ls[k - 1] === lane) return;
        if (k === xs.length) {
          const grow = (from, To) => {
            const more = new To(from.length * 2);
            more.set(from);
            return more;
          };
          xs = grow(xs, Float64Array);
          ys = grow(ys, Float64Array);
          ls = grow(ls, Float32Array);
        }
        xs[k] = x;
        ys[k] = y;
        ls[k++] = lane;
      },
      stop({ closed = false } = {}) {
        if (closed && k > 1 && Math.abs(xs[0] - xs[k - 1]) < 1e-3 && Math.abs(ys[0] - ys[k - 1]) < 1e-3) k--;
        if (k < 2) {
          // (a dot: a stroke of no length still has its round ends)
          if (k === 1) {
            pair(xs[0], ys[0], 0, -1, ls[0], 0, -1);
            pair(xs[0], ys[0], 0, -1, ls[0], 0, 1);
            join();
          }
          return 0;
        }
        const last = closed ? k : k - 1;
        let along = 0;
        let [px, py] = [0, 0]; // the way it came
        if (closed) {
          const dx = xs[0] - xs[k - 1];
          const dy = ys[0] - ys[k - 1];
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          [px, py] = [dx / len, dy / len];
        }
        for (let i = 0; i <= last; i++) {
          const at = i % k;
          const x = xs[at];
          const y = ys[at];
          const lane = ls[at];
          let [qx, qy, len] = [0, 0, 0]; // the way it goes on
          const more = i < last || closed;
          if (more) {
            const to = (at + 1) % k;
            const dx = xs[to] - x;
            const dy = ys[to] - y;
            len = Math.sqrt(dx * dx + dy * dy);
            if (len > 0) [qx, qy] = [dx / len, dy / len];
            else [qx, qy] = i || closed ? [px, py] : [1, 0];
          }
          if (i === 0 && !closed) {
            pair(x, y, qy, -qx, lane, along, -1);
            pair(x, y, qy, -qx, lane, along, 0);
            join();
          } else if (!more) {
            pair(x, y, py, -px, lane, along, 0);
            join();
            pair(x, y, py, -px, lane, along, 1);
            join();
          } else {
            const cos = px * qx + py * qy;
            if (cos < SHARP) {
              pair(x, y, py, -px, lane, along, 0);
              if (i) {
                join();
                pair(x, y, py, -px, lane, along, 1);
                join();
              }
              if (i < last) {
                pair(x, y, qy, -qx, lane, along, -1);
                pair(x, y, qy, -qx, lane, along, 0);
                join();
              }
            } else {
              const f = 1 / (1 + cos);
              pair(x, y, (py + qy) * f, -(px + qx) * f, lane, along, 0);
              if (i) join();
            }
          }
          along += len;
          [px, py] = [qx, qy];
        }
        return along;
      },
      // Its points to the graphics card.
      done() {
        count = m;
        if (!m) return;
        if (!points) {
          points = buffer(gl, null);
          index = buffer(gl, null, { index: true });
          vao = vertexArray(gl, [{ buffer: points, stride: FLOATS * 4, attributes: [[0, 2, 0], [1, 2, 8], [2, 4, 16], [3, 1, 32]] }], index);
        }
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, points);
        gl.bufferData(gl.ARRAY_BUFFER, v.subarray(0, n * FLOATS), gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix.subarray(0, m), gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      },
      // color: [r, g, b, a]; width px or metres (map units); dash and gap px; move px aside; round ends;
      // upTo: only so far along (map units, 0 all of it), growing there from what it was.
      style(r, { color, width = 0, metres = 0, move = 0, round = true, dash = 0, gap = 0, upTo = 0 }, { at = false } = {}) {
        const o = r * TEXELS * 4;
        if (o + TEXELS * 4 > want.length) {
          for (const old of ['want', 'now']) {
            const from = old === 'want' ? want : now;
            const more = new Float32Array(Math.max(from.length * 2, o + TEXELS * 4));
            more.set(from);
            if (old === 'want') want = more;
            else now = more;
          }
        }
        const fresh = r >= rows;
        const to = [color[0], color[1], color[2], color[3], width, metres, move, round ? 1 : 0, dash, gap, upTo, 0];
        for (let i = 0; i < 12; i++) {
          if (want[o + i] === to[i] && !fresh) continue;
          want[o + i] = to[i];
          // (what isn't a color or a width changes at once; so does the color of one unseen)
          if (at || fresh || (i > 4 && !(i === GROWN && upTo > 1)) || (i < 3 && now[o + 3] < 0.01)) now[o + i] = to[i];
          moving = true;
        }
        rows = Math.max(rows, r + 1);
      },
      rows: () => rows,
      // Its styles go a little of the way to what they should be; true while they still do.
      step(dt) {
        if (!moving) return false;
        moving = false;
        const f = 1 - Math.exp(-dt / 70);
        const g = 1 - Math.exp(-dt / 220);
        for (let i = 0; i < rows * 12; i++) {
          const d = want[i] - now[i];
          if (d === 0) continue;
          if (Math.abs(d) < 0.004) now[i] = want[i];
          else {
            now[i] += d * (i % (TEXELS * 4) === GROWN ? g : f);
            moving = true;
          }
        }
        gl.activeTexture(gl.TEXTURE0);
        if (!table || rows > tableRows) {
          if (table) gl.deleteTexture(table);
          table = gl.createTexture();
          tableRows = Math.max(16, rows);
          gl.bindTexture(gl.TEXTURE_2D, table);
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, TEXELS, tableRows);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.bindTexture(gl.TEXTURE_2D, table);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXELS, rows, gl.RGBA, gl.FLOAT, now.subarray(0, rows * 12));
        return moving;
      },
      any: () => count > 0,
      draw({ gap = 0, scale = 1, from = 0, alpha = 1, hard = false, only = -1, ends = false } = {}) {
        if (!count || !table) return;
        paint.use();
        paint.set({ u_ways: [gap, scale, from, alpha], u_hard: [hard ? 1 : 0, only, ends ? 1 : 0] });
        paint.sampler('u_styles', 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, table);
        gl.bindVertexArray(vao);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
      },
      free() {
        if (points) {
          gl.deleteBuffer(points);
          gl.deleteBuffer(index);
          gl.deleteVertexArray(vao);
        }
        if (table) gl.deleteTexture(table);
        points = table = null;
        count = 0;
      },
    };
    return b;
  }

  return { batch };
}
