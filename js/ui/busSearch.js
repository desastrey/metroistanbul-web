// İETT's bus lines and stops in the search boxes (topbar.js createSearch, palette.js), from the bus
// network (sim/busnet.js); nothing until it is loaded.
//
// findLines(query, limit) -> [{ code, name, exact }]: by the code ("19", "500t": the code itself
//   first), or by two or more words of the name ("kadıköy taksim"), those with the most buses first
// findStops(query, limit) -> [{ stop, name, lat, lng, count, score }]: stops by name, those of one
//   name close together as one (stop: the one with the most lines; count: how many); score as
//   matchScore's (0 starts with it, 1 a word does, 2 anywhere)

import { busNet, busTitle } from '../sim/busnet.js';
import { fold, matchScore } from './topbar.js';

const TOGETHER = 450; // m between the stops of one name that count as one place

let index = null;
function indexed() {
  const net = busNet();
  if (!net || index?.net === net) return index;
  const lines = net.lines.map((l) => {
    const name = busTitle(l.name) ?? '';
    let buses = 0;
    for (let p = l.first; p < l.end; p++) buses += net.depStart[p * 3 + 1] - net.depStart[p * 3];
    return { code: l.code, name, buses, key: fold(l.code).replace(/ /g, ''), words: fold(name).split(' ') };
  });
  const byName = new Map();
  for (let i = 0; i < net.stops; i++) {
    const n = net.name[i];
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(i);
  }
  const calls = (i) => net.atStart[i + 1] - net.atStart[i];
  const names = [...byName].map(([n, stops]) => {
    const name = net.title(n);
    const key = fold(name);
    return { name, key, words: key.split(' '), stops: stops.sort((a, b) => calls(b) - calls(a)), places: null };
  });
  index = { net, lines, names };
  return index;
}
// The stops of a name, those near each other as one place.
function placesOf(net, x) {
  if (x.places) return x.places;
  x.places = [];
  for (const i of x.stops) {
    const near = x.places.find((p) => {
      const dy = (net.lat[i] - p.lat) * 110574;
      const dx = (net.lng[i] - p.lng) * 111320 * Math.cos((p.lat * Math.PI) / 180);
      return dx * dx + dy * dy < TOGETHER * TOGETHER;
    });
    if (near) near.count++;
    else x.places.push({ stop: i, name: x.name, lat: net.lat[i], lng: net.lng[i], count: 1 });
  }
  return x.places;
}

export function findLines(query, limit = 4) {
  const ix = indexed();
  const q = fold(query);
  if (!ix || !q) return [];
  const code = q.replace(/ /g, '');
  const words = q.split(' ');
  if (/\d/.test(code)) {
    return ix.lines
      .filter((l) => l.key.startsWith(code))
      .sort((a, b) => (a.key === code ? 0 : 1) - (b.key === code ? 0 : 1) || a.key.length - b.key.length || a.key.localeCompare(b.key))
      .slice(0, limit)
      .map((l) => ({ code: l.code, name: l.name, exact: l.key === code }));
  }
  if (words.length < 2 || words.some((w) => w.length < 2)) return [];
  return ix.lines
    .filter((l) => words.every((w) => l.words.some((x) => x.startsWith(w))))
    .sort((a, b) => b.buses - a.buses)
    .slice(0, limit)
    .map((l) => ({ code: l.code, name: l.name, exact: false }));
}

export function findStops(query, limit = 3) {
  const ix = indexed();
  const q = fold(query);
  if (!ix || q.length < 2) return [];
  const found = [];
  for (const x of ix.names) {
    const score = matchScore(x.key, x.words, q);
    if (score >= 0) found.push([x.key === q ? -0.5 : score, x]);
  }
  found.sort((a, b) => a[0] - b[0] || a[1].key.length - b[1].key.length || b[1].stops.length - a[1].stops.length);
  const out = [];
  for (const [score, x] of found) {
    for (const p of placesOf(ix.net, x)) {
      if (out.length >= limit) return out;
      out.push({ ...p, score });
    }
  }
  return out;
}
