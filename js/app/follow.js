import { t as tr } from '../ui/i18n.js';
import { announce } from '../ui/keyboard.js';
import { formatEta } from '../ui/labels.js';
import { busNet } from '../sim/busnet.js';
import { NARROW, PANEL_WIDTH, wrap } from './page.js';
import { expose } from '../share.js';
export function createFollow(hub) {
Object.assign(hub, {
placeFollowBanner, updateFollow,
});
expose(hub, {
get following() { return following; }, set following(v) { following = v; },
get followAt() { return followAt; }, set followAt(v) { followAt = v; },
get followBanner() { return followBanner; },
get followParts() { return followParts; },
get followFraction() { return followFraction; },
});
const {
setFollow, visibleFraction,
} = hub;
let following = null;
let followAt = null;
const followBanner = document.getElementById('follow-banner');
const details = followBanner.querySelector('.f-text');
details.setAttribute('aria-label', tr('Trip details'));
details.addEventListener('click', () => {
const compact = followBanner.classList.toggle('compact');
details.setAttribute('aria-expanded', String(!compact));
placeFollowBanner();
});
const followParts = {
badge: followBanner.querySelector('.f-badge'),
now: followBanner.querySelector('.f-now'),
next: followBanner.querySelector('.f-next'),
};
const followFraction = visibleFraction;
const stage = document.getElementById('stage');
const camera = followBanner.querySelector('.f-camera');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let shot = null;
function cameraSize() {
const { w, h } = hub.viewport.size();
const scale = Math.hypot(w, h) / Math.min(w, h) + .02;
stage.style.setProperty('--overscan', scale);
hub.trains.setCameraScale(scale);
}
function stopCamera() {
if (!shot) return;
const zoom = shot.zoom;
shot = null;
wrap.classList.remove('tracking-shot');
stage.style.removeProperty('--heading');
stage.style.removeProperty('--overscan');
hub.trains.setCameraScale(1);
camera.ariaPressed = 'false';
const train = following && hub.vehicleById(following);
if (train) hub.viewport.flyTo(train.x, train.y, zoom, ...followFraction());
placeFollowBanner();
}
hub.stopCamera = stopCamera;
camera.onclick = () => {
if (shot) return stopCamera();
const train = following && hub.vehicleById(following);
if (!train) return;
const zoom = hub.viewport.getNextView().zoom;
shot = { zoom, heading: 0, time: performance.now() };
camera.ariaPressed = 'true';
cameraSize();
wrap.classList.add('tracking-shot');
hub.viewport.flyTo(train.x, train.y, Math.max(zoom, 16), .5, .5, 700, { smooth: true });
placeFollowBanner();
};
function aim(train) {
const now = performance.now();
const dt = Math.min(100, now - shot.time);
shot.time = now;
if (!reduced.matches && Number.isFinite(train.angle) && !train.idle) {
const delta = ((-90 - train.angle - shot.heading) % 360 + 540) % 360 - 180;
const turn = delta * (1 - Math.exp(-dt / 420));
shot.heading += Math.max(-dt * .11, Math.min(dt * .11, turn));
} else if (reduced.matches) shot.heading = 0;
stage.style.setProperty('--heading', shot.heading + 'deg');
hub.viewport.panTo(train.x, train.y, .5, .5);
}
window.addEventListener('resize', () => { if (shot) cameraSize(); });
window.addEventListener('keydown', (e) => {
if (!shot || e.key !== 'Escape') return;
e.preventDefault();
e.stopImmediatePropagation();
stopCamera();
camera.focus();
}, true);
const simControlsEl = document.getElementById('sim-controls');
function placeFollowBanner() {
if (followBanner.hidden) return;
const box = wrap.getBoundingClientRect();
const st = followBanner.style;
st.left = st.top = st.maxWidth = '';
if (shot || box.width <= NARROW) return;
const visible = hub.panel?.isOpen() ? box.width - PANEL_WIDTH : box.width;
st.left = `${visible / 2}px`;
st.maxWidth = `${visible - 32}px`;
const c = simControlsEl.getBoundingClientRect();
const b = followBanner.getBoundingClientRect();
if (b.left < c.right + 8 && b.right > c.left - 8 && b.top < c.bottom + 8) st.top = `${c.bottom - box.top + 8}px`;
}
window.addEventListener('resize', placeFollowBanner);
hub.onPanelLayout = placeFollowBanner;
followBanner.querySelector('.f-stop').addEventListener('click', () => setFollow(null));
function updateFollow() {
if (!following) return;
const v = hub.panel.view();
const t = (v.kind === 'train' && v.vehicle === following) || (v.kind === 'bus' && v.busId === following) ? hub.vehicleById(following) : null;
if (!t) return setFollow(null);
camera.hidden = !!hub.tiltOn || wrap.classList.contains('gl');
if (shot && (camera.hidden || hub.tour || document.documentElement.classList.contains('focus-map'))) stopCamera();
if (shot) aim(t);
else hub.viewport.panTo(t.x, t.y, ...followFraction());
const net = t.bus ? busNet() : null;
const stopName = (i) => net.title(net.name[net.seqStop[net.pStart[t.pattern] + i]]);
const empty = t.idle === 'out' ? tr('Empty, from the depot') : t.idle === 'in' ? tr('Empty, to the depot') : null;
const nowText = net ? (t.state === 'dwelling' ? tr('Now at {name}', { name: stopName(t.i - 1) }) : `${stopName(t.i - 1)} → ${stopName(t.i)}`) : empty ?? (t.state === 'dwelling' ? tr('Now at {name}', { name: t.at.name }) : `${t.at.name} → ${t.next?.name ?? ''}`);
const nextText = net ? tr('Next: {name} · {eta}', { name: stopName(t.i), eta: formatEta(t.nextIn) }) : t.idle
? t.until && t.idle !== 'in' ? tr('Leaves for {name} · {eta}', { name: t.terminus.name, eta: formatEta(t.until - hub.clock.time) }) : ''
: t.next ? tr('Next: {name} · {eta}', { name: t.next.name, eta: formatEta(t.nextIn) }) : '';
followBanner.classList.toggle('approaching', !t.idle && t.state !== 'dwelling' && t.nextIn <= 30);
followBanner.classList.toggle('at-stop', t.state === 'dwelling');
let changed = false;
if (followParts.now.textContent !== nowText) changed = followParts.now.textContent = nowText;
if (followParts.next.textContent !== nextText) changed = followParts.next.textContent = nextText;
if (changed) details.setAttribute('aria-label', [nowText, nextText].filter(Boolean).join('. '));
if (changed) placeFollowBanner();
const at = net ? t.i - 1 : t.at?.id;
if (t.state === 'dwelling' && at !== undefined && at !== followAt) {
followAt = at;
announce([nowText, nextText].filter(Boolean).join('. '));
followBanner.classList.remove('arrive');
void followBanner.offsetWidth;
followBanner.classList.add('arrive');
}
}
}
