// Drawing a line: its stops, name, cost and riders, and the lines suggested.

import { t } from '../i18n.js';
import { formatCount, uniqueByLabel } from '../labels.js';
import { h, money, patch, signed } from './parts.js';

export function createDrawView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    showDraw, updateDraw,
  });
  const {
    badge, ctx, handlers, header, setRoot, stat, stations,
  } = hub;

  // ---------------- Draw a line ----------------

  function showDraw() {
    const el = (hub.liveEl = h('div', { className: 'p-live', onpointerdown: () => {
      drawPressed = true;
      const up = () => setTimeout(() => {
        drawPressed = false;
        if (hub.liveEl === el) updateDraw();
      });
      for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, up, { once: true });
    } }));
    drawPressed = false;
    setRoot(header({ title: t('Draw your own line'), sub: t('Click on the map to add stations'), back: true }), hub.liveEl);
    patch(hub.liveEl, renderDrawLive());
  }

  // (Not while a name is being typed, or a button pressed: that would take it away.)
  let drawPressed = false;
  function updateDraw() {
    if (drawPressed) return;
    if (document.activeElement instanceof HTMLInputElement && hub.liveEl.contains(document.activeElement)) return;
    patch(hub.liveEl, renderDrawLive());
  }

  // A name to type, of a line or a new stop: without one it has the name shown faint.
  const nameBox = (name, usual, label, set) => h('input', {
    type: 'text', className: 'draw-input', defaultValue: name ?? '', placeholder: usual, ariaLabel: label, title: label, maxLength: 40, spellcheck: false, autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onblur: (e) => { if (e.target.value.trim() !== (name ?? '')) set(e.target.value); },
  });

  function renderDrawLive() {
    const d = ctx.draw;
    const { lines: drawnLines, cur } = d.mode.state();
    const { kind, name, stops } = drawnLines[cur];
    const st = d.mode.stats();
    const names = d.names(drawnLines)[cur];
    const ready = drawnLines.filter((l) => l.stops.length > 1).length;
    // The lines drawn, when there are several: which one the clicks go to.
    const tabs = drawnLines.length > 1 || stops.length > 1
      ? h('div', { className: 'draw-lines', role: 'group', ariaLabel: t('Lines drawn') },
          drawnLines.map((l, n) => h('button', { type: 'button', className: `draw-tab${n === cur ? ' on' : ''}`, ariaPressed: String(n === cur), style: { '--line': d.colors[n] }, onclick: () => d.mode.select(n) }, l.name ?? d.lineName(n))),
          drawnLines.length < d.max && stops.length > 1 ? h('button', { type: 'button', className: 'draw-tab draw-add', onclick: () => d.mode.addLine() }, signed(t('+ Another line'))) : null)
      : null;
    const kindBtn = (k, label) => h('button', { type: 'button', className: `seg-btn${kind === k ? ' on' : ''}`, ariaPressed: String(kind === k), onclick: () => d.mode.setKind(k) }, label);
    return [
      tabs,
      h('div', { className: 'draw-title', style: { color: d.colors[cur] } }, nameBox(name, d.lineName(cur), t('Name of the line'), d.mode.renameLine)),
      h('div', { className: 'seg', role: 'group', ariaLabel: t('Type of line') }, kindBtn('metro', t('Metro')), kindBtn('tram', t('Tram'))),
      stops.length
        ? h(
            'div',
            { className: 'stats-grid' },
            stat(t('Length'), t('{n} km', { n: st.km.toLocaleString(undefined, { maximumFractionDigits: 1 }) })),
            stat(t('End to end'), st.stops > 1 ? t('~{n} min', { n: Math.max(1, Math.round(st.minutes)) }) : '–'),
            stat(t('Stations'), st.newStops ? t('{n} ({m} new)', { n: st.stops, m: st.newStops }) : String(st.stops)),
            stat(t('Transfers'), String(st.transfers)),
            stat(t('Rough cost'), st.stops > 1 ? money(d.cost(kind, st.km)) : '–'),
          )
        : h('p', { className: 'p-note muted' }, t('Click on the map where the stations should be, in order. Clicking a station in service makes it a transfer. Click the last station again (or press ⌫) to take it away.')),
      stops.length > 1 ? h('p', { className: 'p-note muted' }, t('Drag a station to move it; click the track between two to put one in there. Type a new station’s name below.')) : null,
      stops.length
        ? h(
            'ol',
            { className: 'draw-stops', style: { color: d.colors[cur] } },
            stops.map((s, i) =>
              h(
                'li',
                {},
                s.id ? h('span', { className: 'draw-name' }, s.name, ' ', uniqueByLabel(stations.get(s.id)?.lines ?? []).map(badge)) : nameBox(s.name, names[i], t('Name of the station'), (v) => d.mode.rename(i, v)),
                h('button', { type: 'button', className: 'draw-remove', title: t('Remove'), ariaLabel: t('Remove {name}', { name: s.name ?? names[i] }), onclick: () => d.mode.remove(i) }, '×'),
              ),
            ),
          )
        : null,
      h(
        'div',
        { className: 'p-actions' },
        h('button', { type: 'button', className: 'btn btn-primary', disabled: !ready, onclick: () => d.run() }, ready > 1 ? t('Run the {n} lines', { n: ready }) : t('Run the line')),
        h('button', { type: 'button', className: 'btn', disabled: !d.mode.canUndo(), onclick: () => d.mode.undo() }, t('Undo')),
        stops.length > 1 ? h('button', { type: 'button', className: 'btn', title: t('The next stations go on from the first one'), onclick: () => d.mode.reverse() }, t('Go on from the other end')) : null,
        h('button', { type: 'button', className: 'btn', disabled: !stops.length, onclick: () => d.mode.clear() }, t('Clear')),
        drawnLines.length > 1 ? h('button', { type: 'button', className: 'btn', onclick: () => d.mode.removeLine(cur) }, t('Remove this line')) : null,
        h('button', { type: 'button', className: 'btn', onclick: () => handlers.onOverview?.() }, t('Cancel')),
      ),
      h('p', { className: 'p-note muted' }, t('Running it rebuilds the network with your line: trains, passengers and the route planner use it, and its panel estimates how many people would ride it and how much time they save.')),
      suggestSection(d),
    ];
  }

  // Suggested lines (sim/suggest.js): worked out on request, then run or drawn to edit.
  function suggestSection(d) {
    const sg = d.suggest;
    if (!sg) return null;
    const state = sg.state();
    const round = (n) => (n >= 10000 ? Math.round(n / 1000) * 1000 : n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);
    let body;
    if (state.status === 'running') body = h('p', { className: 'muted' }, t('Trying lines… {p}%', { p: Math.round(state.progress * 100) }));
    else if (state.status === 'done' && !state.list.length) body = h('p', { className: 'muted' }, t('No line found that would save much time.'));
    else if (state.status === 'done')
      body = h(
        'ol',
        { className: 'suggestions' },
        state.list.map((x, i) =>
          h(
            'li',
            {},
            h('div', { className: 'sg-head' }, h('strong', {}, `${x.from} – ${x.to}`)),
            h('div', { className: 'muted' }, t(x.newStops ? '{km} km · {n} new stations · ~{h} hours saved a day · {c}' : '{km} km · ~{h} hours saved a day · {c}', { km: x.km.toLocaleString(undefined, { maximumFractionDigits: 1 }), n: x.newStops, h: formatCount(round(x.savedHours)), c: money(d.cost('metro', x.km)) })),
            h('div', { className: 'sg-actions' },
              h('button', { type: 'button', className: 'btn btn-small btn-primary', onclick: () => sg.run(i) }, t('Run it')),
              h('button', { type: 'button', className: 'btn btn-small', onclick: () => sg.edit(i) }, t('Draw it to edit')),
            ),
          ),
        ),
      );
    else body = h('button', { type: 'button', className: 'btn', onclick: () => sg.start() }, t('Suggest a line'));
    return h(
      'section',
      {},
      h('h3', {}, t('Need an idea?')),
      body,
      h('p', { className: 'p-note muted' }, t('Tries metro lines between busy stations that the network joins only the long way round, and keeps those that would save the most time on the simulation’s trips (new stations’ own passengers not counted yet). Running one gives the full estimate.')),
    );
  }
}
