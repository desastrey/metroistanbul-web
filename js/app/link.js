// The shareable link: the address bar holds the view, and links open it.

import { encodeClosures } from '../data/closures.js';
import { encodeDrawn } from '../data/drawn.js';
import { dateOf, hasDates } from '../sim/calendar.js';
import { WEEKDAYS } from '../sim/config.js';
import { busNet } from '../sim/busnet.js';
import { formatPoint, isPoint, parsePoint } from '../sim/points.js';
import { t as tr } from '../ui/i18n.js';
import { pressable } from '../ui/keyboard.js';
import { lineLabel } from '../ui/labels.js';
import { createPalette, PALETTE_KEYS } from '../ui/palette.js';
import { DAY, wrap } from './page.js';

export function createLink(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    shareView, toggleSchematic, writeLink,
  });
  const {
    badgeEl, bounds, clock, closedNowAll, dispatch, drawCtx, drawMode, drawn, drawnRun, dwell, repairs, frameLine, frameRoute, freeMiddle, geometry, linkState,
    makePoint, nearMe, network, openedCodes, openMeet, openRoute, pastYear, prepareSchematic, saved, sea, selectBus, selectLine, selectStation,
    setSchematic, showOverview, showReach, showToast, startDraw, visibleFraction,
  } = hub;

  // ---- Shareable link: #map=zoom/lat/lng&t=HHMM&station=id | &line=code ----
  const hourOf = (at) => `${String(Math.floor(at / 3600)).padStart(2, '0')}${String(Math.floor(at / 60) % 60).padStart(2, '0')}`;
  let urlTimer = null;
  function writeLink() {
    urlTimer = null;
    // The point in the middle of what you see (beside the panel, and through the 3D tilt),
    // so opening the link again shows the same place.
    const v = hub.viewport.getView();
    const box = wrap.getBoundingClientRect();
    const [fx, fy] = visibleFraction();
    const seen = hub.viewport.toWorld(box.left + box.width * fx, box.top + box.height * fy);
    const [lng, lat] = bounds.unproject(seen.x, seen.y);
    const p = new URLSearchParams();
    p.set('map', `${v.zoom.toFixed(2)}/${lat.toFixed(5)}/${lng.toFixed(5)}`);
    const t = Math.floor((((clock.time % 86400) + 86400) % 86400) / 60);
    p.set('t', `${String(Math.floor(t / 60)).padStart(2, '0')}${String(t % 60).padStart(2, '0')}`);
    p.set('day', WEEKDAYS[((Math.floor(clock.time / DAY) % 7) + 7) % 7].toLowerCase());
    p.set('month', String(hub.month));
    if (hasDates()) p.set('date', dateOf(Math.floor(clock.time / DAY)));
    const view = hub.panel.view();
    if (view.kind === 'station') p.set('station', view.station.id);
    else if (view.kind === 'line') p.set('line', view.code);
    else if (view.kind === 'bus') p.set('bus', view.code);
    else if (view.kind === 'stop') p.set('stop', busNet().code[view.stop]); // (İETT's number of it)
    else if (view.kind === 'reach') {
      p.set('reach', view.station.id);
      if (hub.panel.stepFree()) p.set('stepfree', '1');
    }
    else if (view.kind === 'route') {
      const r = hub.panel.route();
      const end = (x) => (isPoint(x) ? formatPoint(x) : x);
      if (r.from) p.set('from', end(r.from));
      if (r.to) p.set('to', end(r.to));
      if (r.vias.length) p.set('via', r.vias.join(','));
      if (r.stepFree) p.set('stepfree', '1');
      if (r.park) p.set('park', '1');
      if (r.when.mode !== 'now' && r.when.at !== null) p.set(r.when.mode, hourOf(r.when.at)); // (leave=0830, arrive=0830)
    } else if (view.kind === 'meet') {
      // (a point as "lat:lng", the commas part the people)
      const ids = hub.panel.meetIds().map((x) => (isPoint(x) ? formatPoint(x).replace(',', ':') : x));
      if (ids.length) p.set('meet', ids.join(','));
      const { place, at } = hub.panel.meetChoice();
      if (place) p.set('place', place);
      if (at !== null) p.set('at', hourOf(at));
      if (hub.panel.stepFree()) p.set('stepfree', '1');
    }
    const inRepair = Object.entries(repairs).map((x) => x.join('-'));
    if (inRepair.length) p.set('repair', inRepair.join(','));
    if (hub.orders.length) p.set('orders', hub.orders.map((o) => [o.code, o.dir, o.day, o.start].join('-')).join(','));
    if (dispatch.size) p.set('dispatch', [...dispatch].join(','));
    if (openedCodes.size) p.set('open', [...openedCodes].join(','));
    if (drawnRun.length) p.set('draw', encodeDrawn(drawn));
    if (closedNowAll.length) p.set('closed', encodeClosures(closedNowAll));
    if (dwell.size) p.set('dwell', [...dwell].join(','));
    if (hub.eventOn) {
      p.set('event', hub.eventOn.event.id);
      if (hub.eventOn.event.percent !== 100) p.set('attendance', hub.eventOn.event.percent);
      if (hub.eventOn.event.stagger) p.set('stagger', '1');
    }
    if (sea.mode !== 'season') p.set('sea', sea.mode);
    if (pastYear) p.set('year', String(pastYear));
    if (hub.schematicOn || hub.schematicWait) p.set('view', 'schematic');
    if (hub.mapStyle !== 'standard') p.set('style', hub.mapStyle);
    history.replaceState(null, '', `#${p.toString().replaceAll('%2F', '/').replaceAll('%2C', ',').replaceAll('%3A', ':').replaceAll('%7E', '~')}`);
  }
  hub.scheduleUrlUpdate = () => {
    if (!urlTimer) urlTimer = setTimeout(writeLink, 400);
  };

  // The phone's own share menu with the view's link (title, text: what it is, in words); where the
  // browser has none, the link is copied.
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.href);
      showToast(tr('Link copied — it opens this view at this time'));
    } catch {
      showToast(tr('Copy the address bar to share this view'));
    }
  }
  async function shareView({ title, text }) {
    writeLink();
    if (!navigator.share) return copyLink();
    try {
      await navigator.share({ title, text, url: location.href });
    } catch (err) {
      if (err?.name !== 'AbortError') await copyLink(); // (closed without sending it: nothing to say)
    }
  }

  // Restore the view from the link (after everything exists).
  if (linkState.stepFree && (linkState.reach || linkState.meet)) hub.panel.setStepFree();
  if (linkState.map) {
    const [x, y] = bounds.project(linkState.map.lng, linkState.map.lat);
    hub.initialView = () => {
      const [fx, fy] = visibleFraction(); // the saved point goes where it was seen
      hub.viewport.flyTo(x, y, linkState.map.zoom, fx, fy, 0);
    };
    hub.initialView();
  }
  if (linkState.station && network.stations.has(linkState.station)) selectStation(network.stations.get(linkState.station), { reveal: !linkState.map });
  else if (linkState.line && network.lines.some((l) => l.code === linkState.line)) {
    selectLine(linkState.line, { frame: false });
    // (A link without a view of its own: the whole line, beside the panel.)
    if (!linkState.map) {
      hub.initialView = () => frameLine(linkState.line, false);
      hub.initialView();
    }
  }
  else if (linkState.bus && !pastYear) selectBus(linkState.bus, null, { frame: !linkState.map }); // (a bus stop: busLine.js loadBusNet)
  else if (linkState.reach && network.stations.has(linkState.reach)) showReach(network.stations.get(linkState.reach));
  else if (linkState.meet?.length) {
    const person = (id) => {
      if (network.stations.has(id)) return id;
      const p = parsePoint(id.replace(':', ','));
      return p ? makePoint(p.lat, p.lng, p.label ?? undefined, { named: Boolean(p.label) }) : null;
    };
    openMeet({ ids: linkState.meet.map(person), place: linkState.place, at: linkState.at });
  }
  else if (linkState.from || linkState.to) {
    // A station, or a point ("lat,lng").
    const ok = (id) => {
      if (!id) return null;
      if (network.stations.has(id)) return id;
      const p = parsePoint(id);
      return p ? makePoint(p.lat, p.lng, p.label ?? undefined, { named: Boolean(p.label) }) : null;
    };
    // (A link with a view of its own keeps it; without one, the whole journey.)
    hub.keepView = Boolean(linkState.map);
    if (!linkState.map) hub.initialView = () => frameRoute(false);
    openRoute({ from: ok(linkState.from), to: ok(linkState.to), vias: (linkState.via ?? []).filter((id) => network.stations.has(id)), stepFree: linkState.stepFree, park: linkState.park, when: linkState.when });
    hub.keepView = false;
  }

  // Schematic map: button, S key, and from the link.
  const schematicButton = document.getElementById('schematic-toggle');
  let schematicToast = 0;
  function toggleSchematic() {
    if (geometry.schematic || hub.schematicOn) {
      setSchematic(!hub.schematicOn);
      return;
    }
    // Not laid out yet: once it is (say so if that takes a moment). Pressed again
    // meanwhile: it stays off.
    hub.schematicWait = !hub.schematicWait;
    clearTimeout(schematicToast);
    if (!hub.schematicWait) return;
    schematicToast = setTimeout(() => showToast(tr('Drawing the schematic map…')), 150);
    prepareSchematic().then(() => {
      clearTimeout(schematicToast);
      if (!hub.schematicWait) return;
      hub.schematicWait = false;
      setSchematic(true);
    });
  }
  schematicButton.addEventListener('click', toggleSchematic);
  if (linkState.schematic) toggleSchematic(); // (once laid out: the map is there meanwhile)

  document.getElementById('route-toggle').addEventListener('click', () => openRoute());
  document.getElementById('meet-toggle').addEventListener('click', () => openMeet({ ids: [null, null] }));
  document.getElementById('draw-toggle').addEventListener('click', () => (drawMode.active() ? showOverview() : startDraw(drawn)));
  window.addEventListener('keydown', (e) => {
    if ((e.key === 'r' || e.key === 'R') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      openRoute();
    }
    if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      openMeet({ ids: [null, null] });
    }
    if ((e.key === 'd' || e.key === 'D') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      if (drawMode.active()) showOverview();
      else startDraw(drawn);
    }
    if (e.key === 'Enter' && drawMode.active() && !pressable(e.target)) drawCtx.run();
    if ((e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      toggleSchematic();
    }
  });

  // ⌘K: the command palette (ui/palette.js). Its commands are the bar's and the map's buttons
  // and keys, the map styles and the clock's; lines, stations and bus lines open their panel.
  {
    const click = (id) => () => document.getElementById(id).click();
    const cmd = (label, run, more = {}) => ({ label: tr(label), run, ...more });
    const palette = createPalette({
      commands: () => [
        cmd('Plan a route', () => openRoute(), { keys: 'R', icon: '#route-toggle', keywords: 'directions yol tarifi' }),
        ...(saved.get('home') ? [cmd('Go home', () => hub.panel.goTo('home'), { icon: '#route-toggle', keywords: 'ev home' })] : []),
        ...(saved.get('work') ? [cmd('Go to work', () => hub.panel.goTo('work'), { icon: '#route-toggle', keywords: 'iş okul work school' })] : []),
        cmd('Find a meeting point', () => openMeet({ ids: [null, null] }), { keys: 'M', icon: '#meet-toggle' }),
        cmd('Draw your own line', () => (drawMode.active() ? showOverview() : startDraw(drawn)), { keys: 'D', icon: '#draw-toggle' }),
        cmd('The network year by year', click('history-toggle'), { keys: 'Y', icon: '#history-toggle' }),
        cmd('Back to the overview', () => showOverview(), { keys: 'Esc' }),
        cmd('Fit the whole network', () => hub.viewport.fit(undefined, { animate: true }), { keys: '0' }),
        cmd('Stations near me', () => nearMe(), { keys: 'L', icon: '#near-me' }),
        cmd('Schematic map / geographic map', () => toggleSchematic(), { keys: 'S', icon: '#schematic-toggle' }),
        cmd('3D view', click('tilt'), { keys: '3', icon: '#tilt' }),
        cmd('Live camera', click('cinema'), { keys: '⇧T', icon: '#cinema' }),
        cmd('Cinematic tour', click('tour'), { keys: 'T', icon: '#tour' }),
        cmd('Record the day as a video', click('record'), { keys: 'V', icon: '#record' }),
        cmd('Take a picture of the map', click('photo'), { icon: '#photo' }),
        ...[...document.querySelectorAll('#view-panel .map-style button')].map((b) => ({
          label: `${tr('Map style')}: ${b.textContent}`,
          run: () => b.click(),
          icon: '#view-toggle',
          keywords: 'harita stili map style',
        })),
        cmd('Play / pause', () => document.querySelector('.sim-play')?.click(), { keys: 'Space' }),
        ...[...document.querySelectorAll('.sim-speeds button')].map((b) => ({ label: tr('Speed {n}×', { n: b.textContent.replace('×', '') }), run: () => b.click(), keywords: 'speed hız' })),
        cmd('Change theme', click('theme-toggle'), { keywords: 'dark light koyu açık tema theme' }),
        { label: document.querySelector('#lang-toggle .label').textContent, run: click('lang-toggle'), icon: '#lang-toggle', keywords: 'language dil' },
        cmd('Copy link', click('share-link'), { icon: '#share-link' }),
        cmd('Keyboard shortcuts', click('help-toggle'), { keys: '?' }),
      ],
      lines: network.lines.map((l) => ({ code: l.code, label: lineLabel(l.code), name: l.name })),
      stations: [...network.stations.values()],
      badge: badgeEl,
      onLine: (code) => selectLine(code),
      onStation: (station) => {
        selectStation(station, { reveal: false });
        hub.viewport.flyTo(station.x, station.y, 8, ...freeMiddle());
      },
      onBus: (code) => selectBus(code),
      onStop: (stop) => hub.selectStop(stop),
      onSearch: (q) => {
        const input = document.getElementById('search');
        input.value = q;
        input.focus();
        input.dispatchEvent(new Event('input'));
      },
    });
    document.getElementById('palette-toggle').addEventListener('click', () => palette.open());
    for (const k of document.querySelectorAll('.palette-kbd')) k.textContent = PALETTE_KEYS;
  }
  // On the bar, on every screen: whatever is on now.
  document.getElementById('share-view').addEventListener('click', () => {
    shareView(hub.panel.shared() ?? { title: 'MetroIstanbul', text: tr('İstanbul’s trains, boats and buses, live on a map') });
  });
  document.getElementById('share-link').addEventListener('click', () => {
    writeLink();
    copyLink();
  });
}
