// The map as a picture, and the day's time-lapse as a video.

import { formatClock } from '../sim/clock.js';
import { WEEKDAYS } from '../sim/config.js';
import { t as tr, weekdayShort } from '../ui/i18n.js';
import { announce } from '../ui/keyboard.js';
import { DAY, hideTooltip, wrap } from './page.js';
import { expose } from '../share.js';

export function createRecording(hub) {
  // What the other parts use of this one.
  expose(hub, {
    get rec() { return rec; },
  });
  const {
    clock, controls, showToast,
  } = hub;

  // ---- Picture of the map (photo button): the map, vehicles and overlays as a PNG ----
  // html-to-image (loaded on first use) copies the page into an image; panels and buttons
  // are left out, and a caption with the day and time is added.
  // The 3D view draws the map itself: it is copied from its canvas, and the page's own parts
  // are laid over it, taken without the map and without a ground.
  const DRAWN = ['stage', 'scene-canvas', 'flat-canvas', 'weather-canvas'];
  async function pageAsCanvas(lib, pixelRatio, skip) {
    const fontEmbedCSS = await ownFonts();
    const over = Boolean(hub.scene);
    const out = over ? [...skip, ...DRAWN] : skip;
    const box = wrap.getBoundingClientRect();
    return lib.toCanvas(wrap, {
      pixelRatio,
      ...(fontEmbedCSS ? { fontEmbedCSS } : { skipFonts: true }),
      ...(over ? {} : { backgroundColor: getComputedStyle(document.body).backgroundColor }),
      filter: (node) => !(node.classList && out.some((c) => node.classList.contains(c))) && !unseen(node, box),
    });
  }
  // The map's elements that are hidden or out of view are left out: each goes into the copy with all its
  // styles, some 20 kB, and Safari makes no picture of more than 64 MB, which the map close up came to.
  function unseen(node, box) {
    if (!(node instanceof SVGElement) || !node.ownerSVGElement || node.closest('defs, clipPath, linearGradient, radialGradient, pattern')) return false;
    if (!node.getClientRects().length) return true;
    const r = node.getBoundingClientRect();
    const stroke = 30; // px, more than half of the widest: not counted in
    return r.right < box.left - stroke || r.left > box.right + stroke || r.bottom < box.top - stroke || r.top > box.bottom + stroke;
  }
  // The page's own fonts, written into the copy: a picture can't load files, and in the next font,
  // a wider one, the credit and the scale bar broke into two lines and were cut.
  let fonts = null;
  const ownFonts = () => (fonts ??= Promise.all([...document.styleSheets]
    .filter((sheet) => sheet.href?.startsWith(location.origin))
    .flatMap((sheet) => [...sheet.cssRules].filter((rule) => rule instanceof CSSFontFaceRule).map(async ({ cssText }) => {
      const [file] = /url\([^)]+\)/.exec(cssText);
      const res = await fetch(new URL(file.slice(4, -1).replace(/["']/g, ''), sheet.href));
      const reader = new FileReader();
      const read = new Promise((resolve, reject) => Object.assign(reader, { onload: resolve, onerror: reject }));
      reader.readAsDataURL(await res.blob());
      await read;
      return cssText.replace(file, `url(${reader.result})`);
    })))
    .then((faces) => faces.join('\n'), (err) => {
      console.warn('The fonts could not be read for the picture:', err);
      return null;
    }));
  // now: the time of the frame being drawn, if it is in one (the view drew itself in it already).
  function copyScene(g, w, h, now) {
    hub.scene.copyTo(g, 0, 0, w, h, now);
    const weather = document.getElementById('weather');
    if (weather.width && weather.offsetParent) g.drawImage(weather, 0, 0, w, h);
  }
  async function takePhoto() {
    showToast(tr('Preparing the picture…'));
    try {
      const lib = await import('https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/+esm');
      const skip = ['side-panel', 'line-legend', 'zoom-controls', 'phone-bar', 'sim-controls', 'toast', 'tooltip', 'panel-toggle', 'follow-banner', 'scenario-banner', 'intro'];
      const inScene = Boolean(hub.scene);
      let canvas = await pageAsCanvas(lib, Math.min(3, Math.max(2, window.devicePixelRatio || 1)), skip);
      if (inScene && hub.scene) {
        const page = canvas;
        canvas = Object.assign(document.createElement('canvas'), { width: page.width, height: page.height });
        copyScene(canvas.getContext('2d'), canvas.width, canvas.height);
        canvas.getContext('2d').drawImage(page, 0, 0);
      }
      const day = weekdayShort(((Math.floor(clock.time / DAY) % 7) + 7) % 7);
      const caption = `MetroIstanbul · ${day} ${formatClock(clock.time).slice(0, 5)}`;
      const g = canvas.getContext('2d');
      const k = canvas.width / wrap.clientWidth;
      g.font = `700 ${14 * k}px -apple-system, system-ui, sans-serif`;
      const w = g.measureText(caption).width + 20 * k;
      // Bottom right (the map credit stays readable bottom left).
      const x0 = canvas.width - w - 12 * k;
      g.fillStyle = 'rgba(0, 0, 0, 0.55)';
      g.beginPath();
      if (g.roundRect) g.roundRect(x0, canvas.height - 44 * k, w, 30 * k, 15 * k);
      else g.rect(x0, canvas.height - 44 * k, w, 30 * k);
      g.fill();
      g.fillStyle = '#fff';
      g.fillText(caption, x0 + 10 * k, canvas.height - 24 * k);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `metroistanbul-${day.toLowerCase()}-${formatClock(clock.time).slice(0, 5).replace(':', '')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      showToast(tr('Picture saved'));
    } catch (err) {
      console.warn('Picture failed:', err);
      showToast(tr('Could not make the picture (it needs an internet connection)'));
    }
  }
  document.getElementById('photo').addEventListener('click', takePhoto);

  // ---- Video: the day's time-lapse recorded as a film (button, V key) ----
  // The map behind (drawn with html-to-image like the picture, again and again in the
  // background, so the light and the crowds follow the day) with the vehicles and the
  // weather copied over it every frame (in 3D the whole view, and the page's parts over it),
  // and the day and time in the corner. Recording runs
  // the time-lapse from now and stops with it (or on a second click); the film is saved as
  // MP4 where the browser can make one (Safari, recent Chrome), WebM otherwise.
  const RECORD_FPS = 30;
  const RECORD_MAX_WIDTH = 1600;
  const recordButton = document.getElementById('record');
  let rec = null; // { recorder, chunks, canvas, g, k, bg, over (bg goes over the 3D view), type, startedAt }
  const recordHint = document.createElement('div');
  recordHint.className = 'tour-hint record-hint';
  recordHint.hidden = true;
  wrap.append(recordHint);
  function videoType() {
    const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    return types.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) ?? null;
  }
  async function startRecording() {
    if (rec) return;
    const type = videoType();
    if (!type || !HTMLCanvasElement.prototype.captureStream) {
      showToast(tr('This browser can’t record video.'));
      return;
    }
    let lib;
    try {
      lib = await import('https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/+esm');
    } catch {
      showToast(tr('Could not start the video (it needs an internet connection)'));
      return;
    }
    hub.stopTour();
    hideTooltip();
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    const k = Math.min(1, RECORD_MAX_WIDTH / w) * Math.min(2, window.devicePixelRatio || 1);
    const canvas = document.createElement('canvas');
    // Even sizes: video encoders want them.
    canvas.width = Math.round((w * k) / 2) * 2;
    canvas.height = Math.round((h * k) / 2) * 2;
    const g = canvas.getContext('2d');
    const stream = canvas.captureStream(RECORD_FPS);
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    // Named after the day it starts on (in English, for a plain file name).
    const name = `metroistanbul-${WEEKDAYS[((Math.floor(clock.time / DAY) % 7) + 7) % 7].toLowerCase()}-${formatClock(clock.time).slice(0, 5).replace(':', '')}`;
    rec = { recorder, chunks, canvas, g, k, bg: null, over: false, type, name, startedAt: performance.now(), lib };
    recorder.addEventListener('dataavailable', (e) => e.data.size && chunks.push(e.data));
    recordButton.setAttribute('aria-pressed', 'true');
    wrap.classList.add('recording');
    recordHint.hidden = false;
    announce(tr('Recording a video of the day. The same button or V stops it.'));
    await snapBackground(); // a first picture of the map before the film starts
    if (rec?.recorder !== recorder) return; // stopped meanwhile
    recorder.start(1000);
    controls.startLapse();
    requestAnimationFrame(recordFrame);
    backgroundLoop();
  }
  const SKIP_IN_FILM = ['side-panel', 'zoom-controls', 'phone-bar', 'sim-controls', 'toast', 'tooltip', 'panel-toggle', 'follow-banner', 'scenario-banner', 'intro', 'tour-hint', 'tour-caption', 'map-keys', 'map-keys-hint', 'train-canvas', 'weather-canvas'];
  async function snapBackground() {
    if (!rec) return;
    try {
      const over = Boolean(hub.scene);
      const bg = await pageAsCanvas(rec.lib, rec.k, SKIP_IN_FILM);
      if (rec) Object.assign(rec, { bg, over });
    } catch (err) {
      console.warn('Video background failed:', err);
    }
  }
  async function backgroundLoop() {
    while (rec) {
      await snapBackground();
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  function recordFrame(now) {
    if (!rec) return;
    const { g, canvas, k } = rec;
    const inScene = Boolean(hub.scene);
    if (inScene) copyScene(g, canvas.width, canvas.height, now);
    if (rec.bg && rec.over === inScene) g.drawImage(rec.bg, 0, 0, canvas.width, canvas.height);
    // Vehicles and weather, where they sit over the flat map.
    const box = wrap.getBoundingClientRect();
    for (const id of inScene ? [] : ['trains', 'weather']) {
      const c = document.getElementById(id);
      if (!c?.width || !c.offsetParent) continue;
      const r = c.getBoundingClientRect();
      g.drawImage(c, (r.left - box.left) * k, (r.top - box.top) * k, r.width * k, r.height * k);
    }
    // Day and time, bottom right.
    const day = weekdayShort(((Math.floor(clock.time / DAY) % 7) + 7) % 7);
    const caption = `MetroIstanbul · ${day} ${formatClock(clock.time).slice(0, 5)}`;
    const u = canvas.width / wrap.clientWidth;
    g.font = `700 ${16 * u}px -apple-system, system-ui, sans-serif`;
    const tw = g.measureText(caption).width + 24 * u;
    const x0 = canvas.width - tw - 14 * u;
    const y0 = canvas.height - 50 * u;
    g.fillStyle = 'rgba(0, 0, 0, 0.55)';
    g.beginPath();
    if (g.roundRect) g.roundRect(x0, y0, tw, 34 * u, 17 * u);
    else g.rect(x0, y0, tw, 34 * u);
    g.fill();
    g.fillStyle = '#fff';
    g.fillText(caption, x0 + 12 * u, y0 + 23 * u);
    const secs = Math.floor((performance.now() - rec.startedAt) / 1000);
    recordHint.textContent = tr('● Recording {t} · press ⏺ or V to stop', { t: `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` });
    // The day has gone by: the film is done.
    if (!controls.lapsing()) {
      stopRecording();
      return;
    }
    requestAnimationFrame(recordFrame);
  }
  function stopRecording() {
    if (!rec) return;
    const { recorder, type, chunks, name } = rec;
    rec = null; // ends the frame and background loops
    recorder.addEventListener('stop', () => {
      if (!chunks.length) {
        showToast(tr('The video came out empty.'));
        return;
      }
      const blob = new Blob(chunks, { type: type.split(';')[0] });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${name}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      showToast(tr('Video saved'));
    });
    if (recorder.state !== 'inactive') recorder.stop();
    if (controls.lapsing()) controls.stopLapse();
    recordButton.setAttribute('aria-pressed', 'false');
    wrap.classList.remove('recording');
    recordHint.hidden = true;
  }
  recordButton.addEventListener('click', () => (rec ? stopRecording() : startRecording()));
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'v' || e.key === 'V') (rec ? stopRecording() : startRecording());
  });
}
