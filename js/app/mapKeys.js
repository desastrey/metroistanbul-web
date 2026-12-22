// The map with the keyboard, and said aloud. While it has the focus (#map-keys, which lies over the
// map and lets the pointer through) a ring stands at one of its stations:
//   arrows          the next station that way (the opposite one goes back the way it came); with a
//                   line picked out, along its stations only
//   Page Up/Down    the station before or after, along the line
//   Shift + arrows  a cross-hair anywhere on the map, for a route from any place or a drawn stop (only
//                   on the real map: on the schematic one, or by travel time, no place is where it is)
//   Enter           what a click there does: its details, an end of the route, a stop of the line
//   Shift + Enter   the menu a right click opens (a route from there or to there, home, work)
//   + − 0           closer, farther, everything
// Each step is said: the station, its lines, what the map says of it at the moment, how far away and
// which way. The map moves along when the ring would leave the part of it nothing covers.

import { metresBetween, onWater } from '../sim/points.js';
import { lang, t as tr, tn } from '../ui/i18n.js';
import { announce } from '../ui/keyboard.js';
import { formatCount, lineLabel, uniqueByLabel } from '../ui/labels.js';
import { hideTooltip, moveTooltip, panelToggle, showTooltip, svg, wrap } from './page.js';
import { expose } from '../share.js';

const KEYS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const STEP = 40; // px the cross-hair moves at a time
const PAN = 90; // px the map moves with an arrow, nothing being focused
const MARGIN = 56; // px kept between the ring and what covers the map
const WAYS = [ // clockwise from the north
  (d) => tr('{d} north', { d }), (d) => tr('{d} northeast', { d }), (d) => tr('{d} east', { d }), (d) => tr('{d} southeast', { d }),
  (d) => tr('{d} south', { d }), (d) => tr('{d} southwest', { d }), (d) => tr('{d} west', { d }), (d) => tr('{d} northwest', { d }),
];

