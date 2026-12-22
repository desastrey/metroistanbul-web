// The ground of the 3D view: the land with its relief, its forests and fields and the lights of the
// city at night, the sea and the lakes with the shallows along their shores, all in the light of the
// hour, fading into a haze far off and where the map's data end.
//
// createGround(gl, { rings, area, metres, project, redraw }) -> { picture(name, url), land(…), water(…) }

import { buffer, EDGE, picture, program, texture, vertexArray } from './gl.js';
import { meshOf } from './triangles.js';

const ENDS = `
${EDGE}
vec3 ended(vec3 c, vec2 at) { return mix(c, haze.rgb, outside(at) * haze.a); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
}
`;
// A mesh in map units from the fixed point, or the square 0–1 stretched to a rectangle of the map.
const PLAIN = `
layout(location = 0) in vec2 a_at;
uniform vec4 u_rect;   // x, y, width, height (a mesh: 0, 0, 1, 1)
out vec2 v_at;
void main() {
  v_at = u_rect.xy + a_at * u_rect.zw;
  gl_Position = place(v_at, 0.);
}`;
const WHOLE = [0, 0, 1, 1];
const LAND = `
in vec2 v_at;
uniform sampler2D u_cover;
uniform sampler2D u_relief;
uniform sampler2D u_lights;
uniform vec4 u_parts;  // how much of the land cover, the relief, the lights; 1: the cover alone, to multiply what is there
uniform mat4 u_foliage;
${ENDS}
void main() {
  vec3 c = u_parts.w > .5 ? vec3(1.) : land.rgb;
  vec2 uv = (v_at - area.xy) / area.zw;
  float in_ = step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.);
  if (u_parts.x > 0.) {
    vec4 cover = texture(u_cover, uv);
    vec3 tint = clamp((u_foliage * vec4(cover.rgb / max(cover.a, .004), 1.)).rgb, 0., 1.);
    float a = cover.a * u_parts.x * in_;
    c = mix(c, tint, a);
  }
  if (u_parts.y > 0.) {
    // css mix-blend-mode: hard-light, of a grey
    float g = texture(u_relief, uv).r;
    vec3 hard = g <= .5 ? c * 2. * g : 1. - (1. - c) * 2. * (1. - g);
    c = mix(c, hard, u_parts.y * in_);
  }
  if (u_parts.w > .5) {
    // (over the tiles: only what it takes away)
    color = vec4(mix(c, vec3(1.), max(outside(v_at) * haze.a, haze.a * smoothstep(1.45, 3.2, v_far))), 1.);
    return;
  }
  c = lit(c);
  if (u_parts.z > 0.) {
    vec4 l = texture(u_lights, uv) * u_parts.z * in_;
    c = 1. - (1. - c) * (1. - l.rgb);
  }
  color = vec4(ended(hazed(c), v_at), 1.);
}`;
const WATER = `
in vec2 v_at;
uniform vec4 u_glint;  // color of the light on it, how strong
uniform vec4 u_side;   // where it comes from: across, down (the map's box), 1: from the south; seconds
uniform vec4 u_fog;    // its color, how thick
uniform vec4 u_gale;   // where it blows: middle, half its width and height (0: nowhere)
uniform float u_metres;
${ENDS}
void main() {
  vec2 uv = (v_at - area.xy) / area.zw;
  vec2 m = v_at * u_metres;
  float t = hour.z;
  float px = max(length(fwidth(m)), .01);
  vec3 c = water.rgb;
  // Broad patches, and waves where one is some pixels long.
  c *= 1. + (noise(m * .0007 + t * .004) - .5) * .05;
  float fine = (1. - smoothstep(5., 16., px)) * mix(.4, 1., smoothstep(.1, 1.5, px));
  float wave = 0.;
  if (fine > 0.) {
    wave = noise(vec2(m.x * .045 + t * .22, m.y * .09 - t * .16)) + noise(vec2(m.x * .11 - t * .3, m.y * .19 + t * .24)) - 1.;
    c += wave * .035 * fine * (.4 + dot(water.rgb, vec3(.33)));
  }
  float a = u_side.z > .5 ? 1. - uv.y : (u_side.x > .5 ? 1. - uv.x : uv.x);
  float sheen = u_glint.a * (a < .6 ? mix(1., .3, a / .6) : mix(.3, 0., (a - .6) / .4));
  sheen *= 1. + wave * .9 * fine;
  c = 1. - (1. - c) * (1. - u_glint.rgb * clamp(sheen, 0., 1.));
  if (u_gale.z > 0.) {
    float in_ = 1. - smoothstep(.55, 1., length((v_at - u_gale.xy) / u_gale.zw));
    c = mix(c, vec3(.09, .25, .36), in_ * .16);
    float q = clamp(px / 9., 1., 40.);
    float crest = noise(vec2(m.x * .035, m.y * .11) / q + vec2(t * .5, 0.)) * noise(vec2(m.x * .11, m.y * .24) / q - vec2(0., t * .35));
    c = mix(c, vec3(1.), in_ * smoothstep(.5, .66, crest) * .8);
  }
  c = mix(c, u_fog.rgb, u_fog.a);
  c = lit(c);
  color = vec4(ended(hazed(c), v_at), 1.) * water.a;
}`;
const FLAT = `
in vec2 v_at;
uniform vec4 u_color;
${ENDS}
void main() {
  float a = u_color.a * (1. - outside(v_at) * haze.a);
  color = vec4(hazed(u_color.rgb) * a, a);
}`;
const PICTURED = `
in vec2 v_at;
uniform sampler2D u_picture;
uniform vec4 u_box;
uniform vec4 u_tint;   // brightness, contrast, 1: lit by the hour, opacity
${ENDS}
void main() {
  vec4 c = texture(u_picture, (v_at - u_box.xy) / u_box.zw);
  if (c.a < .003) discard;
  vec3 rgb = c.rgb / c.a;
  rgb = (rgb * u_tint.x - .5) * u_tint.y + .5;
  if (u_tint.z > .5) rgb = lit(rgb);
  float a = c.a * u_tint.w * (1. - outside(v_at) * haze.a);
  color = vec4(hazed(clamp(rgb, 0., 1.)) * a, a);
}`;

