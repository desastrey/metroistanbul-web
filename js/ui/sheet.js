export const SHEET_SNAPS = { low: 0.26, half: 0.45, full: 1 };
const ORDER = ['low', 'half', 'full'];
const NARROW = '(max-width: 700px)';
export function createSheet(panel, { onClose, onChange, onBack }) {
const narrow = window.matchMedia(NARROW);
let snap = 'half';
panel.dataset.sheet = snap;
const set = (next) => {
snap = next;
panel.dataset.sheet = snap;
panel.style.maxHeight = '';
onChange?.(snap);
};
panel.addEventListener('keydown', (e) => {
if (!narrow.matches || !e.target.closest('.sheet-grip')) return;
const index = ORDER.indexOf(snap);
if (e.key === 'ArrowUp') set(ORDER[Math.min(index + 1, ORDER.length - 1)]);
else if (e.key === 'ArrowDown') set(ORDER[Math.max(index - 1, 0)]);
else if (e.key === 'Enter' || e.key === ' ') set(snap === 'half' ? 'full' : 'half');
else return;
e.preventDefault();
e.stopPropagation();
});
const fullPx = () => {
const wrapH = panel.offsetParent?.clientHeight || window.innerHeight;
const bar = document.querySelector('.topbar')?.offsetHeight || 64;
return wrapH - bar - 8;
};
let drag = null;
panel.addEventListener('pointerdown', (e) => {
if (drag || !narrow.matches || e.button !== 0 || !panel.classList.contains('open')) return;
const grip = e.target.closest('.sheet-grip');
const head = e.target.closest('.p-head');
if (!grip && !(head && !e.target.closest('button, a, input, select, label'))) return;
const h0 = panel.getBoundingClientRect().height;
drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, h0, max: fullPx(), last: [[e.timeStamp, e.clientY]], moved: false, grip: !!grip };
try {
panel.setPointerCapture(e.pointerId);
} catch {}
});
panel.addEventListener('pointermove', (e) => {
if (!drag || e.pointerId !== drag.id) return;
const dy = e.clientY - drag.y0;
const dx = e.clientX - drag.x0;
if (!drag.moved && Math.max(Math.abs(dy), Math.abs(dx)) < 7) return;
if (!drag.moved) {
drag.sideways = !drag.grip && Math.abs(dx) > Math.abs(dy) * 1.4;
drag.moved = true;
panel.classList.add('sheet-dragging');
}
if (drag.sideways) {
panel.style.transform = 'translateX(' + Math.max(0, dx * .65) + 'px)';
return;
}
const h = Math.max(60, Math.min(drag.max, drag.h0 - dy));
panel.style.maxHeight = `${h}px`;
drag.last.push([e.timeStamp, e.clientY]);
if (drag.last.length > 6) drag.last.shift();
});
const end = (e) => {
if (!drag || e.pointerId !== drag.id) return;
const d = drag;
drag = null;
panel.classList.remove('sheet-dragging');
if (d.sideways) {
panel.style.transform = '';
if (e.clientX - d.x0 > Math.min(110, panel.clientWidth * .24)) onBack?.();
return;
}
if (!d.moved) {
if (d.grip) set(snap === 'low' ? 'half' : snap === 'half' ? 'full' : 'half');
return;
}
const [t0, y0] = d.last[0];
const v = (e.clientY - y0) / Math.max(1, e.timeStamp - t0);
const h = panel.getBoundingClientRect().height;
const wrapH = panel.offsetParent?.clientHeight || window.innerHeight;
const heights = ORDER.map((s) => (s === 'full' ? d.max : SHEET_SNAPS[s] * wrapH));
if (h < heights[0] * 0.7 || (v > 0.6 && snap === 'low' && h <= heights[0] + 4) || (v > 1.4 && h < heights[1])) {
panel.style.maxHeight = '';
onClose?.();
return;
}
const aim = h - v * 180;
let best = 0;
for (let i = 1; i < heights.length; i++) if (Math.abs(heights[i] - aim) < Math.abs(heights[best] - aim)) best = i;
set(ORDER[best]);
};
panel.addEventListener('pointerup', end);
const cancel = () => {
drag = null;
panel.style.transform = '';
panel.classList.remove('sheet-dragging');
panel.style.maxHeight = '';
};
for (const type of ['pointercancel', 'lostpointercapture']) {
panel.addEventListener(type, (e) => {
if (drag?.id === e.pointerId) cancel();
});
}
narrow.addEventListener?.('change', cancel);
const typing = (el) => el instanceof HTMLInputElement && ['search', 'text'].includes(el.type);
const touch = window.matchMedia('(pointer: coarse)');
let before = null;
panel.addEventListener('focusin', (e) => {
if (!narrow.matches || !touch.matches || !typing(e.target)) return;
panel.classList.add('sheet-typing');
if (snap === 'full') return;
before = snap;
set('full');
});
panel.addEventListener('focusout', () => {
setTimeout(() => {
if (panel.contains(document.activeElement) && typing(document.activeElement)) return;
panel.classList.remove('sheet-typing');
if (!before) return;
const back = before;
before = null;
if (snap === 'full') set(back);
}, 150);
});
return {
snap: () => snap,
fraction: () => (snap === 'full' ? 0.9 : SHEET_SNAPS[snap]),
};
}
