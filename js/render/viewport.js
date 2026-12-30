const MIN_METRES_PER_PX = 0.4;
const MAX_ZOOM_IN = 40;
const ANIM_MS = 320;
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const easeOutCubic = (t) => 1 - (1 - t) ** 3;
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const MAX_ZOOM_OUT = 1.25;
const SETTLE_MS = 160;
const MAX_PREVIEW_SCALE = 2.5;
export const BLANK = 0.25;
const PLACE_EVERY = 200;
export function createViewport(svg, { onChange, onInteract, onHome = null, onResize = null, metresPerUnit = null, panLimit = null } = {}) {
let x = 0;
let y = 0;
let upp = 1;
let fitUpp = 1;
let bounds = null;
let dragging = false;
let moved = false;
const minUpp = () => (metresPerUnit ? MIN_METRES_PER_PX / metresPerUnit : fitUpp / MAX_ZOOM_IN);
const stage = svg.parentElement?.classList.contains('stage') ? svg.parentElement : null;
let box = null;
let tilt = null;
const measure = () => {
const r = (stage ? stage.parentElement : svg).getBoundingClientRect();
const el = stage ?? svg;
box = { w: Math.max(el.clientWidth || r.width, 1), h: Math.max(el.clientHeight || r.height, 1), left: r.left, top: r.top };
tilt = null;
if (stage) {
const cs = getComputedStyle(stage);
if (cs.transform && cs.transform !== 'none') {
const [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat);
tilt = { m: new DOMMatrix(cs.transform), ox, oy };
}
}
return box;
};
stage?.addEventListener('transitionend', () => measure());
function planeBox(far) {
const { w, h } = size();
if (!tilt) return [0, 0, w, h];
const { m, ox, oy } = tilt;
const away = (v) => m.m24 * v + m.m44;
const at = (py) => {
const q = py - oy;
const d = m.m22 - q * m.m24;
return d > 1e-6 ? (q * m.m44 - m.m42) / d : -Infinity;
};
const top = m.m24 < 0 ? Math.max(at(0), (far - m.m44) / m.m24) : at(0);
const bottom = at(h);
const wide = (Math.max(ox, w - ox) * Math.max(away(top), away(bottom))) / m.m11;
return [ox - wide, oy + top, ox + wide, oy + bottom];
}
function toLocal(clientX, clientY) {
const { left, top } = size();
return onPlane(clientX - left, clientY - top);
}
function onPlane(px, py) {
if (!tilt) return [px, py];
const { m, ox, oy } = tilt;
const sx = px - ox;
const sy = py - oy;
const a11 = m.m11 - sx * m.m14;
const a12 = m.m21 - sx * m.m24;
const b1 = sx * m.m44 - m.m41;
const a21 = m.m12 - sy * m.m14;
const a22 = m.m22 - sy * m.m24;
const b2 = sy * m.m44 - m.m42;
const det = a11 * a22 - a12 * a21 || 1e-9;
return [(b1 * a22 - a12 * b2) / det + ox, (a11 * b2 - a21 * b1) / det + oy];
}
const size = () => box ?? measure();
function maxUpp() {
let m = fitUpp * MAX_ZOOM_OUT;
if (panLimit) {
const { w, h } = size();
m = Math.min(m, (panLimit.maxX - panLimit.minX) / w, (panLimit.maxY - panLimit.minY) / h);
}
return Math.max(m, minUpp());
}
function clampView(cx, cy, u) {
if (!panLimit) return [cx, cy];
const { w, h } = size();
const along = (v, span, lo, hi) => (span >= hi - lo ? (lo + hi) / 2 - span / 2 : Math.min(Math.max(v, lo), hi - span));
return [along(cx, w * u, panLimit.minX, panLimit.maxX), along(cy, h * u, panLimit.minY, panLimit.maxY)];
}
window.addEventListener('scroll', () => (box = null), { passive: true });
const pad = 0.06;
function fitFor(b, { w, h }) {
const bw = (b.maxX - b.minX) * (1 + 2 * pad) || 1;
const bh = (b.maxY - b.minY) * (1 + 2 * pad) || 1;
return Math.max(bw / w, bh / h);
}
let drawn = null;
let previewing = false;
let unfinished = false;
function settle(ended = true) {
const { w, h } = size();
if (bounds) fitUpp = fitFor(bounds, { w, h });
svg.setAttribute('viewBox', `${x} ${y} ${w * upp} ${h * upp}`);
drawn = { x, y, upp };
unfinished = !ended;
if (previewing) {
previewing = false;
svg.style.transform = '';
svg.classList.remove('previewing');
}
svg.classList.remove('bleed');
onChange?.(upp, fitUpp / upp, true, ended);
}
let seen = true;
let placedAt = 0;
let told = null;
const wentFar = (from, zoomed) => {
const { w, h } = size();
return Math.abs(Math.log(upp / from.upp)) > Math.log(zoomed) || Math.abs(x - from.x) > w * upp * 0.25 || Math.abs(y - from.y) > h * upp * 0.25;
};
function follow() {
unfinished = true;
const now = performance.now();
if (pointers.size === 0 && now - placedAt > PLACE_EVERY) {
placedAt = now;
place((drawn.x - x) / upp, (drawn.y - y) / upp, drawn.upp / upp);
}
const at = { x, y, upp };
const step = !told || wentFar(told.far, MAX_PREVIEW_SCALE) ? 'far' : wentFar(told.near, 1.12) ? 'near' : null;
if (step) told = { near: at, far: step === 'far' ? at : told.far };
onChange?.(upp, fitUpp / upp, false, false, step);
}
function place(tx, ty, s) {
if (!previewing) {
previewing = true;
if (seen) svg.classList.add('previewing');
}
svg.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
}
function preview() {
if (!drawn) return settle();
if (!seen) return follow();
const s = drawn.upp / upp;
if (s > MAX_PREVIEW_SCALE || s < 1 / MAX_PREVIEW_SCALE) return settle(false);
const tx = (drawn.x - x) / upp;
const ty = (drawn.y - y) / upp;
const { w, h } = size();
if (Math.max(tx, w - tx - s * w) > w * BLANK || Math.max(ty, h - ty - s * h) > h * BLANK) return settle(false);
place(tx, ty, s);
onChange?.(upp, fitUpp / upp, false, false);
}
let raf = 0;
let wantFull = false;
function requestRender(full) {
wantFull ||= full;
if (raf) return;
raf = requestAnimationFrame(() => {
raf = 0;
const f = wantFull;
wantFull = false;
if (f) settle();
else preview();
});
}
let settleTimer = 0;
function moving() {
requestRender(false);
clearTimeout(settleTimer);
settleTimer = setTimeout(() => {
if (pointers.size === 0) requestRender(true);
}, SETTLE_MS);
}
function flush() {
if (anim) {
cancelAnimationFrame(anim.raf);
anim.step();
}
if (!raf) return;
cancelAnimationFrame(raf);
raf = 0;
const f = wantFull;
wantFull = false;
if (f) settle();
else preview();
}
function apply() {
if (raf) cancelAnimationFrame(raf);
raf = 0;
wantFull = false;
settle();
}
let anim = null;
function cancelAnimation() {
if (anim) cancelAnimationFrame(anim.raf);
anim = null;
}
function animateTo(tx, ty, tupp, ms = ANIM_MS, ease = easeOutCubic) {
cancelAnimation();
tupp = Math.min(tupp, maxUpp());
[tx, ty] = clampView(tx, ty, tupp);
const { w, h } = size();
if (ms <= 0 || reducedMotion()) {
x = tx;
y = ty;
upp = tupp;
apply();
return;
}
const from = { cx: x + (w * upp) / 2, cy: y + (h * upp) / 2, lu: Math.log(upp) };
const to = { cx: tx + (w * tupp) / 2, cy: ty + (h * tupp) / 2, lu: Math.log(tupp) };
const start = performance.now();
const step = () => {
const t = ease(Math.min(1, Math.max(0, (performance.now() - start) / ms)));
upp = Math.exp(from.lu + (to.lu - from.lu) * t);
const cx = from.cx + (to.cx - from.cx) * t;
const cy = from.cy + (to.cy - from.cy) * t;
const s = size();
[x, y] = clampView(cx - (s.w * upp) / 2, cy - (s.h * upp) / 2, upp);
if (t < 1) {
preview();
anim.raf = requestAnimationFrame(step);
} else {
anim = null;
settle();
}
};
anim = { raf: requestAnimationFrame(step), step, to: { x: tx, y: ty, upp: tupp } };
}
function fit(b = bounds, { animate = false } = {}) {
if (!b) return;
bounds = b;
const { w, h } = size();
fitUpp = fitFor(b, { w, h });
const tx = (b.minX + b.maxX) / 2 - (w * fitUpp) / 2;
const ty = (b.minY + b.maxY) / 2 - (h * fitUpp) / 2;
animateTo(tx, ty, fitUpp, animate ? ANIM_MS : 0);
}
function frame(b, { animate = false, top = 0, right = 0, bottom = 0 } = {}) {
const { w, h } = size();
const aw = Math.max(1, w - right);
const ah = Math.max(1, h - top - bottom);
const target = Math.min(fitFor(b, { w: aw, h: ah }), maxUpp());
const tx = (b.minX + b.maxX) / 2 - (aw * target) / 2;
const ty = (b.minY + b.maxY) / 2 - (top + ah / 2) * target;
animateTo(tx, ty, target, animate ? ANIM_MS * 2 : 0);
const [vx, vy] = clampView(tx, ty, target);
return { cx: vx + (w * target) / 2, cy: vy + (h * target) / 2, zoom: fitUpp / target };
}
function viewOf(at) {
const { w, h } = size();
return { cx: at.x + (w * at.upp) / 2, cy: at.y + (h * at.upp) / 2, zoom: fitUpp / at.upp };
}
function zoomTarget(px, py, factor) {
const next = Math.min(Math.max(upp / factor, minUpp()), maxUpp());
const wx = x + px * upp;
const wy = y + py * upp;
const [cx, cy] = clampView(wx - px * next, wy - py * next, next);
return { x: cx, y: cy, upp: next };
}
function zoomAt(px, py, factor) {
cancelAnimation();
({ x, y, upp } = zoomTarget(px, py, factor));
moving();
}
function zoomSmooth(px, py, factor) {
const t = zoomTarget(px, py, factor);
animateTo(t.x, t.y, t.upp);
}
function zoomCenter(factor) {
const { w, h } = size();
zoomSmooth(w / 2, h / 2, factor);
}
function panBy(dx, dy) {
cancelAnimation();
[x, y] = clampView(x - dx * upp, y - dy * upp, upp);
moving();
}
const NOTCH_ZOOM = 0.25;
function wheelFactor(e) {
const wd = e.wheelDeltaY ?? 0;
if (!e.ctrlKey && wd !== 0 && wd % 120 === 0) return Math.exp((wd / 120) * NOTCH_ZOOM);
if (e.deltaMode === 1) return Math.exp(-e.deltaY * 0.08);
return Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.003));
}
svg.addEventListener(
'wheel',
(e) => {
e.preventDefault();
const [lx, ly] = toLocal(e.clientX, e.clientY);
zoomAt(lx, ly, wheelFactor(e));
onInteract?.();
},
{ passive: false },
);
svg.addEventListener('dblclick', (e) => {
const [lx, ly] = toLocal(e.clientX, e.clientY);
zoomSmooth(lx, ly, e.shiftKey ? 0.5 : 2);
onInteract?.();
});
const pointers = new Map();
let lastPinch = null;
let tap = null;
let zoomAnchor = null;
const pinchState = () => {
const [a, b] = [...pointers.values()];
return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
};
svg.addEventListener('pointerdown', (e) => {
if (e.button !== 0) return;
if (pointers.size === 0) moved = false;
cancelAnimation();
measure();
const [lx, ly] = toLocal(e.clientX, e.clientY);
zoomAnchor = !pointers.size && tap && e.pointerType === 'touch' && e.timeStamp - tap.at < 320 &&
Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 28 ? { x: lx, y: ly } : null;
tap = null;
pointers.set(e.pointerId, { x: lx, y: ly, startX: e.clientX, startY: e.clientY });
if (pointers.size === 2) lastPinch = pinchState();
});
svg.addEventListener('pointermove', (e) => {
const p = pointers.get(e.pointerId);
if (!p) return;
const [lx, ly] = toLocal(e.clientX, e.clientY);
const dx = lx - p.x;
const dy = ly - p.y;
p.x = lx;
p.y = ly;
if (pointers.size === 1) {
if (!dragging && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > 3) {
dragging = moved = true;
if (e.isTrusted) svg.setPointerCapture(e.pointerId);
svg.classList.add('dragging');
onInteract?.();
}
if (dragging && zoomAnchor) zoomAt(zoomAnchor.x, zoomAnchor.y, Math.exp(dy / 145));
else if (dragging) panBy(dx, dy);
} else if (pointers.size === 2 && lastPinch) {
const now = pinchState();
panBy(now.cx - lastPinch.cx, now.cy - lastPinch.cy);
zoomAt(now.cx, now.cy, now.dist / lastPinch.dist);
lastPinch = now;
dragging = moved = true;
onInteract?.();
}
});
const release = (e) => {
if (!pointers.delete(e.pointerId)) return;
if (lastPinch) moved = true;
if (!pointers.size && !moved && !zoomAnchor && e.type === 'pointerup' && e.pointerType === 'touch') {
tap = { x: e.clientX, y: e.clientY, at: e.timeStamp };
}
zoomAnchor = null;
if (pointers.size < 2) lastPinch = null;
if (pointers.size === 0) {
dragging = false;
svg.classList.remove('dragging');
if (previewing || unfinished) requestRender(true);
}
};
svg.addEventListener('pointerup', release);
svg.addEventListener('pointercancel', release);
window.addEventListener('keydown', (e) => {
if (e.metaKey || e.ctrlKey || e.altKey) return;
if (e.key === '+' || e.key === '=') zoomCenter(1.5);
else if (e.key === '-' || e.key === '_') zoomCenter(1 / 1.5);
else if (e.key === '0') (onHome ? onHome() : fit(bounds, { animate: true }));
else return;
onInteract?.();
});
let lastSize = { ...size() };
new ResizeObserver(() => {
const { w, h } = measure();
if (lastSize && (lastSize.w !== w || lastSize.h !== h) && onResize?.()) {
lastSize = { w, h };
return;
}
lastSize = { w, h };
upp = Math.min(upp, maxUpp());
[x, y] = clampView(x, y, upp);
apply();
}).observe(stage ?? svg);
return {
fit,
frame,
zoomIn() {
zoomCenter(1.5);
onInteract?.();
},
zoomOut() {
zoomCenter(1 / 1.5);
onInteract?.();
},
zoomOn(wx, wy, factor) {
zoomSmooth((wx - x) / upp, (wy - y) / upp, factor);
onInteract?.();
},
isDragging: () => dragging,
unitsPerPixel: () => upp,
size: () => ({ ...size() }),
toWorld(clientX, clientY) {
const [lx, ly] = toLocal(clientX, clientY);
return { x: x + lx * upp, y: y + ly * upp };
},
remeasure: measure,
toScreen(wx, wy) {
const lx = (wx - x) / upp;
const ly = (wy - y) / upp;
if (!tilt) return { x: lx, y: ly, scale: 1 };
const { m, ox, oy } = tilt;
const p = m.transformPoint(new DOMPoint(lx - ox, ly - oy, 0, 1));
return { x: p.x / p.w + ox, y: p.y / p.w + oy, scale: 1 / p.w };
},
isTilted: () => Boolean(tilt),
didMove: () => moved,
forgetMove: () => (moved = false),
flyTo(wx, wy, zoomLevel, fx = 0.5, fy = 0.5, ms = 520, { smooth = false } = {}) {
const { w, h } = size();
const target = Math.min(Math.max(fitUpp / zoomLevel, minUpp()), maxUpp());
animateTo(wx - w * target * fx, wy - h * target * fy, target, ms, smooth ? easeInOutCubic : easeOutCubic);
},
origin() {
return { x, y, upp };
},
visibleBox(margin = 0, far = 2) {
const [x0, y0, x1, y1] = planeBox(far);
const mx = (x1 - x0) * upp * margin;
const my = (y1 - y0) * upp * margin;
return { x0: x + x0 * upp - mx, y0: y + y0 * upp - my, x1: x + x1 * upp + mx, y1: y + y1 * upp + my };
},
flush,
setSeen(on) {
seen = on;
told = null;
if (on) apply();
},
tilted(m) {
const { w, h } = size();
tilt = m && { m, ox: w * 0.5, oy: h * 0.65 };
},
getView: () => viewOf({ x, y, upp }),
getNextView: () => viewOf(anim?.to ?? { x, y, upp }),
centerOn(wx, wy, fx = 0.5, fy = 0.5) {
const { w, h } = size();
animateTo(wx - w * upp * fx, wy - h * upp * fy, upp);
},
bringTo(wx, wy, fx, fy) {
const { w, h } = size();
const [lx, ly] = onPlane(w * fx, h * fy);
const u = anim?.to.upp ?? upp;
animateTo(wx - lx * u, wy - ly * u, u);
onInteract?.();
},
moveBy(px, py) {
const to = anim?.to ?? { x, y, upp };
animateTo(to.x + px * to.upp, to.y + py * to.upp, to.upp);
onInteract?.();
},
panTo(wx, wy, fx = 0.5, fy = 0.5) {
if (anim || pointers.size) return;
const { w, h } = size();
const [nx, ny] = clampView(wx - w * upp * fx, wy - h * upp * fy, upp);
if (Math.abs(nx - x) < upp * 0.02 && Math.abs(ny - y) < upp * 0.02) return;
[x, y] = [nx, ny];
if (!svg.classList.contains('bleed')) svg.classList.add('bleed');
moving();
},
isAnimating: () => Boolean(anim),
};
}
