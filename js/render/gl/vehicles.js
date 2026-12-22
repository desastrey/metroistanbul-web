// The vehicles of the 3D view: what trainRenderer.js would paint on its canvas (its queue: which
// vehicles, where, which way, how faint) as bodies with height, with the 2D livery for a roof; their
// shadows, night lights, wakes, rings and alerts; the ships and the cars; the columns over the stations.
//
// createVehicles(gl, { boxes, shapes }) -> { fill(scene, at, camera), ship(…), car(…), standing(…),
//   pillar(…), under, rings (lists: shapes.js), send(), ground(…), shadows(…), bodies(…), … }

import { rgba, texture } from './gl.js';

const SHEET = 1024; // px of the roofs' texture
const ROOF_PX = 5; // px a unit of a vehicle's shape
const WHITE = [1, 1, 1, 1];
const DARK = [0.13, 0.15, 0.18, 1];
// Shades of a color, kept on it (rgba gives the same one every time).
const shades = (name, fn) => (c, f) => {
  const kept = (c[name] ??= new Map());
  let v = kept.get(f);
  if (!v) kept.set(f, (v = fn(c, f)));
  return v;
};
const darker = shades('dark', (c, f) => [c[0] * f, c[1] * f, c[2] * f, c[3]]);
const paler = shades('pale', (c, f) => [c[0] + (1 - c[0]) * f, c[1] + (1 - c[1]) * f, c[2] + (1 - c[2]) * f, c[3]]);
const FAR = 1.9; // how far off (camera's w) a train is still drawn car by car
const SMALL_CAR = 1.1; // (its size: less than ~5 px long) one plain box

