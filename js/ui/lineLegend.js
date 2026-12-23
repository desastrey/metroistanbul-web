import { t } from './i18n.js';
import { byKeys } from './keyboard.js';
const STORE_OPEN = 'metroistanbul.legendOpen';
const KINDS = [
['metro', 'Metro'],
['marmaray', 'Marmaray'],
['bus', 'Metrobüs'],
['tram', 'Tram'],
['funicular', 'Funicular'],
['cablecar', 'Cable car'],
['ferry', 'Ferry'],
];
const FOLD_FROM = 14;
export function createLineLegend(el, lines, { badge, onSelect, onHover }) {
let open = false;
try {
open = localStorage.getItem(STORE_OPEN) === '1';
} catch {
}
const toggle = document.createElement('button');
toggle.type = 'button';
toggle.className = 'line-legend-toggle';
const box = document.createElement('div');
box.className = 'line-legend-box';
box.id = 'line-legend-box';
toggle.setAttribute('aria-controls', box.id);
const label = document.createElement('span');
const strip = document.createElement('span');
strip.className = 'strip';
strip.setAttribute('aria-hidden', 'true');
for (const [type] of KINDS) {
const first = lines.find((l) => l.type === type);
if (!first) continue;
const dot = document.createElement('i');
dot.style.background = first.color;
strip.append(dot);
}
toggle.append(label, strip);
const badges = new Map();
for (const [type, name] of KINDS) {
const of = lines.filter((l) => l.type === type);
if (!of.length) continue;
const row = document.createElement('div');
row.className = 'line-legend-row';
const head = document.createElement('span');
head.className = 'line-legend-kind';
head.textContent = t(name);
const list = document.createElement('span');
list.className = 'line-legend-badges';
const labels = new Set();
for (const l of of) {
const b = badge(l.code);
if (labels.has(b.textContent)) continue;
labels.add(b.textContent);
b.classList.add('line-legend-badge');
b.setAttribute('role', 'button');
b.tabIndex = 0;
b.title = l.name ?? l.code;
b.ariaLabel = `${b.textContent}: ${b.title}`;
b.addEventListener('click', () => onSelect(l.code));
b.addEventListener('keydown', (e) => {
if (e.key === 'Enter' || e.key === ' ') {
e.preventDefault();
onSelect(l.code);
}
});
b.addEventListener('pointerenter', () => onHover?.(l.code));
b.addEventListener('pointerleave', () => onHover?.(null));
b.addEventListener('focus', () => byKeys() && onHover?.(l.code));
b.addEventListener('blur', () => byKeys() && onHover?.(null));
badges.set(l.code, b);
list.append(b, ' ');
}
if (labels.size > FOLD_FROM) {
const more = document.createElement('details');
more.className = 'line-legend-more';
const sum = document.createElement('summary');
sum.textContent = `${t(name)} · ${labels.size}`;
more.append(sum, list);
row.append(more);
} else row.append(head, list);
box.append(row);
}
el.append(toggle, box);
function show() {
box.hidden = !open;
toggle.setAttribute('aria-expanded', String(open));
label.textContent = t('Lines');
el.classList.toggle('open', open);
}
function setOpen(next, remember = true) {
open = next;
show();
if (remember) try {
localStorage.setItem(STORE_OPEN, open ? '1' : '0');
} catch {
}
}
toggle.addEventListener('click', () => setOpen(!open));
el.addEventListener('keydown', (e) => {
if (e.key !== 'Escape' || !open) return;
e.preventDefault();
const button = toggle.getClientRects().length ? toggle : document.querySelector('.phone-bar [data-does="lines"]');
setOpen(false);
button?.focus({ preventScroll: true });
});
show();
return {
isOpen: () => open,
setOpen,
setHidden(hidden) {
for (const [code, b] of badges) b.classList.toggle('off', hidden.has(code));
},
};
}
