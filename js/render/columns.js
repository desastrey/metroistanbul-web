// Crowd columns for the 3D view: a glowing column stands on each station, as tall as the
// crowd waiting there (square root, so big stations don't hide everything), coloured like
// the station crowd tints (blue when calm, yellow → red when people don't fit on the next
// train). Drawn on a flat canvas over the tilted map, back to front, shrinking with
// distance like the map itself.

import { crowdColor } from './mapRenderer.js';

const MIN_WAITING = 5; // no column for fewer people waiting
const PX_PER_ROOT = 7; // column height per √(waiting) at the front of the view
const MAX_HEIGHT = 240;
const WIDTH = 7;
// On a narrow screen (a phone) the columns stood in one another, and over the names and trains: they are
// lower, thinner and fainter there, and of those standing close together only the biggest is drawn.
const PHONE = { below: 700, perRoot: 3.6, maxHeight: 110, width: 5, alpha: 0.75, apart: 26 };
const STAY = 1.4; // one drawn already counts as this much bigger, so that two alike don't take turns
const CALM = '#5ec8ff';

// view: the viewport (toScreen, isTilted); stations: network.stations;
// counts(): Map(stationId -> waiting); level(id): crowd level (1 = a full train).
export function createColumns(canvas, { view, stations, counts, level }) {
  const ctx = canvas.getContext('2d');
  let on = true;
  let width = 0;
  let height = 0;
  let dpr = 1;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
  }
  new ResizeObserver(resize).observe(canvas);
  let drawnSomething = false;
  let shown = new Set(); // stations with a column, on a phone

  function draw() {
    const active = on && view.isTilted();
    canvas.classList.toggle('on', active);
    if (!active) {
      if (drawnSomething) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawnSomething = false;
      }
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let list = [];
    const waiting = counts();
    // The tilted map is the flat screen's box laid back: a station outside that box isn't on
    // it, and projecting it anyway would stand its column in the sky above the horizon.
    const o = view.origin();
    for (const [id, n] of waiting) {
      if (n < MIN_WAITING) continue;
      const st = stations.get(id);
      const fx = (st.x - o.x) / o.upp;
      const fy = (st.y - o.y) / o.upp;
      if (fx < 0 || fx > width || fy < 0 || fy > height) continue;
      const p = view.toScreen(st.x, st.y);
      if (p.x < -40 || p.x > width + 40 || p.y < -40 || p.y > height + MAX_HEIGHT) continue;
      list.push({ id, p, n, lvl: level(id) });
    }
    const phone = width < PHONE.below;
    if (phone) {
      const rank = (c) => c.n * (shown.has(c.id) ? STAY : 1);
      list.sort((a, b) => rank(b) - rank(a));
      const kept = [];
      for (const c of list) {
        const apart = PHONE.apart * Math.min(1.5, Math.max(0.6, c.p.scale));
        if (!kept.some((k) => Math.abs(k.p.x - c.p.x) < apart && Math.abs(k.p.y - c.p.y) < apart)) kept.push(c);
      }
      shown = new Set(kept.map((c) => c.id));
      list = kept;
    }
    const perRoot = phone ? PHONE.perRoot : PX_PER_ROOT;
    const maxHeight = phone ? PHONE.maxHeight : MAX_HEIGHT;
    const across = phone ? PHONE.width : WIDTH;
    list.sort((a, b) => a.p.y - b.p.y); // far (higher up) first
    for (const { p, n, lvl } of list) {
      const k = Math.min(2, p.scale);
      const h = Math.min(maxHeight, perRoot * Math.sqrt(n)) * k * dpr;
      const w = Math.max(2, across * k) * dpr;
      const x = p.x * dpr;
      const y = p.y * dpr;
      const color = crowdColor(lvl) ?? CALM;
      const grad = ctx.createLinearGradient(0, y, 0, y - h);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.15, color);
      grad.addColorStop(1, color);
      ctx.globalAlpha = phone ? PHONE.alpha : 0.85;
      ctx.fillStyle = grad;
      ctx.fillRect(x - w / 2, y - h, w, h);
      // A bright cap on top.
      ctx.globalAlpha = phone ? 0.85 : 1;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(x, y - h, w / 2, w / 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    drawnSomething = true;
  }

  return {
    draw,
    setVisible(v) {
      on = v;
    },
  };
}
