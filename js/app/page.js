// The page around the map: its elements, the tooltip, the error box, the link it opened with,
// and the top bar's small menus, which work before the network has loaded.

import { decodeDrawn } from '../data/drawn.js';
import { decodeClosures } from '../data/closures.js';
import { ON_PHONE } from '../render/mapRenderer.js';
import { WEEKDAYS } from '../sim/config.js';
import { lineLabel, textOn, transferLabel, uniqueByLabel } from '../ui/labels.js';
import { setLang, lang, t as tr, translatePage } from '../ui/i18n.js';
import { byKeys, closesByKeys, handBack, setShortcuts, shortcutsOn } from '../ui/keyboard.js';
import { createThemeToggle } from '../ui/topbar.js';

export const svg = document.getElementById('map');
export const wrap = document.getElementById('map-wrap');
export const tooltip = document.getElementById('tooltip');
export const errorBox = document.getElementById('error');
export const panelEl = document.getElementById('side-panel');
export const panelToggle = document.getElementById('panel-toggle');

export const TRAIN_HIT_PX = 10; // click radius around a train, in screen pixels
export const PANEL_REFRESH_MS = 250;

export const PANEL_WIDTH = 340; // keep in sync with .side-panel width + margin in style.css
export const NARROW = 700; // below this the panel is a bottom sheet
export const LOW = 500; // a phone held sideways (css: max-height 500px)

// note: optional extra line (e.g. travel time in the travel-time view).
export function showTooltip(station, dot, colorOf, note) {
  const name = document.createElement('div');
  name.className = 't-name';
  name.textContent = station.name;

  const badges = document.createElement('div');
  badges.className = 't-lines';
  for (const code of uniqueByLabel(station.lines)) {
    const b = document.createElement('span');
    b.className = 'badge';
    b.style.background = colorOf.get(code);
    b.style.color = textOn(colorOf.get(code));
    b.textContent = lineLabel(code);
    badges.append(b);
  }

  tooltip.replaceChildren(name, badges);

  if (note) {
    const n = document.createElement('div');
    n.className = 't-note';
    n.textContent = note;
    tooltip.append(n);
  }

  if (station.transfers.size) {
    const transfers = document.createElement('div');
    transfers.className = 't-transfers';
    transfers.textContent = tr('Transfers: ') + [...station.transfers].map(transferLabel).join(', ');
    tooltip.append(transfers);
  }

  moveTooltip(dot);
  tooltip.classList.add('show');
}
// Above the dot, below it if there is no room, and kept inside the map.
export function moveTooltip(dot) {
  const box = wrap.getBoundingClientRect();
  const d = dot.getBoundingClientRect();
  const cx = d.left + d.width / 2 - box.left;
  const tw = tooltip.offsetWidth;
  const th = tooltip.offsetHeight;
  const gap = 10;
  let top = d.top - box.top - th - gap;
  if (top < 8) top = d.bottom - box.top + gap;
  const left = Math.min(Math.max(cx - tw / 2, 8), box.width - tw - 8);
  tooltip.style.left = `${left}px`;
  tooltip.style.top = `${top}px`;
}

export function hideTooltip() {
  tooltip.classList.remove('show');
}

export function showError(err) {
  const isFile = location.protocol === 'file:';
  errorBox.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = tr('Could not load the network data.');
  const msg = document.createElement('p');
  if (isFile) {
    msg.append(tr('Browsers block loading JSON from file://. Start a local server in the project folder, for example '));
    const code = document.createElement('code');
    code.textContent = 'python3 -m http.server 8000';
    msg.append(code, tr(', then open http://localhost:8000.'));
  } else {
    msg.textContent = String(err?.message ?? err);
  }
  errorBox.append(title, msg);
  errorBox.hidden = false;
}

export const DAY = 86400;
// Where the schematic map has these names, [lng, lat]: clear of its lines and of the top bar.
export const DIAGRAM_NAMES = { Boğaziçi: [29.072, 41.15], Karadeniz: [29.36, 41.245] };

