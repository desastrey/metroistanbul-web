// Simulation controls: day of the week, clock, play/pause, speed buttons, train count,
// and a time slider over the day (drag to jump to any time; behind it, the sky of that month's
// day from night through dawn to day and back, passenger demand over that day and the night
// hours when only Metrobüs runs). On phones only the clock row shows until it is opened.

import { formatClock } from '../sim/clock.js';
import { WEEKDAYS } from '../sim/config.js';
import { monthName, monthShort, t, weekdayName, weekdayShort } from './i18n.js';
import { demandFactor, demandPeak } from '../sim/demand.js';
import { ICONS } from './icons.js';
import { pressable } from './keyboard.js';
import { midMonthDay, sunTimes } from '../sim/sun.js';

const DAY = 86400;
const SVG_NS = 'http://www.w3.org/2000/svg';

// Demand curve of the day starting at dayStart, as an SVG area over 0..1440 (minutes) × 0..20.
// Scaled to the busiest day (a weekday of the busiest month), so quieter weekends and summers look
// quieter. Measured on first use: the curve is replaced by the real one (demand.js useDemandCurve)
// after this module loads.
let demandMax = 0;
function demandArea(dayStart) {
  const pts = [];
  if (!demandMax && !demandPeak()) for (let m = 0; m <= 1440; m += 10) demandMax = Math.max(demandMax, demandFactor(m * 60));
  const max = demandPeak() ?? demandMax;
  for (let m = 0; m <= 1440; m += 10) {
    const v = demandFactor(dayStart + Math.min(m, 1439) * 60);
    pts.push([m, v]);
  }
  const y = (v) => (20 - (v / max) * 17).toFixed(1);
  const top = pts.map(([m, v], i) => `${i ? 'L' : 'M'}${m},${y(v)}`).join(' ');
  return { area: `M0,20 L${top.slice(1)} L1440,20 Z`, line: top };
}

