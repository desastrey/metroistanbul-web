const STORE = 'metroistanbul.places';
const FILE = 'metroistanbul.places';
const MAX_RECENT = 8;
const MAX_STATIONS = 12;
const isPoint = (x) => x !== null && typeof x === 'object';
export function tidyPlace(x) {
if (typeof x === 'string') return x && x.length < 80 ? x : null;
if (!isPoint(x) || !Number.isFinite(x.lat) || !Number.isFinite(x.lng)) return null;
const label = typeof x.label === 'string' && x.label.trim() ? x.label.trim().slice(0, 120) : null;
return { lat: Number(x.lat.toFixed(5)), lng: Number(x.lng.toFixed(5)), label };
}
const keyOf = (x) => (isPoint(x) ? `${x.lat.toFixed(5)},${x.lng.toFixed(5)}` : x);
export const samePlace = (a, b) => Boolean(a && b) && keyOf(a) === keyOf(b);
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
};
}
export function createSaved(onChange = () => {}, storage = null) {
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
forget() {
mine.recent = [];
changed();
},
};
}
