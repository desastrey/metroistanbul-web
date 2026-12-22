// Small helpers over WebGL2 for the 3D view (scene.js): programs, buffers, textures, colours.

// What every program shares, set once a frame (scene.js): the camera, the hour, the haze.
//   cam: a point on the map's plane (px from the stage's origin, and px up) → the screen;
//   view: xy the map's fixed point from the stage's origin (map units), z map units a pixel,
//     w canvas pixels a css pixel;
//   haze: the colour far things fade into, a: 0 flat … 1 tilted;
//   sun: xyz towards the sun or the moon, w how dark its shadows are;
//   hour: x the night 0–1, y the low warm sun 0–1, z seconds going by, w the scale of the plane;
//   size: the canvas in css px, zw 1 px in clip units;
//   land (a: see EDGE), water, glow (the warm sun's colour), area: the box there is a map of (from
//     the fixed point).
const SCENE = `
layout(std140) uniform Scene {
  mat4 cam;
  vec4 view;
  vec4 haze;
  vec4 sun;
  vec4 hour;
  vec4 size;
  vec4 land;
  vec4 water;
  vec4 glow;
  vec4 area;
  vec4 shade;
};
`;
export const SCENE_FLOATS = 16 + 10 * 4;
// Its values on the graphics card: send(floats) before a frame.
export function createProgramBlock(gl) {
  const b = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, b);
  gl.bufferData(gl.UNIFORM_BUFFER, SCENE_FLOATS * 4, gl.DYNAMIC_DRAW);
  gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, b);
  return {
    send(values) {
      gl.bindBuffer(gl.UNIFORM_BUFFER, b);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, values);
    },
  };
}

const VERTEX = `${SCENE}
out float v_far;
// A point of the map (from its fixed point, map units), so many px up.
vec4 place(vec2 at, float up) {
  vec4 p = cam * vec4((at + view.xy) / view.z, up, 1.);
  v_far = p.w;
  return p;
}
// Screen px for a px on the plane at that distance.
float near(float w) { return hour.w / w; }
`;

const FRAGMENT = `${SCENE}
in float v_far;
out vec4 color;
vec3 hazed(vec3 c) { return mix(c, haze.rgb, haze.a * smoothstep(1.45, 3.2, v_far)); }
// The light of the hour on the ground (css .night-shade, .sun-light).
vec3 lit(vec3 c) {
  c = mix(c, shade.rgb, shade.a);
  return mix(c, glow.rgb, glow.a);
}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
`;

// How near the end of the map's data a point is: 0 inside … 1 outside (for a fragment shader).
// The far end takes land.a of the map to fade.
export const EDGE = `
float outside(vec2 at) {
  vec2 a = (at - area.xy) / area.zw;
  vec2 near_ = smoothstep(vec2(.045, land.a), vec2(.004), a) + smoothstep(vec2(.955), vec2(.996), a);
  return min(1., near_.x + near_.y);
}
`;

export function program(gl, vertex, fragment) {
  const p = gl.createProgram();
  const shaders = [[gl.VERTEX_SHADER, VERTEX + vertex], [gl.FRAGMENT_SHADER, FRAGMENT + fragment]].map(([type, source]) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, `#version 300 es\nprecision highp float;\nprecision highp int;\n${source}`);
    gl.compileShader(s);
    gl.attachShader(p, s);
    return s;
  });
  gl.linkProgram(p);
  let at = null; // uniform name -> its place (asked for when first used: the compiling isn't waited for)
  const uniform = (name) => {
    let to = at.get(name);
    if (to === undefined) at.set(name, (to = gl.getUniformLocation(p, name)));
    return to;
  };
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  return {
    // Whether it is compiled (using it before that holds the page up).
    ready: () => Boolean(at || !parallel || gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)),
    use() {
      if (!at) {
        if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
          throw new Error(shaders.map((s) => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(p));
        }
        at = new Map();
        gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, 'Scene'), 0);
      }
      gl.useProgram(p);
    },
    // Numbers, vectors ([x, y, …]); a sampler takes the number of its texture unit.
    set(values) {
      for (const [name, v] of Object.entries(values)) {
        const to = uniform(name);
        if (!to) continue;
        if (typeof v === 'number') gl.uniform1f(to, v);
        else if (v.length === 2) gl.uniform2f(to, v[0], v[1]);
        else if (v.length === 3) gl.uniform3f(to, v[0], v[1], v[2]);
        else gl.uniform4f(to, v[0], v[1], v[2], v[3]);
      }
    },
    sampler(name, unit) {
      const to = uniform(name);
      if (to) gl.uniform1i(to, unit);
    },
    matrix(name, m) {
      const to = uniform(name);
      if (to) gl.uniformMatrix4fv(to, false, m);
    },
  };
}

