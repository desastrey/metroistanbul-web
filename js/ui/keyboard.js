const SHORTCUTS_KEY = 'metroistanbul.shortcuts';
let keys = false;
let target = null;
export const byKeys = () => keys;
export const lastTarget = () => target;
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);
const elementOf = (e) => (e.target instanceof Element ? e.target : null);
window.addEventListener('keydown', (e) => {
if (MODIFIERS.has(e.key)) return;
keys = true;
target = elementOf(e);
}, true);
window.addEventListener('pointerdown', (e) => {
keys = false;
target = elementOf(e);
}, true);
window.addEventListener('click', (e) => {
if (!e.isTrusted || e.detail !== 0) return;
keys = true;
target = elementOf(e);
}, true);
let saying = 0;
export function announce(text) {
clearTimeout(saying);
if (!text) return;
const box = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;
let said = box.querySelector(':scope > .said');
const made = !said;
if (made) {
said = Object.assign(document.createElement('div'), { className: 'said sr-only' });
said.setAttribute('role', 'status');
box.append(said);
}
said.textContent = '';
saying = setTimeout(() => (said.textContent = text.replaceAll(' → ', ' – ').replaceAll(' ✓', '')), made ? 400 : 80);
}
const NOT_TYPED = '[type="checkbox"], [type="radio"], [type="range"], [type="button"]';
export const typing = (el) => Boolean(el?.closest?.(`input:not(${NOT_TYPED}), textarea, select, [contenteditable="true"]`));
export const pressable = (el) => Boolean(el?.closest?.('button, summary, select, input, textarea, a[href], [role="button"], [role="slider"]'));
let shortcuts = (() => {
try {
return localStorage.getItem(SHORTCUTS_KEY) !== '0';
} catch {
return true;
}
})();
export const shortcutsOn = () => shortcuts;
export function setShortcuts(on) {
shortcuts = on;
try {
localStorage.setItem(SHORTCUTS_KEY, on ? '1' : '0');
} catch {
}
}
window.addEventListener('keydown', (e) => {
if (e.key.length !== 1 || e.key === ' ' || e.metaKey || e.ctrlKey || e.altKey) return;
if (typing(e.target) || (!shortcuts && !(e.target.id === 'map-keys' && '+=-_0'.includes(e.key)))) e.stopImmediatePropagation();
}, true);
const boxes = [];
window.addEventListener('keydown', (e) => {
if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
const open = boxes.filter((b) => b.isOpen());
const inner = open.find((b) => !open.some((o) => o !== b && b.box.contains(o.box)));
if (!inner || (typing(e.target) && !inner.box.contains(e.target))) return;
e.preventDefault();
const inside = inner.box.contains(document.activeElement);
inner.close();
if (inside) inner.button.focus({ preventScroll: true });
}, true);
export function handBack(box, button) {
if (box.contains(document.activeElement)) button.focus({ preventScroll: true });
}
export function closesByKeys({ box, button, isOpen, close }) {
boxes.push({ box, button, isOpen, close });
box.addEventListener('focusout', (e) => {
const to = e.relatedTarget;
if (to && isOpen() && !box.contains(to) && !button.contains(to)) close();
});
}
