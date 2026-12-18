// Departure board: a full-screen, LED-style "next departures" sign for one station, like the
// ones on the platforms. Every line and direction calling here, soonest first, with how
// full the arriving vehicle is. Turn a phone sideways and it fills the screen.

import { nextArrivals } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { lineLabel, textOn } from './labels.js';
import { t } from './i18n.js';

const ROWS = 10;
const FONT_URL = 'https://fonts.googleapis.com/css2?family=VT323&display=swap';

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

// ctx: { services, passengers, now() }
export function createBoard(ctx) {
  let station = null;
  let lastHtml = '';
  const root = el('div', 'board');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  const head = el('header', 'board-head');
  const title = el('h2', 'board-title');
  const clock = el('div', 'board-clock');
  const close = el('button', 'board-close', '×');
  close.type = 'button';
  close.title = t('Close the board (Esc)');
  close.setAttribute('aria-label', close.title);
  close.addEventListener('click', () => api.close());
  head.append(title, clock, close);
  const table = el('div', 'board-rows');
  root.append(head, table);
  document.body.append(root);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && station) api.close();
  });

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
  // Load as four bars (empty → full).
  const bars = (load) => (load === null ? '' : '▮'.repeat(1 + Math.min(3, Math.floor(load * 4))).padEnd(4, '▯'));

  function render() {
    if (!station) return;
    clock.textContent = formatClock(ctx.now()).slice(0, 5);
    const list = rows();
    const html = list
      .map((r) => {
        const color = r.svc.line.color;
        const to = r.svc.loop ? '↻' : r.svc.terminus.name;
        return `<div class="board-row${r.departIn < 60 ? ' soon' : ''}">
          <span class="board-line" style="background:${color};color:${textOn(color)}">${lineLabel(r.svc.line.code)}</span>
          <span class="board-to">${to.replace(/</g, '&lt;')}</span>
          <span class="board-when">${when(r)}${r.late >= 60 ? ` <span class="board-late">+${Math.round(r.late / 60)}</span>` : ''}</span>
          <span class="board-load" title="${r.load === null ? '' : Math.round(r.load * 100) + '%'}">${bars(r.load)}</span>
        </div>`;
      })
      .join('');
    const full = `<div class="board-row board-cols"><span>${t('Line')}</span><span>${t('Towards')}</span><span>${t('Departs')}</span><span>${t('Load')}</span></div>${
      html || `<div class="board-empty">${t('No departures in the next hours.')}</div>`
    }`;
    if (full !== lastHtml) {
      lastHtml = full;
      table.innerHTML = full;
    }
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
      lastHtml = '';
      title.textContent = st.name;
      root.hidden = false;
      render();
      close.focus();
    },
    close() {
      station = null;
      root.hidden = true;
    },
    isOpen: () => Boolean(station),
    refresh: render,
  };
  return api;
}
