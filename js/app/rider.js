// Following a passenger (the rider panel): where they are, a marker, the camera.

import { carLoads } from '../model/train.js';
import { createTrainRenderer } from '../render/trainRenderer.js';
import { t as tr } from '../ui/i18n.js';
import { svg } from './page.js';
import { expose } from '../share.js';

export function createRider(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    startRider, updateRider, updateScaleBar,
  });
  expose(hub, {
    get riderFollow() { return riderFollow; }, set riderFollow(v) { riderFollow = v; },
    get riderShown() { return riderShown; },
    get riderLayer() { return riderLayer; },
    get reducedMotionOn() { return reducedMotionOn; },
    get trains() { return trains; },
  });
  const {
    berthOf, bounds, clearFocus, freeMiddle, map, network, setFollow, setPanelOpen, showToast,
  } = hub;

  // ---- Following a passenger (the rider panel): where they are, a marker, the camera ----
  // Where the passenger followed is at time t: on their vehicle, along a walk or a bus ride
  // (straight between the stations), or at a station. null when there is nobody.
  function riderPoint(t) {
    const p = hub.passengers.tracked();
    if (!p) return null;
    const last = p.log.at(-1);
    if (last.kind === 'board') {
      const v = hub.trainList.find((x) => x.id === last.trip);
      if (v) return { x: v.x, y: v.y };
    }
    if ((last.kind === 'walk' || last.kind === 'bus') && last.until > last.t) {
      const a = network.stations.get(last.from);
      const b = network.stations.get(last.to);
      const f = Math.min(1, Math.max(0, (t - last.t) / (last.until - last.t)));
      if (a && b) return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    const st = network.stations.get(last.at ?? p.dest);
    return st ? { x: st.x, y: st.y } : null;
  }
  let riderFollow = true; // the map keeps the passenger in view
  const riderShown = () => hub.panel?.view().kind === 'rider' && hub.passengers.tracked();
  // On the vehicle canvas, over the vehicles: a pin with a person in it, and rings spreading.
  const riderLayer = {
    over: true,
    on: () => riderShown(),
    draw({ ctx, toScreen, now }) {
      if (!riderShown()) return;
      const at = riderPoint(hub.clock.time);
      if (!at) return;
      const [x, y] = toScreen(at.x, at.y);
      const phase = reducedMotionOn ? 0.5 : (now % 1600) / 1600;
      ctx.strokeStyle = RIDER_COLOR;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.7 * (1 - phase);
      ctx.beginPath();
      ctx.arc(x, y, 9 + 16 * phase, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = RIDER_COLOR;
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      // (the person: a head and shoulders)
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y - 2.6, 2.4, 0, 2 * Math.PI);
      ctx.moveTo(x + 4.6, y + 5);
      ctx.arc(x, y + 5, 4.6, 0, Math.PI, true);
      ctx.fill();
    },
  };
  const RIDER_COLOR = '#e5336b';
  const reducedMotionOn = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  function startRider() {
    const p = hub.passengers.track(hub.clock.time);
    if (!p) {
      showToast(tr('Nobody is waiting for a train right now.'));
      return;
    }
    setFollow(null);
    clearFocus();
    hub.clearOverlays();
    map.setSelected(null);
    trains.setSelected(null);
    riderFollow = true;
    hub.panel.show({ kind: 'rider' });
    setPanelOpen(true);
    const at = riderPoint(hub.clock.time);
    if (at) hub.viewport.flyTo(at.x, at.y, Math.max(hub.viewport.getView().zoom, 7), ...freeMiddle(), 900, { smooth: true });
  }
  function updateRider() {
    if (!riderFollow || !riderShown()) return;
    const at = riderPoint(hub.clock.time);
    if (at) hub.viewport.panTo(at.x, at.y, ...freeMiddle());
  }

  // `passengers` is created below; these callbacks only run once the loop starts.
  // Vehicles are drawn on a canvas over the map (see trainRenderer.js).
  const trains = createTrainRenderer(document.getElementById('trains'), {
    view: () => hub.viewport.origin(),
    // Vehicles fade while a route or the travel-time map is shown.
    isRouteMode: () => svg.classList.contains('route-mode') || svg.classList.contains('reach-mode'),
    sideOffset: map.sideOffset,
    stationMark: map.stationMark,
    berth: berthOf,
    loadsByCar: (t, n) => carLoads(hub.passengers.loadOf(t.id), hub.passengers.capacityOf(t.service), n),
    loadOf: (t) => (t.bus ? null : hub.passengers.loadOf(t.id) / hub.passengers.capacityOf(t.service)), // (who rides an İETT bus isn't known)
  });

  const scaleBar = document.getElementById('scale-bar');
  const scaleLine = scaleBar.querySelector('.scale-line');
  const scaleLabel = scaleBar.querySelector('.scale-label');
  // Longest "nice" distance (1, 2 or 5 × 10^n m) that fits in ~110 px.
  function updateScaleBar(upp) {
    const metresPerPx = upp * bounds.metresPerUnit;
    const max = metresPerPx * 110;
    const pow = 10 ** Math.floor(Math.log10(max));
    const nice = [5, 2, 1].map((m) => m * pow).find((v) => v <= max) ?? pow;
    scaleLine.style.width = `${Math.round(nice / metresPerPx)}px`;
    scaleLabel.textContent = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
  }
}
