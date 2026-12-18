// The command palette (⌘K, Ctrl+K, or Commands in the "⋯" menu): one box for everything. With
// nothing typed it lists the app's commands, each with its key; typing finds commands, lines,
// stations and İETT bus lines (by their code), and its last row hands the words to the top
// search box, which also finds places and streets. Arrow keys and Enter or the pointer; Esc or a
// click outside closes it.
//
// commands() -> [{ label, run, keys?, icon?: a selector whose <svg> is shown, keywords? }]
// (labels already translated, asked again each time it opens: the theme's and the language's
// labels change); lines: [{ code, label, name }]; stations: as createSearch's.

import { fold, makeStationMatcher } from './topbar.js';
import { uniqueByLabel } from './labels.js';
import { t as tr } from './i18n.js';

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const PALETTE_KEYS = MAC ? '⌘K' : 'Ctrl K';

export function createPalette({ commands, lines, stations, buses = [], badge, onLine, onStation, onBus, onSearch }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'palette';
  dialog.setAttribute('aria-label', tr('Commands'));
  const box = document.createElement('div');
  box.className = 'palette-box';
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('class', 'palette-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>';
  const input = document.createElement('input');
  Object.assign(input, { type: 'text', placeholder: tr('Type a command, a line or a station'), autocomplete: 'off', spellcheck: false });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'palette-list');
  input.setAttribute('aria-label', tr('Type a command, a line or a station'));
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ring.setAttribute('viewBox', '0 0 24 24');
  ring.setAttribute('aria-hidden', 'true');
  ring.innerHTML = '<circle cx="12" cy="12" r="6" fill="var(--surface)" stroke="currentColor" stroke-width="2.6"/>';
  const esc = document.createElement('kbd');
  esc.textContent = 'esc';
  box.append(icon, input, esc);
  const list = document.createElement('ul');
  list.id = 'palette-list';
  list.className = 'palette-list';
  list.setAttribute('role', 'listbox');
  const foot = document.createElement('div');
  foot.className = 'palette-foot';
  for (const [k, label] of [['↑↓', tr('to choose')], ['↵', tr('to open')], ['esc', tr('to close')]]) {
    const span = document.createElement('span');
    const kbd = document.createElement('kbd');
    kbd.textContent = k;
    span.append(kbd, ' ', label);
    foot.append(span);
  }
  dialog.append(box, list, foot);
  document.body.append(dialog);

  const match = makeStationMatcher(stations);
  const busKeys = buses.map((b) => ({ ...b, key: fold(b.code).replace(/ /g, '') }));
  const lineKeys = lines.map((l) => ({ ...l, key: fold(`${l.label} ${l.code} ${l.name}`), labelKey: fold(l.label) }));
  let rows = [];
  let active = 0;
  let cmds = [];

  function find() {
    const q = input.value.trim();
    const ws = fold(q).split(' ').filter(Boolean);
    const has = (key) => ws.every((w) => key.includes(w));
    const first = [];
    const out = [];
    for (const c of cmds) {
      const key = fold(`${c.label} ${c.keywords ?? ''}`);
      if (ws.length && !has(key)) continue;
      const row = { kind: 'cmd', label: c.label, keys: c.keys, icon: c.icon, run: c.run };
      (ws.length && key.startsWith(ws[0]) ? first : out).push(row);
    }
    if (ws.length) {
      const exact = [];
      const lineRows = [];
      for (const l of lineKeys) {
        if (!has(l.key)) continue;
        const row = { kind: 'line', label: l.name, badges: [badge(l.code)], sub: tr('Line'), run: () => onLine(l.code) };
        (l.labelKey === ws.join(' ') ? exact : lineRows).push(row);
      }
      const stationRows = match(q, 6).map((s) => ({ kind: 'station', label: s.name, trail: uniqueByLabel(s.lines).slice(0, 4).map(badge), run: () => onStation(s) }));
      const code = ws.join('');
      const busRows = /\d/.test(code)
        ? busKeys
            .filter((b) => b.key.startsWith(code))
            .sort((a, b) => a.key.length - b.key.length || a.key.localeCompare(b.key))
            .slice(0, 3)
            .map((b) => ({ kind: 'bus', label: b.name || b.code, busCode: b.code, sub: tr('İETT bus'), run: () => onBus(b.code) }))
        : [];
      rows = [...exact, ...first, ...stationRows.slice(0, 2), ...lineRows.slice(0, 4), ...out, ...stationRows.slice(2), ...busRows].slice(0, 11);
      if (q.length >= 2) rows.push({ kind: 'search', label: tr('Find “{q}” on the map', { q }), sub: tr('Places and streets'), run: () => onSearch(q) });
    } else rows = out;
    active = 0;
    render();
  }

  function render() {
    list.replaceChildren(
      ...rows.map((r, i) => {
        const li = document.createElement('li');
        li.className = `pl-row pl-${r.kind}` + (i === active ? ' active' : '');
        li.id = `pl-${i}`;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', String(i === active));
        const lead = document.createElement('span');
        lead.className = 'pl-lead';
        if (r.badges) lead.append(...r.badges);
        else if (r.busCode) {
          const b = document.createElement('span');
          b.className = 'badge badge-bus';
          b.textContent = r.busCode;
          lead.append(b);
        } else if (r.icon) {
          const svg = document.querySelector(`${r.icon} svg`);
          if (svg) lead.append(svg.cloneNode(true));
        } else if (r.kind === 'search') lead.append(icon.cloneNode(true));
        else if (r.kind === 'station') lead.append(ring.cloneNode(true));
        const label = document.createElement('span');
        label.className = 'pl-label';
        label.textContent = r.label;
        li.append(lead, label);
        if (r.trail) {
          const s = document.createElement('span');
          s.className = 'pl-badges';
          s.append(...r.trail);
          li.append(s);
        } else if (r.keys) {
          const k = document.createElement('kbd');
          k.textContent = r.keys;
          li.append(k);
        } else if (r.sub) {
          const s = document.createElement('span');
          s.className = 'pl-sub';
          s.textContent = r.sub;
          li.append(s);
        }
        li.addEventListener('pointermove', () => {
          if (active === i) return;
          active = i;
          mark();
        });
        li.addEventListener('click', () => pick(i));
        return li;
      }),
    );
    if (!rows.length) {
      const li = document.createElement('li');
      li.className = 'pl-empty';
      li.textContent = tr('Nothing found');
      list.append(li);
    }
    mark();
  }

  function mark() {
    [...list.children].forEach((li, i) => {
      li.classList.toggle('active', i === active);
      li.setAttribute('aria-selected', String(i === active));
    });
    input.setAttribute('aria-activedescendant', rows.length ? `pl-${active}` : '');
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  }

  function pick(i) {
    const r = rows[i];
    if (!r) return;
    close();
    r.run();
  }

  function open() {
    cmds = commands();
    input.value = '';
    find();
    dialog.showModal();
    input.focus();
  }
  function close() {
    if (dialog.open) dialog.close();
  }

  input.addEventListener('input', find);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') active = Math.min(active + 1, rows.length - 1);
    else if (e.key === 'ArrowUp') active = Math.max(active - 1, 0);
    else if (e.key === 'Enter') return e.preventDefault(), pick(active);
    else return;
    e.preventDefault();
    mark();
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close(); // the backdrop
  });
  // Esc closes only this (the dialog's own), not also the panel behind (main.js's Esc handlers).
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') e.stopPropagation();
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        if (dialog.open) close();
        else open();
      }
    },
    { capture: true },
  );
  return { open, close };
}
