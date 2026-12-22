// Timeline card: a slider over the years in which something opened, from the first
// ferries (1851) to today. Moving it previews that year's network on the map (onPreview);
// letting go runs the simulation on it (onCommit: year, or null for today), which
// rebuilds the page from the link like a what-if scenario. ▶ plays the years one by one.
// The steps are evenly spaced by order, not by the calendar (1875 → 1989 is one step).
// With the keyboard or a screen reader a year stays a preview until Enter or the button under it:
// going through them would run each.

import { byKeys } from './keyboard.js';
import { lineLabel, textOn, uniqueByLabel } from './labels.js';
import { t, tn } from './i18n.js';

const STEP_MS = 1100; // per year while playing
const COMMIT_MS = 600; // after the slider was let go (keyboard steps come in quick runs)

const h = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// Kilometres of rail (not ferries or buses), each stretch of track counted once.
function railKm(net) {
  const seen = new Set();
  let m = 0;
  for (const line of net.data.lines) {
    if (line.type === 'ferry' || line.type === 'bus') continue;
    const segs = net.tracks[line.code];
    line.stations.slice(1).forEach((b, i) => {
      const a = line.stations[i];
      const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      const pts = segs?.[i] ?? [
        [a.lng, a.lat],
        [b.lng, b.lat],
      ];
      for (let k = 1; k < pts.length; k++) {
        const [x1, y1] = pts[k - 1];
        const [x2, y2] = pts[k];
        m += Math.hypot((x2 - x1) * Math.cos((((y1 + y2) / 2) * Math.PI) / 180) * 111320, (y2 - y1) * 110574);
      }
    });
  }
  return Math.round(m / 1000);
}

