// A line drawn on the map ("Draw a line", js/ui/draw.js).
//
// It lives in the link (&draw=…) and, when the page is built, becomes one more project for
// scenario.js, run like a line under construction: trains, passengers (with estimated
// demand at new stations, ridership.js), the route planner and the "time saved" maps.
//
// Link format: the type's letter (m: metro, t: tram), then the stops in order, separated
// by "~": the id of a station in service, or "lat,lng" for a new station.
//   draw=m~yenikapi~41.01234,28.95678~taksim

export const DRAWN_CODE = 'X';
export const DRAWN_COLOR = '#7c3aed';
export const DRAWN_KINDS = { m: 'metro', t: 'tram' };

const COORD = /^(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)$/;

// { kind: 'metro' | 'tram', stops: [{ id } | { lat, lng }] } -> link text.
export function encodeDrawn({ kind, stops }) {
  const letter = Object.keys(DRAWN_KINDS).find((k) => DRAWN_KINDS[k] === kind) ?? 'm';
  return [letter, ...stops.map((s) => s.id ?? `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`)].join('~');
}

// Link text -> { kind, stops } (null if it isn't one).
export function decodeDrawn(text) {
  const [letter, ...parts] = (text ?? '').split('~');
  if (!DRAWN_KINDS[letter] || parts.length < 2) return null;
  const stops = parts.map((p) => {
    const m = COORD.exec(p);
    return m ? { lat: Number(m[1]), lng: Number(m[2]) } : { id: p };
  });
  return { kind: DRAWN_KINDS[letter], stops };
}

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

// Name for a new stop: its district (nearest district centre), numbered when the line
// has several new stops there or a station in service already has that name ("Ümraniye 2").
// taken: names of stations in service.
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
  const names = stops.map((s) => (s.id ? null : district(s)));
  const total = new Map();
  for (const n of names) if (n) total.set(n, (total.get(n) ?? 0) + 1);
  const seen = new Map();
  return names.map((n) => {
    if (!n) return null;
    seen.set(n, (seen.get(n) ?? 0) + 1);
    if (total.get(n) > 1) return `${n} ${seen.get(n)}`;
    return taken.has(n) ? `${n} 2` : n;
  });
}

// The drawn line as a project for scenario.js openProjects (null if it has < 2 usable stops).
// raw: lines.json (positions of stations in service), places: places.json, name: its name.
export function drawnProject(drawn, raw, places, name) {
  if (!drawn) return null;
  const known = new Map();
  for (const line of raw.lines) for (const s of line.stations) if (!known.has(s.id)) known.set(s.id, s);
  const stops = drawn.stops.map((s) => (s.id ? (known.has(s.id) ? { id: s.id, lat: known.get(s.id).lat, lng: known.get(s.id).lng } : null) : s)).filter(Boolean);
  if (stops.length < 2) return null;
  const names = nameStops(stops, places?.districts, new Set([...known.values()].map((s) => s.name)));
  return {
    code: DRAWN_CODE,
    name,
    color: DRAWN_COLOR,
    kind: drawn.kind,
    segments: [], // straight track between stops
    ordered: true, // keep the stops in the order drawn
    drawn: true, // but find walking transfers near new stops (scenario.js)
    stations: stops.map((s, i) => ({ name: s.id ? known.get(s.id).name : names[i], lat: s.lat, lng: s.lng })),
  };
}
