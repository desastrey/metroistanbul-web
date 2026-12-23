// Near me: the stations closest to where you are.

import { busNet } from '../sim/busnet.js';
import { metresBetween, onFoot } from '../sim/points.js';
import { t as tr } from '../ui/i18n.js';

export function createNearMe(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    nearMe, stationsNear,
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
  const FAR = 30000; // m
  // The four stations soonest on foot, along the streets (an interchange with stations of the same
  // name counts once): [{ station, metres, seconds, street }].
  function stationsNear(here) {
    const near = [];
    let first = null;
    for (const x of onFoot(network.stations, here)) {
      first ??= x.metres;
      if (near.length >= 4 || x.metres > Math.min(FAR, Math.max(3000, first * 2))) break;
      const station = network.stations.get(x.id);
      if (near.some((n) => n.station.name === station.name && metresBetween(n.station, station) < 500)) continue;
      near.push({ station, metres: x.metres, seconds: x.seconds, street: Boolean(x.street) });
    }
    return near;
  }
  function showNearMe(lat, lng, accuracy = 0) {
    const here = { lat, lng };
    const near = stationsNear(here);
    if (!near.length && !busNet()?.near(lat, lng, 1000).length) {
      showToast(tr('You seem to be outside Istanbul: no station near you on this network.'));
      return;
    }
    stopTour();
    setFollow(null);
    goRealTime();
    const [x, y] = bounds.project(lng, lat);
    map.showHere({ x, y });
    const span = Math.max(1500, ...near.map((n) => metresBetween(here, n.station) * 2.4)) / bounds.metresPerUnit;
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
