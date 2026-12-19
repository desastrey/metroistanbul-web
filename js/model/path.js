// Polylines with arc-length lookup, for moving trains along real track shapes.

// pts: [[x, y], ...] (at least 2 points)
export function makePath(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return { pts, cum, length: cum[cum.length - 1] };
}

// Point and heading (degrees, SVG orientation) at fraction f (0..1) of the path.
export function pointAlong(path, f) {
  const { pts, cum, length } = path;
  const target = Math.min(Math.max(f, 0), 1) * length;
  // Binary search for the piece containing `target`.
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid;
    else hi = mid;
  }
  const [x1, y1] = pts[lo];
  const [x2, y2] = pts[hi];
  const piece = cum[hi] - cum[lo] || 1;
  const t = (target - cum[lo]) / piece;
  return {
    x: x1 + (x2 - x1) * t,
    y: y1 + (y2 - y1) * t,
    angle: (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI,
  };
}

// A line's track with its corners rounded, for drawing: the data has a point every few hundred
// metres, and straight pieces between them made every line angular close up. segs: one polyline
// per stretch between stations ([[x, y], ...], the next starting where one ends); returns the
// same, each piece a curve through its two points. Every point of the data, so every station,
// stays on the line; a turn sharper than SHARP (a train reversing) stays a corner.
const SHARP = -0.2; // cosine between the ways in and out
const PER_TURN = 7; // degrees of turn per step of a curve
export function smoothSegs(segs, loop = false) {
  const pts = [];
  const ends = []; // index in pts of each stretch's last point
  segs.forEach((seg, i) => {
    for (const p of i ? seg.slice(1) : seg) pts.push(p);
    ends.push(pts.length - 1);
  });
  const n = pts.length;
  if (n < 3) return segs;
  const way = (a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    return len ? [dx / len, dy / len, len] : null;
  };
  const ways = pts.slice(1).map((p, i) => way(pts[i], p)); // way i: point i to i + 1
  // The direction through each point: between the ways in and out, nearer the shorter one's.
  const through = pts.map((_, i) => {
    const into = ways[i - 1] ?? (i === 0 && loop ? ways[n - 2] : null);
    const out = ways[i] ?? (i === n - 1 && loop ? ways[0] : null);
    if (!into || !out || into[0] * out[0] + into[1] * out[1] < SHARP) return null;
    const x = into[0] * out[2] + out[0] * into[2];
    const y = into[1] * out[2] + out[1] * into[2];
    const len = Math.hypot(x, y);
    return len ? [x / len, y / len] : null;
  });
  const pieces = ways.map((w, i) => {
    const [a, b] = [pts[i], pts[i + 1]];
    if (!w) return [b];
    const from = through[i] ?? w;
    const to = through[i + 1] ?? w;
    const angle = (u) => (Math.acos(Math.min(1, Math.max(-1, u[0] * w[0] + u[1] * w[1]))) * 180) / Math.PI;
    const steps = Math.min(12, Math.ceil((angle(from) + angle(to)) / PER_TURN));
    if (steps < 2) return [b];
    const h = w[2] / 3;
    const c1 = [a[0] + from[0] * h, a[1] + from[1] * h];
    const c2 = [b[0] - to[0] * h, b[1] - to[1] * h];
    const out = [];
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      out.push([0, 1].map((d) => u * u * u * a[d] + 3 * u * u * t * c1[d] + 3 * u * t * t * c2[d] + t * t * t * b[d]));
    }
    out.push(b);
    return out;
  });
  return ends.map((end, i) => {
    const start = i ? ends[i - 1] : 0;
    return [pts[start], ...pieces.slice(start, end).flat()];
  });
}
