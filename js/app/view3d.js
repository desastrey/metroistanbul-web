// The 3D view (button, 3 key): the map tilted away, drawn by the graphics card (render/gl/scene.js,
// fetched the first time it is opened). It is drawn flat first, just as the map is, and then tilts with
// the stage (css .stage); closed, it tilts back and the page's own map shows again.

import { HILLSHADE, ON_PHONE } from '../render/mapRenderer.js';
import { t as tr } from '../ui/i18n.js';
import { hideTooltip, svg, wrap } from './page.js';
import { expose } from '../share.js';

const TILT_MS = 760; // the stage's css transition and a little more
const KEPT_MS = 60_000; // closed for this long, what it holds on the graphics card is given back
const TRIES = 3; // times a lost picture is made again before the flat map takes over

export function createView3d(hub) {
  // What the other parts use of this one.
  Object.assign(hub, { setTilt });
  expose(hub, {
    get tiltOn() { return tiltOn; },
    get scene() { return shown ? scene : null; }, // while it draws the map
  });
  const { basemap, bounds, columns, map, network, showToast, trains, viewport } = hub;
  const stage = svg.parentElement;
  const button = document.getElementById('tilt');
  let tiltOn = false; // as the button says
  let scene = null;
  let shown = false; // it is drawn instead of the flat map
  let making = null;
  let timer = 0; // the end of a tilt, then of keeping it
  let losses = 0;

  async function make() {
    const { createScene } = await import('../render/gl/scene.js');
    const canvas = document.createElement('canvas');
    canvas.className = 'scene-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    stage.before(canvas);
    const made = createScene({
      wrap, stage, svg, canvas, flat: document.getElementById('flat'), viewport, bounds, area: HILLSHADE, map, basemap, trains, columns,
      streets: hub.mapStreets, coastline: hub.coastline, landmarks: hub.landmarks, city: hub.city, onPhone: ON_PHONE, lost,
      state: () => {
        const { sunrise, sunset } = hub.sun;
        const t = hub.clock.time;
        return {
          hour: (((t % 86400) + 86400) % 86400) / 3600, sunrise, sunset, summer: Math.min(1, Math.max(0, (sunset - sunrise - 9) / 6)),
          daylight: hub.daylightOn, night: Math.max(0, hub.lastNight), motion: performance.now(), buildings: hub.extras.buildings,
        };
      },
    });
    if (!made) canvas.remove();
    return made;
  }

  function show() {
    clearTimeout(timer);
    shown = true;
    basemap.setPaused(true, '3d'); // (it has its own tiles)
    map.setSeen(false);
    viewport.setSeen(false);
    wrap.classList.add('gl');
    scene.start();
    scene.draw(performance.now());
  }
  function hide() {
    if (!shown) return;
    shown = false;
    map.setSeen(true);
    viewport.setSeen(true);
    wrap.classList.remove('gl');
    scene?.stop();
    basemap.setPaused(false, '3d');
    clearTimeout(timer);
    timer = setTimeout(drop, KEPT_MS);
  }
  function drop() {
    scene?.free();
    scene?.canvas.remove();
    scene = null;
  }

  function setTilt(on) {
    if (on === tiltOn) return;
    tiltOn = on;
    button.setAttribute('aria-pressed', String(on));
    hideTooltip();
    if (on) open();
    else tilt(false);
  }
  async function open() {
    if (!scene) {
      making ??= make().catch((err) => {
        console.warn('No 3D view:', err);
        return null;
      });
      scene = await making;
      making = null;
      if (!scene) {
        tiltOn = false;
        button.setAttribute('aria-pressed', 'false');
        showToast(tr('This browser can’t draw the 3D view (it needs WebGL 2).'));
        return;
      }
      if (!tiltOn) return;
    }
    if (!shown) show();
    // (once it is on the screen: the page is busy until then, and the tilt would start with a jump)
    requestAnimationFrame(() => requestAnimationFrame(() => tiltOn && tilt(true)));
  }
  // Whether the hidden map can be pressed as it is (Safari), or has to be there as an empty picture (css
  // .press-seen). Asked once, of the first tilted map.
  let asked = false;
  function pressable() {
    if (asked) return;
    asked = true;
    const { left, top, width, height } = wrap.getBoundingClientRect();
    const there = document.elementsFromPoint(left + width / 2, top + height / 2);
    stage.classList.toggle('press-seen', !there.some((e) => svg.contains(e)));
  }
  function tilt(on) {
    wrap.classList.toggle('tilt', on);
    clearTimeout(timer);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    timer = setTimeout(() => {
      viewport.remeasure();
      if (!on) hide();
      else if (shown) pressable();
      hub.drawInView(); // (more of the ground is in view than before, or less)
    }, still ? 60 : TILT_MS);
  }

  // The graphics card gave it up (a phone does, for a page put away): the flat map until it is made
  // again.
  function lost() {
    wrap.classList.remove('tilt');
    hide();
    clearTimeout(timer);
    drop();
    if (!tiltOn) return;
    if (++losses > TRIES) {
      setTilt(false);
      return;
    }
    const again = () => tiltOn && open();
    if (document.hidden) document.addEventListener('visibilitychange', again, { once: true });
    else setTimeout(again, 500);
  }

  button.addEventListener('click', () => setTilt(!tiltOn));
}