// Parse the shareable link (#map=zoom/lat/lng&t=HHMM&day=fri&station=id|line=code).
export function readLink() {
  const p = new URLSearchParams(location.hash.slice(1));
  const out = {};
  const m = /^([\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)$/.exec(p.get('map') ?? '');
  if (m) out.map = { zoom: Number(m[1]), lat: Number(m[2]), lng: Number(m[3]) };
  // "0830" as seconds into the day; undefined when it isn't a time.
  const hour = (key) => {
    const m = /^(\d{2})(\d{2})$/.exec(p.get(key) ?? '');
    return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 3600 + Number(m[2]) * 60 : undefined;
  };
  if (hour('t') !== undefined) out.t = hour('t');
  const day = WEEKDAYS.findIndex((d) => d.toLowerCase() === (p.get('day') ?? '').toLowerCase());
  if (day >= 0) out.weekday = day;
  // A date (sim/calendar.js): its day of the week and its month go before day and month.
  const date = p.get('date') ?? '';
  if (/^20\d\d-\d\d-\d\d$/.test(date) && !Number.isNaN(Date.parse(date))) out.date = date;
  const month = Number(p.get('month'));
  if (month >= 1 && month <= 12) out.month = month;
  if (p.get('station')) out.station = p.get('station');
  if (p.get('line')) out.line = p.get('line');
  if (p.get('bus')) out.bus = p.get('bus');
  if (/^\d+$/.test(p.get('stop') ?? '')) out.stop = p.get('stop');
  if (p.get('from')) out.from = p.get('from');
  if (p.get('to')) out.to = p.get('to');
  if (p.get('via')) out.via = p.get('via').split(',').filter(Boolean);
  out.stepFree = p.get('stepfree') === '1';
  out.park = p.get('park') === '1'; // (park and ride: sim/parkRide.js)
  // A route setting off, or there, at a time.
  for (const mode of ['leave', 'arrive']) if (hour(mode) !== undefined) out.when = { mode, at: hour(mode) };
  if (p.get('reach')) out.reach = p.get('reach');
  if (p.get('meet')) out.meet = p.get('meet').split(',').filter(Boolean);
  if (p.get('place')) out.place = p.get('place'); // (the meeting place chosen: a station's id or "spot:…")
  out.at = hour('at'); // (when to meet)
  out.schematic = p.get('view') === 'schematic';
  // Map style (View menu): clean, terrain or satellite; standard when left out.
  if (['standard', 'clean', 'terrain', 'satellite'].includes(p.get('style'))) out.style = p.get('style');
  // What-if: lines under construction to run as if open (codes from construction.json).
  out.repairs = {}; // trains in maintenance, by line
  for (const spec of (p.get('repair') ?? '').split(',')) {
    if (!/^M(?:[2-9]|1[0-2])-[1-9][0-9]?$/.test(spec)) continue;
    const [code, trains] = spec.split('-');
    out.repairs[code] = +trains;
  }
  out.orders = (p.get('orders') ?? '').split(',').filter((v) => /^M(?:[2-9]|1[0-2])-[01]-[0-6]-[0-9]{1,5}$/.test(v)).map((v) => {
    const [code, dir, day, start] = v.split('-');
    return { code, dir: +dir, day: +day, start: +start };
  });
  out.dispatch = (p.get('dispatch') ?? '').split(',').filter(Boolean);
  out.open = (p.get('open') ?? '').split(',').filter(Boolean);
  // Lines drawn on the map (data/drawn.js).
  out.draw = decodeDrawn(p.get('draw'));
  // Stations and stretches of line taken out of service (data/closures.js).
  out.closed = decodeClosures(p.get('closed'));
  // An event day (sim/events.js).
  out.attendance = [25, 50, 75, 100].includes(+p.get('attendance')) ? +p.get('attendance') : 100;
  out.stagger = p.get('stagger') === '1';
  out.dwell = (p.get('dwell') ?? '').split(',');
  if (p.get('event')) out.event = p.get('event');
  // Weather at sea that stops the ferries (sim/seaWeather.js): off, or one kind every day;
  // by the month's chances when left out.
  if (p.get('sea')) out.sea = p.get('sea');
  // Timeline: the network as it was in this year.
  if (/^\d{4}$/.test(p.get('year') ?? '')) out.year = Number(p.get('year'));
  return out;
}

// Language and theme first, so the page doesn't flash English or the wrong colors while data loads.
translatePage();
createThemeToggle(document.getElementById('theme-toggle'));
(function languageToggle() {
  const button = document.getElementById('lang-toggle');
  const other = lang === 'tr' ? 'en' : 'tr';
  button.querySelector('.label').textContent = other === 'en' ? 'English (US)' : 'Türkçe';
  button.title = tr('Change language');
  button.addEventListener('click', () => setLang(other));
})();

// Phones: the top bar's buttons sit in one menu (css: max-width 700px). Route, Meet and
// the link close it; Lines and View open inside it.
(function topbarMenu() {
  const toggle = document.getElementById('menu-toggle');
  const menu = document.getElementById('topbar-actions');
  // Compact (one menu button) whenever the buttons don't fit in a row: try the full
  // bar, and fold it if anything sticks out or the search box gets too narrow.
  const bar = menu.closest('.topbar');
  const fit = () => {
    const wasOpen = menu.classList.contains('open');
    bar.classList.remove('compact');
    const search = bar.querySelector('.search');
    const overflows =
      window.innerWidth <= 700 ||
      bar.scrollWidth > bar.clientWidth + 1 ||
      menu.getBoundingClientRect().right > window.innerWidth ||
      search.getBoundingClientRect().width < 220; // the search box squeezed to nothing
    bar.classList.toggle('compact', overflows);
    if (!overflows && wasOpen) setOpen(false);
  };
  new ResizeObserver(fit).observe(bar);
  window.addEventListener('resize', fit);
  document.fonts?.ready.then(fit);
  const setOpen = (open) => {
    if (!open && toggle.offsetWidth) handBack(menu, toggle);
    menu.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!menu.classList.contains('open'));
  });
  document.addEventListener('click', (e) => {
    if (menu.classList.contains('open') && !menu.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
  });
  for (const id of ['route-toggle', 'meet-toggle', 'draw-toggle', 'history-toggle', 'share-link', 'help-toggle', 'palette-toggle']) document.getElementById(id).addEventListener('click', () => setOpen(false));

  // The "⋯" menu on the bar (language, theme, the link, help; css .more-menu): the link and
  // help close it, the theme stays open to be clicked again.
  const more = document.getElementById('more-toggle');
  const moreBox = more.closest('.more-menu');
  const setMore = (open) => {
    if (!open && more.offsetWidth) handBack(moreBox, more);
    moreBox.classList.toggle('open', open);
    more.setAttribute('aria-expanded', String(open));
  };
  more.addEventListener('click', (e) => {
    e.stopPropagation();
    setMore(!moreBox.classList.contains('open'));
  });
  document.addEventListener('click', (e) => {
    if (moreBox.classList.contains('open') && !moreBox.contains(e.target)) setMore(false);
  });
  for (const id of ['share-link', 'help-toggle', 'palette-toggle']) document.getElementById(id).addEventListener('click', () => setMore(false));
  closesByKeys({ box: moreBox, button: more, isOpen: () => moreBox.classList.contains('open'), close: () => setMore(false) });
  closesByKeys({ box: menu, button: toggle, isOpen: () => menu.classList.contains('open'), close: () => setOpen(false) });
})();

