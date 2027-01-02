import { fold, matchScore, NO_MATCH, readPlaces } from '../data/placeIndex.js';
import { meant, wordsOf } from '../data/typos.js';
import { stopWords } from './busSearch.js';
import { sizeText, STORE_TEXT, TEXT_SIZES } from './firstPage.js';
import { ICONS } from './icons.js';
import { announce, byKeys, closesByKeys } from './keyboard.js';
import { lineLabel, uniqueByLabel } from './labels.js';
import { t as tr, tn } from './i18n.js';
const STORE_THEME = 'metroistanbul.theme';
const STORE_HIDDEN = 'metroistanbul.hiddenLines';
const STORE_HIDDEN_CONSTRUCTION = 'metroistanbul.hiddenConstruction';
function load(key, fallback) {
try {
const v = localStorage.getItem(key);
return v === null ? fallback : JSON.parse(v);
} catch {
return fallback;
}
}
function save(key, value) {
try {
localStorage.setItem(key, JSON.stringify(value));
} catch {
}
}
const THEMES = [
{ id: 'auto', label: 'Auto' },
{ id: 'light', label: 'Light' },
{ id: 'dark', label: 'Dark' },
{ id: 'oled', label: 'OLED' },
];
export function createThemeToggle(button) {
let current = load(STORE_THEME, 'auto');
if (!THEMES.some((t) => t.id === current)) current = 'auto';
const nextTheme = () => THEMES[(THEMES.findIndex((x) => x.id === current) + 1) % THEMES.length];
function apply() {
const next = nextTheme();
const action = next.id === 'auto' ? tr('Use system theme') : next.id === 'light' ? tr('Switch to light theme') : next.id === 'oled' ? tr('Switch to OLED black') : tr('Switch to dark theme');
if (current === 'auto') delete document.documentElement.dataset.theme;
else document.documentElement.dataset.theme = current === 'oled' ? 'dark' : current;
document.documentElement.toggleAttribute('data-oled', current === 'oled');
button.replaceChildren(
Object.assign(document.createElement('span'), { className: 'icon', innerHTML: ICONS[next.id === 'oled' ? 'dark' : next.id] }),
Object.assign(document.createElement('span'), { className: 'label', textContent: action }),
);
button.title = action;
button.setAttribute('aria-label', action);
}
button.addEventListener('click', () => {
current = nextTheme().id;
save(STORE_THEME, current);
apply();
announce(tr('Theme: {name}', { name: tr(THEMES.find((item) => item.id === current).label) }));
});
apply();
}
const SIZE_NAMES = { normal: 'Normal', large: 'Large', largest: 'Very large' };
export function createTextSize(box, onChange) {
let current = sizeText();
box.setAttribute('role', 'group');
box.setAttribute('aria-label', tr('Text size'));
const name = document.createElement('span');
const icon = Object.assign(document.createElement('span'), { className: 'icon', innerHTML: ICONS.text });
name.append(icon, tr('Text size'));
const seg = document.createElement('span');
seg.className = 'seg';
for (const size of TEXT_SIZES) {
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'seg-btn';
btn.textContent = 'A';
btn.title = tr(SIZE_NAMES[size]);
btn.setAttribute('aria-label', btn.title);
btn.addEventListener('click', () => {
if (size === current) return;
current = sizeText(size);
save(STORE_TEXT, current);
sync();
onChange();
});
seg.append(btn);
}
const sync = () =>
[...seg.children].forEach((btn, i) => {
const on = TEXT_SIZES[i] === current;
btn.classList.toggle('on', on);
btn.setAttribute('aria-pressed', String(on));
});
sync();
box.append(name, seg);
}
export function createLinesMenu({ toggle, panel, list, allButton }, lines, onChange, onFocus, onHover) {
const known = new Set(lines.map((l) => l.code));
const hidden = new Set(load(STORE_HIDDEN, []).filter((c) => known.has(c)));
const strip = document.createElement('span');
strip.className = 'strip';
strip.setAttribute('aria-hidden', 'true');
for (const l of lines) {
const dot = document.createElement('span');
dot.style.background = l.color;
dot.dataset.line = l.code;
strip.append(dot);
}
toggle.append(strip);
const rows = lines.map((line) => {
const li = document.createElement('li');
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'legend-row';
btn.dataset.line = line.code;
const swatch = document.createElement('span');
swatch.className = 'swatch';
swatch.style.background = line.color;
const code = document.createElement('span');
code.className = 'code';
code.textContent = lineLabel(line.code);
const name = document.createElement('span');
name.className = 'name';
name.textContent = line.name;
const eye = document.createElement('span');
eye.className = 'eye';
btn.append(swatch, code, name, eye);
btn.addEventListener('click', () => {
if (hidden.has(line.code)) hidden.delete(line.code);
else hidden.add(line.code);
sync(true);
});
const focus = document.createElement('button');
focus.type = 'button';
focus.className = 'row-focus';
focus.title = tr('Highlight {line} on the map', { line: lineLabel(line.code) });
focus.setAttribute('aria-label', focus.title);
focus.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/></svg>';
focus.addEventListener('click', (e) => {
e.stopPropagation();
onFocus?.(line.code);
});
li.addEventListener('pointerenter', () => onHover?.(line.code));
li.addEventListener('pointerleave', () => onHover?.(null));
li.addEventListener('focusin', () => byKeys() && onHover?.(line.code));
li.addEventListener('focusout', () => byKeys() && onHover?.(null));
li.append(btn, focus);
return { code: line.code, btn };
});
list.replaceChildren(...rows.map((r) => r.btn.parentElement));
allButton.addEventListener('click', () => {
if (hidden.size) hidden.clear();
else for (const l of lines) hidden.add(l.code);
sync(true);
});
function sync(changed) {
for (const { code, btn } of rows) {
const visible = !hidden.has(code);
btn.setAttribute('aria-pressed', String(visible));
btn.title = tr(visible ? 'Hide this line' : 'Show this line');
}
for (const dot of strip.children) dot.classList.toggle('off', hidden.has(dot.dataset.line));
allButton.textContent = tr(hidden.size ? 'Show all' : 'Hide all');
if (changed) save(STORE_HIDDEN, [...hidden]);
onChange?.(new Set(hidden));
}
const isOpen = () => panel.classList.contains('open');
function setOpen(open) {
panel.classList.toggle('open', open);
panel.inert = !open;
toggle.setAttribute('aria-expanded', String(open));
if (!open) onHover?.(null);
}
toggle.addEventListener('click', (e) => {
e.stopPropagation();
setOpen(!isOpen());
});
document.addEventListener('click', (e) => {
if (isOpen() && !panel.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
});
closesByKeys({ box: panel, button: toggle, isOpen, close: () => setOpen(false) });
setOpen(false);
sync(false);
return { hidden: () => new Set(hidden) };
}
export function createConstructionMenu({ list, allButton }, projects, onChange, whatIf = null) {
const keys = projects.map((p) => p.code);
const stored = load(STORE_HIDDEN_CONSTRUCTION, []);
const hidden = new Set(stored.filter((k) => keys.includes(k)));
const rows = projects.map((p) => {
const key = p.code;
const li = document.createElement('li');
li.className = 'c-row';
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'legend-row';
const swatch = document.createElement('span');
swatch.className = 'swatch dashed';
swatch.style.color = p.color;
const code = document.createElement('span');
code.className = 'code';
code.textContent = p.code;
const name = document.createElement('span');
name.className = 'name';
name.textContent = p.name.replace(/\s*\((M|T)\d+[A-Z]?( extension)?\)$/, '');
name.title = p.note ? `${p.name} — ${p.note}` : p.name;
const eye = document.createElement('span');
eye.className = 'eye';
btn.append(swatch, code, name, eye);
btn.addEventListener('click', () => {
if (hidden.has(key)) hidden.delete(key);
else hidden.add(key);
sync(true);
});
li.append(btn);
if (whatIf) {
const isOpen = whatIf.opened.has(p.code);
const can = !whatIf.unavailable?.has(p.code) && (p.stations?.length ?? 0) >= 2;
const open = document.createElement('button');
open.type = 'button';
open.className = `c-open${isOpen ? ' on' : ''}`;
open.textContent = tr(isOpen ? 'Opened' : 'Open');
open.setAttribute('aria-label', `${open.textContent}: ${p.code} ${name.textContent}`);
open.disabled = !can && !isOpen;
open.setAttribute('aria-pressed', String(isOpen));
open.title = tr(
isOpen
? 'Running as if open — click to go back to today’s network'
: can
? 'What if: run this line as if it were open (trains, passengers, route planner)'
: 'Too little of this line is mapped to run it',
);
open.addEventListener('click', () => whatIf.onToggleOpen(p.code));
li.append(open);
}
return { key, btn, li };
});
list.replaceChildren(...rows.map((r) => r.li));
allButton.addEventListener('click', () => {
if (hidden.size === keys.length) hidden.clear();
else keys.forEach((k) => hidden.add(k));
sync(true);
});
function sync(changed) {
for (const { key, btn } of rows) {
const visible = !hidden.has(key);
btn.setAttribute('aria-pressed', String(visible));
btn.title = tr(visible ? 'Hide this line' : 'Show this line');
}
allButton.textContent = tr(hidden.size === keys.length ? 'Show all' : 'Hide all');
if (changed) save(STORE_HIDDEN_CONSTRUCTION, [...hidden]);
onChange?.(new Set(hidden));
}
sync(false);
}
const STORE_VIEW = 'metroistanbul.view';
function layerPicture(id) {
const shapes = {
occupancy: '<path d="M6 29L34 6" stroke-width="4"/><path d="M10 26l5-4" stroke="#63e4bd"/><path d="M19 19l5-4" stroke="#ffd040"/><path d="M28 12l4-3" stroke="#fa5846"/>',
heat: '<circle cx="19" cy="17" r="13" fill="#ff943256"/><circle cx="19" cy="17" r="9" fill="#ffac43"/><circle cx="19" cy="17" r="5" fill="#f43f43"/>',
daylight: '<circle cx="15" cy="13" r="7" fill="#ffd34a"/><path d="M24 11a8 8 0 1 0 9 10q-9 1-9-10" fill="#fff"/>',
seasons: '<path d="M9 26l7-19 7 19z" fill="#7bd593"/><path d="M14 15l2-8 3 8z" fill="white"/><circle cx="28" cy="11" r="2" fill="white"/>',
cars: '<path d="M1 31L39 5" stroke-width="10" stroke="#283245"/><path d="M6 28l7-5" stroke="#ffaa48"/><path d="M22 17l6-4"/>',
buildings: '<path d="M7 26V11l7-4 8 4v15l-8 4zM14 30V15l8-4M7 11l7 4M25 18l6-3 4 3v7l-6 3" stroke-width="1.6"/>',
places: '<rect x="6" y="10" width="28" height="16" rx="4" fill="white"/><path d="M12 22l4-8 4 8m-6-3h4m9-1a3 3 0 1 0 0 3v-4" stroke="#263646" stroke-width="2"/>',
landmarks: '<path d="M3 24h34M10 28V9m20 19V9M3 18l7-7q10 19 20 0l7 7" stroke-width="2"/>',
pulses: '<circle cx="20" cy="18" r="11" stroke-width="1"/><circle cx="20" cy="18" r="6" stroke-width="2"/><circle cx="20" cy="18" r="2" fill="#fff"/>',
columns: '<path d="M10 28V18m10 10V7m10 21V12" stroke="#ffbd62" stroke-width="5"/>',
sky: '<path d="M12 23a6 6 0 0 1 0-12 8 8 0 0 1 15 2 5 5 0 0 1 0 10Z" fill="#cde1eb"/>',
rain: '<path d="M11 10l-4 8m14-10-4 8m14-7-4 8m-10 5-3 6m13-6-3 6" stroke="#9ce5ff"/>',
fog: '<path d="M4 11h27M10 18h26M5 25h24" opacity=".7"/>',
flow: '<path d="M5 14h28l-5-5m6 13H6l5 5" stroke-width="2"/>',
walkers: '<path d="M6 28Q7 11 33 10" stroke-dasharray="1 5"/><circle cx="6" cy="28" r="3" fill="#ffd970"/>',
aircraft: '<path d="M20 3l3 12 12 7v3l-12-3-1 7 4 3H14l4-3-1-7-12 3v-3l12-7Z" fill="white"/>',
ships: '<path d="M6 21h28l-5 6H11zM18 6v12H9zM21 9v9h9z" fill="white"/>',
busStops: '<path d="M20 29V15"/><rect x="11" y="7" width="18" height="13" rx="4" fill="#ffd25d"/>',
buses: '<path d="M3 30l13-12h8L36 6" stroke="#ffd25d"/><circle cx="16" cy="18" r="3" fill="white"/>',
incidents: '<path d="M20 5L35 30H5z" fill="#ffc861"/><path d="M20 14v6m0 5v.1" stroke="#333"/>',
};
return `<svg viewBox="0 0 40 36" fill="none" stroke="white" stroke-linecap="round" stroke-linejoin="round" stroke-width="3">${shapes[id] ?? ''}</svg>`;
}
export function createViewMenu({ toggle, panel }, options, onChange) {
const state = { ...Object.fromEntries(options.map((o) => [o.id, o.on])), ...load(STORE_VIEW, {}) };
const list = document.createElement('ul');
list.className = 'legend view-options';
for (const o of options) {
const li = document.createElement('li');
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'legend-row';
const text = document.createElement('span');
text.className = 'name';
const strong = document.createElement('strong');
strong.textContent = tr(o.label);
const hint = document.createElement('small');
hint.textContent = tr(o.hint);
text.append(strong, hint);
const eye = document.createElement('span');
eye.className = 'eye';
const preview = document.createElement('span');
preview.className = 'layer-preview layer-' + o.id;
preview.setAttribute('aria-hidden', 'true');
preview.innerHTML = layerPicture(o.id);
btn.append(preview, text, eye);
const sync = () => btn.setAttribute('aria-pressed', String(Boolean(state[o.id])));
btn.addEventListener('click', () => {
state[o.id] = !state[o.id];
save(STORE_VIEW, state);
sync();
onChange(o.id, state[o.id]);
});
sync();
li.append(btn);
list.append(li);
}
panel.append(list);
for (const o of options) onChange(o.id, Boolean(state[o.id]));
const isOpen = () => panel.classList.contains('open');
const setOpen = (open) => {
panel.classList.toggle('open', open);
panel.inert = !open;
toggle.setAttribute('aria-expanded', String(open));
};
toggle.addEventListener('click', (e) => {
e.stopPropagation();
setOpen(!isOpen());
});
document.addEventListener('click', (e) => {
if (isOpen() && !panel.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
});
closesByKeys({ box: panel, button: toggle, isOpen, close: () => setOpen(false) });
setOpen(false);
}
const STORE_MAP_STYLE = 'metroistanbul.mapStyle';
const MAP_STYLE_CHOICES = [
{ id: 'standard', label: 'Standard' },
{ id: 'clean', label: 'Clean' },
{ id: 'terrain', label: 'Terrain' },
{ id: 'satellite', label: 'Satellite' },
];
export function createMapStyleSwitch(panel, onChange, initial = null) {
let current = initial ?? load(STORE_MAP_STYLE, 'standard');
if (!MAP_STYLE_CHOICES.some((c) => c.id === current)) current = 'standard';
const head = document.createElement('div');
head.className = 'legend-head';
head.textContent = tr('Map style');
const row = document.createElement('div');
row.className = 'map-style';
row.setAttribute('role', 'group');
row.setAttribute('aria-label', tr('Map style'));
const buttons = MAP_STYLE_CHOICES.map((c) => {
const btn = document.createElement('button');
btn.type = 'button';
const sw = document.createElement('span');
sw.className = `swatch-map swatch-${c.id}`;
sw.setAttribute('aria-hidden', 'true');
btn.append(sw, tr(c.label));
btn.addEventListener('click', () => {
if (current === c.id) return;
current = c.id;
save(STORE_MAP_STYLE, current);
sync();
onChange(current);
});
return { id: c.id, btn };
});
const sync = () => buttons.forEach(({ id, btn }) => btn.setAttribute('aria-pressed', String(id === current)));
row.append(...buttons.map((b) => b.btn));
panel.prepend(head, row);
sync();
onChange(current);
}
export function makeStationMatcher(stations) {
const index = stations.map((s) => ({ s, key: fold(s.name) })).sort((a, b) => a.s.name.localeCompare(b.s.name, 'tr'));
return (query, limit = 8) => {
const q = fold(query);
if (!q) return [];
const scored = [];
for (const it of index) {
const score = matchScore(it.key, null, q);
if (score !== NO_MATCH) scored.push({ ...it, score });
}
scored.sort((a, b) => a.score - b.score || b.s.lines.length - a.s.lines.length);
return scored.slice(0, limit).map((m) => m.s);
};
}
let placesLoad = null;
function loadPlaces() {
placesLoad ??= fetch('data/search.bin')
.then((r) => (r.ok ? r.arrayBuffer() : null))
.then((buffer) => buffer && readPlaces(buffer))
.catch(() => null);
return placesLoad;
}
const KIND_LABEL = { mall: 'Shopping center', university: 'University', hospital: 'Hospital', museum: 'Museum', sight: 'Sight', venue: 'Venue', park: 'Park', square: 'Square', pier: 'Pier' };
const SAYS_KIND = /mahalle|cadde|sokak|sokağı|bulvar|meydan|yolu\b/i;
function kindLabel(p) {
if (p.kind === 'street' || p.kind === 'area') return SAYS_KIND.test(p.name) ? null : tr(p.kind === 'street' ? 'Road' : 'Neighborhood');
const label = tr(KIND_LABEL[p.kind] ?? 'Place');
return p.key.includes(fold(label)) ? null : label;
}
const QUICK_STARS = 5;
const QUICK_RECENT = 5;
const onTouch = window.matchMedia('(hover: none)');
let searches = 0;
export function createSearch({ input, results }, stations, badge, onPick, { keepValue = false, shortcut = true, button = null, stationTimes = null, railLines = [], onRail = null, onNothing = null, onPlace = null, buses = null, onBus = null, onStop = null, saved = null, chosen = null, clear = null } = {}) {
const match = makeStationMatcher(stations);
const byId = saved ? new Map(stations.map((s) => [s.id, s])) : null;
function quick() {
if (!saved) return [];
const of = (mine) => (place) => {
if (typeof place === 'string') {
const s = byId.get(place);
return s ? { s, badges: uniqueByLabel(s.lines).slice(0, 4).map(badge), mine } : null;
}
return place && onPlace ? { place: { name: place.label, lat: place.lat, lng: place.lng }, mine } : null;
};
const recent = saved.recent().map(of('recent')).filter(Boolean).slice(0, QUICK_RECENT);
return [
of('home')(saved.get('home')),
of('work')(saved.get('work')),
...saved.stations().filter((id) => !saved.kindOf(id)).map(of('star')).filter(Boolean).slice(0, QUICK_STARS),
...recent,
recent.length ? { forget: true } : null,
].filter(Boolean);
}
const MINE_ICON = { home: 'home', work: 'work', star: 'star', recent: 'recent' };
let places = null;
let ready = !onPlace;
let matches = [];
let note = null;
let active = 0;
let was = '';
let from = null;
results.id ||= `results-${++searches}`;
results.setAttribute('role', 'listbox');
results.setAttribute('aria-label', tr('Suggestions'));
input.setAttribute('role', 'combobox');
input.setAttribute('aria-autocomplete', 'list');
input.setAttribute('aria-controls', results.id);
input.setAttribute('aria-expanded', 'false');
let counting = 0;
function sayCount() {
clearTimeout(counting);
counting = setTimeout(() => {
if (document.activeElement !== input || !input.value) return;
const found = matches.length ? tn(matches.length, '{n} result', '{n} results') : tr('Nothing found');
announce(note === 'meant' ? `${tr('Did you mean:')} ${matches[0].s?.name ?? matches[0].place?.name ?? matches[0].bus?.name} · ${found}` : found);
}, 700);
}
function render() {
if (!matches.length && !note) {
input.setAttribute('aria-expanded', 'false');
input.removeAttribute('aria-activedescendant');
if (results.hidden) return;
results.hidden = true;
Promise.allSettled(results.getAnimations().map((a) => a.finished)).then(() => {
if (results.hidden) results.replaceChildren();
});
return;
}
const timeFor = matches.some((m) => m.s && !m.mine) ? stationTimes?.() : null;
results.replaceChildren(
...matches.map((m, i) => {
const li = document.createElement('li');
li.className = (i === active ? 'active' : '') + (m.place ? ' r-place' : '');
li.setAttribute('role', 'option');
li.id = `${results.id}-${i}`;
li.setAttribute('aria-selected', String(i === active));
const name = document.createElement('span');
name.className = 'r-name';
const lines = document.createElement('span');
if (m.mine) {
li.classList.add('r-mine');
const icon = document.createElement('span');
icon.className = `r-icon r-${m.mine}`;
icon.innerHTML = ICONS[MINE_ICON[m.mine]];
li.append(icon);
}
const called = m.s?.name ?? m.place?.name ?? '';
if (m.forget) {
li.classList.add('r-forget');
name.textContent = tr('Clear recent searches');
} else if (m.mine === 'home' || m.mine === 'work') {
name.textContent = m.mine === 'home' ? tr('Home') : tr('Work');
lines.className = 'r-kind';
lines.textContent = called;
} else if (m.rail) {
name.textContent = m.rail.name;
lines.className = 'r-lines';
lines.append(badge(m.rail.code));
} else if (m.bus) {
li.classList.add('r-bus');
const b = document.createElement('span');
b.className = 'badge badge-bus';
b.textContent = m.bus.code;
name.append(b, ' ', m.bus.name);
li.title = `${tr('İETT bus')} ${m.bus.code} · ${m.bus.name}`;
lines.className = 'r-kind';
} else {
name.textContent = m.place ? m.place.name : m.s.name;
lines.className = m.place ? 'r-kind' : 'r-lines';
if (m.stop) lines.textContent = [tr('Bus stop'), districtAt(m.place)].filter(Boolean).join(' · ');
else if (m.place) lines.textContent = m.mine ? '' : [kindLabel(m.place), m.place.district].filter(Boolean).join(' · ');
else lines.append(...m.badges);
}
if (stationTimes && !m.mine && !m.forget) {
const meta = document.createElement('small');
meta.className = 'r-meta';
const eta = m.s && timeFor?.(m.s);
meta.textContent = [m.rail ? tr('Rail line') : m.bus ? tr('İETT bus') : m.stop ? tr('Bus stop') : m.s ? tr('Station') : tr('Place'), eta].filter(Boolean).join(' · ');
if (m.stop) lines.textContent = districtAt(m.place) ?? '';
name.append(' ', meta);
name.title = name.textContent;
}
li.append(name, lines);
li.setAttribute('aria-label', [
m.bus ? li.title : m.rail ? m.rail.code + ' ' + name.textContent : name.textContent,
m.badges ? uniqueByLabel(m.s.lines).map(lineLabel).join(', ') : lines.textContent,
].filter(Boolean).join(', '));
li.addEventListener('pointerdown', (e) => {
e.preventDefault();
pick(i);
});
return li;
}),
);
if (note) {
const li = document.createElement('li');
li.className = 'r-note';
li.setAttribute('role', 'presentation');
li.textContent = note === 'meant' ? tr('Did you mean:') : tr('Nothing found');
li.addEventListener('pointerdown', (e) => e.preventDefault());
results.prepend(li);
}
results.hidden = false;
input.setAttribute('aria-expanded', String(matches.length > 0));
if (matches[active]) input.setAttribute('aria-activedescendant', `${results.id}-${active}`);
else input.removeAttribute('aria-activedescendant');
results.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}
const LIMIT = 8;
function search() {
active = 0;
const q = fold(input.value);
note = null;
if (!q) {
matches = quick();
active = -1;
render();
return;
}
matches = matchesOf(input.value, q);
if (!matches.length && ready) {
if (q.length >= 4) {
stationWords ??= wordsOf(stations.map((s) => fold(s.name)));
for (const other of meant(q, [stationWords, onPlace && places?.words(), onPlace && buses && stopWords()].filter(Boolean))) {
matches = matchesOf(other, other);
if (matches.length) break;
}
}
note = matches.length ? 'meant' : 'none';
}
render();
}
let stationWords = null;
function matchesOf(text, q) {
const found = match(text, LIMIT).map((s) => ({ s, badges: uniqueByLabel(s.lines).slice(0, 4).map(badge), score: matchScore(fold(s.name), null, q) }));
let placesOut = onPlace && places && q.length >= 2 ? places.find(q, LIMIT) : [];
const busesOut = onBus && buses ? buses.findLines(text).map((b) => ({ bus: b, score: b.exact ? -2 : /\d/.test(q) ? -1 : 0 })) : [];
let stopsOut = onPlace && buses ? buses.findStops(text).map((s) => ({ place: s, stop: true, score: s.score })) : [];
const rail = railLines.filter((line) => !['bus', 'ferry'].includes(line.type) && (fold(lineLabel(line.code)) === q || fold(line.code) === q))
.slice(0, 2).map((line) => ({ rail: line, score: -3 }));
const room = Math.max(0, LIMIT - busesOut.length - rail.length);
const stationsOut = found.slice(0, Math.max(0, room - Math.min(3, placesOut.length) - Math.min(2, stopsOut.length)));
placesOut = placesOut.slice(0, room - stationsOut.length - Math.min(2, stopsOut.length));
stopsOut = stopsOut.slice(0, room - stationsOut.length - placesOut.length);
const rank = (m) => (m.stop ? 2 : m.place ? 1 : 0);
return [...rail, ...busesOut, ...stationsOut, ...placesOut, ...stopsOut].sort((a, b) => a.score - b.score || rank(a) - rank(b)).slice(0, LIMIT);
}
const districtAt = (at) => places?.districtAt(at) ?? null;
function pick(i) {
const m = matches[i];
if (!m) return;
if (m.forget) {
saved.forget(() => document.activeElement === input && search());
search();
return;
}
if (saved && !m.rail && !m.bus && (!m.mine || m.mine === 'recent')) saved.note(m.place ? { lat: m.place.lat, lng: m.place.lng, label: m.place.name } : m.s.id);
input.value = was = keepValue && !m.bus ? (m.place ? m.place.name ?? '' : m.s.name) : '';
matches = [];
note = null;
render();
clearTimeout(counting);
from = null;
if (!keepValue || !byKeys() || onTouch.matches) input.blur();
if (m.rail) onRail(m.rail.code);
else if (m.bus) onBus(m.bus.code);
else if (m.stop && onStop) onStop(m.place.stop);
else if (m.place) onPlace(m.place);
else onPick(m.s);
}
if (onPlace) {
const load = () =>
loadPlaces().then((list) => {
places = list;
ready = true;
if (document.activeElement === input && input.value) search();
});
input.addEventListener('focus', load, { once: true });
input.addEventListener('input', load, { once: true });
}
input.addEventListener('input', () => {
search();
sayCount();
});
input.addEventListener('focus', () => {
was = input.value;
if (input.dataset.quiet) delete input.dataset.quiet;
else if (saved && !input.value) search();
});
input.addEventListener('click', () => saved && !input.value && !matches.length && search());
input.addEventListener('keydown', (e) => {
if (e.isComposing) return;
if (e.key === 'ArrowDown') {
if (matches.length) active = Math.min(active + 1, matches.length - 1);
else search();
} else if (e.key === 'ArrowUp') active = Math.max(active - 1, 0);
else if (e.key === 'Enter') return pick(active);
else if (e.key === 'Escape') {
if (keepValue && !matches.length && input.value === was) return;
input.value = keepValue ? was : '';
matches = [];
note = null;
clearTimeout(counting);
if (!keepValue) {
const to = from;
from = null;
if (to?.isConnected && to !== document.body) to.focus({ preventScroll: true });
else input.blur();
}
} else return;
e.preventDefault();
render();
});
input.addEventListener('blur', () => setTimeout(() => {
matches = [];
note = null;
render();
const name = chosen?.();
if (!name || !input.isConnected || document.activeElement === input) return;
if (input.value.trim()) input.value = name;
else clear();
}, 100));
button?.addEventListener('mousedown', (e) => e.preventDefault());
button?.addEventListener('click', () => {
if (!input.value.trim()) return input.focus();
if (!matches.length) search();
if (matches.length) pick(Math.max(0, active));
else onNothing?.();
});
if (shortcut) document.addEventListener('keydown', (e) => {
if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
e.preventDefault();
from = document.activeElement;
input.focus();
});
}
export function createHelp({ button, dialog, about }) {
const open = () => (dialog.open ? dialog.close() : dialog.showModal());
button.addEventListener('click', open);
about?.addEventListener('click', () => {
if (!dialog.open) dialog.showModal();
const title = dialog.querySelector('#about');
title.focus({ preventScroll: true });
title.scrollIntoView({ block: 'start' });
});
dialog.addEventListener('click', (e) => {
if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
});
dialog.addEventListener('keydown', (e) => {
if (e.key !== '?') e.stopPropagation();
});
document.addEventListener('keydown', (e) => {
if (e.key !== '?') return;
e.preventDefault();
open();
});
}
