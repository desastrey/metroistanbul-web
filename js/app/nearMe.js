// Near me: the stations closest to where you are.

import { busNet } from '../sim/busnet.js';
import { t as tr } from '../ui/i18n.js';

export function createNearMe(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    nearMe,
  });
  const {
    bounds, frameBox, goHome, goRealTime, isRealTime, map, network, pastYear, setFollow, setPanelOpen, showToast, stopTour,
  } = hub;

  // A background tab draws nothing, so the clock stops there: back on the page, a clock that
  // was at the real time catches up with it (the live journey, reminders).
  let liveWhenHidden = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) liveWhenHidden = isRealTime();
    else if (liveWhenHidden && !isRealTime()) goRealTime();
  });
  const metresBetween = (a, b) => Math.hypot((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180) * 111320, (b.lat - a.lat) * 110574);
  function showNearMe(lat, lng, accuracy = 0) {
    const here = { lat, lng };
    const list = [...network.stations.values()].map((s) => ({ station: s, metres: metresBetween(here, s) })).sort((a, b) => a.metres - b.metres);
    const FAR = 30000; // m
    if (!(list[0]?.metres <= FAR) && !busNet()?.near(lat, lng, 1000).length) {
      showToast(tr('You seem to be outside Istanbul: no station near you on this network.'));
      return;
    }
    // Four places (an interchange with stations of the same name counts once).
    const near = [];
    for (const x of list) {
      if (near.length >= 4 || x.metres > Math.min(FAR, Math.max(3000, list[0].metres * 2))) break;
      if (near.some((n) => n.station.name === x.station.name && metresBetween(n.station, x.station) < 500)) continue;
      near.push(x);
    }
    stopTour();
    setFollow(null);
    goRealTime();
    const [x, y] = bounds.project(lng, lat);
    map.showHere({ x, y });
    const span = Math.max(1500, (near.at(-1)?.metres ?? 0) * 2.4) / bounds.metresPerUnit;
    frameBox({ minX: x - span / 2, maxX: x + span / 2, minY: y - span / 2, maxY: y + span / 2 });
    hub.panel.show({ kind: 'near', here, stations: near, accuracy });
    setPanelOpen(true);
  }
  function nearMe() {
    if (pastYear) {
      showToast(tr('Leave the past year first: this works on today’s network.'));
      return;
    }
    if (!navigator.geolocation) {
      showToast(tr('This browser can’t tell where you are.'));
      return;
    }
    showToast(tr('Finding where you are…'));
    navigator.geolocation.getCurrentPosition(
      (pos) => showNearMe(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
      (err) => showToast(err.code === 1 ? tr('Location access was refused.') : tr('Couldn’t find where you are.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }
  document.getElementById('near-me').addEventListener('click', nearMe);
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'l' || e.key === 'L') nearMe();
  });

  document.getElementById('zoom-in').addEventListener('click', hub.viewport.zoomIn);
  document.getElementById('zoom-out').addEventListener('click', hub.viewport.zoomOut);
  document.getElementById('zoom-reset').addEventListener('click', () => goHome(true));
}
