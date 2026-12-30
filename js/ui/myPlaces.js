import { keepFocus } from './dom.js';
import { t, tn } from './i18n.js';
import { findLines, findStops } from './busSearch.js';
import { createSearch } from './topbar.js';
const KINDS = ['home', 'work'];
export function createMyPlaces({ h, ico, rowSummary, patch, badge, stationLink, stations, saved, endOf, toSave, place, locate, go, goNamed, departures, nextOfStar, starName, commute, lastWays, say, simNote }) {
let box = null;
let liveEl = null;
let wayEl = null;
let lastEl = null;
let setting = null;
let editing = false;
const stars = () => saved.stations().length + saved.stops().length + saved.buses().length > 0;
const any = () => KINDS.some((k) => saved.get(k)) || stars() || saved.named().length > 0;
const label = (kind) => (kind === 'home' ? t('Home') : t('Work'));
const nameOf = (x) => (typeof x === 'string' ? stations.get(x)?.name ?? x : x.label ?? t('Point on the map'));
function set(kind, end) {
setting = null;
saved.set(kind, end && toSave(end));
}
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
function toFile() {
const a = h('a', { href: URL.createObjectURL(new Blob([saved.toFile()], { type: 'application/json' })), download: 'metroistanbul-places.json' });
a.click();
setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function fromFile(file) {
const got = file.size < 100000 ? saved.fromFile(await file.text().catch(() => '')) : null;
const what = got && [got.home && t('Home'), got.work && t('Work'), got.stations && tn(got.stations, '{n} station', '{n} stations'), got.stops && tn(got.stops, '{n} bus stop', '{n} bus stops'), got.buses && tn(got.buses, '{n} bus line', '{n} bus lines'), got.named && tn(got.named, '{n} named journey', '{n} named journeys')].filter(Boolean);
say(!got ? t('That isn’t a file of My places') : what.length ? t('Read from the file: {what}', { what: what.join(', ') }) : t('There are no places in that file'));
}
function fileLinks() {
const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true, ariaLabel: t('Read from a file'), onchange: () => input.files[0] && fromFile(input.files[0]) });
return h('div', { className: 'my-links' },
any() ? h('button', { type: 'button', className: 'link-button', onclick: toFile }, t('Save to a file')) : null,
h('button', { type: 'button', className: 'link-button', onclick: () => input.click() }, t('Read from a file')), input);
}
function editList() {
const row = (name, what, change, remove) =>
h('li', {}, h('span', { className: 'my-name' }, what ? h('strong', {}, what) : null, what ? ' ' : null, name),
change ? h('button', { type: 'button', className: 'link-button', onclick: change }, t('Change')) : null,
h('button', { type: 'button', className: 'meet-remove', title: t('Remove'), ariaLabel: t('Remove {name}', { name }), onclick: remove }, '×'));
return h('ul', { className: 'my-list' },
KINDS.filter((k) => saved.get(k)).map((k) => row(nameOf(saved.get(k)), label(k), () => { setting = k; fill(); }, () => set(k, null))),
saved.named().map((x) => row(x.name, null, null, () => saved.unnameRoute(x.name))),
saved.stations().map((id) => row(nameOf(id), null, null, () => saved.toggle(id))),
saved.stops().map((id) => row(starName('stop', id), t('Bus stop'), null, () => saved.toggle(id, 'stop'))),
saved.buses().map((id) => row(id, t('Bus'), null, () => saved.toggle(id, 'bus'))),
saved.recent().length ? h('li', {}, h('button', { type: 'button', className: 'link-button', onclick: () => saved.forget() }, t('Clear recent searches'))) : null);
}
const fill = () => (box ? keepFocus(box, build) : null);
function build() {
if (!any()) editing = false;
const actions = h('div', { className: 'p-routes' }, KINDS.map(button));
const named = saved.named().length ? h('div', { className: 'my-named', role: 'group', ariaLabel: t('Named journeys') }, saved.named().map((x) =>
h('button', { type: 'button', className: 'btn btn-icon', title: `${x.from === null ? t('My location') : nameOf(x.from)} → ${nameOf(x.to)}`, onclick: () => goNamed(x) }, ico('from'), h('span', {}, x.name)))) : null;
const note = h('p', { className: 'p-note muted' }, t('Kept in this browser only. Tap the star in the panel of a station, a bus stop or a bus line and its next trains or buses are here when the app opens.'));
liveEl = h('div', { className: 'my-live' });
wayEl = h('div', { className: 'my-way' });
lastEl = h('div');
if (!any()) {
box.className = 'my-places';
const row = h('details', { className: 'event-day', open: setting !== null || box.querySelector('details')?.open === true },
rowSummary('home', t('My places'), h('span', { className: 'cx-sum muted' }, t('Home, work and your stations'))), actions, settingBox(), note, fileLinks());
box.replaceChildren(row);
return;
}
box.className = 'my-places on';
box.replaceChildren(...[
h('div', { className: 'my-head' }, h('h3', {}, t('My places')),
h('button', { type: 'button', className: 'link-button', ariaPressed: String(editing), onclick: () => { editing = !editing; fill(); } }, editing ? t('Done') : t('Edit'))),
wayEl, actions, named, settingBox(), editing ? editList() : null, editing ? fileLinks() : null,
editing ? h('p', { className: 'p-note muted' }, t('The file says where you live and work: keep it to yourself.')) : null, lastEl, liveEl,
stars() ? null : note,
].filter(Boolean));
live();
}
function live() {
if (!liveEl) return;
if (KINDS.every((k) => saved.get(k))) patch(wayEl, [commute()]);
patch(lastEl, [lastWays()]);
const list = saved.stations().map((id) => stations.get(id)).filter(Boolean);
const bus = (kind, ids) => ids.map((id) => {
const [name, next] = nextOfStar(kind, id);
return h('li', { key: `${kind} ${id}` }, h('span', { className: 'my-station' }, name, h('span', { className: 'muted' }, ` · ${kind === 'stop' ? t('Bus stop') : t('from its first stops')}`)), next);
});
patch(liveEl, stars()
? [h('ul', { className: 'near-list' }, list.map((st) => h('li', { key: `station ${st.id}` }, h('span', { className: 'my-station' }, stationLink(st)), departures(st))), bus('stop', saved.stops()), bus('bus', saved.buses())), simNote()]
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
ask(kind) {
if (!box) return;
setting = kind;
fill();
box.querySelector('.my-setting').scrollIntoView({ block: 'center' });
},
};
}
