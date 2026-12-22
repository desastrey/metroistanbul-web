// Elements, and a newer render of some of them put over what is on the page.
//
// h(tag, props, ...children) -> an element. props: `on…` its event handlers, `style` and `dataset`
//   objects, `key` its name among its siblings (for patch), names with a hyphen attributes, the
//   rest properties.
// patch(el, nodes): el's children become those of the newer render, changing only what differs. The
//   panels are drawn again a few times a second: a control that has the focus, or a text a screen
//   reader is on, has to stay the same element, and go with its row when rows change places.
//   (So a handler in such a render looks at its event, not at an element made beside it.)
// patchHtml(el, html): the same, from a string.
// keepFocus(el, build): build() puts wholly new content in el; the control in it that had the focus
//   gives it to the one like it.
// signed(text): the text with the sign it begins with (→, ▶, 🧭 …) for the eye only: a screen reader
//   would say its name.

const handlers = new WeakMap(); // an element of h() -> { event type: handler }
const keys = new WeakMap(); // … -> its key

// One listener for all: an element that stays takes over the newer one's handlers.
function dispatch(e) {
  handlers.get(e.currentTarget)?.[e.type]?.call(e.currentTarget, e);
}
function listen(node, type, fn) {
  const own = handlers.get(node) ?? {};
  handlers.set(node, own);
  own[type] = fn;
  node.addEventListener(type, dispatch); // (added once, however often this is called)
}

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === 'style') for (const [name, value] of Object.entries(v)) name.startsWith('--') ? node.style.setProperty(name, value) : (node.style[name] = value);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'key') keys.set(node, String(v));
    else if (k.startsWith('on')) listen(node, k.slice(2), v);
    else if (k.includes('-')) node.setAttribute(k, v);
    else node[k] = v;
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export function signed(text) {
  const [, sign, rest] = /^([→←↑↓↻▶✈♿⚠★+🧭🔔]\uFE0F?\s)(.+)$/su.exec(text) ?? [];
  return sign ? h('span', {}, h('span', { ariaHidden: 'true' }, sign), rest) : text;
}

// ---- A newer render over the one on the page ----

export function patch(el, nodes) {
  const had = el.contains(document.activeElement) && document.activeElement !== el ? document.activeElement : null;
  const around = had ? controlsOf(el) : null;
  arrange(el, nodes.flat().filter(Boolean).map((n) => (n instanceof Node ? n : document.createTextNode(n))));
  if (had && document.activeElement !== had) refocus(el, had, around);
}

// The same, from a string of HTML.
export function patchHtml(el, html) {
  const box = document.createElement('template');
  box.innerHTML = html;
  patch(el, [...box.content.childNodes]);
}

// The control with the focus was moved with its row (the browser takes the focus off it), or its
// row has gone: then the next one that is still there has it, else the heading of the part that opens.
function refocus(el, had, around) {
  const i = around.indexOf(had);
  const next = had.isConnected ? had : [...around.slice(i + 1), ...around.slice(0, Math.max(0, i)).reverse()].find((c) => c.isConnected && usable(c));
  (next ?? controlsOf(el)[0] ?? el.closest('details')?.querySelector('summary') ?? el.closest('.side-panel')?.querySelector('.p-name'))?.focus({ preventScroll: true });
}

const CONTROLS = 'button, a[href], input, select, textarea, summary, [tabindex]';
const usable = (n) => !n.disabled && n.getClientRects().length > 0 && !n.closest('[inert]');
const controlsOf = (el) => [...el.querySelectorAll(CONTROLS)].filter(usable);

// el's children become next (new ones, or some that are in it already).
function arrange(el, next) {
  const old = [...el.childNodes];
  // Those that are the same at either end stay …
  let a = 0;
  while (a < old.length && a < next.length && same(old[a], next[a])) a++;
  let b = 0;
  while (b < Math.min(old.length, next.length) - a && same(old.at(-1 - b), next.at(-1 - b))) b++;
  if (a + b === old.length && a + b === next.length) return;
  // … and each of the others is drawn over an old one of its name, else of its kind: a control with
  // its words, one with all of its classes (but whether it is on), with the first of them, or the
  // same element at least.
  const want = next.slice(a, next.length - b);
  const free = new Set(old.slice(a, old.length - b));
  for (const n of want) free.delete(n);
  const over = new Map(); // a new one -> the old one
  const active = document.activeElement;
  const pair = (nameOf) => {
    const left = new Map();
    for (const o of free) {
      if (o.nodeName === 'svg' && !o.contains(active)) continue; // (a chart is put in whole)
      const name = nameOf(o);
      if (name !== null) left.has(name) ? left.get(name).push(o) : left.set(name, [o]);
    }
    if (!left.size) return;
    for (const n of want) {
      if (over.has(n) || n.parentNode === el) continue;
      const o = left.get(nameOf(n))?.shift();
      if (o) {
        over.set(n, o);
        free.delete(o);
      }
    }
  };
  const others = (nameOf) => pair((n) => (rowName(n) === null ? nameOf(n) : null));
  pair(rowName);
  others((n) => (n.matches?.('button, a, summary') ? `${n.nodeName} ${wordsOf(n)}` : null));
  others((n) => `${n.nodeName}.${[...(n.classList ?? [])].filter((c) => c !== 'on').join('.')}`);
  others((n) => `${n.nodeName}.${n.classList?.[0] ?? ''}`);
  others((n) => n.nodeName);
  for (const o of free) o.remove();
  let at = a ? old[a - 1].nextSibling : el.firstChild;
  for (const n of want) {
    const node = over.get(n) ?? n;
    if (node === at) at = at.nextSibling;
    else el.insertBefore(node, at);
    if (node !== n) redraw(node, n);
  }
}

