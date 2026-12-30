const STORE = 'metroistanbul.places';
const FILE = 'metroistanbul.places';
const MAX_RECENT = 8;
const MAX_STATIONS = 12;
const MAX_NAME = 40;
const STARS = {
station: ['stations', (id) => typeof id === 'string' && tidyPlace(id) !== null],
stop: ['stops', (id) => Number.isInteger(id) && id > 0],
bus: ['buses', (id) => typeof id === 'string' && /^[\p{L}\d][\p{L}\d-]{0,9}$/u.test(id)],
};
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
const tidyName = (x) => (typeof x === 'string' ? x.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) : '');
const sameName = (a, b) => a.toLocaleLowerCase('tr') === b.toLocaleLowerCase('tr');
function tidyNamed(x) {
const [name, route] = [tidyName(x?.name), tidyRoute(x)];
return name && route ? { name, ...route } : null;
}
const addNamed = (a, b) => [...a, ...b.filter((x) => !a.some((y) => sameRoute(x, y) || sameName(x.name, y.name)))].slice(0, MAX_STATIONS);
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
...Object.fromEntries(Object.values(STARS).map(([key, ok]) => [key, [...new Set(list(x?.[key]).filter(ok))].slice(0, MAX_STATIONS)])),
named: list(x?.named).map(tidyNamed).filter(Boolean).reduce((all, one) => addNamed(all, [one]), []),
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
stops: () => [...mine.stops],
buses: () => [...mine.buses],
has: (id, kind = 'station') => mine[STARS[kind][0]].includes(id),
toggle(id, kind = 'station') {
const [key, ok] = STARS[kind];
if (!ok(id)) return false;
const at = mine[key].indexOf(id);
const on = at < 0;
mine[key] = on ? [...mine[key], id].slice(-MAX_STATIONS) : mine[key].filter((x) => x !== id);
changed();
if (!on) taken({ kind, id }, () => !mine[key].includes(id) && (mine[key] = [...mine[key].slice(0, at), id, ...mine[key].slice(at)].slice(0, MAX_STATIONS)));
return on;
},
named: () => [...mine.named],
nameOf: (from, to) => (to ? mine.named.find((x) => sameRoute(x, { from, to }))?.name ?? null : null),
nameRoute(name, from, to) {
const x = tidyNamed({ name, from, to });
if (!x) return false;
const at = mine.named.findIndex((y) => sameRoute(x, y) || sameName(x.name, y.name));
const rest = mine.named.filter((y) => !sameRoute(x, y) && !sameName(x.name, y.name));
mine.named = (at < 0 ? [...rest, x] : [...rest.slice(0, at), x, ...rest.slice(at)]).slice(-MAX_STATIONS);
changed();
return true;
},
unnameRoute(name) {
const at = mine.named.findIndex((x) => x.name === name);
if (at < 0) return;
const was = mine.named[at];
mine.named = mine.named.filter((x) => x !== was);
changed();
taken({ kind: 'named', id: name }, () => !mine.named.some((x) => sameRoute(x, was) || sameName(x.name, was.name)) && (mine.named = [...mine.named.slice(0, at), was, ...mine.named.slice(at)].slice(0, MAX_STATIONS)));
},
toFile: () => JSON.stringify({ kind: FILE, home: mine.home, work: mine.work, stations: mine.stations, stops: mine.stops, buses: mine.buses, named: mine.named }, null, 2),
fromFile(text) {
if (parse(text)?.kind !== FILE) return null;
const x = read(text);
const got = { home: Boolean(x.home), work: Boolean(x.work), stations: x.stations.length, stops: x.stops.length, buses: x.buses.length, named: x.named.length };
if (!Object.values(got).some(Boolean)) return got;
mine.home = x.home ?? mine.home;
mine.work = x.work ?? mine.work;
for (const [key] of Object.values(STARS)) mine[key] = [...new Set([...mine[key], ...x[key]])].slice(0, MAX_STATIONS);
mine.named = addNamed(mine.named, x.named);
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
