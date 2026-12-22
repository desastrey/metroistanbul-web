// Web Worker drawing the streets (data/streets.bin, tools/build_streets.py) into map tiles for
// the standard and clean map styles (streets.js, basemap.js): a web-Mercator tile as a PNG with
// the streets on a clear ground, or nothing where it has none.
//
// Messages in:  { id, z, x, y, size (px), part ('ground': the streets, under the sea; 'bridges':
//                 the bridges, over it), palette, bitmap }  →  out: { id, blob }, or with bitmap
//                 { id, bitmap }, the drawing itself for the 3D view (null: nothing there)
//               { cancel: id } — a tile no longer wanted, if it hasn't been drawn yet.
// The file is fetched with the first tile asked for.

let data = null; // { s, w, cell, rows, cols, cells: [{ kind: Uint8Array, start: Uint32Array, lat, lng: Int32Array, box }] }
let loading = null;
const queue = [];
const cancelled = new Set();
let busy = false;

function parse(buf) {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'ST01') throw new Error('not a streets file');
  const s = view.getFloat64(4, true);
  const w = view.getFloat64(12, true);
  const cell = view.getFloat64(20, true);
  const rows = view.getUint32(28, true);
  const cols = view.getUint32(32, true);
  let i = 36;
  const v = () => {
    let x = 0;
    let shift = 0;
    let b;
    do {
      b = bytes[i++];
      x += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80);
    return x;
  };
  const z = () => {
    const x = v();
    return x % 2 ? -(x + 1) / 2 : x / 2;
  };
  const cells = [];
  for (let c = 0; c < rows * cols; c++) {
    const r = Math.floor(c / cols);
    const q = c % cols;
    let lat = Math.round((s + r * cell) * 1e5);
    let lng = Math.round((w + q * cell) * 1e5);
    const pieces = v();
    const kind = new Uint8Array(pieces);
    const start = new Uint32Array(pieces + 1);
    const lats = [];
    const lngs = [];
    const box = [Infinity, Infinity, -Infinity, -Infinity]; // s, w, n, e in 1e-5 degrees
    for (let p = 0; p < pieces; p++) {
      kind[p] = v();
      const n = v();
      start[p] = lats.length;
      for (let k = 0; k < n; k++) {
        lat += z();
        lng += z();
        lats.push(lat);
        lngs.push(lng);
        if (lat < box[0]) box[0] = lat;
        if (lng < box[1]) box[1] = lng;
        if (lat > box[2]) box[2] = lat;
        if (lng > box[3]) box[3] = lng;
      }
    }
    start[pieces] = lats.length;
    cells.push({ kind, start, lat: Int32Array.from(lats), lng: Int32Array.from(lngs), box });
  }
  return { s, w, cell, rows, cols, cells };
}

// Widths in px of a 256 px tile by class (0 motorways and trunk roads, 1 primary and secondary,
// 2 tertiary, 3 residential and pedestrian streets) and zoom; 0: not drawn. Under THIN px a
// street is one plain stroke, from there a white street with an edge.
const WIDTHS = {
  13: [1.4, 1.0, 0, 0],
  14: [2.2, 1.7, 1.3, 0.8],
  15: [3.2, 2.6, 2.1, 1.4],
  16: [4.8, 4, 3.3, 2.6],
  17: [7.5, 6.5, 5.5, 4.2],
  18: [12, 10, 8.5, 7],
};
const THIN = 1.6;