export function createVehicles(gl, { boxes, shapes }) {
  const bodies = boxes.list(1024);
  const small = boxes.list(1024, true); // cars a few px long, plainer
  const casters = boxes.list(1024); // what casts a shadow: one box a vehicle
  const pillars = boxes.list(256); // the crowd columns
  const under = shapes.list(512); // wakes, halos
  const lights = shapes.list(1024); // added like light
  const rings = shapes.list(256); // over the vehicles

  // ---- Roofs: each line's livery painted once (trainRenderer.js roof), all in one texture
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SHEET;
  const ctx = canvas.getContext('2d');
  let roofs = new Map();
  let sheet = null;
  let fresh = false;
  let [rx, ry, rh] = [0, 0, 0];
  let lit = -1;
  function roofOf(q, scene, look) {
    const key = `${q.t.bus ? 'bus' : q.t.line.code}|${q.t.line.color}`;
    let r = roofs.get(key);
    if (r !== undefined) return r;
    const w = Math.ceil(look.length * ROOF_PX);
    const h = Math.ceil(look.width * ROOF_PX);
    if (rx + w + 4 > SHEET) [rx, ry, rh] = [0, ry + rh + 4, 0];
    if (ry + h > SHEET) return null;
    ctx.setTransform(ROOF_PX, 0, 0, ROOF_PX, rx + w / 2, ry + h / 2);
    scene.roof(q.t.line, ctx, ROOF_PX, lit / 3);
    r = [rx / SHEET, ry / SHEET, (rx + w) / SHEET, (ry + h) / SHEET];
    rx += w + 4;
    rh = Math.max(rh, h);
    roofs.set(key, r);
    fresh = true;
    return r;
  }
  function sendRoofs() {
    if (!fresh) return;
    fresh = false;
    if (sheet) gl.deleteTexture(sheet);
    gl.activeTexture(gl.TEXTURE0);
    sheet = texture(gl, canvas);
  }
  function clearRoofs() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, SHEET, SHEET);
    roofs = new Map();
    [rx, ry, rh] = [0, 0, 0];
  }

  function boat(x, y, cos, sin, k, color, alpha, plain) {
    const hull = { half: 16 * k, wide: 5.6 * k, r: 2 * k, nose: 13 * k, foot: 0, top: 2.6 * k, color: plain ? [0.98, 0.98, 0.96, 1] : [0.79, 0.81, 0.83, 1], side: [0.98, 0.98, 0.96, 1], alpha };
    bodies.add(x, y, cos, sin, hull);
    casters.add(x, y, cos, sin, { ...hull, top: 4 * k });
    if (plain) return;
    // (a band in the line's color under the deck, two decks of cabins, the bridge and the funnel)
    bodies.add(x, y, cos, sin, { half: 14.6 * k, wide: 5.75 * k, r: 2 * k, along: -0.4 * k, nose: 12 * k, foot: 1.5 * k, top: 2.1 * k, color, alpha });
    bodies.add(x, y, cos, sin, { half: 8 * k, wide: 3.6 * k, r: 1.6 * k, along: -2.5 * k, foot: 2.6 * k, top: 5 * k, color: WHITE, side: [0.97, 0.97, 0.95, 1], alpha, kind: 1, bevel: 0.3 * k });
    bodies.add(x, y, cos, sin, { half: 5.4 * k, wide: 2.6 * k, r: 1.4 * k, along: -2.2 * k, foot: 5 * k, top: 7 * k, color: [0.93, 0.94, 0.95, 1], side: WHITE, alpha, kind: 1, bevel: 0.3 * k });
    bodies.add(x, y, cos, sin, { half: 1.4 * k, wide: 1.9 * k, r: 0.8 * k, along: 3.9 * k, foot: 5 * k, top: 8 * k, color: WHITE, side: WHITE, alpha, kind: 1 });
    bodies.add(x, y, cos, sin, { half: 1.5 * k, wide: 1.3 * k, r: 1.2 * k, along: -4 * k, foot: 7 * k, top: 10.6 * k, color, alpha });
    bodies.add(x, y, cos, sin, { half: 1.5 * k, wide: 1.3 * k, r: 1.2 * k, along: -4 * k, foot: 10.6 * k, top: 11.6 * k, color: DARK, alpha });
  }

  // One vehicle of the queue.
  function vehicle(q, scene, x, y, far) {
    const { size, byLoad, colors } = scene;
    const { t, alpha } = q;
    const { type } = t.line;
    const look = scene.lookOf(t.line);
    const k = size * look.scale;
    const a = (q.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const loaded = byLoad && !t.bus;
    const color = rgba(loaded ? scene.loadColor(t) : t.line.color);
    if (scene.isSelected(t)) {
      const pulse = scene.still ? 0.5 : 0.5 + 0.5 * Math.sin((scene.now / 1600) * 2 * Math.PI);
      const reach = type === 'ferry' ? 16 * k : ((look.length ?? 9) * k) / 2;
      under.add(x, y, { r: 13 + 5 * pulse, half: reach, dir: [cos, sin], fill: rgba(colors.ink), alpha: 0.75, soft: 1 });
      rings.add(x, y, { r: Math.max(7, 7 * k), half: reach, dir: [cos, sin], edge: rgba(colors.ink), line: 2 });
    }
    if (type === 'ferry') {
      if (size < scene.dotsBelow) {
        boat(x, y, cos, sin, Math.max(0.3, 0.42 * size), color, alpha, true);
        return;
      }
      if (t.state === 'moving' && !scene.still) {
        for (const s of [-1, 1]) under.add(x - (cos * 20 - sin * s * 5.6) * k * scene.upp, y - (sin * 20 + cos * s * 5.6) * k * scene.upp, { r: 1.1 * k, half: 6.5 * k, dir: [Math.cos(a - s * 0.33), Math.sin(a - s * 0.33)], fill: WHITE, alpha: 0.5 * alpha });
      }
      boat(x, y, cos, sin, k, color, alpha, far > FAR);
      return;
    }
    if (type === 'cablecar') {
      // (its cabin hangs from the cable, over the ground)
      const s = Math.max(0.55, k);
      const cabin = { half: 4.5 * s, wide: 4.5 * s, r: 2.2 * s, foot: 9 * s, top: 17 * s, color: rgba(colors.body), side: rgba(colors.body), alpha, kind: 1, bevel: s };
      bodies.add(x, y, cos, sin, cabin);
      bodies.add(x, y, cos, sin, { half: 2.6 * s, wide: 2.6 * s, r: s, foot: 17 * s, top: 18.4 * s, color, alpha });
      casters.add(x, y, cos, sin, cabin);
      return;
    }
    if (size < scene.dotsBelow) {
      // Over the whole city: a small body in the line's color with a pale roof.
      const half = (t.bus ? 2.6 : 3.2 + 3.4 * size) * (t.bus ? 1 : Math.min(1.5, look.length / 36));
      const wide = t.bus ? 1.5 : 2.2;
      const body = { half, wide, r: wide * 0.8, top: 3.4, color: loaded ? color : t.bus ? color : paler(color, 0.72), side: darker(color, 0.92), alpha, bevel: 0.8 };
      bodies.add(x, y, cos, sin, body);
      casters.add(x, y, cos, sin, body);
      return;
    }
    const half = (look.length * k) / 2;
    const wide = (look.width * k) / 2;
    const tall = look.height * k;
    const whole = { half, wide, r: 1.4 * k, nose: (look.nose ?? 2) * k, top: tall };
    casters.add(x, y, cos, sin, { ...whole, color: DARK, alpha });
    if (size < scene.carsFrom || far > FAR || !look.carX) {
      bodies.add(x, y, cos, sin, { ...whole, color: paler(color, loaded ? 0 : 0.6), side: darker(color, 0.85), alpha, bevel: 0.9 * k });
      return;
    }
    // Car by car, the livery on their roofs, a dark body between them.
    const roof = loaded ? null : roofOf(q, scene, look);
    const body = loaded ? color : look.heritage ? rgba(look.trim) : [0.86, 0.88, 0.91, 1];
    const loads = loaded && look.cars ? scene.carColors(t, look.cars) : null;
    const x0 = -look.length / 2;
    look.carX.forEach((cx, i) => {
      const front = i === look.carX.length - 1;
      const c = loads ? rgba(loads[i]) : body;
      bodies.add(x, y, cos, sin, {
        along: (cx + look.len / 2) * k, half: (look.len * k) / 2, wide, r: (look.r ?? 1.2) * k, nose: front ? look.nose * k : 0, foot: 0.7 * k, top: tall,
        color: loads ? c : color, side: loads ? darker(c, 0.85) : c, alpha, kind: 1, bevel: 1.1 * k,
        pitch: (look.len / look.doorsACar) * k, door: look.doorW * k,
        roof: roof && [roof[0] + ((roof[2] - roof[0]) * (cx - x0)) / look.length, roof[1], roof[0] + ((roof[2] - roof[0]) * (cx + look.len - x0)) / look.length, roof[3]],
      });
    });
    bodies.add(x, y, cos, sin, { half: half - 1.2 * k, wide: wide - 0.9 * k, r: 0.5 * k, foot: 0.2 * k, top: tall * 0.86, color: DARK, alpha });
  }

  function nightLights(q, scene, x, y) {
    const { glow, size } = scene;
    if (glow < 0.05 || (scene.plain && q.t.bus)) return;
    const color = rgba(q.t.line.color);
    const a = (q.angle * Math.PI) / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    lights.add(x, y, { r: Math.max(9, 20 * size), fill: color, alpha: glow * 0.4 * q.alpha * scene.glowWeight(q.t.line), soft: 1 });
    if (scene.plain || q.t.state !== 'moving' || q.t.held) return;
    const look = scene.lookOf(q.t.line);
    const k = size * look.scale;
    const nose = ((look.length ?? 26) / 2 + 13) * k;
    lights.add(x + cos * nose * scene.upp, y + sin * nose * scene.upp, { r: 8 * k, half: 9 * k, dir: [cos, sin], fill: [1, 0.9, 0.7, 1], alpha: glow * 0.55 * q.alpha, soft: 1 });
  }

  return {
    // scene: what trainRenderer.js hands over (setPainter); at(x, y): from its px to the map's fixed
    // point; camera: how far off things are.
    fill(scene, at, camera) {
      for (const l of [bodies, small, casters, pillars, under, lights, rings]) l.clear();
      const level = Math.round(scene.glow * 3);
      if (level !== lit || ry > SHEET - 60) {
        lit = level;
        clearRoofs();
      }
      const { colors, upp } = scene;
      const now = scene.now;
      for (const [x0, y0, x1, y1, age] of scene.wakes) {
        const [ax, ay] = at(x0, y0);
        const [bx, by] = at(x1, y1);
        const len = Math.hypot(bx - ax, by - ay) || 1;
        under.add((ax + bx) / 2, (ay + by) / 2, { r: ((2 + 14 * age) / 2) * Math.max(0.5, scene.size), half: len / 2 / upp, dir: [(bx - ax) / len, (by - ay) / len], fill: WHITE, alpha: 0.26 * (1 - age) ** 1.4, soft: 1 });
      }
      for (const [px, py, r, color, alpha] of scene.pulses) rings.add(...at(px, py), { r, edge: rgba(color), line: 2, alpha });
      for (const q of scene.queue) {
        const [x, y] = at(q.sx, q.sy);
        const far = camera.far(x, y);
        if (!far) continue;
        vehicle(q, scene, x, y, far);
        nightLights(q, scene, x, y);
        if (q.own) {
          // A bus of the line in the panel: a bead with an arrow, too small to be seen otherwise.
          const a = (q.angle * Math.PI) / 180;
          const r = scene.isSelected(q.t) ? 9 : 6.5;
          rings.add(x, y, { r, fill: rgba(q.t.line.color), edge: WHITE, line: 1.5, up: 7, alpha: q.alpha });
          rings.add(x + Math.cos(a) * 1.5 * upp, y + Math.sin(a) * 1.5 * upp, { r: 1.4, half: 2.4, dir: [Math.cos(a), Math.sin(a)], fill: WHITE, up: 7, alpha: q.alpha });
        }
        if (!q.t.held) continue;
        const r0 = scene.size < scene.dotsBelow ? 5 : 6 + 7 * scene.size;
        if (!q.t.broken) rings.add(x, y, { r: r0 * 0.85, edge: rgba('#f2a516'), line: 1.5, alpha: 0.9 * q.alpha });
        else {
          const p = scene.still ? 0.4 : (now % 1400) / 1400;
          rings.add(x, y, { r: r0 + 12 * p, edge: rgba('#e5322d'), line: 2, alpha: q.alpha * (1 - p) });
        }
      }
      // A station's mark again over a train standing there.
      for (const m of scene.rings) {
        const [x, y] = at(m.sx, m.sy);
        const dir = m.axis ? [m.axis[1], -m.axis[0]] : null;
        rings.add(x, y, { r: m.r, half: m.half, dir, edge: rgba(colors.land), line: 4, alpha: m.alpha });
        rings.add(x, y, { r: m.r, half: m.half, dir, edge: rgba(m.stroke), line: 2, alpha: m.alpha });
      }
    },
    // More bodies, for the ships, the cars and the columns.
    ship(x, y, angle, L, B, kind, alpha) {
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const h = Math.max(2.4, B * 0.34);
      const hull = { half: L / 2, wide: B / 2, r: B * 0.18, nose: B * 1.05, top: h, color: rgba(kind.deck), side: rgba(kind.hull), alpha };
      bodies.add(x, y, cos, sin, hull);
      casters.add(x, y, cos, sin, { ...hull, top: h * 1.7 });
      bodies.add(x, y, cos, sin, { along: -L * 0.02, half: L * 0.27, wide: B * 0.34, r: 0.5, foot: h, top: h * 1.6, color: rgba(kind.deck), alpha });
      bodies.add(x, y, cos, sin, { along: -L * 0.39, half: L * 0.06, wide: B * 0.4, r: 0.5, foot: h, top: h * 2.6, color: rgba('#f2f1ec'), side: rgba('#f2f1ec'), alpha, kind: 1 });
    },
    car(x, y, angle, k, alpha, seed, night) {
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const paint = CARS[Math.floor(seed * CARS.length) % CARS.length];
      if (k < SMALL_CAR) small.add(x, y, cos, sin, { half: 2.3 * k, wide: 0.95 * k, r: 0.5 * k, top: 1.5 * k, color: paint, side: DARK, alpha });
      else {
        bodies.add(x, y, cos, sin, { half: 2.3 * k, wide: 0.95 * k, r: 0.5 * k, foot: 0.25 * k, top: 1.05 * k, color: paint, side: darker(paint, 0.85), alpha });
        bodies.add(x, y, cos, sin, { along: -0.2 * k, half: 1.2 * k, wide: 0.8 * k, r: 0.4 * k, foot: 1.05 * k, top: 1.65 * k, color: paint, side: DARK, alpha, bevel: 0.25 * k });
      }
      if (night < 0.05) return;
      lights.add(x + cos * 5 * k * night, y + sin * 5 * k * night, { r: 2.6 * k, half: 2 * k, dir: [cos, sin], fill: [1, 0.92, 0.72, 1], alpha: 0.5 * night * alpha, soft: 1 });
      lights.add(x - cos * 3 * k, y - sin * 3 * k, { r: 2 * k, fill: [1, 0.27, 0.2, 1], alpha: 0.5 * night * alpha, soft: 1 });
    },
    // A train in its yard, `long` px from end to end.
    standing(x, y, cos, sin, long, wide, color) {
      const body = { half: long / 2, wide: wide / 2, r: wide * 0.2, top: wide * 1.1, color: paler(color, 0.35), side: darker(color, 0.8), bevel: wide * 0.2 };
      bodies.add(x, y, cos, sin, body);
      casters.add(x, y, cos, sin, body);
    },
    pillar(x, y, tall, across, color) {
      const c = rgba(color);
      pillars.add(x, y, 1, 0, { half: across / 2, wide: across / 2, r: across / 2, top: tall, color: WHITE, side: c, own: 0.75, bevel: across * 0.12 });
      under.add(x, y, { r: across * 1.5, fill: c, alpha: 0.6, soft: 1 });
    },
    under, lights, rings,
    send() {
      for (const l of [bodies, small, casters, pillars, under, lights, rings]) l.send();
      sendRoofs();
    },
    // What to draw when: scene.js.
    ground: (alpha) => shapes.draw(under, { alpha }),
    shadows: (alpha) => boxes.draw(casters, { alpha, shadow: true }),
    shine: (alpha) => shapes.draw(lights, { alpha }),
    bodies(alpha) {
      boxes.draw(small, { alpha });
      boxes.draw(bodies, { alpha, roofs: sheet });
    },
    pillars: (alpha) => boxes.draw(pillars, { alpha }),
    alerts: (alpha) => shapes.draw(rings, { alpha }),
    clear: clearRoofs,
  };
}
const CARS = ['#d9dadd', '#f4f4f2', '#3b4048', '#8f949c', '#9c2f2c', '#2d4a77'].map((c) => rgba(c));
