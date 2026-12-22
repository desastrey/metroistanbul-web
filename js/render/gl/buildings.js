// The buildings round the stations and the three landmark models, for the 3D view: their walls one list
// of upright rectangles, their roofs one mesh a station, made when a station first comes into view.
//
// createBuildings(gl, { items, project, fixed, metresPerUnit, clear }) -> { near(camera), draw(…), shadows(…) }
// createModels(gl, places) -> { draw(…), shadows(…) }

import { buffer, program, vertexArray } from './gl.js';
import { triangulate } from './triangles.js';

const REACH = 700; // metres round a station its buildings are within
const MANY = 60; // stations drawn at most, the nearest
const WALL_BYTES = 24; // from, to, height, a number of its own
const ROOF_BYTES = 16; // a corner of a triangle: where, how high, that number

// Walls and roofs both know their place, their height and the way they face; the shadow is the same
// shape laid flat on the ground, away from the sun.
const COMMON = `
uniform vec4 u_how;   // px a metre, 1: its shadow, opacity, how much of the windows shows
vec4 set(vec2 at, float metres) {
  float up = metres * u_how.x;
  if (u_how.y > .5) {
    at -= sun.xy / max(sun.z, .6) * up * view.z;
    up = 0.;
  }
  return place(at, up);
}
`;
const LIGHT = `
uniform vec4 u_how;
uniform vec4 u_wall;
uniform vec4 u_roof;
vec3 shaded(vec3 c, vec3 n) {
  float day = max(dot(n, sun.xyz), 0.);
  return lit(c * mix(.76 + .3 * day, .6 + .16 * day, hour.x));
}
`;
const WALLS = `
layout(location = 0) in vec2 a_corner;  // along the wall 0–1, up 0–1
layout(location = 1) in vec4 a_wall;    // from, to
layout(location = 2) in vec2 a_tall;    // height in metres, a number of its own
${COMMON}
out vec3 v_normal;
out vec3 v_p;                            // metres along, up; its own number
void main() {
  vec2 at = mix(a_wall.xy, a_wall.zw, a_corner.x);
  gl_Position = set(at, a_corner.y * a_tall.x);
  vec2 d = a_wall.zw - a_wall.xy;
  float len = max(length(d), 1e-5);
  v_normal = vec3(d.y / len, -d.x / len, 0.);
  v_p = vec3(a_corner.x * len / view.z / u_how.x, a_corner.y * a_tall.x, a_tall.y);
}`;
const WALL = `
in vec3 v_normal;
in vec3 v_p;
${LIGHT}
void main() {
  if (u_how.y > .5) { color = vec4(0., 0., 0., sun.w * u_how.z * (1. - haze.a * smoothstep(1.45, 3.2, v_far))); return; }
  vec3 c = shaded(u_wall.rgb * (1. + (v_p.z - .5) * .12), v_normal);
  // Windows, three metres apart, some of them lit at night.
  if (u_how.w > .01) {
    vec2 g = vec2(v_p.x / 3., v_p.y / 3.2);
    vec2 f = fract(g);
    float in_ = smoothstep(.22, .3, f.x) * smoothstep(.22, .3, 1. - f.x) * smoothstep(.28, .36, f.y) * smoothstep(.2, .28, 1. - f.y);
    in_ *= step(.35, g.y) * u_how.w;
    float on = step(.68, hash(floor(g) + v_p.z * 91.));
    vec3 glass = mix(c * .66, mix(c * .5, vec3(1., .84, .54), on), hour.x);
    c = mix(c, glass, in_);
  }
  color = vec4(hazed(c), 1.);
}`;
const ROOFS = `
layout(location = 0) in vec3 a_at;      // and metres up
layout(location = 1) in float a_own;
${COMMON}
out float v_own;
void main() {
  gl_Position = set(a_at.xy, a_at.z);
  v_own = a_own;
}`;
const ROOF = `
in float v_own;
${LIGHT}
void main() {
  if (u_how.y > .5) { color = vec4(0., 0., 0., sun.w * u_how.z * (1. - haze.a * smoothstep(1.45, 3.2, v_far))); return; }
  vec3 c = shaded(u_roof.rgb * (1. + (v_own - .5) * .1), vec3(0., 0., 1.));
  color = vec4(hazed(c), 1.);
}`;