// The map's tools (schematic, 3D, tour, video, picture) in a menu beside the zoom buttons
// (index.html .tools-panel): it closes when one is picked, on Esc or a click elsewhere. Its
// button has a dot while one of them is on (the schematic map, 3D, a recording).
(function mapToolsMenu() {
  const toggle = document.getElementById('tools-toggle');
  const panel = document.getElementById('tools-panel');
  const setOpen = (open) => {
    if (!open) handBack(panel, toggle);
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.closest('.zoom-controls').classList.toggle('tools-open', open); // above the panel button, the legend
    if (open && byKeys()) panel.querySelector('button').focus(); // (it comes after the other buttons in the page)
  };
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(panel.hidden);
  });
  panel.addEventListener('click', (e) => {
    if (e.target.closest('button')) setOpen(false);
  });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
  });
  closesByKeys({ box: panel, button: toggle, isOpen: () => !panel.hidden, close: () => setOpen(false) });
  const items = [...panel.querySelectorAll('[aria-pressed]')];
  const mark = () => toggle.classList.toggle('has-on', items.some((b) => b.getAttribute('aria-pressed') === 'true'));
  const watch = new MutationObserver(mark);
  for (const b of items) watch.observe(b, { attributes: true, attributeFilter: ['aria-pressed'] });
  mark();
})();

// The switch in the help window for the single-key shortcuts (ui/keyboard.js).
(function shortcutSwitch() {
  const box = document.getElementById('shortcuts-on');
  box.checked = shortcutsOn();
  box.addEventListener('change', () => setShortcuts(box.checked));
})();

// Keep an exit button even where browser fullscreen is unavailable (mobile
// Safari, embedded previews). Native Escape and switching tabs also restore UI.
(function mapFocus() {
  const button = document.getElementById('focus-map');
  const root = document.documentElement;
  let native = false;
  const active = () => root.classList.contains('focus-map');
  const show = (on) => {
    root.classList.toggle('focus-map', on);
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? tr('Exit full screen') : tr('Full screen');
    button.setAttribute('aria-label', button.title);
    if (on) button.focus({ preventScroll: true });
  };
  const toggle = async () => {
    if (active()) {
      show(false);
      if (native && document.fullscreenElement === root) await document.exitFullscreen().catch(() => {});
      return;
    }
    show(true);
    if (!document.fullscreenEnabled || document.fullscreenElement) return;
    try {
      await root.requestFullscreen();
      native = true;
      if (!active() && document.fullscreenElement === root) await document.exitFullscreen();
    } catch { native = false; }
  };
  button.addEventListener('click', toggle);
  document.addEventListener('fullscreenchange', () => {
    if (native && !document.fullscreenElement) {
      native = false;
      show(false);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.target.closest?.('input,textarea,select,[contenteditable=true]') || document.querySelector('dialog[open]')) return;
    if (e.key.toLowerCase() === 'f' || (active() && e.key === 'Escape')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      toggle();
    }
  }, true);
})();

// The big files for offline use, fetched once the page has settled (sw.js LATER); not for
// someone saving data.
export function keepForOffline() {
  if (!('serviceWorker' in navigator) || navigator.connection?.saveData) return;
  navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ keep: ON_PHONE ? 'phone' : 'computer' }));
}