const tileLat = (y, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;

function draw({ z, x, y, size, part, palette: pal, bitmap }) {
  const widths = WIDTHS[Math.min(18, z)];
  if (!widths || !data) return null;
  const n = 2 ** z;
  const scale = size / 256;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = tileLat(y, n);
  const south = tileLat(y + 1, n);
  // (a street just outside still reaches in by half its width)
  const pad = ((east - west) * 12) / 256;
  const bx = [(south - pad) * 1e5, (west - pad) * 1e5, (north + pad) * 1e5, (east + pad) * 1e5];
  const r0 = Math.max(0, Math.floor((south - pad - data.s) / data.cell) - 1);
  const r1 = Math.min(data.rows - 1, Math.floor((north + pad - data.s) / data.cell) + 1);
  const q0 = Math.max(0, Math.floor((west - pad - data.w) / data.cell) - 1);
  const q1 = Math.min(data.cols - 1, Math.floor((east + pad - data.w) / data.cell) + 1);
  const bridges = part === 'bridges';
  // Each class's pieces in the tile, as Path2D in its pixels.
  const paths = [null, null, null, null];
  const X = (lng) => ((lng / 1e5 - west) / (east - west)) * size;
  const k = size * n;
  const yNorth = ((1 - Math.log(Math.tan((north * Math.PI) / 180) + 1 / Math.cos((north * Math.PI) / 180)) / Math.PI) / 2) * k;
  const Y = (lat) => {
    const r = (lat / 1e5) * (Math.PI / 180);
    return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * k - yNorth;
  };
  let any = false;
  for (let r = r0; r <= r1; r++) {
    for (let q = q0; q <= q1; q++) {
      const c = data.cells[r * data.cols + q];
      if (c.box[0] > bx[2] || c.box[2] < bx[0] || c.box[1] > bx[3] || c.box[3] < bx[1]) continue;
      for (let p = 0; p < c.kind.length; p++) {
        const kind = c.kind[p];
        if ((kind & 1) !== (bridges ? 1 : 0)) continue;
        const cls = kind >> 1;
        if (!widths[cls]) continue;
        const a = c.start[p];
        const b = c.start[p + 1];
        // (a piece wholly outside the tile is skipped)
        let s0 = Infinity, w0 = Infinity, n0 = -Infinity, e0 = -Infinity;
        for (let i = a; i < b; i++) {
          if (c.lat[i] < s0) s0 = c.lat[i];
          if (c.lat[i] > n0) n0 = c.lat[i];
          if (c.lng[i] < w0) w0 = c.lng[i];
          if (c.lng[i] > e0) e0 = c.lng[i];
        }
        if (s0 > bx[2] || n0 < bx[0] || w0 > bx[3] || e0 < bx[1]) continue;
        const path = (paths[cls] ??= new Path2D());
        path.moveTo(X(c.lng[a]), Y(c.lat[a]));
        for (let i = a + 1; i < b; i++) path.lineTo(X(c.lng[i]), Y(c.lat[i]));
        any = true;
      }
    }
  }
  if (!any) return null;
  const canvas = new OffscreenCanvas(size, size);
  const g = canvas.getContext('2d');
  g.lineCap = 'round';
  g.lineJoin = 'round';
  // The smallest first, each class's edge then its street: a wider road passes over the
  // streets it meets.
  for (let cls = 3; cls >= 0; cls--) {
    const path = paths[cls];
    if (!path) continue;
    const wpx = widths[cls];
    const [fill, edge, thin] = pal[cls];
    if (wpx < THIN) {
      g.strokeStyle = thin;
      g.lineWidth = wpx * scale;
      g.stroke(path);
      continue;
    }
    g.strokeStyle = edge;
    g.lineWidth = (wpx + Math.max(1.4, wpx * 0.3)) * scale;
    g.stroke(path);
    g.strokeStyle = fill;
    g.lineWidth = wpx * scale;
    g.stroke(path);
  }
  return bitmap ? canvas.transferToImageBitmap() : canvas.convertToBlob({ type: 'image/png' });
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      // (the newest first: the view the map is at now)
      const job = queue.pop();
      if (cancelled.delete(job.id)) continue;
      let picture = null;
      try {
        picture = await draw(job);
      } catch {
        picture = null;
      }
      if (job.bitmap) self.postMessage({ id: job.id, bitmap: picture }, picture ? [picture] : []);
      else self.postMessage({ id: job.id, blob: picture });
    }
    cancelled.clear(); // (ids cancelled after they were drawn)
  } finally {
    busy = false;
  }
}

self.addEventListener('message', ({ data: msg }) => {
  if (msg.cancel !== undefined) {
    cancelled.add(msg.cancel);
    return;
  }
  queue.push(msg);
  if (!loading) {
    loading = fetch(msg.url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
      .then((buf) => {
        data = parse(buf);
      })
      .catch(() => {
        data = null;
      });
  }
  loading.then(pump);
});