export function createBuildings(gl, { items, project, fixed, metresPerUnit, clear = [] }) {
  const walls = program(gl, WALLS, WALL);
  const roofs = program(gl, ROOFS, ROOF);
  const corners = buffer(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]));
  const pad = REACH / metresPerUnit;
  const groups = items.map(([lng, lat, rings]) => {
    const [x, y] = project(lng, lat);
    return { x: x - fixed.x, y: y - fixed.y, rings, made: null };
  });
  let shown = [];
  let seenFrom = ''; // the view they were looked for in, none left to make

  // The buildings of a station as buffers: once, when it is first seen.
  function make(g) {
    const wall = [];
    const top = [];
    g.rings.forEach((ring, k) => {
      const tall = ring[0];
      const own = ((k * 7919 + Math.round(ring[1] * 13)) % 97) / 97;
      const pts = [];
      let [cx, cy] = [0, 0];
      for (let i = 1; i < ring.length; i += 2) {
        pts.push(g.x + ring[i] / metresPerUnit, g.y - ring[i + 1] / metresPerUnit);
        cx += pts.at(-2);
        cy += pts.at(-1);
      }
      const n = pts.length / 2;
      // (one that stands where a landmark has a model of its own)
      if (tall >= 20 && clear.some(([x, y]) => Math.hypot(cx / n - x, cy / n - y) * metresPerUnit < 12)) return;
      let area = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        area += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [a, b] = area > 0 ? [i, j] : [j, i]; // (so that each faces out)
        wall.push(pts[2 * a], pts[2 * a + 1], pts[2 * b], pts[2 * b + 1], tall, own);
      }
      const { points, index } = triangulate(Float64Array.from(pts), []);
      for (const i of index) top.push(points[2 * i], points[2 * i + 1], tall, own);
    });
    g.made = [new Float32Array(wall), new Float32Array(top)].map((data) => ({ buffer: buffer(gl, data), bytes: data.byteLength }));
    g.rings = null;
  }

  // Those in view, copied into one buffer for the walls and one for the roofs: each is drawn at once.
  const parts = [WALL_BYTES, ROOF_BYTES].map((one, k) => {
    const all = buffer(gl, null);
    return {
      all, one, room: 0, count: 0,
      vao: vertexArray(gl, k
        ? [{ buffer: all, stride: one, attributes: [[0, 3, 0], [1, 1, 12]] }]
        : [{ buffer: corners, stride: 8, attributes: [[0, 2, 0]] }, { buffer: all, stride: one, each: 1, attributes: [[1, 4, 0], [2, 2, 16]] }]),
    };
  });
  let gathered = [];
  function gather() {
    if (gathered.length === shown.length && shown.every((g, i) => gathered[i] === g)) return;
    gathered = shown;
    parts.forEach((p, k) => {
      const bytes = shown.reduce((n, g) => n + g.made[k].bytes, 0);
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, p.all);
      if (bytes > p.room) gl.bufferData(gl.COPY_WRITE_BUFFER, (p.room = Math.ceil(bytes * 1.3)), gl.STATIC_DRAW);
      let at = 0;
      for (const g of shown) {
        gl.bindBuffer(gl.COPY_READ_BUFFER, g.made[k].buffer);
        gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, at, g.made[k].bytes);
        at += g.made[k].bytes;
      }
      p.count = bytes / p.one;
    });
    gl.bindBuffer(gl.COPY_READ_BUFFER, null);
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
  }

  function paint(how) {
    if (!shown.length || !walls.ready() || !roofs.ready()) return;
    gather();
    walls.use();
    walls.set(how);
    gl.bindVertexArray(parts[0].vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, parts[0].count);
    roofs.use();
    roofs.set(how);
    gl.bindVertexArray(parts[1].vao);
    gl.drawArrays(gl.TRIANGLES, 0, parts[1].count);
  }
  return {
    // Those in view, made if they weren't yet (a few a frame: true while some are still to make).
    near(camera) {
      const from = `${camera.x}|${camera.y}|${camera.upp}|${camera.tilt}|${camera.w}|${camera.h}`;
      if (from === seenFrom) return false;
      seenFrom = '';
      const seen = [];
      for (const g of groups) {
        const w = camera.sees([g.x - pad, g.y - pad, 2 * pad, 2 * pad]);
        if (w) seen.push([w, g]);
      }
      seen.sort((a, b) => a[0] - b[0]);
      let left = 6;
      shown = [];
      for (const [, g] of seen.slice(0, MANY)) {
        if (!g.made) {
          if (left-- <= 0) continue;
          make(g);
        }
        shown.push(g);
      }
      if (left < 0) return true;
      seenFrom = from;
      return false;
    },
    any: () => shown.length > 0,
    draw: ({ metre, wall, roof, windows }) => paint({ u_how: [metre, 0, 1, windows], u_wall: wall, u_roof: roof }),
    shadows: ({ metre, alpha }) => paint({ u_how: [metre, 1, alpha, 0] }),
  };
}

