// Flat round shapes on the ground for the 3D view: discs, pills, rings, soft glows and small people,
// their size in px, drawn all at once from one list.
//
// createShapes(gl) -> { list(), draw(list, { alpha, soft }) }; list().add(x, y, { … }).

import { instances, packed, program, vertexArray, buffer } from './gl.js';

const WORDS = 11;

const VERTEX = `
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec2 a_at;
layout(location = 2) in vec2 a_dir;   // the way a pill lies
layout(location = 3) in vec4 a_size;  // half its straight part, radius, edge (px), px up
layout(location = 4) in vec4 a_fill;
layout(location = 5) in vec4 a_edge;
layout(location = 6) in float a_soft; // 0: a clean edge; 1: a glow; 2: a crowd's spot (css heat-*)
uniform vec2 u_all;                   // opacity, scale
out vec2 v_p;
flat out vec4 v_size;
flat out vec4 v_fill;
flat out vec4 v_edge;
flat out float v_soft;
void main() {
  float w = (cam * vec4((a_at + view.xy) / view.z, a_size.w, 1.)).w;
  float px = near(max(w, .05));
  vec4 s = vec4(a_size.xyz * u_all.y, a_soft);
  // (never smaller than a pixel or so on the screen)
  float least = .7 / px;
  float faint = min(1., s.y / least);
  s.y = max(s.y, least);
  float reach = s.y + s.z * .5 + 1.2 / px;
  v_p = vec2(a_corner.x * (s.x + reach), a_corner.y * reach);
  vec2 at = a_at + (a_dir * v_p.x + vec2(-a_dir.y, a_dir.x) * v_p.y) * view.z;
  gl_Position = place(at, a_size.w);
  v_size = s;
  v_fill = vec4(a_fill.rgb, a_fill.a * u_all.x * faint);
  v_edge = vec4(a_edge.rgb, a_edge.a * u_all.x * faint);
  v_soft = a_soft;
}`;
const PIECE = `
in vec2 v_p;
flat in vec4 v_size;
flat in vec4 v_fill;
flat in vec4 v_edge;
flat in float v_soft;
void main() {
  float d = length(vec2(max(abs(v_p.x) - v_size.x, 0.), v_p.y));
  if (v_soft > .5) {
    float f = clamp(1. - d / v_size.y, 0., 1.);
    // (the stops of the css gradients: .6 in the middle, .22 at 60 %, 0 at the edge)
    float a = v_soft > 1.5 ? (f > .4 ? mix(.22, .6, (f - .4) / .6) : f / .4 * .22) : f * f * (3. - 2. * f);
    a *= v_fill.a;
    color = vec4(hazed(v_fill.rgb) * a, a);
    return;
  }
  float soft = max(fwidth(d), 1e-4);
  float edge = v_edge.a > 0. ? v_size.z * .5 : 0.;
  float whole = clamp((v_size.y + edge - d) / soft + .5, 0., 1.);
  float inside = edge > 0. ? clamp((v_size.y - edge - d) / soft + .5, 0., 1.) : 1.;
  vec4 fill = vec4(v_fill.rgb * v_fill.a, v_fill.a);
  vec4 rim = vec4(v_edge.rgb * v_edge.a, v_edge.a);
  vec4 c = mix(rim, fill, inside) * whole;
  if (c.a < .003) discard;
  color = vec4(hazed(c.rgb / c.a) * c.a, c.a);
}`;

const NONE = [0, 0, 0, 0];

export function createShapes(gl) {
  const paint = program(gl, VERTEX, PIECE);
  const corners = buffer(gl, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));

  function list(most = 64) {
    const data = instances(gl, WORDS, most);
    const vao = vertexArray(gl, [
      { buffer: corners, stride: 8, attributes: [[0, 2, 0]] },
      { buffer: data.buffer, stride: WORDS * 4, each: 1, attributes: [[1, 2, 0], [2, 2, 8], [3, 4, 16], [4, 4, 32, gl.UNSIGNED_BYTE, true], [5, 4, 36, gl.UNSIGNED_BYTE, true], [6, 1, 40]] },
    ]);
    return {
      vao,
      clear: data.clear,
      count: () => data.n,
      send: data.send,
      // x, y from the map's fixed point; fill, edge: [r, g, b, a]; dir: [cos, sin].
      add(x, y, { r, fill = NONE, edge = NONE, line = 0, half = 0, dir = null, up = 0, soft = 0, alpha = 1 }) {
        const o = data.next();
        const { f, u } = data;
        f[o] = x;
        f[o + 1] = y;
        f[o + 2] = dir ? dir[0] : 1;
        f[o + 3] = dir ? dir[1] : 0;
        f[o + 4] = half;
        f[o + 5] = r;
        f[o + 6] = line;
        f[o + 7] = up;
        u[o + 8] = packed(fill, fill[3] * alpha);
        u[o + 9] = packed(edge, line ? edge[3] * alpha : 0);
        f[o + 10] = soft;
      },
      free() {
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(data.buffer);
      },
    };
  }

  function draw(l, { alpha = 1, scale = 1 } = {}) {
    if (!l.count()) return;
    paint.use();
    paint.set({ u_all: [alpha, scale] });
    gl.bindVertexArray(l.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, l.count());
  }
  return { list, draw };
}