// A vertex array: attributes [{ buffer, at (location), size, type, normalized, offset, each (instances) }]
// with one stride a buffer, and an index buffer or none.
export function vertexArray(gl, parts, index = null) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  for (const { buffer, stride, attributes, each = 0 } of parts) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [at, size, offset, type = gl.FLOAT, normalized = false] of attributes) {
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, type, normalized, stride, offset);
      if (each) gl.vertexAttribDivisor(at, each);
    }
  }
  if (index) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return vao;
}

export function buffer(gl, data, { index = false, use = gl.STATIC_DRAW } = {}) {
  const target = index ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
  const b = gl.createBuffer();
  gl.bindVertexArray(null);
  gl.bindBuffer(target, b);
  if (data) gl.bufferData(target, data, use);
  gl.bindBuffer(target, null);
  return b;
}

// A picture as a texture, smaller copies of it for the distance included.
export function texture(gl, source, { sharp = false, repeat = false, flat = false, premultiply = true } = {}) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  if (flat) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, source);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  if (sharp) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  else {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    slanted(gl);
  }
  return t;
}
// Seen at a slant (the ground, tilted) a picture stays sharper with this, where there is it.
const slants = new WeakMap();
export function slanted(gl) {
  if (!slants.has(gl)) {
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    slants.set(gl, ext && { name: ext.TEXTURE_MAX_ANISOTROPY_EXT, most: Math.min(8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) });
  }
  const s = slants.get(gl);
  if (s) gl.texParameterf(gl.TEXTURE_2D, s.name, s.most);
}

// Loads a picture (its address) ready to give to a texture.
export async function picture(url) {
  const pic = new Image();
  pic.crossOrigin = 'anonymous';
  pic.src = url;
  await pic.decode();
  return pic;
}

// ---- Colours: any css colour a computed style gives, as [r, g, b, a] of 0–1 (kept)
const known = new Map();
let brush = null;
export function rgba(css) {
  if (!css || css === 'none' || css === 'transparent') return NONE;
  let c = known.get(css);
  if (c) return c;
  c = read(css);
  if (!c) {
    // A name, hsl()…: a canvas knows them all.
    brush ??= document.createElement('canvas').getContext('2d');
    brush.fillStyle = '#000';
    brush.fillStyle = css;
    c = read(brush.fillStyle) ?? NONE;
  }
  if (known.size > 5000) known.clear();
  known.set(css, c);
  return c;
}
const NONE = [0, 0, 0, 0];
function read(css) {
  if (css[0] === '#') {
    const h = css.length < 6 ? [...css.slice(1)].map((x) => x + x).join('') : css.slice(1);
    const v = [0, 2, 4, 6].map((i) => (i < h.length ? parseInt(h.slice(i, i + 2), 16) / 255 : 1));
    return v.some(Number.isNaN) ? null : v;
  }
  const n = css.match(/-?[\d.]+(e-?\d+)?%?/g)?.map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)));
  if (css.startsWith('rgb')) return [n[0] / 255, n[1] / 255, n[2] / 255, n[3] ?? 1];
  if (css.startsWith('color(srgb ')) return [n[0], n[1], n[2], n[3] ?? 1];
  return null;
}
export const mix = (a, b, f) => a.map((v, i) => v + ((b[i] ?? v) - v) * f);
// A color and an opacity in one 32-bit word, for the vertex buffers (the color's part is kept on it).
const byte = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);
export const packed = (c, a = 1) => (byte(a) * 16777216 + (c.word ??= (byte(c[2]) << 16) + (byte(c[1]) << 8) + byte(c[0]))) >>> 0;

// Numbers written into one array, frame after frame, and given to the graphics card as one buffer:
// so many of `words` 32-bit words each.
export function instances(gl, words, most = 256) {
  let f = new Float32Array(words * most);
  let u = new Uint32Array(f.buffer);
  const b = buffer(gl, null);
  let room = 0;
  const list = {
    buffer: b,
    n: 0,
    get f() { return f; },
    get u() { return u; },
    clear() {
      list.n = 0;
    },
    // Where the next one's words start.
    next() {
      if ((list.n + 1) * words > f.length) {
        const more = new Float32Array(f.length * 2);
        more.set(f);
        f = more;
        u = new Uint32Array(f.buffer);
      }
      return list.n++ * words;
    },
    send() {
      if (!list.n) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      const bytes = list.n * words * 4;
      if (bytes > room) room = f.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, room, gl.DYNAMIC_DRAW); // (a new one: the card may still draw from the last)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, f, 0, list.n * words);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },
  };
  return list;
}
