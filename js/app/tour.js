// The cinematic tour: the camera glides over the city by itself.

import { t as tr } from '../ui/i18n.js';
import { DAY, wrap } from './page.js';
import { expose } from '../share.js';

export function createTour(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    runTour, stopTour,
  });
  expose(hub, {
    get tour() { return tour; },
  });
  const {
    bounds, clock, jumpTo, network, setFollow, setPanelOpen, setSchematic, setTilt, sim,
  } = hub;

  // ---- Cinematic tour: the camera glides over the city by itself (button, T key) ----
  // First "A day in Istanbul": from the first trains to the night, the clock jumps to each
  // moment and a caption says what is going on. Then, round and round until a tap or key
  // press: over the whole network, the historic peninsula, the Bosphorus bridge, Kadıköy,
  // riding along with a train from Yenikapı. The 3D view is on during the tour, the panels
  // step aside, and stopping puts the clock back where it was.
  const DAY_TOUR = [
    { at: '05:50', fit: true, hold: 6500, title: 'A day in Istanbul', caption: 'Before six the first trains leave the depots; metros, trams and the Marmaray open at six.' },
    { at: '08:10', lat: 41.0045, lng: 28.952, zoom: 6, ms: 4200, hold: 7500, title: '08:10 · Yenikapı', caption: 'The morning peak: the Marmaray, M1, M2 and the ferries meet here, and the platforms fill up.' },
    { at: '08:35', lat: 41.072, lng: 29.008, zoom: 6, ms: 4200, hold: 7500, title: '08:35 · Levent', caption: 'Offices fill up: the M2 brings people from both ends of the city to Levent and Maslak.' },
    { at: '13:00', lat: 41.012, lng: 29.0, zoom: 5, ms: 4200, hold: 7500, title: '13:00 · The Bosphorus', caption: 'Midday: ferries cross between Eminönü, Karaköy, Beşiktaş, Kadıköy and Üsküdar.' },
    { at: '18:10', lat: 40.995, lng: 29.03, zoom: 6.5, ms: 4200, hold: 7500, title: '18:10 · Kadıköy', caption: 'The evening peak runs the other way: home to the Asian side, under the Bosphorus and across it.' },
    { at: '18:20', ride: 'yenikapi', zoom: 9, ms: 3800, hold: 12000, title: '18:20 · On board', caption: 'Riding along with a train leaving Yenikapı.' },
    { at: '23:40', fit: true, hold: 7500, title: '23:40 · Night', caption: 'The last trains leave at midnight; on Friday and Saturday nights many metro lines run all night, every 20 minutes.' },
  ];
  const TOUR = [
    { fit: true, hold: 1500 },
    { lat: 41.013, lng: 28.972, zoom: 4.5, ms: 4200, hold: 2500 },
    { lat: 41.046, lng: 29.033, zoom: 6.5, ms: 4200, hold: 2500 },
    { lat: 40.991, lng: 29.026, zoom: 9, ms: 4200, hold: 2000 },
    { ride: 'yenikapi', zoom: 9, ms: 3800, hold: 14000 },
    { lat: 41.04, lng: 29.0, zoom: 1.7, ms: 5000, hold: 1500 },
  ];
  const CAMERA = [
    { lat: 41.045, lng: 29.035, zoom: 10, ms: 4600, hold: 1800 },
    { ride: 'yenikapi', zoom: 24, ms: 4900, hold: 11000 },
    { lat: 41.02, lng: 28.973, zoom: 12, ms: 4800, hold: 2200 },
    { ride: 'yenikapi', ferry: true, zoom: 16, ms: 5200, hold: 9500 },
    { lat: 41.036, lng: 29.01, zoom: 3, ms: 5600, hold: 1400 },
  ];
  let tour = null; // { steps, i, story, until, rideId, wasTilt, wasPanel, wasTime, wasSpeed }
  const tourHint = document.createElement('div');
  tourHint.className = 'tour-hint';
  tourHint.hidden = true;
  tourHint.textContent = tr('Tour · tap anywhere to stop');
  const tourCaption = document.createElement('div');
  tourCaption.className = 'tour-caption';
  tourCaption.hidden = true;
  tourCaption.setAttribute('role', 'status');
  tourCaption.setAttribute('aria-live', 'polite');
  wrap.append(tourHint, tourCaption);
  function startTourStep(now) {
    const step = tour.steps[tour.i];
    tour.rideId = null;
    if (step.at) {
      // Jump to that time of day (today in the simulation), at real speed.
      const [hh, mm] = step.at.split(':').map(Number);
      jumpTo(Math.floor(clock.time / DAY) * DAY + hh * 3600 + mm * 60, true);
      clock.speed = 1;
      clock.playing = true;
      hub.trainList = sim.trainsAt(clock.time);
    }
    if (step.caption) {
      tourCaption.replaceChildren();
      const title = document.createElement('strong');
      title.textContent = tr(step.title);
      const text = document.createElement('span');
      text.textContent = tr(step.caption);
      const dots = document.createElement('span');
      dots.className = 'tour-dots';
      dots.textContent = tour.steps.map((_, j) => (j === tour.i ? '●' : '○')).join(' ');
      tourCaption.append(title, text, dots);
      tourCaption.hidden = false;
      // Replay the fade-in.
      tourCaption.classList.remove('show');
      void tourCaption.offsetWidth;
      tourCaption.classList.add('show');
    } else tourCaption.hidden = true;
    if (step.fit) hub.viewport.fit(undefined, { animate: true });
    else if (step.ride) {
      // The vehicle leaving the station soonest, on its way somewhere.
      const st = network.stations.get(step.ride);
      const vehicles = tour.live ? hub.trainList.filter((t) => !t.held && t.state === 'moving' &&
        (step.ferry ? t.line.type === 'ferry' : ['metro', 'tram', 'marmaray'].includes(t.line.type))) : hub.trainList;
      const near = vehicles
        .filter((t) => t.state === 'moving' && Math.hypot(t.x - st.x, t.y - st.y) < 60)
        .sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y))[0];
      const target = near ?? vehicles[0] ?? hub.trainList.find((t) => t.state === 'moving') ?? hub.trainList[0];
      if (target) {
        tour.rideId = target.id;
        hub.viewport.flyTo(target.x, target.y, step.zoom, 0.5, 0.5, step.ms, { smooth: true });
      } else hub.viewport.flyTo(st.x, st.y, 10, 0.5, 0.5, step.ms, { smooth: true });
    } else {
      const [x, y] = bounds.project(step.lng, step.lat);
      hub.viewport.flyTo(x, y, step.zoom, 0.5, 0.5, step.ms, { smooth: true });
    }
    tour.until = now + (step.ms ?? 400) + step.hold;
  }
  function runTour(now) {
    if (!tour) return;
    if (now >= tour.until) {
      tour.i++;
      // The day's story told: on to the endless glide.
      if (tour.i >= tour.steps.length) {
        tour.steps = tour.live ? CAMERA : TOUR;
        tour.i = 0;
      }
      startTourStep(now);
      return;
    }
    if (tour.rideId && !hub.viewport.isAnimating()) {
      const t = hub.trainList.find((x) => x.id === tour.rideId);
      if (t) hub.viewport.panTo(t.x, t.y);
      else tour.until = now; // the ride ended at a terminus: next step
    }
  }
  function startTour(live = false) {
    if (tour || hub.rec) return;
    const origin = hub.viewport.getView();
    const wasFollowing = hub.following;
    const wasSchematic = hub.schematicOn;
    if (live && hub.schematicOn) setSchematic(false, { animate: false });
    setFollow(null);
    tour = { live, origin, wasFollowing, wasSchematic, steps: live ? CAMERA : DAY_TOUR, i: 0, until: 0, rideId: null, wasTilt: hub.tiltOn, wasPanel: hub.panel.isOpen(), wasTime: clock.time, wasSpeed: clock.speed, wasPlaying: clock.playing };
    if (tour.wasPanel) setPanelOpen(false);
    if (!hub.tiltOn) setTilt(true);
    wrap.classList.add('touring');
    if (live) {
      clock.playing = true;
      wrap.classList.add('cinema');
    }
    tourHint.hidden = false;
    startTourStep(performance.now());
    // Stop on the next tap or key (not the click that started it).
    setTimeout(() => {
      if (!tour) return;
      window.addEventListener('pointerdown', stopTour, { capture: true, once: true });
      window.addEventListener('keydown', stopTour, { capture: true, once: true });
    }, 0);
  }
  function stopTour(event) {
    if (!tour) return;
    const { live, origin, wasFollowing, wasSchematic } = tour;
    if (live) {
      event?.stopImmediatePropagation();
      wrap.classList.remove('cinema');
    }
    const { wasTilt, wasPanel, wasTime, wasSpeed, wasPlaying } = tour;
    tour = null;
    tourCaption.hidden = true;
    // The clock back where it was before the day's story moved it.
    if (!live && clock.time !== wasTime) jumpTo(wasTime, true);
    clock.speed = wasSpeed;
    clock.playing = wasPlaying;
    window.removeEventListener('pointerdown', stopTour, { capture: true });
    window.removeEventListener('keydown', stopTour, { capture: true });
    wrap.classList.remove('touring');
    tourHint.hidden = true;
    if (!wasTilt) setTilt(false);
    if (wasPanel) setPanelOpen(true);
    if (live) {
      if (wasSchematic) setSchematic(true, { animate: false });
      hub.viewport.flyTo(origin.cx, origin.cy, origin.zoom, 0.5, 0.5, 0);
      if (wasFollowing && hub.vehicleById(wasFollowing)) setFollow(wasFollowing);
    }
  }
  document.getElementById('cinema').addEventListener('click', () => startTour(true));
  document.getElementById('tour').addEventListener('click', () => (tour ? stopTour() : startTour()));
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === '3') setTilt(!hub.tiltOn);
    else if ((e.key === 't' || e.key === 'T') && !tour && !e.repeat) startTour(e.shiftKey);
  });
}
