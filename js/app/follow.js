// Following a vehicle: the map keeps it in view, a banner tells where it is.

import { t as tr } from '../ui/i18n.js';
import { formatEta } from '../ui/labels.js';
import { NARROW, PANEL_WIDTH, wrap } from './page.js';
import { expose } from '../share.js';

export function createFollow(hub) {
  // What the other parts use of this one.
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

  // ---- Following a vehicle: the map keeps it in view, a banner tells where it is ----
  let following = null; // trip id
  let followAt = null; // station it was last stopped at (to flash the name on arrival)
  const followBanner = document.getElementById('follow-banner');
  const followParts = {
    badge: followBanner.querySelector('.f-badge'),
    now: followBanner.querySelector('.f-now'),
    next: followBanner.querySelector('.f-next'),
  };
  // Where on screen the vehicle sits: in the part of the map the panel doesn't cover.
  const followFraction = visibleFraction;
  // The banner: centred over the part of the map the panel leaves, and below the clock
  // where they would meet (narrow windows, a long station name). Phones: css puts it low.
  const simControlsEl = document.getElementById('sim-controls');
  function placeFollowBanner() {
    if (followBanner.hidden) return;
    const box = wrap.getBoundingClientRect();
    const st = followBanner.style;
    st.left = st.top = st.maxWidth = '';
    if (box.width <= NARROW) return;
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
    const t = (v.kind === 'train' && v.tripId === following) || (v.kind === 'bus' && v.busId === following) ? hub.vehicleById(following) : null;
    if (!t) return setFollow(null); // another view, or the trip ended
    const [fx, fy] = followFraction();
    hub.viewport.panTo(t.x, t.y, fx, fy);
    const nowText = t.state === 'dwelling' ? tr('Now at {name}', { name: t.at.name }) : `${t.at.name} → ${t.next?.name ?? ''}`;
    const nextText = t.next ? tr('Next: {name} · {eta}', { name: t.next.name, eta: formatEta(t.nextIn) }) : '';
    let changed = false;
    if (followParts.now.textContent !== nowText) changed = followParts.now.textContent = nowText;
    if (followParts.next.textContent !== nextText) changed = followParts.next.textContent = nextText;
    if (changed) placeFollowBanner(); // its width follows the names
    // Arrived somewhere new: flash the station name.
    if (t.state === 'dwelling' && t.at.id !== followAt) {
      followAt = t.at.id;
      followBanner.classList.remove('arrive');
      void followBanner.offsetWidth;
      followBanner.classList.add('arrive');
    }
  }
}
