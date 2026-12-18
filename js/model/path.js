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
