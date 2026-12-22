// The İETT bus stops (sim/busnet.js) on the real map, close in: a small sign at each, and its name
// closer still. A click opens the stop in the panel. The one in the panel shows at any scale.
//
// createBusStops(svg, net, { project, metresPerUnit, select(stop) }) ->
//   { draw(box, upp, { on, chosen }) }: box the part of the map in view, upp map units a pixel, on
//   whether to show them, chosen the stop in the panel or null

import { t } from '../ui/i18n.js';

export const STOPS_FROM = 3.2; // metres a pixel: closer than this the stops show,
const NAMES_FROM = 1.1; // and their names
const NEAR = 0.0012; // ° around a stop where one of the same name goes without it

function el(name, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

export function createBusStops(svg, net, { project, metresPerUnit, select }) {
  const layer = el('g', { class: 'bus-stops-map' });
  svg.querySelector('.stations').before(layer);
  // Where each is, in the order of a grid of the map (net.eachNear works in degrees).
  const x = new Float64Array(net.stops);
  const y = new Float64Array(net.stops);
  for (let i = 0; i < net.stops; i++) [x[i], y[i]] = project(net.lng[i], net.lat[i]);
  const byX = Array.from(x.keys()).sort((a, b) => x[a] - x[b]);
  const from = (v) => {
    let lo = 0;
    let hi = byX.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (x[byX[mid]] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const signs = new Map(); // stop -> its sign, kept once made
  function signOf(stop) {
    if (signs.has(stop)) return signs.get(stop);
    const g = el('g', { class: 'bus-stop', 'data-stop': stop });
    const title = el('title');
    title.textContent = `${net.title(net.name[stop])}${net.to[stop] ? ` · ${t('toward {to}', { to: net.title(net.to[stop]) })}` : ''}`;
    const name = el('text', { x: 11, y: 4 });
    name.textContent = net.title(net.name[stop]);
    g.append(title, el('circle', { class: 'hit', r: 12 }), el('rect', { class: 'sign', x: -6, y: -6, width: 12, height: 12, rx: 3 }), el('path', { d: 'M-3 -3.2H3V1.6H-3ZM-2.6 1.6V3M2.6 1.6V3M-3 -0.4H3' }), name);
    g.addEventListener('click', (e) => {
      e.stopPropagation();
      select(stop);
    });
    signs.set(stop, g);
    return g;
  }

  let shown = [];
  function draw(box, upp, { on, chosen = null }) {
    const mpp = upp * metresPerUnit;
    const seen = [];
    if (on && mpp <= STOPS_FROM) {
      for (let k = from(box.x0); k < byX.length && x[byX[k]] <= box.x1; k++) {
        const i = byX[k];
        if (y[i] >= box.y0 && y[i] <= box.y1) seen.push(i);
      }
    }
    if (chosen !== null && !seen.includes(chosen)) seen.push(chosen);
    // One name for the stops facing each other, the first from the west.
    const named = mpp <= NAMES_FROM ? new Set() : null;
    if (named) {
      const last = new Map(); // name -> the stop that has it
      for (const i of seen) {
        const j = last.get(net.name[i]);
        if (j !== undefined && Math.abs(net.lng[i] - net.lng[j]) < NEAR && Math.abs(net.lat[i] - net.lat[j]) < NEAR) continue;
        last.set(net.name[i], i);
        named.add(i);
      }
    }
    // (Smaller where there are many of them.)
    const size = upp * (mpp > 2 ? 0.62 : mpp > 1.4 ? 0.8 : 1);
    for (const i of seen) {
      const g = signOf(i);
      g.setAttribute('transform', `translate(${x[i].toFixed(2)} ${y[i].toFixed(2)}) scale(${(i === chosen ? upp * 1.35 : size).toFixed(5)})`);
      g.classList.toggle('named', i === chosen || Boolean(named?.has(i)));
      g.classList.toggle('on', i === chosen);
    }
    if (seen.length !== shown.length || seen.some((s, k) => s !== shown[k])) layer.replaceChildren(...seen.map(signOf));
    shown = seen;
  }
  return { draw };
}