// ---- Galata Tower, the Maiden's Tower, Hagia Sophia (landmarkModels.js), as triangles
const MODELS = `
layout(location = 0) in vec3 a_at;      // metres from its place: east, south, up
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec4 a_color;   // a: 1 for a window
layout(location = 3) in vec2 a_place;   // from the map's fixed point
uniform vec4 u_how;   // px a metre, 1: its shadow, opacity
out vec3 v_normal;
out vec4 v_color;
void main() {
  float up = a_at.z * u_how.x;
  vec2 at = a_place + a_at.xy * u_how.x * view.z;
  if (u_how.y > .5) {
    at -= sun.xy / max(sun.z, .6) * up * view.z;
    up = 0.;
  }
  gl_Position = place(at, up);
  v_normal = a_normal;
  v_color = a_color;
}`;
const MODEL = `
in vec3 v_normal;
in vec4 v_color;
uniform vec4 u_how;
void main() {
  if (u_how.y > .5) { color = vec4(0., 0., 0., sun.w * u_how.z); return; }
  float day = max(dot(normalize(v_normal), sun.xyz), 0.);
  vec3 c = v_color.rgb * mix(.66 + .46 * day, .56 + .2 * day, hour.x);
  if (v_color.a > .5) c = mix(vec3(.2, .17, .16), vec3(1., .85, .52), hour.x);
  else c = lit(c);
  color = vec4(hazed(c), 1.);
}`;

// places: [{ x, y (from the fixed point), faces: [{ points: [[east, south, up], …], color: [r, g, b], window }] }]
export function createModels(gl, places) {
  const paint = program(gl, MODELS, MODEL);
  const v = [];
  for (const { x, y, faces } of places) {
    for (const { points, color, window: glass } of faces) {
      const [a, b] = points;
      const c = points.find((p, i) => i > 1 && (p[0] !== b[0] || p[1] !== b[1] || p[2] !== b[2]) && (p[0] !== a[0] || p[1] !== a[1] || p[2] !== a[2])) ?? points[2];
      const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const [wx, wy, wz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      let n = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
      // (facing out: away from the model's own axis, or up)
      const mid = points.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]);
      const out = n[0] * mid[0] + n[1] * mid[1];
      if (Math.abs(n[2]) > Math.hypot(n[0], n[1]) ? n[2] < 0 : out < 0) n = n.map((q) => -q);
      const len = Math.hypot(...n) || 1;
      n = n.map((q) => q / len);
      for (let i = 2; i < points.length; i++) {
        for (const p of [points[0], points[i - 1], points[i]]) {
          // (a window a little out of its wall)
          const o = glass ? 0.25 : 0;
          v.push(p[0] + n[0] * o, p[1] + n[1] * o, p[2], ...n, color[0] / 255, color[1] / 255, color[2] / 255, glass ? 1 : 0, x, y);
        }
      }
    }
  }
  const count = v.length / 12;
  const vao = vertexArray(gl, [{ buffer: buffer(gl, new Float32Array(v)), stride: 48, attributes: [[0, 3, 0], [1, 3, 12], [2, 4, 24], [3, 2, 40]] }]);
  const all = (how) => {
    if (!count) return;
    paint.use();
    paint.set({ u_how: how });
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  };
  return { draw: ({ metre }) => all([metre, 0, 1, 0]), shadows: ({ metre, alpha }) => all([metre, 1, alpha, 0]) };
}
