// Departure board: a full-screen, LED-style "next departures" sign for one station, like the
// ones on the platforms. Every line and direction calling here, soonest first, with how
// full the arriving vehicle is. Turn a phone sideways and it fills the screen.

import { nextArrivals } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { h, patch } from './dom.js';
import { lineLabel, textOn } from './labels.js';
import { t, tn } from './i18n.js';

const ROWS = 10;
const FONT_URL = 'https://fonts.googleapis.com/css2?family=VT323&display=swap';

// ctx: { services, passengers, now() }
export function createBoard(ctx) {
  let station = null;
  const title = h('h2', { className: 'board-title', id: 'board-title' });
  const clock = h('div', { className: 'board-clock' });
  const close = h('button', { type: 'button', className: 'board-close', title: t('Close the board (Esc)'), ariaLabel: t('Close the board (Esc)'), onclick: () => root.close() }, '×');
  const table = h('div', { className: 'board-rows', role: 'table', 'aria-labelledby': 'board-title' });
  // A window of its own: the focus stays in it, Esc closes it, and the button that opened it has the
  // focus again.
  const root = h('dialog', { className: 'board', 'aria-labelledby': 'board-title' }, h('header', { className: 'board-head' }, title, clock, close), table);
  root.addEventListener('close', () => (station = null));
  root.addEventListener('keydown', (e) => e.stopPropagation()); // (nothing happens behind it)
  document.body.append(root);

  function rows() {
    const now = ctx.now();
    const out = [];
    for (const svc of ctx.services) {
      const i = svc.stopIndex.get(station.id);
      if (i === undefined || i === svc.profile.stops.length - 1) continue;
      for (const a of nextArrivals(svc, i, now, 3)) {
        if (a.departIn > 3 * 3600) continue;
        const load = a.running && i > 0 ? ctx.passengers.loadOf(a.tripId) / ctx.passengers.capacityOf(svc) : null;
        out.push({ svc, departIn: a.departIn, at: now + a.departIn, load, id: a.tripId, late: a.late });
      }
    }
    // One row per vehicle (patterns overlap on shared sections).
    const seen = new Set();
    return out
      .sort((p, q) => p.departIn - q.departIn)
      .filter((r) => !seen.has(r.id) && seen.add(r.id))
      .slice(0, ROWS);
  }

  const when = (r) => {
    if (r.departIn < 30) return t('now');
    if (r.departIn < 3600) return t('{n} min', { n: Math.ceil(r.departIn / 60) });
    return formatClock(r.at).slice(0, 5);
  };
  // Load as four bars (empty → full), and in words.
  const bars = (load) => '▮'.repeat(1 + Math.min(3, Math.floor(load * 4))).padEnd(4, '▯');
  const cell = (className, ...of) => h('span', { className, role: 'cell' }, ...of);
  const COLUMNS = ['Line', 'Toward', 'Departs', 'Load'];

  function render() {
    if (!station) return;
    clock.textContent = formatClock(ctx.now()).slice(0, 5);
    const list = rows();
    patch(table, [
      h('div', { className: 'board-row board-cols', role: 'row' }, COLUMNS.map((c) => h('span', { role: 'columnheader' }, t(c)))),
      list.map((r) => {
        const color = r.svc.line.color;
        const late = Math.round(r.late / 60);
        const p = r.load === null ? null : Math.round(r.load * 100);
        return h('div', { className: `board-row${r.departIn < 60 ? ' soon' : ''}`, role: 'row', key: r.id },
          h('span', { role: 'cell', className: 'board-line', style: { background: color, color: textOn(color) } }, lineLabel(r.svc.line.code)),
          cell('board-to', r.svc.loop ? h('span', { role: 'img', ariaLabel: t('Loop') }, '↻') : r.svc.terminus.name),
          cell('board-when', when(r), r.late >= 60 ? [' ', h('span', { className: 'board-late', role: 'img', ariaLabel: tn(late, '{n} minute late', '{n} minutes late') }, `+${late}`)] : null),
          cell('board-load', p === null ? null : h('span', { role: 'img', title: `${p}%`, ariaLabel: t('{p}% full', { p }) }, bars(r.load))));
      }),
      list.length ? null : h('p', { className: 'board-empty' }, t('No departures in the next hours.')),
    ]);
  }

  const api = {
    open(st) {
      if (!document.querySelector(`link[href="${FONT_URL}"]`)) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = FONT_URL;
        document.head.append(link);
      }
      station = st;
      title.textContent = st.name;
      render();
      root.showModal();
    },
    close: () => root.close(),
    isOpen: () => Boolean(station),
    refresh: render,
  };
  return api;
}
