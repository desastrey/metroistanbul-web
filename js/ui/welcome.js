import { STORE_TIPS } from './firstPage.js';
import { announce } from './keyboard.js';
const TIPS = [
{ title: 'The city’s trains, live', text: 'Everything on the map moves by the timetable. Press a station for its next trains, or a train to follow it.' },
{ title: 'Find your way', text: 'Press Route and say where you are going: the steps, the fare, how crowded it is and when to set off.', where: ['#route-toggle', '.phone-bar [data-does="route"]'] },
{ title: 'Make it yours', text: 'Say where home and work are, and star your stations, bus stops and lines: they wait for you in My places.', where: ['.side-panel .tile-home', '.phone-bar [data-does="favorites"]'] },
];
export function createWelcome({ wrap, t, focusMap }) {
let card = null;
let at = 0;
const keep = (x) => {
try {
localStorage.setItem(STORE_TIPS, x);
} catch {
}
};
const ring = () => {
for (const x of document.querySelectorAll('.tip-here')) x.classList.remove('tip-here');
if (!card) return;
const seen = (TIPS[at].where ?? []).map((s) => document.querySelector(s)).find((x) => x && !x.closest('[inert]') && x.getClientRects().length);
seen?.classList.add('tip-here');
};
const button = (cls, text, run) => {
const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: text });
b.addEventListener('click', run);
return b;
};
function draw() {
const { title, text } = TIPS[at];
const [head, body] = card.children;
head.textContent = t(title);
body.textContent = t(text);
const last = at === TIPS.length - 1;
card.querySelector('.tips-count').textContent = `${at + 1} / ${TIPS.length}`;
card.querySelector('.tips-next').textContent = last ? t('Got it') : t('Next');
card.querySelector('.tips-skip').hidden = last;
ring();
announce(`${t(title)}. ${t(text)}`);
}
function close() {
if (!card) return;
const inside = card.contains(document.activeElement);
card.remove();
card = null;
ring();
keep('done');
window.removeEventListener('keydown', onKey, true);
if (inside) focusMap();
}
function onKey(e) {
if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
if (!card.getClientRects().length || (e.target.matches?.('input, textarea, select') && !card.contains(e.target))) return;
e.preventDefault();
close();
}
function show() {
if (card) return;
at = 0;
card = document.createElement('section');
card.className = 'welcome-tips';
card.setAttribute('aria-label', t('Getting started'));
const row = Object.assign(document.createElement('div'), { className: 'tips-row' });
row.append(
Object.assign(document.createElement('span'), { className: 'tips-count' }),
button('btn tips-skip', t('Skip'), close),
button('btn btn-primary tips-next', '', () => {
if (at === TIPS.length - 1) return close();
at += 1;
draw();
}),
);
card.append(document.createElement('h2'), document.createElement('p'), row);
wrap.append(card);
keep('open');
window.addEventListener('keydown', onKey, true);
draw();
}
return { show, close };
}
