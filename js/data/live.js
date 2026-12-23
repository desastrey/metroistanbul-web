const API = 'https://api.ibb.gov.tr/MetroIstanbul/api/MetroMobile/V2/';
const REFRESH = 5 * 60 * 1000;
const EQUIPMENT_REFRESH = 15 * 60 * 1000;
const KEEP = 30 * 60 * 1000;
const TIMEOUT = 15 * 1000;
const STORE = 'metroistanbul.live';
const STORE_EQUIPMENT = 'metroistanbul.equipment';
const MAX_NEWS = 12;
async function get(path, body = null) {
const stop = new AbortController();
const timer = setTimeout(() => stop.abort(), TIMEOUT);
try {
const asked = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
const res = await fetch(API + path, { ...asked, signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const answer = await res.json();
if (!answer?.Success || !Array.isArray(answer.Data)) throw new Error('not the answer expected');
return answer.Data;
} finally {
clearTimeout(timer);
}
}
const timeOf = (s) => {
const ms = Date.parse(`${String(s ?? '').slice(0, 19)}+03:00`);
return Number.isNaN(ms) ? null : ms;
};
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export function paragraphs(html) {
const { body } = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
for (const el of body.querySelectorAll('script, style')) el.remove();
const texts = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
while (texts.nextNode()) texts.currentNode.data = texts.currentNode.data.replace(/\s+/g, ' ');
for (const el of body.querySelectorAll('br')) el.replaceWith('\n');
for (const el of body.querySelectorAll('li')) el.prepend('• ');
for (const el of body.querySelectorAll('p, li, div, tr, h1, h2, h3, h4, h5')) el.append('\n');
return body.textContent.split('\n').map(tidy).filter((s) => /[\p{L}\p{N}]/u.test(s));
}
const CODE = /(?<![\p{L}\p{N}])(M1A|M1B|M\d{1,2}|TF\d|T\d|F\d)(?![\p{L}\p{N}])/gu;
const linesIn = (s) => [...new Set([...s.matchAll(CODE)].map((m) => m[1]))];
export function readStatuses(data) {
return data
.filter((x) => x?.IsActive !== false && tidy(x?.LineName) && tidy(x?.Description))
.map((x) => ({ line: tidy(x.LineName).toUpperCase(), text: paragraphs(x.Description).join(' '), since: timeOf(x.UpdateDate) }))
.sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
}
export function readNews(data) {
return data
.filter((x) => tidy(x?.Title))
.map((x) => {
const title = tidy(x.Title);
const text = paragraphs(x.Content);
const named = linesIn(title);
return { id: x.Id, title, text, date: timeOf(x.StartDate), lines: named.length ? named : linesIn(text.join(' ')) };
})
.sort((a, b) => (b.date ?? 0) - (a.date ?? 0))
.slice(0, MAX_NEWS);
}
const EQUIPMENT = { lift: 'Asansör', escalator: 'Yürüyen Merdiven', walkway: 'Yürüyen Bant' };
const STATES = { Revizyon: 'works', Çalıştırılmıyor: 'off' };
const LONG_AGO = Date.parse('2015-01-01');
export function readEquipment(kind, data) {
return data
.flatMap((x) => x?.Equipments ?? [])
.filter((x) => Number.isFinite(x?.StationId) && tidy(x?.LineName))
.map((x) => {
const since = timeOf(x.Date);
return { station: x.StationId, line: tidy(x.LineName).toUpperCase(), kind, state: STATES[tidy(x.Type)] ?? 'fault', since: since > LONG_AGO ? since : null };
});
}
export function createLive(onChange = () => {}) {
let last = null;
let asked = -Infinity;
let asking = false;
let shown = '';
let equipped = null;
let equipmentAsked = -Infinity;
let equipmentAsking = false;
try {
equipped = JSON.parse(sessionStorage.getItem(STORE_EQUIPMENT));
if (equipped) equipmentAsked = equipped.at;
} catch {
}
try {
last = JSON.parse(sessionStorage.getItem(STORE));
if (last) asked = last.at;
} catch {
}
const now = () => (last && Date.now() - last.at < KEEP ? last : null);
const equipment = () => (equipped && Date.now() - equipped.at < KEEP ? equipped : null);
const state = () => (now() ? 'ok' : asked === -Infinity || asking ? 'asking' : 'none');
const changed = () => {
const is = state() + JSON.stringify(now()) + JSON.stringify(equipment());
if (is === shown) return;
shown = is;
onChange();
};
async function ask() {
if (asking || document.hidden || Date.now() - asked < REFRESH) return changed();
asking = true;
asked = Date.now();
try {
const [statuses, news] = await Promise.all([get('GetServiceStatuses'), get('GetAnnouncements/tr').catch(() => null)]);
last = { at: Date.now(), lines: readStatuses(statuses), news: news ? readNews(news) : (last?.news ?? []) };
try {
sessionStorage.setItem(STORE, JSON.stringify(last));
} catch {
}
} catch (err) {
console.info('Metro İstanbul’s live line status is not available:', err.message);
}
asking = false;
changed();
}
async function askEquipment() {
if (equipmentAsking || document.hidden || Date.now() - equipmentAsked < EQUIPMENT_REFRESH) return changed();
equipmentAsking = true;
equipmentAsked = Date.now();
try {
const lists = await Promise.all(Object.entries(EQUIPMENT).map(async ([kind, name]) => readEquipment(kind, await get('GetFaultyEquipmentDetails', { EquipmentGroupName: name }))));
equipped = { at: Date.now(), list: lists.flat() };
try {
sessionStorage.setItem(STORE_EQUIPMENT, JSON.stringify(equipped));
} catch {
}
} catch (err) {
console.info('Metro İstanbul’s lifts out of order are not available:', err.message);
}
equipmentAsking = false;
changed();
}
const askAll = () => {
ask();
askEquipment();
};
setInterval(askAll, 60 * 1000);
document.addEventListener('visibilitychange', askAll);
window.addEventListener('online', () => {
if (!now()) asked = 0;
if (!equipment()) equipmentAsked = 0;
askAll();
});
askAll();
return { now, state, equipment };
}
