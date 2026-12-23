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
  // The page is copied in layers (pagePicture.js) and the canvases that lie between them are drawn where
  // they are; panels and buttons are left out, and a caption with the day and time is added.
  // The 3D view draws the map itself: it is copied from its canvas, with the page's other parts over it.
  let picture = null; // (fetched the first time)
  // onto: what an earlier call gave, whose canvases are drawn again (the video's, several times a second).
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  async function pageLayers(skip, k, onto = null) {
    picture ??= (await import('./pagePicture.js')).createPagePicture(wrap);
    const inScene = Boolean(hub.scene);
    // (one after another, with a frame drawn between: all at once they held up the video)
    const under = inScene ? [] : await picture.map();
    if (onto) await nextFrame();
    const over = inScene ? [] : await picture.over();
    if (onto) await nextFrame();
    const page = await picture.page(skip);
    const [w, h] = [Math.round(wrap.clientWidth * k), Math.round(wrap.clientHeight * k)];
    const sheet = (name, layers, ground) => {
      const c = onto?.[name] ?? document.createElement('canvas');
      Object.assign(c, { width: w, height: h }); // (empties it)
      const g = c.getContext('2d');
      if (ground) {
        g.fillStyle = ground;
        g.fillRect(0, 0, w, h);
      }
      picture.draw(g, layers, k);
      return c;
    };
    return {
      inScene,
      below: inScene ? null : sheet('below', under, getComputedStyle(document.body).backgroundColor),
      above: sheet('above', [...over, ...page]),
    };
  }
  // A canvas of the page on another, where it is on the map.
  function copyCanvas(g, id, k) {
    const c = document.getElementById(id);
    if (!c?.width || !c.offsetParent) return;
    const box = wrap.getBoundingClientRect();
    const r = c.getBoundingClientRect();
    g.save();
    g.globalAlpha = Number(getComputedStyle(c).opacity);
    g.drawImage(c, (r.left - box.left) * k, (r.top - box.top) * k, r.width * k, r.height * k);
    g.restore();
  }
  function drawLayers(g, w, h, k, { inScene, below, above }, now) {
    if (inScene) copyScene(g, w, h, now);
    else {
      g.drawImage(below, 0, 0, w, h);
      copyCanvas(g, 'trains', k);
    }
    g.drawImage(above, 0, 0, w, h);
    if (!inScene) copyCanvas(g, 'weather', k);
  }
  // now: the time of the frame being drawn, if it is in one (the view drew itself in it already).
  function copyScene(g, w, h, now) {
    hub.scene.copyTo(g, 0, 0, w, h, now);
    const weather = document.getElementById('weather');
    if (weather.width && weather.offsetParent) g.drawImage(weather, 0, 0, w, h);
  }
  async function takePhoto() {
    showToast(tr('Preparing the picture…'));
    try {
      const skip = ['side-panel', 'line-legend', 'zoom-controls', 'phone-bar', 'sim-controls', 'toast', 'tooltip', 'panel-toggle', 'follow-banner', 'scenario-banner', 'intro'];
      const scale = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
      const layers = await pageLayers(skip, scale);
      if (layers.inScene !== Boolean(hub.scene)) throw new Error('The view changed meanwhile');
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(wrap.clientWidth * scale), height: Math.round(wrap.clientHeight * scale) });
      drawLayers(canvas.getContext('2d'), canvas.width, canvas.height, scale, layers);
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
      showToast(tr('Could not make the picture. Try again.'));
    }
  }
  document.getElementById('photo').addEventListener('click', takePhoto);

  // ---- Video: the day's time-lapse recorded as a film (button, V key) ----
  // The page's layers (as for the picture, copied again and again in the background, so the
  // light and the crowds follow the day) with the vehicles and the weather between them as they
  // are in every frame (in 3D the whole view, and the page's parts over it), and the day and
  // time in the corner. Recording runs
  // the time-lapse from now and stops with it (or on a second click).
  // The film is made picture by picture (film.js): the clock moves on by a picture's time only once
  // the last one is in the film, so it is as smooth in the rush hour, when the passengers take most
  // of the computer's time, as at night. Where the browser can't, it is filmed in real time
  // (MediaRecorder), as smooth as the page is: MP4 where it can make one, WebM otherwise.
  const RECORD_FPS = 30;
  const RECORD_BITS = 8_000_000; // a second
  const LAYERS_PICTURES = 15; // the page is copied again every so many pictures (half a second of the film)
  const SLOW_PICTURES = 5; // and its colors, names and light brought up to date (main.js)
  const RECORD_MAX_WIDTH = 1600;
  const recordButton = document.getElementById('record');
  let rec = null; // { canvas, g, k, layers, name } and { film } or { recorder, chunks, type, startedAt }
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
    // Named after the day it starts on (in English, for a plain file name).
    const name = `metroistanbul-${WEEKDAYS[((Math.floor(clock.time / DAY) % 7) + 7) % 7].toLowerCase()}-${formatClock(clock.time).slice(0, 5).replace(':', '')}`;
    const mine = { canvas, g, k, layers: null, name, film: null, recorder: null };
    rec = mine;
    const film = await import('./film.js').then((m) => m.createFilm(canvas.width, canvas.height, RECORD_FPS, RECORD_BITS)).catch((err) => console.warn('Film failed:', err));
    if (rec !== mine) return film?.close(); // stopped meanwhile
    const type = film ? null : videoType();
    if (!film && (!type || !HTMLCanvasElement.prototype.captureStream)) {
      rec = null;
      showToast(tr('This browser can’t record video.'));
      return;
    }
    recordButton.setAttribute('aria-pressed', 'true');
    wrap.classList.add('recording');
    recordHint.hidden = false;
    recordHint.textContent = hint(0);
    announce(tr('Recording a video of the day. The same button or V stops it.'));
    await snapBackground(); // a first picture of the map before the film starts
    if (rec !== mine) return film?.close();
    if (film) {
      const step = 1000 / RECORD_FPS; // ms
      // (main.js: the next picture is wanted, how far the clock moves for it, the time for what moves by itself)
      mine.film = { due: true, step, now: performance.now(), slowEvery: SLOW_PICTURES, view: viewNow(), maker: film, get count() { return film.count; } };
      controls.startLapse();
      return;
    }
    const recorder = new MediaRecorder(canvas.captureStream(RECORD_FPS), { mimeType: type, videoBitsPerSecond: RECORD_BITS });
    const chunks = [];
    Object.assign(mine, { recorder, chunks, type, startedAt: performance.now() });
    recorder.addEventListener('dataavailable', (e) => e.data.size && chunks.push(e.data));
    recorder.start(1000);
    controls.startLapse();
    requestAnimationFrame(recordFrame);
    backgroundLoop();
  }
  const minutes = (secs) => `${Math.floor(secs / 60)}:${String(Math.floor(secs) % 60).padStart(2, '0')}`;
  const hint = (secs) => tr('● Recording {t} · press ⏺ or V to stop', { t: minutes(secs) });
  const SKIP_IN_FILM = ['side-panel', 'zoom-controls', 'phone-bar', 'sim-controls', 'toast', 'tooltip', 'panel-toggle', 'follow-banner', 'scenario-banner', 'intro', 'tour-hint', 'tour-caption', 'map-keys', 'map-keys-hint'];
  async function snapBackground() {
    if (!rec) return;
    try {
      const layers = await pageLayers(SKIP_IN_FILM, rec.k, rec.layers);
      if (rec) rec.layers = layers;
    } catch (err) {
      console.warn('Video background failed:', err);
    }
  }
  // Again every LAYERS_EVERY ms (a copy takes the time of a few frames), or at once when the map moved.
  const LAYERS_EVERY = 1000;
  const viewNow = () => ['viewBox', 'style', 'class'].map((a) => document.getElementById('map').getAttribute(a)).join('|');
  async function backgroundLoop() {
    while (rec) {
      const [view, since] = [viewNow(), performance.now()];
      await snapBackground();
      do await nextFrame();
      while (rec && performance.now() - since < LAYERS_EVERY && viewNow() === view);
    }
  }
  // The film's next picture, on its canvas.
  function drawPicture(now) {
    const { g, canvas, k } = rec;
    // (the view just changed between flat and 3D: the film stands still until its layers are here)
    if (rec.layers?.inScene === Boolean(hub.scene)) drawLayers(g, canvas.width, canvas.height, k, rec.layers, now);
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
  }
  // Picture by picture: the page was drawn (main.js frame()), for the film or, with the clock paused, not.
  function filmDrawn(counts, now) {
    // The day has gone by, or another speed was picked: the film is done.
    if (!controls.lapsing()) stopRecording();
    else if (counts) takePicture(now);
  }
  async function takePicture(now) {
    const mine = rec;
    const { film, canvas } = mine;
    film.due = false;
    try {
      const view = viewNow();
      if ((film.count && film.count % LAYERS_PICTURES === 0) || view !== film.view || mine.layers?.inScene !== Boolean(hub.scene)) {
        film.view = view;
        await snapBackground();
        if (rec !== mine) return;
        now = undefined; // (frames have gone by)
      }
      drawPicture(now);
      film.maker.add(canvas);
      recordHint.textContent = hint(film.count / RECORD_FPS);
      await film.maker.room();
      film.now += film.step;
      film.due = true;
    } catch (err) {
      console.warn('Film failed:', err);
      if (rec === mine) stopRecording();
    }
  }
  Object.assign(hub, { filmDrawn });
  // In real time.
  function recordFrame(now) {
    if (!rec) return;
    drawPicture(now);
    recordHint.textContent = hint((performance.now() - rec.startedAt) / 1000);
    // The day has gone by: the film is done.
    if (!controls.lapsing()) {
      stopRecording();
      return;
    }
    requestAnimationFrame(recordFrame);
  }
  function stopRecording() {
    if (!rec) return;
    const { film, recorder, type, chunks, name } = rec;
    rec = null; // ends the frame and background loops
    if (film) {
      film.maker.finish().then((blob) => save(blob, `${name}.mp4`), (err) => {
        console.warn('Film failed:', err);
        save(null);
      });
    } else if (recorder) {
      recorder.addEventListener('stop', () => save(chunks.length ? new Blob(chunks, { type: type.split(';')[0] }) : null, `${name}.${type.startsWith('video/mp4') ? 'mp4' : 'webm'}`));
      if (recorder.state !== 'inactive') recorder.stop();
    }
    if (controls.lapsing()) controls.stopLapse();
    recordButton.setAttribute('aria-pressed', 'false');
    wrap.classList.remove('recording');
    recordHint.hidden = true;
  }
  function save(blob, name) {
    if (!blob) {
      showToast(tr('The video came out empty.'));
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    showToast(tr('Video saved'));
  }
  recordButton.addEventListener('click', () => (rec ? stopRecording() : startRecording()));
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.key === 'v' || e.key === 'V') (rec ? stopRecording() : startRecording());
  });
}