// css filters as one matrix (what they do to a color), columns first: 'saturate(1.5) brightness(1.1)'…
export function filterMatrix(filter) {
  let m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const times = (rows) => {
    const out = [...m];
    for (let c = 0; c < 4; c++) for (let r = 0; r < 3; r++) out[c * 4 + r] = rows[r][0] * m[c * 4] + rows[r][1] * m[c * 4 + 1] + rows[r][2] * m[c * 4 + 2];
    m = out;
  };
  const saturate = (s) => times([
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ]);
  for (const [, name, text] of (filter ?? '').matchAll(/([a-z-]+)\(([^)]*)\)/g)) {
    const v = text.endsWith('%') ? parseFloat(text) / 100 : parseFloat(text);
    if (name === 'saturate') saturate(v);
    else if (name === 'grayscale') saturate(1 - v);
    else if (name === 'brightness') times([[v, 0, 0], [0, v, 0], [0, 0, v]]);
    else if (name === 'hue-rotate') {
      const c = Math.cos((v * Math.PI) / 180);
      const s = Math.sin((v * Math.PI) / 180);
      times([
        [0.213 + 0.787 * c - 0.213 * s, 0.715 - 0.715 * c - 0.715 * s, 0.072 - 0.072 * c + 0.928 * s],
        [0.213 - 0.213 * c + 0.143 * s, 0.715 + 0.285 * c + 0.14 * s, 0.072 - 0.072 * c - 0.283 * s],
        [0.213 - 0.213 * c - 0.787 * s, 0.715 - 0.715 * c + 0.715 * s, 0.072 + 0.928 * c + 0.072 * s],
      ]);
    }
  }
  return m;
}

