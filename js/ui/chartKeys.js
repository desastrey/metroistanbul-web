// Charts with the keyboard or a screen reader. A chart is a picture: it says nothing aloud, and shows
// its numbers only to a pointer. So each has a slider over it, out of sight until it has the focus,
// that goes from place to place (an hour, a moment, a stretch of the line, a trip). What there is at
// the place is what the slider says; the same words stand under the chart meanwhile, and a line on it
// where the place is.
//
// chartKeys(chart) -> the slider. chart: {
//   name: the chart's among those on the page, label: what it shows,
//   count: how many places it has, textAt(i): what there is at one, start: the one it begins at,
//   idAt(i): what tells a place from the others, where they move along while it is read,
//   onRead(i, slider, text): it is at a place (null: left again), onPick(i): Enter pressed there }
// readable(svg, chart) -> the chart with its slider, line and words. chart: also xAt(i), how far
//   across the picture the place is (0 to 1).
//
// The panels draw their charts again as time goes on (dom.js patch): the words at the place stay as
// they were said until the next key.

import { h } from './dom.js';

let reading = null; // the slider with the focus: { name, i, id, value (the slider's own), text }

function placeOf({ name, count, start = 0, idAt }) {
  const within = (i) => Math.max(0, Math.min(count - 1, i));
  if (reading?.name !== name) return within(start);
  if (idAt) for (let i = 0; i < count; i++) if (idAt(i) === reading.id) return i;
  return within(reading.i);
}
const wordsAt = (chart, i) => (reading?.name === chart.name ? reading.text : chart.textAt(i));

export function chartKeys(chart) {
  const { name, label, count, textAt, idAt, onRead, onPick } = chart;
  const read = (slider, i) => {
    reading = { name, i, id: idAt?.(i), value: i, text: textAt(i) };
    if (slider.value !== String(i)) slider.value = String(i);
    slider.setAttribute('aria-valuetext', reading.text);
    onRead?.(i, slider, reading.text);
  };
  const at = placeOf(chart);
  return h('input', {
    type: 'range', className: 'chart-keys', key: name, min: 0, max: count - 1, step: 1, value: at,
    ariaLabel: label, 'aria-valuetext': wordsAt(chart, at),
    onfocus: (e) => read(e.target, placeOf(chart)),
    // (So many places on from the one it is at, which may have moved along since.)
    oninput: (e) => {
      const to = Number(e.target.value);
      const moved = to - Math.min(reading?.value ?? to, count - 1);
      read(e.target, Math.max(0, Math.min(count - 1, placeOf(chart) + moved)));
    },
    onblur: () => {
      reading = null;
      onRead?.(null);
    },
    onkeydown: (e) => {
      const i = placeOf(chart);
      if (reading) e.target.value = String((reading.value = i)); // (where a key moves it from)
      if (e.key !== 'Enter' || !onPick) return;
      e.preventDefault();
      onPick(i);
    },
  });
}

export function readable(svg, chart) {
  if (!chart.count) return svg;
  svg.setAttribute('aria-hidden', 'true');
  const at = placeOf(chart);
  return h('div', { className: 'chart-read', style: { '--x': chart.xAt(at).toFixed(4) } },
    svg,
    chartKeys({
      ...chart,
      onRead: (i, slider, text) => {
        if (i === null) return;
        const box = slider.parentElement;
        box.style.setProperty('--x', chart.xAt(i).toFixed(4));
        box.querySelector('.chart-said').textContent = text;
      },
    }),
    h('i', { className: 'chart-mark', ariaHidden: 'true' }),
    h('p', { className: 'chart-said', ariaHidden: 'true' }, wordsAt(chart, at)));
}
