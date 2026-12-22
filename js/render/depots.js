// The depots (data/depots.json) on the real map: a mark with how many vehicles are inside, and close in the yard
// with its tracks, the way to the line in the line's colour, and the trains standing in it now, each as long as it
// is. The Metrobüs's garages have no tracks: its buses stand there in rows. A click opens the depot in the panel.

import { depotName } from '../ui/labels.js';
import { t } from '../ui/i18n.js';

const MARK_FROM = 24; // metres a pixel: closer than this the marks show,
const YARD_FROM = 14; // the yards,
const PARKED_FROM = 5; // the vehicles standing in them,
const NAME_FROM = 7; // and the names
const STRAIGHT = 0.12; // radians a stretch of track may turn for a train to stand on it
const APART = 3.4; // metres between the middles of two standing side by side

function el(name, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

// Where trains of `length` metres can stand on tracks (lists of [x, y] in metres): [[x0, y0, x1, y1], …], the
// longest straight stretches first, none across another. taken: the places used already (added to).
export function standsOn(tracks, length, count, taken = []) {
  const stretches = [];
  for (const track of tracks) {
    let from = 0;
    for (let i = 1; i < track.length; i++) {
      const [ax, ay] = track[from];
      const heading = Math.atan2(track[from + 1][1] - ay, track[from + 1][0] - ax);
      const next = track[i + 1];
      const turn = next ? Math.abs(Math.atan2(Math.sin(Math.atan2(next[1] - track[i][1], next[0] - track[i][0]) - heading), Math.cos(Math.atan2(next[1] - track[i][1], next[0] - track[i][0]) - heading))) : Infinity;
      if (turn <= STRAIGHT) continue;
      const [bx, by] = track[i];
      stretches.push({ ax, ay, bx, by, long: Math.hypot(bx - ax, by - ay) });
      from = i;
    }
  }
  // The yard itself first: where others run alongside (not on the way in, or a track by itself).
  for (const s of stretches) {
    const [ux, uy] = [(s.bx - s.ax) / s.long, (s.by - s.ay) / s.long];
    s.beside = stretches.filter((o) => {
      if (o === s || o.long < length) return false;
      if (Math.abs(ux * (o.by - o.ay) - uy * (o.bx - o.ax)) > 0.17 * o.long) return false; // (ten degrees)
      const [mx, my] = [(o.ax + o.bx) / 2 - s.ax, (o.ay + o.by) / 2 - s.ay];
      const along = mx * ux + my * uy;
      return Math.abs(mx * uy - my * ux) < 30 && along > 0 && along < s.long;
    }).length;
  }
  stretches.sort((a, b) => Math.min(3, b.beside) - Math.min(3, a.beside) || b.long - a.long);
  const out = [];
  for (const { ax, ay, bx, by, long } of stretches) {
    const n = Math.floor((long + 4) / (length + 4));
    if (!n) continue;
    if (out.length >= count) break;
    const [ux, uy] = [(bx - ax) / long, (by - ay) / long];
    const lead = (long - n * length - (n - 1) * 4) / 2;
    for (let i = 0; i < n && out.length < count; i++) {
      const s = lead + i * (length + 4);
      const place = [ax + ux * s, ay + uy * s, ax + ux * (s + length), ay + uy * (s + length)];
      if (taken.some((x) => near(x, place))) continue;
      taken.push(place);
      out.push(place);
    }
  }
  return out;
}
// Do two standing trains touch? (Points along the shorter one against the longer one.)
function near(p, q) {
  const [a, b] = Math.hypot(p[2] - p[0], p[3] - p[1]) >= Math.hypot(q[2] - q[0], q[3] - q[1]) ? [p, q] : [q, p];
  const [dx, dy] = [a[2] - a[0], a[3] - a[1]];
  const long2 = dx * dx + dy * dy;
  for (let i = 0; i <= 6; i++) {
    const [x, y] = [b[0] + ((b[2] - b[0]) * i) / 6, b[1] + ((b[3] - b[1]) * i) / 6];
    const f = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / long2));
    if (Math.hypot(a[0] + dx * f - x, a[1] + dy * f - y) < APART) return true;
  }
  return false;
}

