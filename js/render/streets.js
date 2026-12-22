// The streets on the standard and clean maps, zoomed in (basemap.js layers with `render`):
// tiles drawn by a worker (streets.worker.js) from data/streets.bin (tools/build_streets.py,
// OpenStreetMap), in the colours of the map's theme (css: --street-*).
//
// createStreets(svg) -> { render(z, x, y, part, size, { bitmap }) -> Promise<object URL | null>,
//   cancel(z, x, y, part), available }: null where the tile has no streets; the caller revokes
//   the URL when it drops the tile. part: 'ground' (under the sea) or 'bridges' (over it).
//   bitmap: an ImageBitmap instead of a URL (the 3D view, gl/tiles.js).
//   available: false where workers can't draw (no OffscreenCanvas): no streets then.

const URL_DATA = new URL('../../data/streets.bin', import.meta.url).href;

export function createStreets(svg) {
  const available = typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined';
  let worker = null;
  let next = 1;
  const pending = new Map(); // id -> resolve
  const ids = new Map(); // "z/x/y/part" -> id, while being drawn

  function start() {
    if (worker || !available) return worker;
    try {
      worker = new Worker(new URL('./streets.worker.js', import.meta.url), { type: 'module' });
    } catch {
      return null;
    }
    worker.addEventListener('message', ({ data }) => {
      const done = pending.get(data.id);
      pending.delete(data.id);
      done?.(data.bitmap ?? (data.blob ? URL.createObjectURL(data.blob) : null));
    });
    worker.addEventListener('error', (e) => {
      e.preventDefault?.();
      for (const done of pending.values()) done(null);
      pending.clear();
    });
    return worker;
  }

  // The theme's colours, read from the map (css), per class: [street, edge, thin stroke].
  function palette() {
    const cs = getComputedStyle(svg);
    const get = (name) => cs.getPropertyValue(name).trim();
    return [0, 1, 2, 3].map((c) => {
      const k = ['motorway', 'major', 'major', 'street'][c];
      return [get(`--street-${k}`), get(`--street-${k}-edge`), get(`--street-${k}-thin`)];
    });
  }

  function render(z, x, y, part, size, { bitmap = false } = {}) {
    if (!start()) return Promise.resolve(null);
    const id = next++;
    const key = `${z}/${x}/${y}/${part}`;
    ids.set(key, id);
    return new Promise((resolve) => {
      pending.set(id, (url) => {
        if (ids.get(key) === id) ids.delete(key);
        resolve(url);
      });
      worker.postMessage({ id, z, x, y, size, part, bitmap, palette: palette(), url: URL_DATA });
    });
  }

  function cancel(z, x, y, part) {
    const key = `${z}/${x}/${y}/${part}`;
    const id = ids.get(key);
    if (id === undefined) return;
    ids.delete(key);
    worker?.postMessage({ cancel: id });
    const done = pending.get(id);
    pending.delete(id);
    done?.(null);
  }

  return { render, cancel, available };
}
