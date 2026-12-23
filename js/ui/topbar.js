// Top bar controls: the collapsible "Lines" menu (legend + show/hide per line)
// and the theme switch (Auto / Light / Dark). Choices are remembered in this
// browser only; storage may be unavailable, so every access is guarded.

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
    /* private mode / blocked storage: the setting just isn't remembered */
  }
}

// ---------------- Theme ----------------

const THEMES = [
  { id: 'auto', label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export function createThemeToggle(button) {
  let current = load(STORE_THEME, 'auto');
  if (!THEMES.some((t) => t.id === current)) current = 'auto';

  function apply() {
    const t = THEMES.find((x) => x.id === current);
    if (current === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = current;
    button.replaceChildren(
      Object.assign(document.createElement('span'), { className: 'icon', innerHTML: ICONS[t.id] }),
      Object.assign(document.createElement('span'), { className: 'label', textContent: tr(t.label) }),
    );
    button.title = tr('Theme: {name} (click to change)', { name: tr(t.label) });
    button.setAttribute('aria-label', tr('Theme: {name}', { name: tr(t.label) }));
  }

  button.addEventListener('click', () => {
    const i = THEMES.findIndex((t) => t.id === current);
    current = THEMES[(i + 1) % THEMES.length].id;
    save(STORE_THEME, current);
    apply();
    announce(button.getAttribute('aria-label'));
  });
  apply();
}

// ---------------- Lines menu ----------------

// onChange(hiddenSet) is called whenever the set of hidden line codes changes.
// onHover(code | null): preview a line while the pointer is over its row, or the focus is on it.
export function createLinesMenu({ toggle, panel, list, allButton }, lines, onChange, onFocus, onHover) {
  const known = new Set(lines.map((l) => l.code));
  const hidden = new Set(load(STORE_HIDDEN, []).filter((c) => known.has(c)));

  // Compact color strip on the button so the lines are visible even when collapsed.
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
    // Highlight this line on the map and show its details.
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

  // Open / close.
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

// "Under construction" section: one row per project (keyed by its code) and a
// show/hide-all link. onChange(hiddenSet of codes).
// whatIf: { opened: Set of codes running as if open, unavailable: Set of codes that
// can't be opened, onToggleOpen(code) } — adds an "Open" / "Opened" button per row.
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

// ---------------- View options ----------------

const STORE_VIEW = 'metroistanbul.view';

// options: [{ id, label, hint, on }]; onChange(id, on) — called once per option at start.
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
    btn.append(text, eye);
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

// ---------------- Map style ----------------

const STORE_MAP_STYLE = 'metroistanbul.mapStyle';
const MAP_STYLE_CHOICES = [
  { id: 'standard', label: 'Standard' },
  { id: 'clean', label: 'Clean' },
  { id: 'terrain', label: 'Terrain' },
  { id: 'satellite', label: 'Satellite' },
];

// Standard / Clean / Terrain / Satellite buttons at the top of the View menu (basemap.js).
// onChange(id) — called once at start with the remembered style (or `initial`, from a link).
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

// ---------------- Station search ----------------

const TR_FOLD = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c', â: 'a' };
export const fold = (s) => s.replace(/[ıİşŞğĞüÜöÖçÇâ]/g, (c) => TR_FOLD[c]).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Station name matching shared by the search box and the route planner: the whole name first, then
// prefix matches on any word, then substring matches; folds Turkish letters.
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

// ---------------- Places to find (data/search.json) ----------------
// Named places and streets (tools/build_walkgraph.py, OpenStreetMap): loaded the first time a
// search box that takes places is used. [{ name, kind, lat, lng, district, key, words }]
let placesLoad = null;
function loadPlaces() {
  placesLoad ??= fetch('data/search.json')
    .then((r) => (r.ok ? r.json() : { places: [] }))
    .then((doc) =>
      doc.places.map(([name, kind, lat, lng, district]) => {
        const key = fold(name);
        return { name, kind: doc.kinds[kind], lat: lat / 1e5, lng: lng / 1e5, district: doc.districts[district], key, words: key.split(' ') };
      }),
    )
    .catch(() => []);
  return placesLoad;
}
// Which come first among places that match as well (then the shorter name).
const KIND_RANK = { mall: 0, university: 1, hospital: 2, museum: 3, sight: 4, venue: 5, park: 6, square: 7, pier: 8, area: 9, street: 10 };
const KIND_LABEL = { mall: 'Shopping center', university: 'University', hospital: 'Hospital', museum: 'Museum', sight: 'Sight', venue: 'Venue', park: 'Park', square: 'Square', pier: 'Pier' };
// What a place is, in a word (translated): its kind; nothing where its name says so already
// ("Bağdat Caddesi", "Moda Mahallesi", "Kanyon AVM").
const SAYS_KIND = /mahalle|cadde|sokak|sokağı|bulvar|meydan|yolu\b/i;
function kindLabel(p) {
  if (p.kind === 'street' || p.kind === 'area') return SAYS_KIND.test(p.name) ? null : tr(p.kind === 'street' ? 'Road' : 'Neighborhood');
  const label = tr(KIND_LABEL[p.kind] ?? 'Place');
  return p.key.includes(fold(label)) ? null : label; // ("Kanyon AVM", "Moda Parkı", "… Hastanesi")
}
// How well a name (folded: key, and its words) matches what was typed, the lower the better: it is
// the name, it starts with it, a word of it does, it has it somewhere; or NO_MATCH.
export const NO_MATCH = Infinity;
export const matchScore = (key, words, q) => (key === q ? -0.5 : key.startsWith(q) ? 0 : (words ?? key.split(' ')).some((w) => w.startsWith(q)) ? 1 : key.includes(q) ? 2 : NO_MATCH);

// stations: [{ id, name, lines }]; badge(code) -> element; onPick(station)
// options.keepValue: show the picked name in the box; options.shortcut: focus with "/";
// options.onPlace(place): places and streets are found too ({ name, kind, lat, lng, district }).
// buses: { findLines, findStops } (busSearch.js): bus stops are found too, places with onPlace, or
//   onStop(stop) when one is picked (the top search box: its panel); and with onBus(code) bus lines.
// saved: one's own places (data/saved.js): with nothing typed yet, home, work, the favourite
// stations and the last places searched for are listed, and what is picked is noted.
// chosen(): the name of what the box stands for ('': nothing yet), and clear() to take it away. Left
//   empty the box gives it up; left half typed it shows the name again.
// The focus stays in the box while the arrows go through the list (aria-activedescendant); with keys
// it stays there after a pick too where the box keeps the name.
const QUICK_STARS = 5;
const QUICK_RECENT = 5;
const onTouch = window.matchMedia('(hover: none)'); // (a box with the focus: the keyboard over the page)
let searches = 0;
export function createSearch({ input, results }, stations, badge, onPick, { keepValue = false, shortcut = true, button = null, onNothing = null, onPlace = null, buses = null, onBus = null, onStop = null, saved = null, chosen = null, clear = null } = {}) {
  const match = makeStationMatcher(stations);
  const byId = saved ? new Map(stations.map((s) => [s.id, s])) : null;
  // One's own places, as matches (mine: 'home' | 'work' | 'star' | 'recent'; forget: the last row).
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
  let places = null; // (loaded on first use, with onPlace)
  let matches = [];
  let active = 0;
  let was = ''; // what was in the box when it got the focus, or was picked
  let from = null; // what had the focus before "/"

  results.id ||= `results-${++searches}`;
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', tr('Suggestions'));
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', results.id);
  input.setAttribute('aria-expanded', 'false');
  // How many were found, once the typing pauses.
  let counting = 0;
  function sayCount() {
    clearTimeout(counting);
    counting = setTimeout(() => {
      if (document.activeElement !== input || !input.value) return;
      announce(matches.length ? tn(matches.length, '{n} result', '{n} results') : tr('Nothing found'));
    }, 700);
  }

  function render() {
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
        } else if (m.bus) {
          // An İETT bus line: its badge and name.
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
          // (one searched for before: only its name was kept)
          if (m.stop) lines.textContent = [tr('Bus stop'), districtAt(m.place)].filter(Boolean).join(' · ');
          else if (m.place) lines.textContent = m.mine ? '' : [kindLabel(m.place), m.place.district].filter(Boolean).join(' · ');
          else lines.append(...m.badges);
        }
        li.append(name, lines);
        // (its parts run together in the text)
        li.setAttribute('aria-label', [
          m.bus ? li.title : name.textContent,
          m.badges ? uniqueByLabel(m.s.lines).map(lineLabel).join(', ') : lines.textContent,
        ].filter(Boolean).join(', '));
        li.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          pick(i);
        });
        return li;
      }),
    );
    results.hidden = matches.length === 0;
    input.setAttribute('aria-expanded', String(matches.length > 0));
    if (matches[active]) input.setAttribute('aria-activedescendant', `${results.id}-${active}`);
    else input.removeAttribute('aria-activedescendant');
    results.children[active]?.scrollIntoView({ block: 'nearest' });
  }

  const LIMIT = 8;
  function search() {
    active = 0;
    const q = fold(input.value);
    if (!q) {
      matches = quick();
      active = -1; // (nothing chosen: Enter in an empty box goes nowhere)
      render();
      return;
    }
    const found = match(input.value, LIMIT).map((s) => ({ s, badges: uniqueByLabel(s.lines).slice(0, 4).map(badge), score: matchScore(fold(s.name), null, q) }));
    let placesOut = [];
    if (onPlace && places && q.length >= 2) {
      for (const p of places) {
        const score = matchScore(p.key, p.words, q);
        if (score !== NO_MATCH) placesOut.push({ place: p, score });
      }
      placesOut.sort((a, b) => a.score - b.score || KIND_RANK[a.place.kind] - KIND_RANK[b.place.kind] || a.place.name.length - b.place.name.length);
    }
    // Stations first where they match as well as a place does; a few places and bus stops in any
    // case. Bus lines by their code before streets named "500. Sokak".
    const busesOut = onBus && buses ? buses.findLines(input.value).map((b) => ({ bus: b, score: b.exact ? -2 : /\d/.test(q) ? -1 : 0 })) : [];
    let stopsOut = onPlace && buses ? buses.findStops(input.value).map((s) => ({ place: s, stop: true, score: s.score })) : [];
    const room = LIMIT - busesOut.length;
    const stationsOut = found.slice(0, room - Math.min(3, placesOut.length) - Math.min(2, stopsOut.length));
    placesOut = placesOut.slice(0, room - stationsOut.length - Math.min(2, stopsOut.length));
    stopsOut = stopsOut.slice(0, room - stationsOut.length - placesOut.length);
    const rank = (m) => (m.stop ? 2 : m.place ? 1 : 0);
    matches = [...busesOut, ...stationsOut, ...placesOut, ...stopsOut].sort((a, b) => a.score - b.score || rank(a) - rank(b));
    render();
  }
  // The district a bus stop is in: that of the place found nearest to it (there is one every few
  // hundred metres).
  function districtAt({ lat, lng }) {
    let best = Infinity;
    let district = null;
    for (const p of places ?? []) {
      const dx = (p.lng - lng) * 0.755;
      const dy = p.lat - lat;
      const d = dx * dx + dy * dy;
      if (d < best) [best, district] = [d, p.district];
    }
    return best < 0.0004 ? district : null;
  }

  function pick(i) {
    const m = matches[i];
    if (!m) return;
    if (m.forget) {
      saved.forget();
      search();
      return;
    }
    if (saved && !m.bus && (!m.mine || m.mine === 'recent')) saved.note(m.place ? { lat: m.place.lat, lng: m.place.lng, label: m.place.name } : m.s.id);
    input.value = was = keepValue && !m.bus ? (m.place ? m.place.name ?? '' : m.s.name) : '';
    matches = [];
    render();
    clearTimeout(counting);
    from = null;
    if (!keepValue || !byKeys() || onTouch.matches) input.blur();
    if (m.bus) onBus(m.bus.code);
    else if (m.stop && onStop) onStop(m.place.stop);
    else if (m.place) onPlace(m.place);
    else onPick(m.s);
  }

  if (onPlace) {
    const load = () =>
      loadPlaces().then((list) => {
        places = list;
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
    if (saved && !input.value) search();
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') {
      if (matches.length) active = Math.min(active + 1, matches.length - 1);
      else search(); // (closed with Esc, or after a pick: open again)
    } else if (e.key === 'ArrowUp') active = Math.max(active - 1, 0);
    else if (e.key === 'Enter') return pick(active);
    else if (e.key === 'Escape') {
      // The list goes, and what was typed; a box that keeps its name has it again. Out of the one on
      // the bar at once, back to what had the focus before "/".
      if (keepValue && !matches.length && input.value === was) return; // (nothing to undo: the panel's Esc)
      input.value = keepValue ? was : '';
      matches = [];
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
    render();
    const name = chosen?.();
    if (!name || !input.isConnected || document.activeElement === input) return; // (another window came in front)
    if (input.value.trim()) input.value = name;
    else clear();
  }, 100));
  // Its button: the first one found, as Enter does (nothing typed: the box, with one's own places).
  button?.addEventListener('mousedown', (e) => e.preventDefault()); // (the box keeps the focus, and its list)
  button?.addEventListener('click', () => {
    if (!input.value.trim()) return input.focus();
    if (!matches.length) search();
    if (matches.length) pick(Math.max(0, active));
    else onNothing?.();
  });
  // "/" focuses the search box from anywhere.
  if (shortcut) document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    from = document.activeElement;
    input.focus();
  });
}

// ---------------- Keyboard shortcuts ----------------

// The help window: the shortcuts, and at its end what the app is and whose data it uses (about:
// the credit line's button, which opens it there).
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
  // (The other keys stay in the window: nothing is to happen behind it.)
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== '?') e.stopPropagation();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== '?') return;
    e.preventDefault();
    open();
  });
}