export function createMapKeys(hub) {
  Object.assign(hub, { focusMap, placeMapKeys, restFocus });
  expose(hub, { get mapKeysOn() { return on; } });
  const { bounds, colorOf, coveredEdges, freeMiddle, map, network, openMenuAt, passengers, viewport } = hub;

  const el = document.getElementById('map-keys');
  const ring = el.querySelector('.map-ring');
  let on = false;
  let at = null; // where the ring is: { id } (a station), or { x, y } on the map (the cross-hair)
  let way = []; // the steps that led here: [{ key, id }]
  let line = null; // the line last gone along (Page Up / Down)
  let shown = null; // the station of the panel's that the ring has already gone to
  let dot = null; // … and that station's mark on the map
  let drawnAt = null; // where the ring was drawn last, on the screen

  const station = () => (at?.id ? network.stations.get(at.id) : null);
  const spot = () => station() ?? at;
  const latLng = (p) => {
    if (p.lat !== undefined) return p;
    const [lng, lat] = bounds.unproject(p.x, p.y);
    return { lat, lng };
  };

  // ---- Which station ----
  const { parts } = map;
  // (Those a click can reach: drawn at this zoom, their line not hidden; of the line picked out.)
  const reachable = (d) => parts.shows(d) && (!parts.focus || d.s.lines.includes(parts.focus));
  function free() {
    const { w, h } = viewport.size();
    const { top, right, bottom } = coveredEdges();
    return { x0: 0, x1: w - right, y0: top, y1: h - bottom };
  }
  const within = (p, box, m) => {
    const s = viewport.toScreen(p.x, p.y);
    return s.x >= box.x0 + m && s.x <= box.x1 - m && s.y >= box.y0 + m && s.y <= box.y1 - m;
  };
  // The nearest to a point of the screen (px).
  function nearestTo(px, py) {
    let best = null;
    let d = Infinity;
    for (const x of parts.dots) {
      if (!reachable(x)) continue;
      const s = viewport.toScreen(x.s.x, x.s.y);
      const k = Math.hypot(s.x - px, s.y - py);
      if (k < d) [best, d] = [x.s, k];
    }
    return best;
  }
  // The next one that way: the nearest, the more so the straighter it lies.
  function nextThat([ux, uy], from) {
    let best = null;
    for (const wide of [2.2, 12]) { // (within 65° of it, else 85°)
      let cost = Infinity;
      for (const d of parts.dots) {
        if (d.s.id === at.id || !reachable(d)) continue;
        const [dx, dy] = [d.s.x - from.x, d.s.y - from.y];
        const along = dx * ux + dy * uy;
        if (along <= 0 || Math.abs(dx * uy - dy * ux) > along * wide) continue;
        const k = Math.hypot(dx, dy) ** 3 / along ** 2;
        if (k < cost) [best, cost] = [d.s, k];
      }
      if (best) return best;
    }
    return null;
  }

  // ---- What is said ----
  const far = (m) =>
    m < 950 ? tr('{n} m', { n: Math.max(10, Math.round(m / 10) * 10) }) : tr('{n} km', { n: (m / 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: m < 9950 ? 1 : 0 }) });
  function whereFrom(a, b) {
    [a, b] = [latLng(a), latLng(b)];
    const angle = Math.atan2((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat);
    return WAYS[Math.round(angle / (Math.PI / 4) + 8) % 8](far(metresBetween(a, b)));
  }
  function nameOf(s) {
    const lines = uniqueByLabel(s.lines).map(lineLabel).join(', ');
    const waiting = passengers.waitingCount.get(s.id) ?? 0;
    const note = hub.reachNote(s) ?? hub.accessNote(s) ?? (waiting ? tr('{n} waiting', { n: formatCount(waiting) }) : null);
    return [`${s.name}, ${lines}`, note].filter(Boolean).join('. ');
  }
  function nameOfPlace(p) {
    const here = latLng(p);
    if (onWater(hub.coastline?.rings, here.lat, here.lng)) return tr('On the water');
    let near = null;
    let best = Infinity;
    for (const s of network.stations.values()) {
      const m = metresBetween(here, s);
      if (m < best) [near, best] = [s, m];
    }
    return near && best < 50 ? tr('At {name}', { name: near.name }) : tr('Nearest station: {name}, {far}', { name: near.name, far: whereFrom(here, near) });
  }
  const say = (from = null) => {
    const s = station();
    const text = s ? nameOf(s) : nameOfPlace(at);
    announce(from ? `${text}. ${whereFrom(from, spot())}` : text);
  };

  // ---- Going there ----
  function goTo(next, from = null) {
    at = next;
    const p = spot();
    if (!within(p, free(), MARGIN)) {
      if (hub.following) hub.setFollow(null); // (as dragging the map does)
      viewport.bringTo(p.x, p.y, ...freeMiddle());
    }
    showNote();
    say(from);
    preview();
  }
  function showNote() {
    const s = station();
    placeRing();
    if (s) showTooltip(s, ring, colorOf, hub.reachNote(s) ?? hub.accessNote(s));
    else hideTooltip();
  }
  // (Each frame while it is on: the map moves under it. main.js's loop, once the view is set.)
  function placeMapKeys() {
    if (on && at) placeRing();
  }
  function placeRing() {
    const p = spot();
    const s = viewport.toScreen(p.x, p.y);
    if (dot?.s.id !== at.id) dot = parts.dots.find((d) => d.s.id === at.id) ?? null;
    const size = dot ? Math.max(dot.hx, dot.hy) * 2 * s.scale + 16 : 30;
    const key = `${at.id} ${s.x.toFixed(1)} ${s.y.toFixed(1)} ${size.toFixed(1)}`;
    if (key === drawnAt) return;
    drawnAt = key;
    ring.classList.toggle('cross', !dot);
    ring.style.width = ring.style.height = `${size.toFixed(1)}px`;
    ring.style.transform = `translate(${(s.x - size / 2).toFixed(1)}px, ${(s.y - size / 2).toFixed(1)}px)`;
    if (at.id) moveTooltip(ring);
  }
  const onScreen = () => {
    const box = wrap.getBoundingClientRect();
    const s = viewport.toScreen(spot().x, spot().y);
    return { clientX: box.left + s.x, clientY: box.top + s.y };
  };
  // While a line is drawn: the dashed piece from its last stop to here, as under a pointer.
  function preview() {
    if (hub.drawMode?.active()) requestAnimationFrame(() => at && svg.dispatchEvent(new PointerEvent('pointermove', { ...onScreen(), pointerType: 'mouse' })));
  }

  function arrow(key, { shiftKey }) {
    const [ux, uy] = KEYS[key];
    const from = spot();
    if (shiftKey && hub.shape === 'geo') {
      const upp = viewport.unitsPerPixel();
      way = [];
      goTo({ x: from.x + ux * STEP * upp, y: from.y + uy * STEP * upp });
      return;
    }
    const opposite = { ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp', ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' }[key];
    if (at.id && way.at(-1)?.key === opposite) {
      goTo({ id: way.pop().id }, from);
      return;
    }
    const next = nextThat(KEYS[key], from);
    if (!next) {
      announce(tr('No station that way'));
      return;
    }
    if (at.id) way.push({ key, id: at.id });
    goTo({ id: next.id }, from);
  }
  function alongLine(step) {
    const s = station();
    if (!s) return;
    const codes = s.lines.filter((c) => !hub.hiddenNow.has(c));
    const code = [parts.focus, line, codes[0]].find((c) => c && codes.includes(c));
    const l = network.lines.find((x) => x.code === code);
    if (!l) return;
    line = code;
    const ids = l.stationIds;
    const i = ids.indexOf(s.id) + step;
    const id = l.loop ? ids[(i + ids.length) % ids.length] : ids[i];
    if (!id) {
      announce(tr('{line} ends here', { line: lineLabel(code) }));
      return;
    }
    way = [];
    goTo({ id }, s);
  }

  // ---- What a click does ----
  function press() {
    const s = station();
    viewport.forgetMove(); // (a click after a drag is not one: this is)
    const click = () => svg.dispatchEvent(new MouseEvent('click', { ...onScreen(), bubbles: true, cancelable: true }));
    if (hub.drawMode?.active()) {
      const stops = () => (({ lines, cur }) => lines[cur].stops)(hub.drawMode.state());
      const was = stops().length;
      const here = spot();
      const isHere = (p) => {
        const [x, y] = bounds.project(p.lng, p.lat);
        return Math.hypot(x - here.x, y - here.y) < 3 * viewport.unitsPerPixel(); // (a click lands on a whole pixel)
      };
      if (!stops().some(isHere)) click();
      const now = stops().length;
      announce(now > was ? tr('Stop {n} added: {name}', { n: now, name: s?.name ?? nameOfPlace(at) }) : tr('It is on the line already'));
      return;
    }
    if (s) hub.selectStation(s);
    else if (hub.routePicking() || hub.meetPicking()) click();
    else menu();
  }
  function menu() {
    const s = station();
    const { clientX, clientY } = onScreen();
    const place = s ?? (hub.pointsHere() ? hub.pointAt(clientX, clientY) : null); // (null, and said why, on the water)
    if (place) openMenuAt(place, s?.id);
  }
  // Closer or farther, about the ring; then how many stations there are to go to.
  function zoom(factor) {
    const p = spot();
    viewport.zoomOn(p.x, p.y, factor);
    sayCount();
  }
  let counting = 0;
  function sayCount() {
    clearTimeout(counting);
    counting = setTimeout(() => {
      if (!on) return;
      const box = free();
      const n = parts.dots.filter((d) => reachable(d) && within(d.s, box, 0)).length;
      announce(tn(n, '{n} station in view', '{n} stations in view'));
      showNote();
    }, 600);
  }

  // ---- The focus ----
  // Where it was; else the station the panel shows, or the one nearest to the middle of what is in view.
  function start() {
    const v = hub.panel.view();
    if (v.kind === 'station' && v.station.id !== shown) {
      shown = v.station.id;
      at = { id: shown };
      way = [];
    }
    if (at && within(spot(), free(), 0) && (!at.id || reachable(parts.dots.find((d) => d.s.id === at.id)))) return;
    const { w, h } = viewport.size();
    const [fx, fy] = freeMiddle();
    const near = nearestTo(fx * w, fy * h);
    const mid = viewport.toWorld(...(({ left, top }) => [left + fx * w, top + fy * h])(wrap.getBoundingClientRect()));
    at = near ? { id: near.id } : mid;
    way = [];
  }
  el.addEventListener('focus', () => {
    on = true;
    start();
    wrap.classList.add('map-keys-on');
    drawnAt = null;
    showNote();
    say();
  });
  el.addEventListener('blur', () => {
    on = false;
    wrap.classList.remove('map-keys-on');
    hideTooltip();
    announce(null);
  });
  el.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (KEYS[e.key]) arrow(e.key, e);
    else if (e.key === 'PageDown' || e.key === 'PageUp') alongLine(e.key === 'PageDown' ? 1 : -1);
    else if (e.key === 'ContextMenu' || (e.shiftKey && (e.key === 'Enter' || e.key === 'F10'))) menu();
    else if (e.key === 'Enter') press();
    else if (e.key === '+' || e.key === '=') zoom(1.5);
    else if (e.key === '-' || e.key === '_') zoom(1 / 1.5);
    else {
      if (e.key === '0') sayCount(); // (all of it: viewport.js)
      return;
    }
    e.preventDefault();
    e.stopPropagation(); // (Enter runs a drawn line, + and − zoom about the middle: not here)
  });
  function focusMap() {
    el.focus({ preventScroll: true });
  }
  // (A screen reader's press, which may come without the focus. A pointer never reaches it.)
  el.addEventListener('click', () => (on ? press() : focusMap()));
  // After a box on the map that had the focus has gone: to the panel beside it, else the map.
  function restFocus() {
    if (hub.panel.isOpen()) hub.panel.focus();
    else focusMap();
  }

  // Nothing has the focus, and the map was the last thing touched: the arrows move it.
  let touched = true;
  window.addEventListener('pointerdown', (e) => (touched = Boolean(e.target.closest?.('.stage, .zoom-controls'))), true);
  window.addEventListener('keydown', (e) => {
    const [ux, uy] = KEYS[e.key] ?? [];
    if (ux === undefined || !touched || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target !== document.body && !e.target.closest?.('.zoom-controls')) return;
    e.preventDefault();
    if (hub.following) hub.setFollow(null);
    viewport.moveBy(ux * PAN, uy * PAN);
  });

  // ---- The buttons that skip there (index.html .skips) ----
  document.getElementById('skip-map').addEventListener('click', focusMap);
  document.getElementById('skip-panel').addEventListener('click', () => {
    if (hub.panel.isOpen()) hub.panel.focus();
    else panelToggle.click();
  });
}