// What tells an element from its siblings wherever it stands: its key, its id, its data or, for a
// row of a list or a table, that of the first control in it. null: nothing does.
function rowName(n) {
  if (n.nodeType !== Node.ELEMENT_NODE) return null;
  if (keys.has(n)) return `key ${keys.get(n)}`;
  if (n.id) return `id ${n.id}`;
  const own = dataOf(n);
  if (own) return own;
  const control = n.nodeName === 'LI' || n.nodeName === 'TR' ? n.querySelector('button, a, input, select') : null;
  return control ? dataOf(control) : null;
}
const dataOf = (n) => {
  const data = Object.entries(n.dataset ?? {});
  return data.length ? `data ${JSON.stringify(data)}` : null;
};

function same(o, n) {
  if (o === n) return true;
  if (!o.isEqualNode(n)) return false;
  takeAll(o, n);
  return true;
}
function takeAll(o, n) {
  if (o.nodeType !== Node.ELEMENT_NODE || o.nodeName === 'svg') return;
  take(o, n);
  for (let x = o.firstElementChild, y = n.firstElementChild; x; x = x.nextElementSibling, y = y.nextElementSibling) takeAll(x, y);
}

function redraw(o, n) {
  if (o.nodeType !== Node.ELEMENT_NODE) {
    if (o.data !== n.data) o.data = n.data;
    return;
  }
  // (A part that opens is as it was left, where the newer render doesn't keep count of that.)
  const left = o.nodeName === 'DETAILS' && !handlers.get(n)?.toggle ? 'open' : null;
  for (const { name } of [...o.attributes]) if (!n.hasAttribute(name) && name !== left) o.removeAttribute(name);
  for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value && name !== left) o.setAttribute(name, value);
  arrange(o, [...n.childNodes]);
  take(o, n);
}

// What an element has besides its HTML: its handlers, its key, and what is chosen or typed in it (not
// while someone is typing there).
function take(o, n) {
  const own = handlers.get(o);
  const newer = handlers.get(n);
  if (own) for (const type of Object.keys(own)) if (!newer?.[type]) own[type] = null;
  if (newer) for (const [type, fn] of Object.entries(newer)) listen(o, type, fn);
  if (keys.has(n)) keys.set(o, keys.get(n));
  if (!FIELDS.has(o.nodeName)) return;
  if (o.checked !== n.checked) o.checked = n.checked;
  if (o.value !== n.value && (o.nodeName === 'SELECT' || o !== document.activeElement)) o.value = n.value;
}
const FIELDS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

// ---- The same control, once everything is new ----

export function keepFocus(el, build) {
  const had = el.contains(document.activeElement) && document.activeElement !== el ? document.activeElement : null;
  const sign = had && signOf(el, had);
  const result = build();
  if (had && !el.contains(document.activeElement)) (had.isConnected ? had : findSign(el, sign))?.focus({ preventScroll: true });
  return result;
}

// What tells a control in el from the others, and the one it tells in what el holds now, or null.
const wordsOf = (n) => n.ariaLabel || n.textContent.trim();
export function signOf(el, node) {
  return { tag: node.localName, id: node.id, data: dataOf(node), kind: node.classList[0] ?? '', words: wordsOf(node), nth: [...el.querySelectorAll(node.localName)].indexOf(node) };
}
export function findSign(el, sign) {
  let best = null;
  let most = 14; // (its words, or its kind and place, at least)
  [...el.querySelectorAll(sign.tag)].forEach((n, i) => {
    if (!usable(n)) return;
    const points = (sign.id && n.id === sign.id ? 100 : 0) + (sign.data && dataOf(n) === sign.data ? 40 : 0) + (wordsOf(n) === sign.words ? 20 : 0)
      + ((n.classList[0] ?? '') === sign.kind ? 10 : 0) + (i === sign.nth ? 5 : 0);
    if (points > most) [best, most] = [n, points];
  });
  return best;
}
