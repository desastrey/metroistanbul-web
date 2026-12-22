// The overview's "My places" (data/saved.js, this browser only): home and work, a journey there in
// one click from where one is, and the favourite stations with their next trains.
//
// createMyPlaces(deps) -> { section() -> the element, live() (its trains again, with the panel's
//   refresh), changed() (something was saved, here or in another tab) }
// deps: { h, ico, rowSummary, patch, badge, stationLink (sidePanel.js), stations, saved, endOf(place)
//   -> a journey's end or null, toSave(end) -> a place, place(found) -> a point, locate() -> a
//   promise of a point or null, go(kind), departures(station) -> elements, commute() -> the card of
//   the way to work or home now, or null, simNote() -> element | null }
// With nothing saved it is one closed row of the overview; with something, a part of its own.

import { keepFocus } from './dom.js';
import { t } from './i18n.js';
import { findLines, findStops } from './busSearch.js';
import { createSearch } from './topbar.js';

const KINDS = ['home', 'work'];

export function createMyPlaces({ h, ico, rowSummary, patch, badge, stationLink, stations, saved, endOf, toSave, place, locate, go, departures, commute, simNote }) {
  let box = null;
  let liveEl = null;
  let wayEl = null; // the way to work or home now
  let setting = null; // 'home' | 'work': its search box is open
  let editing = false;

  const any = () => KINDS.some((k) => saved.get(k)) || saved.stations().length > 0;
  const label = (kind) => (kind === 'home' ? t('Home') : t('Work'));
  const nameOf = (x) => (typeof x === 'string' ? stations.get(x)?.name ?? x : x.label ?? t('Point on the map'));

  function set(kind, end) {
    setting = null;
    saved.set(kind, end && toSave(end)); // (-> changed())
  }
  // Home or work: go there, or say where it is.
  function button(kind) {
    const mine = saved.get(kind);
    if (!mine) {
      return h('button', { type: 'button', className: 'btn btn-icon my-unset', ariaPressed: String(setting === kind), onclick: () => { setting = setting === kind ? null : kind; fill(); } },
        ico(kind), kind === 'home' ? t('Set home') : t('Set work'));
    }
    const here = endOf(mine) !== null;
    return h('button', { type: 'button', className: 'btn btn-primary btn-icon', disabled: !here, title: here ? nameOf(mine) : t('{name} isn’t on this network', { name: nameOf(mine) }), onclick: () => go(kind) },
      ico(kind), kind === 'home' ? t('Go home') : t('Go to work'));
  }
  // Where home or work is: a station or a place by its name, or here.
  function settingBox() {
    if (!setting) return null;
    const kind = setting;
    const text = kind === 'home' ? t('Where is your home?') : t('Where is your work?');
    const input = h('input', { type: 'search', className: 'route-input', placeholder: t('A station or a place'), autocomplete: 'off', spellcheck: false, ariaLabel: text });
    const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
    createSearch({ input, results }, [...stations.values()], badge, (st) => set(kind, st.id), { keepValue: true, shortcut: false, buses: { findLines, findStops }, onPlace: (p) => set(kind, place(p)) });
    setTimeout(() => input.isConnected && input.focus({ preventScroll: true }), 50);
    return h('div', { className: 'my-setting' },
      h('label', { className: 'route-field' }, h('span', { className: 'route-label' }, label(kind)), h('div', { className: 'search' }, input, results)),
      h('div', { className: 'my-links' },
        h('button', { type: 'button', className: 'link-button', onclick: async () => { const p = await locate(); if (p) set(kind, p); } }, t('It’s where I am now')),
        h('button', { type: 'button', className: 'link-button', onclick: () => { setting = null; fill(); } }, t('Cancel'))),
      h('p', { className: 'p-note muted' }, t('Or right-click the map (press and hold on a phone) and pick “My home is here”.')));
  }
  // Change or take off what is saved.
  function editList() {
    const row = (name, what, change, remove) =>
      h('li', {}, h('span', { className: 'my-name' }, what ? h('strong', {}, what) : null, what ? ' ' : null, name),
        change ? h('button', { type: 'button', className: 'link-button', onclick: change }, t('Change')) : null,
        h('button', { type: 'button', className: 'meet-remove', title: t('Remove'), ariaLabel: t('Remove {name}', { name }), onclick: remove }, '×'));
    return h('ul', { className: 'my-list' },
      KINDS.filter((k) => saved.get(k)).map((k) => row(nameOf(saved.get(k)), label(k), () => { setting = k; fill(); }, () => set(k, null))),
      saved.stations().map((id) => row(nameOf(id), null, null, () => saved.toggle(id))),
      saved.recent().length ? h('li', {}, h('button', { type: 'button', className: 'link-button', onclick: () => saved.forget() }, t('Clear recent searches'))) : null);
  }

  const fill = () => (box ? keepFocus(box, build) : null);
  function build() {
    if (!any()) editing = false;
    const actions = h('div', { className: 'p-routes' }, KINDS.map(button));
    const note = h('p', { className: 'p-note muted' }, t('Kept in this browser only. Tap the star in a station’s panel and its next trains are here when the app opens.'));
    liveEl = h('div', { className: 'my-live' });
    wayEl = h('div', { className: 'my-way' });
    if (!any()) {
      box.className = 'my-places';
      const row = h('details', { className: 'event-day', open: setting !== null || box.querySelector('details')?.open === true },
        rowSummary('home', t('My places'), h('span', { className: 'cx-sum muted' }, t('Home, work and your stations'))), actions, settingBox(), note);
      box.replaceChildren(row);
      return;
    }
    box.className = 'my-places on';
    box.replaceChildren(...[
      h('div', { className: 'my-head' }, h('h3', {}, t('My places')),
        h('button', { type: 'button', className: 'link-button', ariaPressed: String(editing), onclick: () => { editing = !editing; fill(); } }, editing ? t('Done') : t('Edit'))),
      wayEl, actions, settingBox(), editing ? editList() : null, liveEl,
      saved.stations().length ? null : note,
    ].filter(Boolean));
    live();
  }

  // The next trains from the favourite stations, by the simulation's clock.
  function live() {
    if (!liveEl) return;
    if (KINDS.every((k) => saved.get(k))) patch(wayEl, [commute()]);
    const list = saved.stations().map((id) => stations.get(id)).filter(Boolean);
    patch(liveEl, list.length
      ? [h('ul', { className: 'near-list' }, list.map((st) => h('li', {}, h('span', { className: 'my-station' }, stationLink(st)), departures(st)))), simNote()]
      : []);
  }

  return {
    section() {
      box = h('section', { className: 'my-places' });
      setting = null;
      editing = false;
      fill();
      return box;
    },
    live: () => box && live(),
    changed: () => box && fill(),
  };
}