// Rows of buses `length` metres long in a garage's area ([x, y] in metres), along its longest side.
export function rowsIn(area, length, count) {
  const inside = (x, y) => {
    let on = false;
    for (let i = 0, j = area.length - 1; i < area.length; j = i++) {
      const [ax, ay] = area[i];
      const [bx, by] = area[j];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) on = !on;
    }
    return on;
  };
  let side = [0, 1, 0]; // the longest: its length and direction
  area.forEach(([ax, ay], i) => {
    const [bx, by] = area[(i + 1) % area.length];
    const long = Math.hypot(bx - ax, by - ay);
    if (long > side[0]) side = [long, (bx - ax) / long, (by - ay) / long];
  });
  const [, ux, uy] = side;
  const at = (u, v) => [u * ux - v * uy, u * uy + v * ux];
  const us = area.map(([x, y]) => x * ux + y * uy);
  const vs = area.map(([x, y]) => y * ux - x * uy);
  const out = [];
  // (Side by side across the row, three metres and a half each, a bus's length and a lane between rows.)
  for (let v = Math.min(...vs) + 5; v + length < Math.max(...vs) - 5; v += length + 8) {
    for (let u = Math.min(...us) + 5; u < Math.max(...us) - 5; u += 3.6) {
      const [a, b] = [at(u, v), at(u, v + length)];
      if (![at(u - 2, v - 1), at(u + 2, v - 1), at(u - 2, v + length + 1), at(u + 2, v + length + 1)].every(([x, y]) => inside(x, y))) continue;
      out.push([...a, ...b]);
      if (out.length >= count) return out;
    }
  }
  return out;
}

