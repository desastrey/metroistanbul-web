// Layers drawn on the vehicle canvas with the trains (trainRenderer.js setLayers):
//
// Close in only (PLAIN_ZOOM): zoomed out they crowded the map.
//
//   walkerLayer — people walking between two stations to change (passengers.js
//                 forEachWalker): a small dot each (one person, or two
//                 when less close), close in;
//   flowLayer   — passengers on the move along the busy stretches: dots running along the
//                 track each way, on the right of the direction of travel, closer together
//                 and quicker the more people ride there in the last half hour (loads.js);
//                 they stand still while the clock is paused (motion());
//   shipLayer   — the Bosphorus' own traffic: tankers and cargo ships along the middle of the
//                 strait (SHIP_LANE) by the simulation clock, and gulls wheeling over the
//                 ferries, drawn over them, when zoomed in.

import { signalStates } from '../sim/dispatch.js';
import { makePath, pointAlong } from '../model/path.js';

const TAU = Math.PI * 2;

// ---- Walkers ----
// Thousands of people at the morning peak, most of them out of view: whether a way between two
// stations is in it, and where, is worked out once a frame for everyone on it. Less close in than
// EVERYONE only every second person is drawn.
const EVERYONE = 1.6; // (size of the vehicles: about zoom 16)
export function walkerLayer({ network, passengers, time, visible }) {
  let frame = 0;
  return {
    draw({ ctx, size, plain, alpha, toScreen, width, height, colors }) {
      if (!visible() || plain) return;
      frame++;
      const r = 0.8 + 0.45 * Math.min(size, 2);
      const one = size >= EVERYONE ? 1 : 2;
      const edge = 10 + 4 * r * 1.6;
      // Where the way is on the screen: on it as { ax, ay, dx, dy, nx, ny }, or on = false.
      function place(way) {
        way.frame = frame;
        way.on = false;
        const a = network.stations.get(way.from);
        const b = network.stations.get(way.to);
        if (!a || !b) return;
        const [ax, ay] = toScreen(a.x, a.y);
        const [bx, by] = toScreen(b.x, b.y);
        if (Math.max(ax, bx) < -edge || Math.max(ay, by) < -edge || Math.min(ax, bx) > width + edge || Math.min(ay, by) > height + edge) return;
        const len = Math.hypot(bx - ax, by - ay) || 1;
        Object.assign(way, { on: true, ax, ay, dx: bx - ax, dy: by - ay, nx: -(by - ay) / len, ny: (bx - ax) / len });
      }
      ctx.globalAlpha = 0.55 * alpha;
      ctx.fillStyle = colors.ink;
      ctx.beginPath();
      passengers.forEachWalker(time(), (way, f, born) => {
        if (way.frame !== frame) place(way);
        if (!way.on) return;
        // (By when each set out: the same people from frame to frame.)
        const who = Math.floor(Math.abs(born) * 1000);
        if (one > 1 && who % one) return;
        // Side by side across the way rather than one on top of the other.
        // Keep each dot on its side as the arrival queue changes order.
        const side = ((Math.floor(who / one) % 9) - 4) * r * 1.6;
        const x = way.ax + way.dx * f + way.nx * side;
        const y = way.ay + way.dy * f + way.ny * side;
        if (x < -10 || y < -10 || x > width + 10 || y > height + 10) return;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
      });
      ctx.fill();
    },
  };
}

