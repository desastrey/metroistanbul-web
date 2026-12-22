// The page with a keyboard or a screen reader: whether it is used that way right now, what is said
// aloud, boxes that a button opens, and the switch that turns the single-key shortcuts off.
//
// Imported before the parts that have shortcuts (js/app/page.js), so that its listener comes first.

const SHORTCUTS_KEY = 'metroistanbul.shortcuts';

// ---- With keys or a pointer ----
// The last thing done: with the keyboard or a screen reader (whose press is a click without a
// pointer: its detail is 0), and on which element.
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

// ---- Said aloud ----
// To a screen reader only, once it has finished what it is saying (index.html .said; in a window's
// own while one is open: nothing outside it is read then). A newer one takes the place of one not
// said yet; nothing (null) does too.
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
  // (Signs are for the eye. After a moment: the same words again are a change too, and a place just
  // made has to be known first.)
  saying = setTimeout(() => (said.textContent = text.replaceAll(' → ', ' – ').replaceAll(' ✓', '')), made ? 400 : 80);
}

// ---- Shortcuts ----
// Someone is typing there, or picking by the first letter.
const NOT_TYPED = '[type="checkbox"], [type="radio"], [type="range"], [type="button"]';
export const typing = (el) => Boolean(el?.closest?.(`input:not(${NOT_TYPED}), textarea, select, [contenteditable="true"]`));
// A control that Space presses.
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
    // Not remembered.
  }
}
// A letter, a digit or a sign goes to the field it is typed in and not to a shortcut too; with the
// shortcuts off to none (someone speaking to the computer, or with an unsteady hand, sets them off
// by accident). The map has its own (js/app/mapKeys.js) while it has the focus.
window.addEventListener('keydown', (e) => {
  if (e.key.length !== 1 || e.key === ' ' || e.metaKey || e.ctrlKey || e.altKey) return;
  if (typing(e.target) || (!shortcuts && !(e.target.id === 'map-keys' && '+=-_0'.includes(e.key)))) e.stopImmediatePropagation();
}, true);

// ---- A box that a button opens ----
// Esc closes it, and only it (of a menu in a menu the inner one), and gives the button the focus
// back; it closes too when the focus goes on past it. box: the element with all of it (the button
// may be in it).
const boxes = [];
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const open = boxes.filter((b) => b.isOpen());
  const inner = open.find((b) => !open.some((o) => o !== b && b.box.contains(o.box)));
  if (!inner || (typing(e.target) && !inner.box.contains(e.target))) return;
  e.preventDefault(); // (the panel's Esc leaves it alone: js/app/points.js)
  const inside = inner.box.contains(document.activeElement);
  inner.close();
  if (inside) inner.button.focus({ preventScroll: true });
}, true);
// (About to close with the focus in it, something having been picked: the button has it again.)
export function handBack(box, button) {
  if (box.contains(document.activeElement)) button.focus({ preventScroll: true });
}
export function closesByKeys({ box, button, isOpen, close }) {
  boxes.push({ box, button, isOpen, close });
  box.addEventListener('focusout', (e) => {
    const to = e.relatedTarget; // (null: a click, or another window)
    if (to && isOpen() && !box.contains(to) && !button.contains(to)) close();
  });
}
