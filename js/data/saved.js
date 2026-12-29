const STORE = 'metroistanbul.places';
const FILE = 'metroistanbul.places';
const MAX_RECENT = 8;
const MAX_STATIONS = 12;
const MAX_ROUTES = 6;
const isPoint = (x) => x !== null && typeof x === 'object';
export function tidyPlace(x) {
if (typeof x === 'string') return x && x.length < 80 ? x : null;
if (!isPoint(x) || !Number.isFinite(x.lat) || !Number.isFinite(x.lng)) return null;
const label = typeof x.label === 'string' && x.label.trim() ? x.label.trim().slice(0, 120) : null;
return { lat: Number(x.lat.toFixed(5)), lng: Number(x.lng.toFixed(5)), label };
}
const keyOf = (x) => (isPoint(x) ? `${x.lat.toFixed(5)},${x.lng.toFixed(5)}` : x);
export const samePlace = (a, b) => Boolean(a && b) && keyOf(a) === keyOf(b);
export const sameRoute = (a, b) => (a.from === b.from || samePlace(a.from, b.from)) && samePlace(a.to, b.to);
function tidyRoute(x) {
const [from, to] = [tidyPlace(x?.from ?? null), tidyPlace(x?.to ?? null)];
return to && (from || x.from === null) && !samePlace(from, to) ? { from, to } : null;
}
function parse(text) {
try {
return JSON.parse(text);
} catch {
return null;
}
}
function read(text) {
const x = parse(text);
const list = (v) => (Array.isArray(v) ? v : []);
return {
home: tidyPlace(x?.home),
work: tidyPlace(x?.work),
stations: [...new Set(list(x?.stations).filter((id) => typeof id === 'string' && tidyPlace(id)))].slice(0, MAX_STATIONS),
recent: list(x?.recent).map(tidyPlace).filter(Boolean).slice(0, MAX_RECENT),
routes: list(x?.routes).map(tidyRoute).filter(Boolean).slice(0, MAX_ROUTES),
};
}
export function createSaved(onChange = () => {}, storage = null, onTaken = () => {}) {
try {
storage ??= window.localStorage;
} catch {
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
}
onChange();
}
window.addEventListener('storage', (e) => {
if (e.key !== STORE && e.key !== null) return;
mine = load();
onChange();
});
const taken = (what, back, again) => onTaken(what, () => {
back();
changed();
again?.();
});
const kindOf = (place) => (samePlace(place, mine.home) ? 'home' : samePlace(place, mine.work) ? 'work' : null);
return {
get: (kind) => mine[kind] ?? null,
set(kind, place) {
if (kind !== 'home' && kind !== 'work') return;
const was = mine[kind];
mine[kind] = tidyPlace(place);
changed();
if (was && !mine[kind]) taken({ kind }, () => (mine[kind] ??= was));
},
kindOf,
stations: () => [...mine.stations],
has: (id) => mine.stations.includes(id),
toggle(id) {
const at = mine.stations.indexOf(id);
const on = at < 0;
mine.stations = on ? [...mine.stations, id].slice(-MAX_STATIONS) : mine.stations.filter((x) => x !== id);
changed();
if (!on) taken({ kind: 'station', id }, () => !mine.stations.includes(id) && (mine.stations = [...mine.stations.slice(0, at), id, ...mine.stations.slice(at)].slice(0, MAX_STATIONS)));
return on;
},
toFile: () => JSON.stringify({ kind: FILE, home: mine.home, work: mine.work, stations: mine.stations }, null, 2),
fromFile(text) {
if (parse(text)?.kind !== FILE) return null;
const x = read(text);
const got = { home: Boolean(x.home), work: Boolean(x.work), stations: x.stations.length };
if (!got.home && !got.work && !got.stations) return got;
mine.home = x.home ?? mine.home;
mine.work = x.work ?? mine.work;
mine.stations = [...new Set([...mine.stations, ...x.stations])].slice(0, MAX_STATIONS);
changed();
return got;
},
recent: () => mine.recent.filter((x) => !kindOf(x) && !mine.stations.includes(x)),
note(place) {
const x = tidyPlace(place);
if (!x) return;
mine.recent = [x, ...mine.recent.filter((y) => !samePlace(x, y))].slice(0, MAX_RECENT);
changed();
},
forget(again) {
const was = mine.recent;
mine.recent = [];
changed();
taken({ kind: 'recent' }, () => (mine.recent = [...mine.recent, ...was.filter((x) => !mine.recent.some((y) => samePlace(x, y)))].slice(0, MAX_RECENT)), again);
},
routes: () => [...mine.routes],
noteRoute(from, to) {
const x = tidyRoute({ from, to });
if (!x || (mine.routes[0] && sameRoute(x, mine.routes[0]))) return;
mine.routes = [x, ...mine.routes.filter((y) => !sameRoute(x, y))].slice(0, MAX_ROUTES);
changed();
},
forgetRoutes() {
const was = mine.routes;
mine.routes = [];
changed();
taken({ kind: 'routes' }, () => (mine.routes = [...mine.routes, ...was.filter((x) => !mine.routes.some((y) => sameRoute(x, y)))].slice(0, MAX_ROUTES)));
},
};
}