// ---- Passenger flow ----
const FLOW_FROM = 3000; // people an hour on a stretch (one way) before it shows
const FLOW_FULL = 40000; // ... and at its densest and quickest
// motion() -> ms that have gone by with the clock running (main.js): what moves them.
export function flowLayer({ network, services, passengers, scale, time, visible, motion }) {
  let segs = null; // [{ code, k (segment × 2 + direction), path (forward), dir }]
  let segsAt = -Infinity;
  let level = new Map(); // "code|k" -> 0..1
  let levelSlot = null;

  // Each line's stretches and their tracks (from its services' profiles, which follow the
  // map shown: geographic or schematic).
  function stretches(now) {
    if (segs && now - segsAt < 2000) return segs;
    segsAt = now;
    segs = [];
    const seen = new Set();
    for (const svc of services) {
      const line = svc.line;
      const idx = new Map(line.stationIds.map((id, i) => [id, i]));
      const stops = svc.profile.stops;
      for (let i = 0; i + 1 < stops.length; i++) {
        const a = idx.get(stops[i].station.id);
        const b = idx.get(stops[i + 1].station.id);
        if (a === undefined || b === undefined) continue;
        const seg = line.loop ? a : Math.min(a, b);
        const dir = svc.dir === 1 ? 1 : 0;
        const key = `${line.code}|${seg * 2 + dir}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const path = stops[i].path ?? makePath([[stops[i].station.x, stops[i].station.y], [stops[i + 1].station.x, stops[i + 1].station.y]]);
        segs.push({ code: line.code, key, path, type: line.type });
      }
    }
    return segs;
  }

  // People an hour on each stretch over the last half hour, as 0..1 (FLOW_FROM..FLOW_FULL).
  function levels(t) {
    const slot = Math.floor(t / 300);
    if (slot === levelSlot) return level;
    levelSlot = slot;
    level = new Map();
    for (const line of network.lines) {
      const x = passengers.loads.sum(line.code, slot * 300 - 1800, slot * 300, t);
      if (!x || x.seconds < 600) continue;
      for (let k = 0; k < x.vol.length; k++) {
        const perHour = (x.vol[k] * scale * 3600) / x.seconds;
        if (perHour < FLOW_FROM) continue;
        level.set(`${line.code}|${k}`, Math.min(1, (perHour - FLOW_FROM) / (FLOW_FULL - FLOW_FROM)));
      }
    }
    return level;
  }

  return {
    draw({ ctx, size, plain, now, alpha, toScreen, width, height, view }) {
      if (!visible() || plain) return; // (zoomed out they read as trains)
      const lv = levels(time());
      if (!lv.size) return;
      const off = 2 + 1.5 * Math.min(size, 1.5); // px to the right of travel
      // Short dashes along the way they go (a dark casing, then white), so they read as
      // movement rather than as stops.
      const dashes = new Path2D();
      let any = false;
      for (const s of stretches(now)) {
        const q = lv.get(s.key);
        if (q === undefined || s.type === 'ferry') continue;
        const lenPx = s.path.length / view.upp;
        if (lenPx < 6) continue;
        const [x0, y0] = toScreen(...s.path.pts[0]);
        const [x1, y1] = toScreen(...s.path.pts[s.path.pts.length - 1]);
        if (Math.max(x0, x1) < -20 || Math.min(x0, x1) > width + 20 || Math.max(y0, y1) < -20 || Math.min(y0, y1) > height + 20) continue;
        const spacing = 44 - 28 * q; // px between dashes
        const speed = 18 + 42 * q; // px a second
        const half = 2 + 2 * q; // half a dash's length
        const dir = Number(s.key.slice(s.key.indexOf('|') + 1)) % 2; // 0: down the line's station list
        const phase = ((motion() / 1000) * speed) % spacing;
        for (let d = phase; d < lenPx; d += spacing) {
          // With the trains: forward along the track for direction 0, back for 1.
          const f = dir === 0 ? d / lenPx : 1 - d / lenPx;
          const p = pointAlong(s.path, f);
          const [sx, sy] = toScreen(p.x, p.y);
          const a = ((p.angle + (dir === 0 ? 0 : 180)) * Math.PI) / 180;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          const x = sx - sa * off;
          const y = sy + ca * off;
          dashes.moveTo(x - ca * half, y - sa * half);
          dashes.lineTo(x + ca * half, y + sa * half);
          any = true;
        }
      }
      if (!any) return;
      ctx.globalAlpha = 0.9 * alpha;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(20, 24, 32, 0.7)';
      ctx.lineWidth = 4.2;
      ctx.stroke(dashes);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2;
      ctx.stroke(dashes);
    },
  };
}

// ---- Ships and gulls ----
// The middle of the Bosphorus, Black Sea to the Sea of Marmara ([lat, lng]; traced from the
// coastline data: every 50 m of it lies on the water), ~52 km.
export const SHIP_LANE = [
  [41.27, 29.165], [41.235, 29.1565], [41.225, 29.1545], [41.22, 29.135], [41.21, 29.123], [41.2, 29.1047], [41.19, 29.1013],
  [41.18, 29.0825], [41.17, 29.0735], [41.16, 29.0595], [41.15, 29.0602], [41.14, 29.068], [41.13, 29.0795], [41.122, 29.085],
  [41.115, 29.0757], [41.105, 29.0637], [41.095, 29.0605], [41.085, 29.0622], [41.075, 29.0525], [41.065, 29.0487],
  [41.055, 29.044], [41.05, 29.0427], [41.045, 29.0322], [41.04, 29.0207], [41.035, 29.0102], [41.028, 29.002],
  [41.015, 28.9992], [41.0, 28.993], [40.97, 28.975], [40.93, 28.95], [40.88, 28.92],
];
const SHIP_KMH = 18; // ~10 knots
const SHIP_EVERY = 1500; // s between ships each way (~115 a day in all; ~40,000 a year pass)
// Ship kinds: length and beam in metres, hull and deck colours.
const SHIPS = [
  { len: 180, beam: 30, hull: '#7a2b26', deck: '#3d4148' }, // tanker
  { len: 150, beam: 24, hull: '#25324a', deck: '#c4572f' }, // container ship (boxes)
  { len: 120, beam: 20, hull: '#2f4f3a', deck: '#5a5f66' }, // bulk carrier
];

// closed(t): is the strait closed to ships at time t (fog, sim/seaWeather.js)? Ships due to
// set off then wait at the anchorage; those already in the strait carry on.
export function shipLayer({ project, time, visible, metresPerUnit, closed = () => false }) {
  let lane = null;
  const laneOf = () => (lane ??= makePath(SHIP_LANE.map(([lat, lng]) => project(lng, lat))));
  const hash = (n) => {
    let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 13;
    return ((Math.imul(x, 0xc2b2ae35) ^ (x >>> 16)) >>> 0) / 4294967296;
  };

  function drawShip(ctx, x, y, angle, kind, upp) {
    const k = 1 / (metresPerUnit() * upp); // px per metre
    const L = Math.max(14, kind.len * k);
    const B = Math.max(3.2, kind.beam * k);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    // Hull with a pointed bow.
    ctx.beginPath();
    ctx.moveTo(L / 2, 0);
    ctx.lineTo(L / 2 - B * 0.9, -B / 2);
    ctx.lineTo(-L / 2, -B / 2);
    ctx.lineTo(-L / 2, B / 2);
    ctx.lineTo(L / 2 - B * 0.9, B / 2);
    ctx.closePath();
    ctx.fillStyle = kind.hull;
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = 'rgba(15, 18, 24, 0.7)';
    ctx.stroke();
    // Deck (or containers) and the white bridge at the stern.
    ctx.fillStyle = kind.deck;
    ctx.fillRect(-L / 2 + L * 0.2, -B * 0.32, L * 0.55, B * 0.64);
    ctx.fillStyle = '#f2f1ec';
    ctx.fillRect(-L / 2 + L * 0.04, -B * 0.38, L * 0.13, B * 0.76);
    ctx.restore();
  }

  return {
    draw({ ctx, dpr, plain, alpha, toScreen, width, height, view }) {
      if (!visible() || plain) return;
      const t = time();
      const path = laneOf();
      const metres = path.length * metresPerUnit();
      const duration = (metres / 1000 / SHIP_KMH) * 3600;
      // Ships under way now: those that set off in the last `duration` seconds, each way.
      ctx.globalAlpha = alpha;
      for (let way = 0; way < 2; way++) {
        const first = Math.ceil((t - duration) / SHIP_EVERY);
        for (let n = first; n * SHIP_EVERY <= t; n++) {
          const id = n * 2 + way;
          const jitter = hash(id) * SHIP_EVERY * 0.6; // not on the dot
          const e = t - n * SHIP_EVERY - jitter;
          if (e < 0 || e > duration || closed(t - e)) continue;
          const f = way === 0 ? e / duration : 1 - e / duration;
          const p = pointAlong(path, f);
          // Keep to the right of the channel (ships pass port to port).
          const a = ((p.angle + (way === 0 ? 0 : 180)) * Math.PI) / 180;
          const lane = 90 / metresPerUnit(); // m off the middle
          const [x, y] = toScreen(p.x - Math.sin(a) * lane, p.y + Math.cos(a) * lane);
          if (x < -60 || y < -60 || x > width + 60 || y > height + 60) continue;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawShip(ctx, x, y, a, SHIPS[id % SHIPS.length], view.upp);
        }
      }
    },
  };
}

// Gulls wheeling over each ferry, close up: one each, closer in three, on circles behind the boat (still,
// wings and all, while the clock is paused: motion() as for flowLayer).
export function gullLayer({ vehicles, visible, motion }) {
  return {
    over: true,
    draw({ ctx, size, plain, alpha, toScreen, width, height }) {
      if (!visible() || plain) return;
      const now = motion();
      ctx.globalAlpha = 0.95 * alpha;
      ctx.lineWidth = 1.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#ffffff';
      const wing = 5 + 3 * Math.min(size, 2);
      for (const v of vehicles()) {
        if (v.line.type !== 'ferry') continue;
        const [x, y] = toScreen(v.x, v.y);
        if (x < -40 || y < -40 || x > width + 40 || y > height + 40) continue;
        const back = ((v.angle + 180) * Math.PI) / 180;
        const seed = (typeof v.id === 'string' ? v.id.length * 31 + v.id.charCodeAt(v.id.length - 1) : v.id) || 0;
        for (let g = 0; g < (size < 1.8 ? 1 : 3); g++) {
          const w = now / (1400 + g * 260) + g * 2.1 + seed;
          const R = (14 + g * 7) * Math.min(size, 2);
          const cx = x + Math.cos(back) * R * 1.2;
          const cy = y + Math.sin(back) * R * 1.2;
          const gx = cx + Math.cos(w) * R;
          const gy = cy + Math.sin(w) * R * 0.7;
          const flap = Math.sin(now / 120 + g * 1.7 + seed) * 0.35;
          ctx.beginPath();
          ctx.moveTo(gx - wing, gy - wing * (0.25 + flap));
          ctx.quadraticCurveTo(gx - wing * 0.45, gy - wing * 0.55, gx, gy);
          ctx.quadraticCurveTo(gx + wing * 0.45, gy - wing * 0.55, gx + wing, gy - wing * (0.25 + flap));
          ctx.strokeStyle = 'rgba(30, 34, 40, 0.55)';
          ctx.lineWidth = 2.6;
          ctx.stroke();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }
      }
    },
  };
}

// Each signal stands beside the platform, pointing towards the next stop.
export function signalLayer(services, time, visible) {
  const colors = ['#42dc9a', '#ffca54', '#ff656c'];
  let second;
  let states;
  return {
    draw({ ctx, plain, alpha, toScreen, width, height }) {
      if (plain || !services.length) return;
      const now = Math.floor(time());
      if (second !== now) {
        second = now;
        states = services.map((s) => signalStates(s, now));
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#162538';
      ctx.lineWidth = 2;
      services.forEach((s, i) => {
        if (!visible(s)) return;
        const { stops } = s.profile;
        states[i].forEach((aspect, j) => {
          const a = stops[j].station;
          const b = stops[j + 1].station;
          const [x, y] = toScreen(a.x, a.y);
          if (x < -30 || x > width + 30 || y < -30 || y > height + 30) return;
          const [nx, ny] = toScreen(b.x, b.y);
          const len = Math.hypot(nx - x, ny - y);
          if (len < 55) return;
          const dx = (nx - x) / len;
          const dy = (ny - y) / len;
          ctx.fillStyle = colors[aspect];
          ctx.beginPath();
          ctx.arc(x + dx * 20 - dy * 14, y + dy * 20 + dx * 14, 4, 0, TAU);
          ctx.fill();
          ctx.stroke();
        });
      });
      ctx.restore();
    },
  };
}
