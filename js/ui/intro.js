// The network's history: drawn line by line in the order the lines opened, from
// the Tünel funicular (1875) to today, with the year counting up in the corner.
// Runs on demand (H key), not when the app opens.
// Any click or key press skips to the end.

import { lineLabel, textOn } from './labels.js';
import { t } from './i18n.js';
import { announce } from './keyboard.js';

const TOTAL_MS = 5200; // the whole history
const DRAW_MS = 650; // drawing one line

export function playIntro({ svg, wrap, map, lines, onDone }) {
  const byYear = new Map();
  for (const l of lines) {
    if (!l.opened) continue;
    if (!byYear.has(l.opened)) byYear.set(l.opened, []);
    byYear.get(l.opened).push(l);
  }
  const years = [...byYear.keys()].sort((a, b) => a - b);
  if (!years.length) return onDone?.();

  const box = document.createElement('div');
  box.className = 'intro';
  box.setAttribute('aria-hidden', 'true');
  const year = document.createElement('div');
  year.className = 'intro-year';
  const opened = document.createElement('div');
  opened.className = 'intro-lines';
  const hint = document.createElement('div');
  hint.className = 'intro-hint';
  hint.textContent = t('Tap to skip');
  box.append(year, opened, hint);
  wrap.append(box);
  // (It goes by too fast to be read out: the years one by one are in the timeline.)
  announce(t('The map draws the lines in the order they opened, from {from} to {to}. Any key skips it.', { from: years[0], to: years.at(-1) }));
  svg.classList.add('intro');

  // Every line starts undrawn: dashes as long as the line, shifted fully away.
  const els = new Map(lines.map((l) => [l.code, map.lineElements(l.code)]));
  for (const list of els.values()) for (const e of list) e.classList.add('intro-hidden');

  const timers = [];
  let finished = false;
  function reveal(line) {
    for (const e of els.get(line.code) ?? []) {
      e.classList.remove('intro-hidden');
      if (line.type === 'ferry' || !e.classList.contains('line')) continue; // ferries are dashed already: they fade in
      e.setAttribute('pathLength', '1');
      e.style.strokeDasharray = '1 1';
      e.style.strokeDashoffset = '1';
      e.getBoundingClientRect(); // start from the undrawn state
      e.style.transition = `stroke-dashoffset ${DRAW_MS}ms ease-out`;
      e.style.strokeDashoffset = '0';
    }
  }
  function cleanUp() {
    for (const list of els.values()) {
      for (const e of list) {
        e.classList.remove('intro-hidden');
        e.removeAttribute('pathLength');
        e.style.strokeDasharray = '';
        e.style.strokeDashoffset = '';
        e.style.transition = '';
      }
    }
  }
  function finish() {
    if (finished) return;
    finished = true;
    timers.forEach(clearTimeout);
    window.removeEventListener('pointerdown', finish, true);
    window.removeEventListener('keydown', finish, true);
    cleanUp();
    svg.classList.remove('intro');
    box.classList.add('out');
    setTimeout(() => box.remove(), 600);
    onDone?.();
  }
  window.addEventListener('pointerdown', finish, true);
  window.addEventListener('keydown', finish, true);

  // Years are spaced by their order, not by the calendar (1875 → 1989 would be a long wait).
  const step = (TOTAL_MS - DRAW_MS) / Math.max(1, years.length - 1);
  years.forEach((y, i) => {
    timers.push(
      setTimeout(() => {
        year.textContent = String(y);
        opened.replaceChildren(
          ...byYear.get(y).map((l) => {
            const b = document.createElement('span');
            b.className = 'badge';
            b.style.background = l.color;
            b.style.color = textOn(l.color);
            b.textContent = lineLabel(l.code);
            return b;
          }),
        );
        for (const l of byYear.get(y)) reveal(l);
      }, 300 + i * step),
    );
  });
  timers.push(setTimeout(finish, 300 + TOTAL_MS + 400));
}
