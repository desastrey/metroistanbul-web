// Everything with a body in the 3D view that isn't a building: vehicles, ships, cars, columns, parked
// trains. Each is one or more boxes with rounded corners, a nose at one end and a rounded roof edge,
// all drawn at once from one list. A roof can have a picture (the 2D livery, vehicles.js); the sides
// get their windows and doors from the shader.
//
// createBoxes(gl) -> { list(), draw(list, { … }) }

import { buffer, instances, packed, program, vertexArray } from './gl.js';

const WORDS = 20;
const STEPS = 4; // of a corner's quarter turn (a list of small ones: 1)

const VERTEX = `
layout(location = 0) in vec4 a_corner;  // which end and side (-1, 1), cosine and sine round the corner; all 0: the roof's middle
layout(location = 1) in vec2 a_level;   // 0 the ground, 1 where the roof starts to round, 2 the roof; 1: faces up
layout(location = 2) in vec4 a_at;      // from the map's fixed point; the way it points
layout(location = 3) in vec4 a_box;     // px: its middle along the way, half its length, half its width, corners
layout(location = 4) in vec4 a_tall;    // px: its middle aside, its foot and its top up, nose
layout(location = 5) in vec4 a_top;     // colors; a: opacity
layout(location = 6) in vec4 a_side;    // a: how lit it is by itself
layout(location = 7) in vec4 a_roof;    // the roof's picture (all 0: none)
layout(location = 8) in vec4 a_look;    // px from door to door, a door's width, kind, the roof's rounding
uniform vec4 u_pass;                    // opacity, 1: its shadow, texture's width / length of a px (unused), 0
out vec3 v_normal;
out vec3 v_p;                           // px along, up (0–1), across
out vec2 v_uv;
flat out vec4 v_top;
flat out vec4 v_side;
flat out vec4 v_look;
flat out float v_pictured;
flat out float v_px;
void main() {
  float hl = a_box.y, hw = a_box.z;
  float nose = a_corner.x > 0. && a_tall.w > 0. ? min(a_tall.w, 2. * hl) : 0.;
  float rx = nose > 0. ? nose : min(a_box.w, hl);
  float ry = nose > 0. ? hw : min(a_box.w, hw);
  float in_ = a_level.x > 1.5 ? min(a_look.w, min(hl, hw) * .7) : 0.;
  vec2 p = vec2(a_corner.x * (hl - rx + max(rx - in_, 0.) * a_corner.z), a_corner.y * (hw - ry + max(ry - in_, 0.) * a_corner.w));
  float tall = a_tall.z - a_tall.y;
  float up = a_tall.y + (a_level.x < .5 ? 0. : a_level.x < 1.5 ? max(tall - a_look.w * .8, tall * .5) : tall);
  vec2 local = vec2(a_box.x + p.x, a_tall.x + p.y);
  vec2 turned = vec2(a_at.z * local.x - a_at.w * local.y, a_at.w * local.x + a_at.z * local.y);
  vec2 n = normalize(vec2(a_corner.x * a_corner.z / max(rx, .01), a_corner.y * a_corner.w / max(ry, .01)) + 1e-6);
  vec3 normal = a_level.y > .5 ? vec3(0., 0., 1.) : a_level.x > 1.5 ? normalize(vec3(n, 1.3)) : vec3(n, 0.);
  v_normal = vec3(a_at.z * normal.x - a_at.w * normal.y, a_at.w * normal.x + a_at.z * normal.y, normal.z);
  vec2 at = a_at.xy + turned * view.z;
  if (u_pass.y > .5) {
    // Flat on the ground, away from the sun.
    at -= sun.xy / max(sun.z, .6) * up * view.z;
    up = 0.;
  }
  gl_Position = place(at, up);
  v_p = vec3(p.x, tall > 0. ? (up - a_tall.y) / tall : 1., p.y);
  v_uv = vec2(mix(a_roof.x, a_roof.z, .5 + .5 * p.x / hl), mix(a_roof.y, a_roof.w, .5 + .5 * p.y / hw));
  v_top = a_top;
  v_side = a_side;
  v_look = vec4(a_look.xyz, hl);
  v_pictured = a_roof.z > a_roof.x ? 1. : 0.;
  v_px = near(gl_Position.w);
}`;
const PIECE = `
in vec3 v_normal;
in vec3 v_p;
in vec2 v_uv;
flat in vec4 v_top;
flat in vec4 v_side;
flat in vec4 v_look;
flat in float v_pictured;
flat in float v_px;
uniform sampler2D u_roofs;
uniform vec4 u_pass;
void main() {
  float a = v_top.a * u_pass.x;
  if (u_pass.y > .5) {
    color = vec4(0., 0., 0., sun.w * a * (1. - haze.a * smoothstep(1.45, 3.2, v_far)));
    return;
  }
  vec3 n = normalize(v_normal);
  float day = max(dot(n, sun.xyz), 0.);
  float light = mix(.66 + .42 * day, .56 + .12 * n.z + .1 * day, hour.x);
  vec3 c;
  float own = v_side.a;
  if (n.z > .9) {
    c = v_top.rgb;
    if (v_pictured > .5) {
      vec4 roof = texture(u_roofs, v_uv);
      c = mix(c, roof.rgb / max(roof.a, .01), roof.a);
    }
    light = max(light, .9);
  } else {
    c = v_side.rgb;
    float kind = v_look.z;
    if (kind > .5) {
      // Windows between the doors, in a dark band along the side; a stripe in the line's color under it.
      float t = v_look.x > 0. ? abs(fract((v_p.x + v_look.w) / v_look.x) - .5) * v_look.x : 1e3;
      float fine = clamp(v_px * v_look.x / 9., 0., 1.);
      float door = v_look.x > 0. ? 1. - smoothstep(v_look.y * .5 - .3, v_look.y * .5 + .3, t) : 0.;
      float band = smoothstep(.40, .45, v_p.y) * (1. - smoothstep(.76, .81, v_p.y));
      vec3 glass = mix(vec3(.13, .16, .2), vec3(1., .86, .58), hour.x * .92);
      vec3 body = mix(c, v_top.rgb, step(v_p.y, .26) * step(.12, v_p.y));
      vec3 near_ = mix(mix(body, glass, band), mix(v_top.rgb, glass, band * .8), door);
      vec3 far = mix(body, glass, band * .8);
      c = mix(far, near_, fine);
      own = max(own, band * hour.x * .9);
    }
  }
  c *= mix(light, 1., own);
  color = vec4(hazed(c) * a, a);
}`;