// onJump(t, final): the slider moved to time t (final when released).
// onDay(weekday): another day of the week was picked (0 = Monday).
// closedHours(day): [[fromMin, toMin], ...] when the metro doesn't run that day, shaded on the track.
// holiday(day): the public holiday it is (its name is the select's title then), or null.
export function createControls(root, { clock, speeds, onJump, onDay, onMonth, month = 1, closedHours = () => [], holiday = () => null }) {
  const DAY_LEN = 86400;
  const weekdayNow = () => ((Math.floor(clock.time / DAY_LEN) % 7) + 7) % 7;
  const daySelect = document.createElement('select');
  daySelect.className = 'sim-weekday';
  daySelect.setAttribute('aria-label', t('Day of the week'));
  const DAY_TITLE = t('Day of the week: weekends have their own schedule, and the metro runs all night on Friday and Saturday nights');
  daySelect.title = DAY_TITLE;
  WEEKDAYS.forEach((_, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = weekdayShort(i);
    o.title = o.ariaLabel = weekdayName(i);
    daySelect.append(o);
  });
  daySelect.addEventListener('change', () => onDay?.(Number(daySelect.value)));
  // Month: sets sunrise and sunset (the day and night light), and how many people travel.
  const monthSelect = document.createElement('select');
  monthSelect.className = 'sim-weekday sim-month';
  monthSelect.setAttribute('aria-label', t('Month'));
  monthSelect.title = t('Month: sunrise, sunset and the number of passengers change with the seasons');
  for (let m = 1; m <= 12; m++) {
    const o = document.createElement('option');
    o.value = String(m);
    o.textContent = monthShort(m);
    o.title = o.ariaLabel = monthName(m);
    monthSelect.append(o);
  }
  monthSelect.value = String(month);
  monthSelect.addEventListener('change', () => {
    drawSky(Number(monthSelect.value));
    onMonth?.(Number(monthSelect.value));
  });

  const time = document.createElement('div');
  time.className = 'sim-time';
  time.setAttribute('aria-live', 'off');

  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'sim-play';

  const speedGroup = document.createElement('div');
  speedGroup.className = 'sim-speeds';
  speedGroup.setAttribute('role', 'group');
  speedGroup.setAttribute('aria-label', t('Simulation speed'));
  const speedButtons = speeds.map((s) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `${s}×`;
    b.addEventListener('click', () => {
      lapse = null; // picking a speed ends a time-lapse
      clock.speed = s;
      sync();
    });
    speedGroup.append(b);
    return { s, b };
  });

  // ---- Time-lapse: the next 24 hours in LAPSE_SECONDS, then pause where it started ----
  const LAPSE_SECONDS = 30;
  let lapse = null; // { end, speed: speed to go back to }
  const lapseBtn = document.createElement('button');
  lapseBtn.type = 'button';
  lapseBtn.className = 'sim-lapse';
  lapseBtn.innerHTML = ICONS.lapse;
  lapseBtn.title = t('Time-lapse: the whole day in {n} seconds', { n: LAPSE_SECONDS });
  lapseBtn.setAttribute('aria-label', lapseBtn.title);
  lapseBtn.addEventListener('click', () => {
    if (lapse) {
      clock.speed = lapse.speed;
      lapse = null;
    } else {
      lapse = { end: clock.time + DAY, speed: clock.speed };
      clock.speed = DAY / LAPSE_SECONDS;
      clock.playing = true;
    }
    sync();
  });

  // Sliding highlight behind the active speed.
  const thumb = document.createElement('span');
  thumb.className = 'thumb';
  thumb.setAttribute('aria-hidden', 'true');
  speedGroup.prepend(thumb);

  const count = document.createElement('div');
  count.className = 'sim-count';

  // Blinks while the simulation runs; grey and still when paused.
  const live = document.createElement('span');
  live.className = 'live-dot';
  live.setAttribute('aria-hidden', 'true');
  const clockBox = document.createElement('div');
  clockBox.className = 'sim-clock';
  clockBox.append(daySelect, monthSelect, live, time);

  // ---- Time slider ----
  const day = document.createElement('div');
  day.className = 'sim-day';
  const track = document.createElementNS(SVG_NS, 'svg');
  track.setAttribute('class', 'sim-day-track');
  track.setAttribute('viewBox', '0 0 1440 20');
  track.setAttribute('preserveAspectRatio', 'none');
  track.setAttribute('aria-hidden', 'true');
  // The sky over the day: night, the hour around sunrise and sunset warm, day light (css
  // .sky-*), from sun.js for the month.
  const sky = document.createElementNS(SVG_NS, 'linearGradient');
  sky.id = 'sim-sky';
  const defs = document.createElementNS(SVG_NS, 'defs');
  defs.append(sky);
  const skyRect = document.createElementNS(SVG_NS, 'rect');
  skyRect.setAttribute('class', 'sky');
  skyRect.setAttribute('width', 1440);
  skyRect.setAttribute('height', 20);
  skyRect.setAttribute('fill', 'url(#sim-sky)');
  function drawSky(m) {
    const { sunrise, sunset } = sunTimes(midMonthDay(m));
    const at = (hr) => `${Math.min(100, Math.max(0, (hr / 24) * 100)).toFixed(2)}%`;
    const stops = [
      [0, 'night'],
      [sunrise - 0.9, 'night'],
      [sunrise, 'twilight'],
      [sunrise + 1.4, 'day'],
      [sunset - 1.4, 'day'],
      [sunset, 'twilight'],
      [sunset + 0.9, 'night'],
      [24, 'night'],
    ];
    sky.replaceChildren(
      ...stops.map(([hr, kind]) => {
        const st = document.createElementNS(SVG_NS, 'stop');
        st.setAttribute('offset', at(hr));
        st.setAttribute('class', `sky-${kind}`);
        return st;
      }),
    );
  }
  drawSky(month);
  const closedLayer = document.createElementNS(SVG_NS, 'g');
  const area = document.createElementNS(SVG_NS, 'path');
  area.setAttribute('class', 'demand');
  // The part of the day gone by: the same curve, stronger, cut off at the clock (pastClip's
  // width, in minutes), and its edge drawn as a thin line over the whole day.
  const pastClip = document.createElementNS(SVG_NS, 'clipPath');
  pastClip.id = 'sim-past';
  const pastRect = document.createElementNS(SVG_NS, 'rect');
  pastRect.setAttribute('height', 20);
  pastRect.setAttribute('width', 0);
  pastClip.append(pastRect);
  defs.append(pastClip);
  const areaPast = document.createElementNS(SVG_NS, 'path');
  areaPast.setAttribute('class', 'demand-past');
  areaPast.setAttribute('clip-path', 'url(#sim-past)');
  const curve = document.createElementNS(SVG_NS, 'path');
  curve.setAttribute('class', 'demand-line');
  track.append(defs, skyRect, closedLayer, area, areaPast, curve);
  // Shading and demand curve of the day shown (redrawn when the day changes).
  let drawnDay = null;
  function drawDay() {
    const d = Math.floor(clock.time / DAY_LEN);
    if (d === drawnDay) return;
    drawnDay = d;
    closedLayer.replaceChildren();
    for (const [a, b] of closedHours(d)) {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('class', 'closed');
      r.setAttribute('x', a);
      r.setAttribute('width', b - a);
      r.setAttribute('y', 0);
      r.setAttribute('height', 20);
      closedLayer.append(r);
    }
    const shape = demandArea(d * DAY_LEN);
    area.setAttribute('d', shape.area);
    areaPast.setAttribute('d', shape.area);
    curve.setAttribute('d', shape.line);
    daySelect.value = String(weekdayNow());
    const h = holiday(d);
    daySelect.classList.toggle('is-holiday', Boolean(h && !h.eve));
    daySelect.title = h ? t(h.name) : DAY_TITLE;
  }
  drawDay();
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(DAY - 60);
  slider.step = '60';
  slider.className = 'sim-day-range';
  slider.setAttribute('aria-label', t('Time of day'));
  const ticks = document.createElement('div');
  ticks.className = 'sim-day-ticks';
  ticks.setAttribute('aria-hidden', 'true');
  for (const hr of ['00', '06', '12', '18', '24']) {
    const s = document.createElement('span');
    s.textContent = hr;
    ticks.append(s);
  }
  // Our own thumb: the range input is invisible (keyboard and screen readers only).
  const thumbEl = document.createElement('span');
  thumbEl.className = 'sim-day-thumb';
  thumbEl.setAttribute('aria-hidden', 'true');
  // The time under the pointer, in a small bubble over the bar (hovering with a mouse, and
  // while dragging): with sunrise or sunset when it's near, and the rush hours.
  const hoverEl = document.createElement('span');
  hoverEl.className = 'sim-day-hover';
  hoverEl.setAttribute('aria-hidden', 'true');
  hoverEl.hidden = true;
  day.append(track, slider, thumbEl, ticks, hoverEl);
  const placeDayThumb = () => {
    thumbEl.style.left = `${(Number(slider.value) / (DAY - 60)) * 100}%`;
    pastRect.setAttribute('width', String(Number(slider.value) / 60));
  };
  let hoverText = '';
  function showHover(v) {
    const hr = v / 3600;
    const { sunrise, sunset } = sunTimes(midMonthDay(Number(monthSelect.value)));
    const f = demandFactor(dayStart() + v);
    const note =
      Math.abs(hr - sunrise) <= 0.25 ? t('Sunrise')
      : Math.abs(hr - sunset) <= 0.25 ? t('Sunset')
      : f >= 2 ? t(hr < 13 ? 'Morning peak' : 'Evening peak')
      : '';
    const text = formatClock(v).slice(0, 5) + (note ? ` · ${note}` : '');
    if (text !== hoverText) hoverEl.textContent = hoverText = text;
    hoverEl.style.left = `${(v / (DAY - 60)) * 100}%`;
    hoverEl.hidden = false;
  }
  const hideHover = () => {
    if (!dragging) hoverEl.hidden = true;
  };
  day.addEventListener('pointermove', (e) => {
    if (dragging || e.pointerType === 'mouse') showHover(valueAt(e.clientX));
  });
  day.addEventListener('pointerleave', hideHover);
  day.title = t('Drag to jump to any time of the day. Shaded: night, when only Metrobüs runs (and the night metro on Friday and Saturday nights). Curve: passenger demand that day.');

  // Dragging is handled here on the whole bar (not by the browser's own range
  // control, which behaves differently from browser to browser and has a tiny thumb).
  // The range input stays for keyboard use (arrow keys, Home/End) and screen readers.
  let dragging = false;
  const dayStart = () => Math.floor(clock.time / DAY) * DAY;
  const valueAt = (clientX) => {
    const r = day.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return Math.round((f * (DAY - 60)) / 60) * 60;
  };
  let dragValue = 0; // last value under the pointer while dragging
  function setValue(v, final) {
    if (!final && String(v) === slider.value) return;
    slider.value = String(v);
    placeDayThumb();
    onJump?.(dayStart() + v, final);
  }
  day.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || dragging) return;
    e.preventDefault();
    slider.focus({ preventScroll: true });
    dragging = true;
    try {
      day.setPointerCapture(e.pointerId);
    } catch {
      // Capture is a nicety (keeps the drag when the pointer leaves the bar).
    }
    day.classList.add('dragging');
    dragValue = valueAt(e.clientX);
    setValue(dragValue, false);
    showHover(dragValue);
  });
  day.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dragValue = valueAt(e.clientX);
    setValue(dragValue, false);
  });
  // Settle on the last position seen while dragging: some browsers end a drag with
  // pointercancel / lostpointercapture, whose coordinates can't be trusted.
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    day.classList.remove('dragging');
    if (!day.matches(':hover')) hoverEl.hidden = true;
    setValue(dragValue, true);
  };
  day.addEventListener('pointerup', endDrag);
  day.addEventListener('pointercancel', endDrag);
  day.addEventListener('lostpointercapture', endDrag);
  window.addEventListener('pointerup', endDrag); // in case capture wasn't available
  day.addEventListener('dragstart', (e) => e.preventDefault());
  // Keyboard: arrow keys move a minute, Page Up and Down an hour; the jump settles on "change".
  slider.addEventListener('keydown', (e) => {
    const step = { PageUp: 3600, PageDown: -3600 }[e.key];
    if (!step) return;
    e.preventDefault();
    setValue(Math.min(DAY - 60, Math.max(0, Number(slider.value) + step)), true);
  });
  slider.addEventListener('input', () => {
    placeDayThumb();
    onJump?.(dayStart() + Number(slider.value), false);
  });
  slider.addEventListener('change', () => onJump?.(dayStart() + Number(slider.value), true));

  // Phones: the clock row only, until this opens the rest (css .sim-controls.open).
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'sim-more';
  more.innerHTML = ICONS.chevron;
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-label', t('More time controls'));
  more.title = t('More time controls');
  more.addEventListener('click', () => {
    const open = !root.classList.contains('open');
    root.classList.toggle('open', open);
    more.setAttribute('aria-expanded', String(open));
    placeThumb();
  });

  root.replaceChildren(clockBox, play, more, speedGroup, lapseBtn, count, day);

  function togglePlay() {
    clock.playing = !clock.playing;
    sync();
  }
  play.addEventListener('click', togglePlay);

  // Space toggles play/pause (buttons handle their own Space press).
  window.addEventListener('keydown', (e) => {
    if (e.key !== ' ' || pressable(e.target)) return;
    e.preventDefault();
    togglePlay();
  });

  function sync() {
    play.innerHTML = clock.playing ? ICONS.pause : ICONS.play;
    play.classList.toggle('is-paused', !clock.playing);
    root.classList.toggle('is-paused', !clock.playing);
    play.setAttribute('aria-label', t(clock.playing ? 'Pause' : 'Play'));
    play.title = t(clock.playing ? 'Pause (Space)' : 'Play (Space)');
    for (const { s, b } of speedButtons) b.setAttribute('aria-pressed', String(clock.speed === s));
    lapseBtn.setAttribute('aria-pressed', String(Boolean(lapse)));
    root.classList.toggle('is-lapse', Boolean(lapse));
    placeThumb();
  }
  function placeThumb() {
    const active = speedButtons.find(({ s }) => clock.speed === s)?.b;
    thumb.style.opacity = active ? '' : '0';
    if (!active || !active.offsetWidth) return;
    thumb.style.width = `${active.offsetWidth}px`;
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
  }
  new ResizeObserver(placeThumb).observe(speedGroup);
  sync();

  return {
    // The buttons follow a clock changed elsewhere (a journey played on the map).
    sync,
    // The month follows the date (main.js watchDay); another calendar may shade the day otherwise.
    setMonth(m) {
      monthSelect.value = String(m);
      drawSky(m);
      drawnDay = null;
    },
    redrawDay: () => (drawnDay = null),
    // Real time: speed 1×, playing, no time-lapse ("near me").
    goLive() {
      lapse = null;
      clock.speed = 1;
      clock.playing = true;
      sync();
    },
    lapsing: () => Boolean(lapse),
    stopLapse() {
      if (lapse) lapseBtn.click();
    },
    // Start the day's time-lapse (the video recording runs it).
    startLapse() {
      if (!lapse) lapseBtn.click();
    },
    // Called every frame. Passenger statistics live in the side panel's overview.
    render(trainCount) {
      // The day has gone by: back to the speed from before, paused.
      if (lapse && clock.time >= lapse.end) {
        clock.speed = lapse.speed;
        clock.playing = false;
        lapse = null;
        sync();
      }
      drawDay();
      // (Written only when it changes: a new text node every frame means style and layout
      // work for nothing while paused, or twice in a second at 1×.)
      const clockText = formatClock(clock.time);
      if (time.textContent !== clockText) time.textContent = clockText;
      if (!dragging) {
        const v = String(Math.floor((((clock.time % DAY) + DAY) % DAY) / 60) * 60);
        if (slider.value !== v) {
          slider.value = v;
          placeDayThumb();
        }
      }
      const text = formatClock(clock.time).slice(0, 5);
      if (slider.getAttribute('aria-valuetext') !== text) slider.setAttribute('aria-valuetext', text);
      const countText = t('{n} trains', { n: trainCount });
      if (count.textContent !== countText) count.textContent = countText;
    },
  };
}
