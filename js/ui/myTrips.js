import { keepFocus } from './dom.js';
import { lang, t, tn } from './i18n.js';
const MONTHS_SHOWN = 12;
export function createMyTrips({ h, rowSummary, trips, money, say }) {
let box = null;
const nameOf = (month) => new Date(`${month}-15T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { month: 'long', year: 'numeric' });
function long(seconds) {
const m = Math.round(seconds / 60);
return m < 60 ? t('{n} min', { n: m }) : t('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 });
}
function clear() {
const undo = trips.clear();
say(t('Journeys cleared'), { label: t('Undo'), run: undo });
}
function table(months) {
const row = ({ count, seconds, fare }, name, cls = '') => h('tr', { className: cls },
h('th', { scope: 'row' }, name), h('td', {}, String(count)), h('td', {}, long(seconds)), h('td', {}, money(fare)));
const all = months.reduce((a, m) => ({ count: a.count + m.count, seconds: a.seconds + m.seconds, fare: a.fare + m.fare }), { count: 0, seconds: 0, fare: 0 });
return h('table', { className: 'cx-table trips-table' },
h('thead', {}, h('tr', {}, [t('Month'), t('Journeys'), t('Duration'), t('Fare')].map((x) => h('th', { scope: 'col' }, x)))),
h('tbody', {}, months.slice(0, MONTHS_SHOWN).map((m) => row(m, nameOf(m.month))), months.length > 1 ? row(all, t('Total'), 'cx-total') : null));
}
function fill() {
const months = trips.months();
const open = box.open;
const now = months[0];
keepFocus(box, () => box.replaceChildren(...[
rowSummary('trips', t('My journeys'), h('span', { className: 'cx-sum muted' }, now ? `${nameOf(now.month)}: ${tn(now.count, '{n} journey', '{n} journeys')}` : t('By month'))),
months.length ? table(months) : h('p', { className: 'muted' }, t('Plan a route and press Start the journey: once you are there, the journey is counted here.')),
h('p', { className: 'p-note muted' }, t('Kept in this browser only: the day, the time it took and the fare, not where you went. Journeys followed at the real time to the end are counted.')),
months.length ? h('button', { type: 'button', className: 'link-button', onclick: clear }, t('Clear')) : null,
].filter(Boolean)));
box.open = open;
}
return {
section() {
box = h('details', { className: 'event-day' });
fill();
return box;
},
changed: () => box && fill(),
};
}
