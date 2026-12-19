// One's own places, kept in this browser only (localStorage) and sent nowhere: home, work,
// favourite stations and the last places searched for.
//
// A place is a station's id, or a point { lat, lng, label } (label: its name, or null for a
// spot picked on the map or where one was).
//
// createSaved(onChange, storage = localStorage) -> {
//   get('home' | 'work') -> place | null; set(kind, place | null);
//   kindOf(place) -> 'home' | 'work' | null: is this place one of them? (a point to ~1 m, as links
//     keep it: points.js formatPoint)
//   stations() -> [ids], the favourites; has(id); toggle(id) -> whether it is one now;
//   recent() -> [places], the latest first, without home, work and the favourites; note(place)
//     (searched for and picked); forget() (all of the recent ones)
// }
// onChange() after any change, also one made in another tab. Without storage (private mode) they
// last as long as the page.

const STORE = 'metroistanbul.places';
const MAX_RECENT = 8; // kept; shown: without those saved some other way
const MAX_STATIONS = 12;

const isPoint = (x) => x !== null && typeof x === 'object';
// A place as it is kept, or null if it isn't one.
export function tidyPlace(x) {
  if (typeof x === 'string') return x && x.length < 80 ? x : null;
  if (!isPoint(x) || !Number.isFinite(x.lat) || !Number.isFinite(x.lng)) return null;
  const label = typeof x.label === 'string' && x.label.trim() ? x.label.trim().slice(0, 120) : null;
  return { lat: Number(x.lat.toFixed(5)), lng: Number(x.lng.toFixed(5)), label };
}
const keyOf = (x) => (isPoint(x) ? `${x.lat.toFixed(5)},${x.lng.toFixed(5)}` : x);
export const samePlace = (a, b) => Boolean(a && b) && keyOf(a) === keyOf(b);

function read(text) {
  let x = null;
  try {
    x = JSON.parse(text);
  } catch {
    // (not ours, or cut short)
  }
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    home: tidyPlace(x?.home),
    work: tidyPlace(x?.work),
    stations: [...new Set(list(x?.stations).filter((id) => typeof id === 'string'))].slice(0, MAX_STATIONS),
    recent: list(x?.recent).map(tidyPlace).filter(Boolean).slice(0, MAX_RECENT),
  };
}

export function createSaved(onChange = () => {}, storage = null) {
  try {
    storage ??= window.localStorage;
  } catch {
    // (blocked)
  }
  const load = () => {
    try {
      return read(storage.getItem(STORE));
    } catch {
      return read(null);
    }
  };
  let mine = load();
  function changed() {
    try {
      storage.setItem(STORE, JSON.stringify(mine));
    } catch {
      // Not remembered.
    }
    onChange();
  }
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE && e.key !== null) return;
    mine = load();
    onChange();
  });

  const kindOf = (place) => (samePlace(place, mine.home) ? 'home' : samePlace(place, mine.work) ? 'work' : null);
  return {
    get: (kind) => mine[kind] ?? null,
    set(kind, place) {
      if (kind !== 'home' && kind !== 'work') return;
      mine[kind] = tidyPlace(place);
      changed();
    },
    kindOf,
    stations: () => [...mine.stations],
    has: (id) => mine.stations.includes(id),
    toggle(id) {
      const on = !mine.stations.includes(id);
      mine.stations = on ? [...mine.stations, id].slice(-MAX_STATIONS) : mine.stations.filter((x) => x !== id);
      changed();
      return on;
    },
    recent: () => mine.recent.filter((x) => !kindOf(x) && !mine.stations.includes(x)),
    note(place) {
      const x = tidyPlace(place);
      if (!x) return;
      mine.recent = [x, ...mine.recent.filter((y) => !samePlace(x, y))].slice(0, MAX_RECENT);
      changed();
    },
    forget() {
      mine.recent = [];
      changed();
    },
  };
}