// years: ascending; simulated: the year the simulation runs (null: today).
export function createTimeline(root, { years, simulated, compute, onPreview, onCommit, onOpen }) {
  const last = years.length - 1;
  const indexOf = (year) => (year == null ? last : Math.max(0, years.findIndex((y) => y >= year)));
  const simIndex = indexOf(simulated);
  let index = simIndex;
  let playing = null;
  let commitTimer = null;

  const tag = h('span', 'tl-tag', t('History'));
  const year = h('span', 'tl-year');
  const opened = h('span', 'tl-opened');
  const stats = h('span', 'tl-stats');
  const exit = h('button', 'tl-exit', t('Back to today'));
  exit.type = 'button';
  exit.hidden = simulated == null;
  const close = h('button', 'tl-close', '×');
  close.type = 'button';
  close.title = close.ariaLabel = t('Close');
  close.hidden = simulated != null; // in a past year the card stays: it says which year it is
  const head = h('div', 'tl-head');
  head.append(tag, year, opened, h('span', 'tl-spacer'), stats, exit, close);

  const play = h('button', 'tl-play');
  play.type = 'button';
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(last);
  slider.step = '1';
  slider.value = String(index);
  slider.ariaLabel = t('Year');
  slider.setAttribute('aria-describedby', 'timeline-note');
  const ticks = h('div', 'tl-ticks');
  // A few years written under the slider: the ends, and the first year of each decade
  // that has room (3 steps from the last label, and from the end).
  let lastLabel = 0;
  years.forEach((y, i) => {
    const tick = h('span', 'tl-tick');
    tick.style.left = `${(i / last) * 100}%`;
    const newDecade = i > 0 && Math.floor(y / 10) !== Math.floor(years[i - 1] / 10);
    if (i === 0 || i === last || (newDecade && i - lastLabel >= 3 && last - i >= 3)) {
      tick.dataset.label = i === last ? t('Today') : String(y);
      if (i > 0 && i < last && (i < 5 || last - i <= 6)) tick.classList.add('near-end'); // dropped on phones
      lastLabel = i;
    }
    ticks.append(tick);
  });
  const track = h('div', 'tl-track');
  track.append(ticks, slider);
  const row = h('div', 'tl-row');
  row.append(play, track);
  const note = h('div', 'tl-note');
  note.id = 'timeline-note';
  const noteText = h('span', '');
  const run = h('button', 'link-button');
  run.type = 'button';
  run.hidden = true;
  run.addEventListener('click', () => commit());
  note.append(noteText, ' ', run);
  root.append(head, row, note);

  const setPlayIcon = () => {
    play.innerHTML = playing
      ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
      : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z"/></svg>';
    play.title = play.ariaLabel = playing ? t('Pause') : t('Play the years');
  };
  setPlayIcon();

  function render() {
    const y = years[index];
    const net = compute(index === last ? null : y);
    year.textContent = index === last ? `${t('Today')} · ${y}` : String(y);
    // What opened in the year shown: whole lines, and extensions with their new stations.
    const byLabel = new Map();
    for (const o of net.opened) {
      const line = net.data.lines.find((l) => l.code === o.code);
      const key = lineLabel(o.code);
      const cur = byLabel.get(key) ?? { line, whole: false, n: 0 };
      cur.whole ||= o.whole;
      cur.n += o.stations.length;
      byLabel.set(key, cur);
    }
    opened.replaceChildren(
      ...[...byLabel].map(([label, { line, whole, n }]) => {
        const b = h('span', 'badge', label);
        b.style.background = line.color;
        b.style.color = textOn(line.color);
        if (!whole) {
          b.title = tn(n, '{n} new station', '{n} new stations');
          b.append(h('span', 'tl-plus', `+${n}`));
        }
        return b;
      }),
    );
    const lineCount = uniqueByLabel(net.data.lines.map((l) => l.code)).length;
    const stationCount = new Set(net.data.lines.flatMap((l) => l.stations.map((s) => s.id))).size;
    stats.textContent = [tn(lineCount, '{n} line', '{n} lines'), tn(stationCount, '{n} station', '{n} stations'), t('{n} km of rail', { n: railKm(net) })].join(' · ');
    slider.setAttribute('aria-valuetext', [year.textContent, byLabel.size ? t('Opened: {lines}', { lines: [...byLabel.keys()].join(', ') }) : null, stats.textContent].filter(Boolean).join('. '));
    const shown = index === last ? null : y;
    run.hidden = index === simIndex || !byKeys();
    if (index === simIndex) noteText.textContent = simulated == null ? t('Drag to see how the network grew. Let go to run trains and passengers on that year’s network.') : t('Trains, passengers and the route planner run on the network of {year}; journeys compare with today.', { year: simulated });
    else if (byKeys()) {
      noteText.textContent = `${t('Preview')} ·`;
      run.textContent = shown == null ? t('Back to today (Enter)') : t('Run the network of {year} (Enter)', { year: shown });
    } else noteText.textContent = shown == null ? t('Preview · let go to return to today') : t('Preview · let go to run the network of {year}', { year: shown });
    onPreview(index === simIndex ? null : net);
  }

  function commit() {
    clearTimeout(commitTimer);
    commitTimer = null;
    if (index === simIndex) return;
    onCommit(index === last ? null : years[index]);
  }
  const commitSoon = () => {
    clearTimeout(commitTimer);
    commitTimer = setTimeout(commit, COMMIT_MS);
  };

  function stop() {
    if (!playing) return false;
    clearInterval(playing);
    playing = null;
    setPlayIcon();
    return true;
  }
  function step() {
    if (index >= last) {
      stop();
      commit();
      return;
    }
    index++;
    slider.value = String(index);
    render();
  }

  slider.addEventListener('input', () => {
    stop();
    clearTimeout(commitTimer);
    index = Number(slider.value);
    render();
  });
  slider.addEventListener('change', () => byKeys() || commitSoon());
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === slider) commit();
    else if (e.key === 'Escape' && simulated == null) api.close();
    else return;
    e.preventDefault();
  });
  play.addEventListener('click', () => {
    if (stop()) return byKeys() || commitSoon();
    clearTimeout(commitTimer);
    if (index >= last) {
      index = 0;
      slider.value = '0';
      render();
    }
    playing = setInterval(step, STEP_MS);
    setPlayIcon();
  });
  exit.addEventListener('click', () => onCommit(null));
  close.addEventListener('click', () => api.close());

  let from = null; // what had the focus before it opened
  const api = {
    isOpen: () => !root.hidden,
    open() {
      if (!root.hidden) return;
      from = document.activeElement;
      root.hidden = false;
      onOpen?.(true);
      render();
      if (byKeys()) slider.focus({ preventScroll: true });
    },
    close() {
      if (simulated != null) return; // the card names the year being simulated
      stop();
      clearTimeout(commitTimer);
      index = simIndex;
      slider.value = String(index);
      const had = root.contains(document.activeElement);
      root.hidden = true;
      onPreview(null);
      onOpen?.(false);
      if (had && from?.isConnected) from.focus({ preventScroll: true });
    },
    toggle() {
      if (root.hidden) api.open();
      else api.close();
    },
  };
  return api;
}
