// Lines drawn on the map ("Draw a line", js/ui/draw.js), up to MAX_DRAWN of them.
//
// They live in the link (&draw=…) and, when the page is built, become more projects for
// scenario.js, run like lines under construction: trains, passengers (with estimated
// demand at new stations, ridership.js), the route planner and the "time saved" maps.
//
// Link format: lines separated by "*"; each the type's letter (m: metro, t: tram), with ":" and
// the line's name if it was given one, then the stops in order, separated by "~": the id of a
// station in service, or "lat,lng" for a new station, with ":" and its name if it was given one.
//   draw=m:Kuzey~yenikapi~41.01234,28.95678:Yeni Mahalle~taksim*t~taksim~41.05,28.98
// In the page: [{ kind: 'metro' | 'tram', name?, stops: [{ id } | { lat, lng, name? }] }].

export const DRAWN_CODE = 'X';
export const DRAWN_COLORS = ['#7c3aed', '#db2777', '#0d9488', '#ea580c', '#2563eb', '#4d7c0f'];
export const MAX_DRAWN = DRAWN_COLORS.length;
export const DRAWN_KINDS = { m: 'metro', t: 'tram' };
const MAX_NAME = 40;

// The code the nth line drawn runs as (X, X2, X3…), and back: -1 for a line not drawn.
export const drawnCode = (n) => (n ? `${DRAWN_CODE}${n + 1}` : DRAWN_CODE);
export const drawnIndex = (code) => (code === DRAWN_CODE ? 0 : /^X[2-9]$/.test(code) ? Number(code.slice(1)) - 1 : -1);

const COORD = /^(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)(?::(.*))?$/;

// A name typed, without what parts the link; undefined for none.
export const tidyName = (s) => String(s ?? '').replace(/[~*:\s]+/g, ' ').trim().slice(0, MAX_NAME).trim() || undefined;

// The lines with two stops or more -> link text.
export function encodeDrawn(lines) {
  const named = (text, name) => (tidyName(name) ? `${text}:${tidyName(name)}` : text);
  return lines
    .filter((l) => l.stops.length > 1)
    .map(({ kind, name, stops }) => {
      const letter = Object.keys(DRAWN_KINDS).find((k) => DRAWN_KINDS[k] === kind) ?? 'm';
      return [named(letter, name), ...stops.map((s) => s.id ?? named(`${s.lat.toFixed(5)},${s.lng.toFixed(5)}`, s.name))].join('~');
    })
    .join('*');
}

// Link text -> the lines (null if there are none).
export function decodeDrawn(text) {
  const lines = (text ?? '').split('*').slice(0, MAX_DRAWN).flatMap((part) => {
    const [head, ...parts] = part.split('~');
    const kind = DRAWN_KINDS[head.split(':')[0]];
    if (!kind || parts.length < 2) return [];
    const name = tidyName(head.split(':').slice(1).join(' '));
    const stops = parts.map((p) => {
      const m = COORD.exec(p);
      if (!m) return { id: p };
      const own = tidyName(m[3]);
      return { lat: Number(m[1]), lng: Number(m[2]), ...(own ? { name: own } : {}) };
    });
    return [{ kind, ...(name ? { name } : {}), stops }];
  });
  return lines.length ? lines : null;
}

// Are two new stops the same place (a station two drawn lines share)?
export const samePlace = (a, b) => !a.id && !b.id && a.lat === b.lat && a.lng === b.lng;

function km(a, b) {
  const dx = (b.lng - a.lng) * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180) * 111.32;
  const dy = (b.lat - a.lat) * 110.574;
  return Math.hypot(dx, dy);
}

// Length of the drawn line in km (straight between stops). stops: [{ lat, lng }].
export const drawnLength = (stops) => stops.slice(1).reduce((sum, s, i) => sum + km(stops[i], s), 0);

// A rough building cost, million US dollars per km: an underground metro and a street
// tram at about what recent lines in Turkey have cost. Only an order of magnitude: the
// real cost depends on depth, ground, stations and land.
export const COST_PER_KM = { metro: 130, tram: 25 };
export const drawnCost = (kind, lengthKm) => lengthKm * (COST_PER_KM[kind] ?? COST_PER_KM.metro);

// Name for a new stop: the one it was given, or its district (nearest district centre), numbered
// when there are several new stops there or a station in service already has that name
// ("Ümraniye 2"). taken: names of stations in service.
export function nameStops(stops, districts, taken = new Set()) {
  const district = (s) => {
    let best = null;
    let d = Infinity;
    for (const c of districts ?? []) {
      const k = km(s, c);
      if (k < d) [best, d] = [c.name, k];
    }
    return best;
  };
  const names = stops.map((s) => (s.id || s.name ? null : district(s)));
  const total = new Map();
  for (const n of names) if (n) total.set(n, (total.get(n) ?? 0) + 1);
  const seen = new Map();
  return names.map((n, i) => {
    if (!n) return (!stops[i].id && stops[i].name) || null;
    seen.set(n, (seen.get(n) ?? 0) + 1);
    if (total.get(n) > 1) return `${n} ${seen.get(n)}`;
    return taken.has(n) ? `${n} 2` : n;
  });
}

// The same for several lines: [[name or null for a station in service]]. A stop two of them
// share has one name, the first one's.
export function nameLines(lines, districts, taken = new Set()) {
  const all = [];
  for (const l of lines) for (const s of l.stops) if (s.id || !all.some((x) => samePlace(x, s))) all.push(s);
  const names = nameStops(all, districts, taken);
  return lines.map((l) => l.stops.map((s) => (s.id ? null : names[all.findIndex((x) => samePlace(x, s))])));
}

// The drawn lines as projects for scenario.js openProjects, each with its code; one with fewer
// than two usable stops is left out. raw: lines.json (positions of stations in service), places:
// places.json, nameOf(n): the name of the nth line if it wasn't given one.
export function drawnProjects(drawn, raw, places, nameOf) {
  if (!drawn) return [];
  const known = new Map();
  for (const line of raw.lines) for (const s of line.stations) if (!known.has(s.id)) known.set(s.id, s);
  const lines = drawn.map((l) => ({
    ...l,
    stops: l.stops.map((s) => (s.id ? (known.has(s.id) ? { id: s.id, lat: known.get(s.id).lat, lng: known.get(s.id).lng } : null) : s)).filter(Boolean),
  }));
  const names = nameLines(lines, places?.districts, new Set([...known.values()].map((s) => s.name)));
  return lines.flatMap(({ kind, name, stops }, n) => (stops.length < 2 ? [] : [{
    code: drawnCode(n),
    name: name ?? nameOf(n),
    color: DRAWN_COLORS[n],
    kind,
    segments: [], // straight track between stops
    ordered: true, // keep the stops in the order drawn
    drawn: true, // but find walking transfers near new stops (scenario.js)
    stations: stops.map((s, i) => ({ name: s.id ? known.get(s.id).name : (names[n][i] ?? `${name ?? nameOf(n)} ${i + 1}`), lat: s.lat, lng: s.lng })),
  }]));
}