// data: data/depots.json; linesOf(id): the codes of the lines that keep vehicles there; colorOf(code);
// bounds: from projectStations; select(id, event).
export function createDepots(svg, data, { linesOf, colorOf, bounds, select }) {
  const { project, metresPerUnit } = bounds;
  const ground = el('g', { class: 'depots' });
  svg.querySelector('.walk-links').before(ground);
  const marks = el('g', { class: 'depot-marks' });
  svg.querySelector('.stations').after(marks);
  const list = [];
  for (const [id, depot] of Object.entries(data.depots)) {
    const codes = linesOf(id);
    if (!codes.length) continue;
    const [x, y] = project(...depot.at);
    // Metres east and north of its middle, and back (as tools/build_depots.py measures them).
    const [kx, ky] = [111320 * Math.cos((depot.at[1] * Math.PI) / 180), 110540];
    const map = (mx, my) => project(depot.at[0] + mx / kx, depot.at[1] + my / ky);
    const local = ([lng, lat]) => [(lng - depot.at[0]) * kx, (lat - depot.at[1]) * ky];
    const mark = el('g', { class: 'depot-mark', 'data-depot': id });
    const title = el('title');
    const number = el('text', { y: 4 });
    const plate = el('rect', { class: 'plate', y: -11, height: 22, rx: 6 });
    const shed = el('path', { d: 'M0 6V-2.5L5.5 -6.5L11 -2.5V6M3 6V0.5H8V6' });
    const name = el('text', { class: 'depot-name', y: 26 });
    name.textContent = depotName(depot);
    mark.append(title, el('rect', { class: 'hit', x: -26, y: -16, width: 52, height: 32 }), plate, shed, number, name);
    mark.addEventListener('click', (e) => {
      e.stopPropagation();
      select(id, e);
    });
    list.push({ id, depot, codes, x, y, map, local, mark, title, number, plate, shed, yard: null, stock: new Map() });
  }

  // A depot's yard, drawn the first time it is seen close: { g, ways, parked: Map line -> { path, places } }.
  function yardOf(d) {
    if (d.yard) return d.yard;
    const { depot } = d;
    const g = el('g', { class: 'depot' });
    const pairs = (flat) => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i] / 10, flat[2 * i + 1] / 10]);
    const line = (points) => `M${points.map((p) => d.map(...p).map((v) => v.toFixed(3)).join(',')).join('L')}`;
    const area = depot.area ? depot.area.map(([lng, lat]) => project(lng, lat)) : null;
    if (area) g.append(el('path', { class: 'depot-area', d: `M${area.map((p) => p.map((v) => v.toFixed(3)).join(',')).join('L')}Z` }));
    const tracks = (depot.tracks ?? []).map(pairs);
    if (tracks.length) g.append(el('path', { class: 'depot-track', d: tracks.map(line).join('') }));
    const ways = [];
    const parked = new Map();
    const taken = [];
    // (The longest trains first: the short ones find room anywhere.)
    const metres = (code) => data.metres[code.replace(/[PW]\d+$/, '')] ?? 90;
    for (const code of [...d.codes].sort((a, b) => metres(b) - metres(a))) {
      for (const way of data.ways[code.replace(/[PW]\d+$/, '')] ?? []) {
        if (way.depot !== d.id || way.metres < 300) continue; // (one right beside it needs none)
        const path = el('path', { class: 'depot-way', d: `M${way.path.map(([lng, lat]) => project(lng, lat).map((v) => v.toFixed(3)).join(',')).join('L')}`, style: `stroke:${colorOf(code)}` });
        ways.push({ code, path });
        g.append(path);
      }
      const path = el('path', { class: 'depot-parked', style: `stroke:${colorOf(code)}` });
      parked.set(code, { path, places: null, tracks, taken, metres: metres(code) });
    }
    for (const { path } of parked.values()) g.append(path);
    d.yard = { g, ways, parked, shown: '' };
    return d.yard;
  }
  // Where a line's vehicles stand, as many as it can have there.
  function placesOf(d, code, most) {
    const p = d.yard.parked.get(code);
    if (p.places && p.places.most >= most) return p.places.list;
    const at = p.tracks.length ? standsOn(p.tracks, p.metres, most, p.taken) : d.depot.area ? rowsIn(d.depot.area.map(d.local), p.metres, most) : [];
    p.places = { most, list: at.map(([x0, y0, x1, y1]) => `M${d.map(x0, y0).map((v) => v.toFixed(3)).join(',')}L${d.map(x1, y1).map((v) => v.toFixed(3)).join(',')}`) };
    return p.places.list;
  }

  let seen = []; // those in view
  let near = { yard: false, parked: false };

  // box: the part of the map in view; upp: map units a pixel; hidden: the lines not shown.
  function draw({ x0, x1, y0, y1 }, upp, hidden) {
    const mpp = upp * metresPerUnit;
    near = { yard: mpp <= YARD_FROM, parked: mpp <= PARKED_FROM };
    marks.classList.toggle('named', mpp <= NAME_FROM);
    const pad = 2500 / metresPerUnit; // (the way to the line can come from far outside)
    const on = (d, by) => d.x > x0 - by && d.x < x1 + by && d.y > y0 - by && d.y < y1 + by && d.codes.some((code) => !hidden.has(code));
    seen = mpp <= MARK_FROM ? list.filter((d) => on(d, pad)) : [];
    marks.replaceChildren(...seen.map((d) => d.mark));
    ground.replaceChildren(...(near.yard ? seen.map((d) => yardOf(d).g) : []));
    for (const d of seen) {
      d.mark.setAttribute('transform', `translate(${d.x} ${d.y}) scale(${upp})`);
      if (!near.yard) continue;
      for (const { code, path } of d.yard.ways) path.style.display = hidden.has(code) ? 'none' : '';
      // (Three metres wide, and never less than a pixel and a half.)
      for (const { path } of d.yard.parked.values()) path.style.strokeWidth = Math.max(3 / metresPerUnit, 1.5 * upp);
    }
    fill();
  }

  // The numbers on the marks and the vehicles in the yards in view.
  function fill() {
    for (const d of seen) {
      let inside = 0;
      for (const { inside: n } of d.stock.values()) inside += n;
      if (d.number.textContent !== String(inside)) {
        d.number.textContent = inside;
        // (As wide as its number.)
        const digits = 7 * String(inside).length;
        const wide = 26 + digits;
        d.plate.setAttribute('width', wide);
        d.plate.setAttribute('x', -wide / 2);
        d.shed.setAttribute('transform', `translate(${5 - wide / 2} 0)`);
        d.number.setAttribute('x', wide / 2 - 6 - digits / 2);
        d.title.textContent = `${depotName(d.depot)} · ${t('{n} inside', { n: inside })}`;
      }
      if (!d.yard) continue;
      const key = near.parked ? [...d.stock].map(([code, x]) => `${code}:${x.inside}`).join() : '';
      if (d.yard.shown === key) continue;
      d.yard.shown = key;
      for (const [code, { path }] of d.yard.parked) {
        const x = d.stock.get(code);
        path.setAttribute('d', near.parked && x ? placesOf(d, code, x.trains).slice(0, x.inside).join('') : '');
      }
    }
  }

  return {
    draw,
    inView: () => seen.length > 0,
    // stock: Map depot -> [{ g, inside, trains }] (fleet.stockAt).
    update(stock) {
      for (const d of seen) {
        d.stock = new Map();
        for (const { g, inside, trains } of stock.get(d.id) ?? []) {
          const x = d.stock.get(g.line.code) ?? d.stock.set(g.line.code, { inside: 0, trains: 0 }).get(g.line.code);
          x.inside += inside;
          x.trains += trains;
        }
      }
      fill();
    },
    at: (id) => list.find((d) => d.id === id) ?? null,
    choose(id) {
      for (const d of list) d.mark.classList.toggle('on', d.id === id);
    },
  };
}