export function createGround(gl, { redraw }) {
  const landPaint = program(gl, PLAIN, LAND);
  const waterPaint = program(gl, PLAIN, WATER);
  const flatPaint = program(gl, PLAIN, FLAT);
  const picturePaint = program(gl, PLAIN, PICTURED);
  const square = vertexArray(gl, [{ buffer: buffer(gl, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1])), stride: 8, attributes: [[0, 2, 0]] }]);
  const pictures = new Map(); // name -> { url, texture }

  // A mesh of polygons ([[x, y, x, y, …], …], even-odd), kept on the graphics card; or of several
  // shapes, each with its own rings.
  function mesh(rings, ...more) {
    let { points, index } = meshOf(rings);
    if (more.length) {
      const all = [{ points, index }, ...more.map(meshOf)];
      points = new Float32Array(all.reduce((n, m) => n + m.points.length, 0));
      index = new Uint32Array(all.reduce((n, m) => n + m.index.length, 0));
      let [p, i] = [0, 0];
      for (const m of all) {
        points.set(m.points, p);
        for (let k = 0; k < m.index.length; k++) index[i + k] = m.index[k] + p / 2;
        p += m.points.length;
        i += m.index.length;
      }
    }
    if (!index.length) return { count: 0, free() {} };
    const p = buffer(gl, points);
    const i = buffer(gl, index, { index: true });
    const vao = vertexArray(gl, [{ buffer: p, stride: 8, attributes: [[0, 2, 0]] }], i);
    return {
      vao,
      count: index.length,
      free() {
        gl.deleteBuffer(p);
        gl.deleteBuffer(i);
        gl.deleteVertexArray(vao);
      },
    };
  }
  // A rectangle of the map, [x, y, width, height] from its fixed point, in the program in use.
  function rectangle(paint, rect) {
    paint.set({ u_rect: rect });
    gl.bindVertexArray(square);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  function shape(paint, m) {
    paint.set({ u_rect: WHOLE });
    gl.bindVertexArray(m.vao);
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_INT, 0);
  }
  const bind = (unit, t) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
  };
  const empty = texture(gl, new ImageData(1, 1), { sharp: true });

  return {
    mesh,
    // The picture `name` ('cover', 'relief', 'lights') is at this address now (null: none).
    async picture(name, url) {
      if (!url || pictures.get(name)?.url === url) return;
      const was = pictures.get(name);
      const p = { url, texture: was?.texture ?? null };
      pictures.set(name, p);
      try {
        const pic = await picture(url);
        if (pictures.get(name) !== p || gl.isContextLost()) return;
        if (p.texture) gl.deleteTexture(p.texture);
        p.texture = texture(gl, pic, { flat: name === 'relief', premultiply: name !== 'relief' });
        redraw();
      } catch {
        /* (no picture: the plain land) */
      }
    },
    // box: [x, y, width, height]; how much of each picture shows; multiply: the cover over what is there.
    land(box, { cover = 0, relief = 0, lights = 0, multiply = false, foliage }) {
      const has = (name) => pictures.get(name)?.texture;
      landPaint.use();
      bind(0, has('cover') ?? empty);
      bind(1, has('relief') ?? empty);
      bind(2, has('lights') ?? empty);
      landPaint.sampler('u_cover', 0);
      landPaint.sampler('u_relief', 1);
      landPaint.sampler('u_lights', 2);
      landPaint.set({ u_parts: [has('cover') ? cover : 0, has('relief') ? relief : 0, has('lights') ? lights : 0, multiply ? 1 : 0] });
      landPaint.matrix('u_foliage', foliage);
      if (multiply) gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
      rectangle(landPaint, box);
      if (multiply) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    },
    water(m, { glint, side, fog, gale, metres }) {
      if (!m.count) return;
      waterPaint.use();
      waterPaint.set({ u_glint: glint, u_side: side, u_fog: fog, u_gale: gale, u_metres: metres });
      shape(waterPaint, m);
    },
    // Polygons in one color.
    fill(m, rgba) {
      if (!m.count || rgba[3] < 0.003) return;
      flatPaint.use();
      flatPaint.set({ u_color: rgba });
      shape(flatPaint, m);
    },
    // A picture lying on the map: box [x, y, width, height].
    lay(t, box, { alpha = 1 } = {}) {
      this.many([[t, box, box, 1]], { alpha });
    },
    // Many of them: [[texture, its box, the part of that drawn, its own opacity]].
    many(list, { alpha = 1, bright = 1, contrast = 1, lit = false } = {}) {
      if (!list.length) return;
      picturePaint.use();
      picturePaint.sampler('u_picture', 0);
      gl.bindVertexArray(square);
      gl.activeTexture(gl.TEXTURE0);
      let own = -1;
      for (const [t, box, part, a] of list) {
        gl.bindTexture(gl.TEXTURE_2D, t);
        if (a !== own) picturePaint.set({ u_tint: [bright, contrast, lit ? 1 : 0, alpha * (own = a)] });
        picturePaint.set({ u_box: box, u_rect: part });
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    },
  };
}