function outline(steps) {
  const v = [];
  const index = [];
  const round = []; // [end, side, cos, sin] once round
  for (const [end, side, back] of [[1, 1, false], [-1, 1, true], [-1, -1, false], [1, -1, true]]) {
    for (let i = 0; i <= steps; i++) {
      const t = ((back ? steps - i : i) / steps) * (Math.PI / 2);
      round.push([end, side, Math.cos(t), Math.sin(t)]);
    }
  }
  const ring = (level, up) => {
    const from = v.length / 6;
    for (const p of round) v.push(...p, level, up);
    return from;
  };
  const n = round.length;
  const [a, b, c] = [ring(0, 0), ring(1, 0), ring(2, 0)];
  for (const [lo, hi] of [[a, b], [b, c]]) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      index.push(lo + i, lo + j, hi + i, lo + j, hi + j, hi + i);
    }
  }
  const top = ring(2, 1);
  v.push(0, 0, 0, 0, 2, 1);
  const middle = v.length / 6 - 1;
  for (let i = 0; i < n; i++) index.push(top + i, top + ((i + 1) % n), middle);
  return { vertices: Float32Array.from(v), index: Uint16Array.from(index) };
}

export function createBoxes(gl) {
  const paint = program(gl, VERTEX, PIECE);
  const meshes = [STEPS, 1].map((steps) => {
    const { vertices, index } = outline(steps);
    return { vertices: buffer(gl, vertices), index: buffer(gl, index, { index: true }), count: index.length };
  });

  function list(most = 64, small = false) {
    const mesh = meshes[small ? 1 : 0];
    const data = instances(gl, WORDS, most);
    const vao = vertexArray(gl, [
      { buffer: mesh.vertices, stride: 24, attributes: [[0, 4, 0], [1, 2, 16]] },
      {
        buffer: data.buffer, stride: WORDS * 4, each: 1,
        attributes: [[2, 4, 0], [3, 4, 16], [4, 4, 32], [5, 4, 48, gl.UNSIGNED_BYTE, true], [6, 4, 52, gl.UNSIGNED_BYTE, true], [7, 4, 56, gl.UNSIGNED_SHORT, true], [8, 4, 64]],
      },
    ], mesh.index);
    return {
      vao,
      corners: mesh.count,
      clear: data.clear,
      count: () => data.n,
      send: data.send,
      // cos, sin: the way it points. px: along, aside its middle from (x, y); half its length and
      // width; corners; from its foot to its top; nose; roof: [u0, v0, u1, v1] 0–1; pitch, door, kind;
      // bevel: the rounding of its roof's edge; own: how bright it is by itself.
      add(x, y, cos, sin, { along = 0, aside = 0, half, wide, r = 0, foot = 0, top, nose = 0, color, side = color, alpha = 1, own = 0, roof = null, pitch = 0, door = 0, kind = 0, bevel = 0 }) {
        const o = data.next();
        const { f, u } = data;
        f[o] = x;
        f[o + 1] = y;
        f[o + 2] = cos;
        f[o + 3] = sin;
        f[o + 4] = along;
        f[o + 5] = half;
        f[o + 6] = wide;
        f[o + 7] = r;
        f[o + 8] = aside;
        f[o + 9] = foot;
        f[o + 10] = top;
        f[o + 11] = nose;
        u[o + 12] = packed(color, alpha);
        u[o + 13] = packed(side, own);
        u[o + 14] = roof ? (Math.round(roof[0] * 65535) + Math.round(roof[1] * 65535) * 65536) >>> 0 : 0;
        u[o + 15] = roof ? (Math.round(roof[2] * 65535) + Math.round(roof[3] * 65535) * 65536) >>> 0 : 0;
        f[o + 16] = pitch;
        f[o + 17] = door;
        f[o + 18] = kind;
        f[o + 19] = bevel;
      },
      free() {
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(data.buffer);
      },
    };
  }

  function draw(l, { alpha = 1, shadow = false, roofs = null } = {}) {
    if (!l.count()) return;
    paint.use();
    paint.set({ u_pass: [alpha, shadow ? 1 : 0, 0, 0] });
    paint.sampler('u_roofs', 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, roofs);
    gl.bindVertexArray(l.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, l.corners, gl.UNSIGNED_SHORT, 0, l.count());
  }
  return { list, draw };
}
