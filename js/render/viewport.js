// Zoom and pan by rewriting the SVG viewBox.
// State: top-left world corner (x, y) and zoom as world units per screen pixel (upp).
// Supports mouse wheel, drag, double-click, two-finger pinch and +/-/0 keys.
//
// Redrawing the whole map (coastline, hundreds of lines and stations) for every finger
// movement is too slow on phones. So while a gesture or animation is running, the map
// already drawn is only moved and scaled with a CSS transform (done by the graphics chip),
// at most once per frame; when it ends the viewBox is set and the map redrawn sharp once
// ("settled"). onChange(upp, zoom, settled, ended) runs every frame; the expensive parts
// (station sizes, names, line offsets) only need to follow when settled. A gesture that
// zooms or pans far is also drawn sharp along the way (the preview would get too blurry or
// show blank edges): settled, but not ended — what can wait for the end (map tiles of a
// new zoom level) waits.

// Closest zoom: this many metres per screen pixel (~40 m across the scale bar), so how
// close you can get doesn't depend on the window size. Without metresPerUnit, falls back
// to MAX_ZOOM_IN times the "fit whole network" zoom.
const MIN_METRES_PER_PX = 0.4;
const MAX_ZOOM_IN = 40;
const ANIM_MS = 320; // duration of button/keyboard/fit/center animations

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const easeOutCubic = (t) => 1 - (1 - t) ** 3;
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const MAX_ZOOM_OUT = 1.25; // beyond this the edges of the coastline data would show
const SETTLE_MS = 160; // a wheel gesture counts as finished after this long without events
const MAX_PREVIEW_SCALE = 2.5; // redraw sharp mid-gesture once the preview is scaled this much

// metresPerUnit: metres per world unit (from projectStations), for the zoom-in limit.
// onHome(): the 0 key (and the app's own button) go back to the opening view.
// onResize(): runs when the map's size changes; return true if it set the view itself.
// panLimit: { minX, minY, maxX, maxY } world box the view can't be moved out of (the
// edges of the screen stop at its edges; a view wider than it stays centred on it).
export function createViewport(svg, { onChange, onInteract, onHome = null, onResize = null, metresPerUnit = null, panLimit = null } = {}) {
  let x = 0;
  let y = 0;
  let upp = 1;
  let fitUpp = 1;
  let bounds = null;
  let dragging = false;
  let moved = false; // true if the current/last gesture panned or zoomed; suppresses the click that follows

  const minUpp = () => (metresPerUnit ? MIN_METRES_PER_PX / metresPerUnit : fitUpp / MAX_ZOOM_IN);

  // The map's size and position, measured when it changes (not on every pointer move:
  // reading layout in the middle of a gesture is slow).
  // The map may sit in a "stage" that is tilted in 3D (the 3D view): sizes come from the
  // untransformed layout, and screen points are mapped back onto the tilted plane (toLocal).
  const stage = svg.parentElement?.classList.contains('stage') ? svg.parentElement : null;
  let box = null;
  let tilt = null; // { m: DOMMatrix, ox, oy } while the stage is transformed
  const measure = () => {
    const r = (stage ? stage.parentElement : svg).getBoundingClientRect();
    // Size from the stage (an HTML box the map fills) when there is one: Safari's clientWidth
    // on an <svg> can be its default 300×150 instead of the laid-out size, which framed the
    // opening view for a tiny map and left Istanbul in the top-left corner.
    const el = stage ?? svg;
    box = { w: Math.max(el.clientWidth || r.width, 1), h: Math.max(el.clientHeight || r.height, 1), left: r.left, top: r.top };
    tilt = null;
    if (stage) {
      const cs = getComputedStyle(stage);
      if (cs.transform && cs.transform !== 'none') {
        const [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat);
        tilt = { m: new DOMMatrix(cs.transform), ox, oy };
      }
    }
    return box;
  };
  stage?.addEventListener('transitionend', () => measure());
  // Client (screen) point -> point on the map plane, in map pixels from its top-left.
  // With a 3D tilt: solve which plane point (u, v) the stage's matrix projects onto it.
  function toLocal(clientX, clientY) {
    const { left, top } = size();
    const px = clientX - left;
    const py = clientY - top;
    if (!tilt) return [px, py];
    const { m, ox, oy } = tilt;
    const sx = px - ox;
    const sy = py - oy;
    // screen = (X / W, Y / W) with X = a u + c v + e, Y = b u + d v + f, W = p u + q v + w.
    const a11 = m.m11 - sx * m.m14;
    const a12 = m.m21 - sx * m.m24;
    const b1 = sx * m.m44 - m.m41;
    const a21 = m.m12 - sy * m.m14;
    const a22 = m.m22 - sy * m.m24;
    const b2 = sy * m.m44 - m.m42;
    const det = a11 * a22 - a12 * a21 || 1e-9;
    return [(b1 * a22 - a12 * b2) / det + ox, (a11 * b2 - a21 * b1) / det + oy];
  }
  const size = () => box ?? measure();

  // Farthest zoom: MAX_ZOOM_OUT times the whole network, and never so far that the screen
  // is wider or taller than panLimit (blank strips beside the map on a wide window).
  function maxUpp() {
    let m = fitUpp * MAX_ZOOM_OUT;
    if (panLimit) {
      const { w, h } = size();
      m = Math.min(m, (panLimit.maxX - panLimit.minX) / w, (panLimit.maxY - panLimit.minY) / h);
    }
    return Math.max(m, minUpp());
  }

  // Top-left corner (cx, cy) for a view at `u` units per pixel, moved back inside panLimit.
  function clampView(cx, cy, u) {
    if (!panLimit) return [cx, cy];
    const { w, h } = size();
    const along = (v, span, lo, hi) => (span >= hi - lo ? (lo + hi) / 2 - span / 2 : Math.min(Math.max(v, lo), hi - span));
    return [along(cx, w * u, panLimit.minX, panLimit.maxX), along(cy, h * u, panLimit.minY, panLimit.maxY)];
  }
  window.addEventListener('scroll', () => (box = null), { passive: true });

  // Units per pixel at which `b` fits the map as it is now. The zoom level (1 = whole
  // network) is measured against this, so it follows the map's size: measured once at
  // start-up it would be wrong whenever the map was still being laid out then (a top bar
  // that hadn't folded into its menu yet), making everything look zoomed in.
  const pad = 0.06;
  function fitFor(b, { w, h }) {
    const bw = (b.maxX - b.minX) * (1 + 2 * pad) || 1;
    const bh = (b.maxY - b.minY) * (1 + 2 * pad) || 1;
    return Math.max(bw / w, bh / h);
  }

  // What the viewBox shows now (the last sharp drawing); the preview transform maps it
  // to the current view.
  let drawn = null; // { x, y, upp }
  let previewing = false;
  let unfinished = false; // drawn sharp in the middle of a gesture, not since it ended

  function settle(ended = true) {
    const { w, h } = size();
    if (bounds) fitUpp = fitFor(bounds, { w, h });
    svg.setAttribute('viewBox', `${x} ${y} ${w * upp} ${h * upp}`);
    drawn = { x, y, upp };
    unfinished = !ended;
    if (previewing) {
      previewing = false;
      svg.style.transform = '';
      svg.classList.remove('previewing');
    }
    svg.classList.remove('bleed');
    // zoom: 1 = whole network fits, 2 = twice as close, ...
    onChange?.(upp, fitUpp / upp, true, ended);
  }

  function preview() {
    if (!drawn) return settle();
    const s = drawn.upp / upp;
    if (s > MAX_PREVIEW_SCALE || s < 1 / MAX_PREVIEW_SCALE) return settle(false);
    // A point p on screen in the drawn map shows world x = drawn.x + p * drawn.upp; it now
    // belongs at (world - x) / upp.
    const tx = (drawn.x - x) / upp;
    const ty = (drawn.y - y) / upp;
    // Moved far enough that blank edges would show: draw the new area.
    const { w, h } = size();
    if (Math.abs(tx) > w * 0.25 || Math.abs(ty) > h * 0.25) return settle(false);
    if (!previewing) {
      previewing = true;
      svg.classList.add('previewing');
    }
    svg.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    onChange?.(upp, fitUpp / upp, false, false);
  }

  // At most one update per frame; `full` asks for a sharp redraw.
  let raf = 0;
  let wantFull = false;
  function requestRender(full) {
    wantFull ||= full;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const f = wantFull;
      wantFull = false;
      if (f) settle();
      else preview();
    });
  }
  // A gesture moved the view: preview now, redraw sharp once it has been still for a moment.
  let settleTimer = 0;
  function moving() {
    requestRender(false);
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (pointers.size === 0) requestRender(true);
    }, SETTLE_MS);
  }
  // Immediate sharp redraw (resize, jumps without animation).
  function apply() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    wantFull = false;
    settle();
  }

  // ---- Smooth transitions: animate the view centre linearly and the zoom in log space.
  let anim = null;
  function cancelAnimation() {
    if (anim) cancelAnimationFrame(anim.raf);
    anim = null;
  }
  function animateTo(tx, ty, tupp, ms = ANIM_MS, ease = easeOutCubic) {
    cancelAnimation();
    tupp = Math.min(tupp, maxUpp());
    [tx, ty] = clampView(tx, ty, tupp);
    const { w, h } = size();
    if (ms <= 0 || reducedMotion()) {
      x = tx;
      y = ty;
      upp = tupp;
      apply();
      return;
    }
    const from = { cx: x + (w * upp) / 2, cy: y + (h * upp) / 2, lu: Math.log(upp) };
    const to = { cx: tx + (w * tupp) / 2, cy: ty + (h * tupp) / 2, lu: Math.log(tupp) };
    const start = performance.now();
    const step = () => {
      // performance.now(), not the frame's timestamp: that can be earlier than `start`,
      // which ran the animation backwards (and rapid zoom clicks then compounded it).
      const t = ease(Math.min(1, Math.max(0, (performance.now() - start) / ms)));
      upp = Math.exp(from.lu + (to.lu - from.lu) * t);
      const cx = from.cx + (to.cx - from.cx) * t;
      const cy = from.cy + (to.cy - from.cy) * t;
      const s = size();
      // Clamped every frame: between two views inside the pan limit, the zoom-out of a
      // long flight could still show past its edge for a moment.
      [x, y] = clampView(cx - (s.w * upp) / 2, cy - (s.h * upp) / 2, upp);
      if (t < 1) {
        preview();
        anim.raf = requestAnimationFrame(step);
      } else {
        anim = null;
        settle();
      }
    };
    anim = { raf: requestAnimationFrame(step) };
  }

  function fit(b = bounds, { animate = false } = {}) {
    if (!b) return;
    bounds = b;
    const { w, h } = size();
    fitUpp = fitFor(b, { w, h });
    const tx = (b.minX + b.maxX) / 2 - (w * fitUpp) / 2;
    const ty = (b.minY + b.maxY) / 2 - (h * fitUpp) / 2;
    animateTo(tx, ty, fitUpp, animate ? ANIM_MS : 0);
  }

  // Show area `b` (world bounds) as large as fits, without changing what zoom 1 means
  // (that stays the whole network). top / right / bottom: screen pixels covered by panels.
  // Returns the view it goes to (as getView gives it).
  function frame(b, { animate = false, top = 0, right = 0, bottom = 0 } = {}) {
    const { w, h } = size();
    const aw = Math.max(1, w - right);
    const ah = Math.max(1, h - top - bottom);
    const target = Math.min(fitFor(b, { w: aw, h: ah }), maxUpp());
    const tx = (b.minX + b.maxX) / 2 - (aw * target) / 2;
    const ty = (b.minY + b.maxY) / 2 - (top + ah / 2) * target;
    animateTo(tx, ty, target, animate ? ANIM_MS * 2 : 0);
    const [vx, vy] = clampView(tx, ty, target);
    return { cx: vx + (w * target) / 2, cy: vy + (h * target) / 2, zoom: fitUpp / target };
  }

  // Target view for zooming by `factor` (>1 = in) keeping screen point (px, py) fixed.
  function zoomTarget(px, py, factor) {
    const next = Math.min(Math.max(upp / factor, minUpp()), maxUpp());
    const wx = x + px * upp;
    const wy = y + py * upp;
    const [cx, cy] = clampView(wx - px * next, wy - py * next, next);
    return { x: cx, y: cy, upp: next };
  }

  // Immediate zoom (wheel, pinch).
  function zoomAt(px, py, factor) {
    cancelAnimation();
    ({ x, y, upp } = zoomTarget(px, py, factor));
    moving();
  }

  // Animated zoom (buttons, keyboard, double-click).
  function zoomSmooth(px, py, factor) {
    const t = zoomTarget(px, py, factor);
    animateTo(t.x, t.y, t.upp);
  }

  function zoomCenter(factor) {
    const { w, h } = size();
    zoomSmooth(w / 2, h / 2, factor);
  }

  function panBy(dx, dy) {
    cancelAnimation();
    [x, y] = clampView(x - dx * upp, y - dy * upp, upp);
    moving();
  }

  // ---- Mouse wheel ----
  // How much one wheel event zooms. A mouse wheel's notch is a fixed step: browsers report it
  // very differently in deltaY (Chrome ~100 px, Safari ~4 px, which made zooming crawl in
  // Safari), but as wheelDelta ±120 alike. Trackpad scrolls and pinches (ctrlKey) come as
  // many small pixel deltas and zoom in proportion.
  const NOTCH_ZOOM = 0.25; // log-zoom per mouse-wheel notch (~28%)
  function wheelFactor(e) {
    const wd = e.wheelDeltaY ?? 0;
    if (!e.ctrlKey && wd !== 0 && wd % 120 === 0) return Math.exp((wd / 120) * NOTCH_ZOOM);
    if (e.deltaMode === 1) return Math.exp(-e.deltaY * 0.08); // lines (Firefox mouse wheel)
    return Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.003));
  }
  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const [lx, ly] = toLocal(e.clientX, e.clientY);
      zoomAt(lx, ly, wheelFactor(e));
      onInteract?.();
    },
    { passive: false },
  );

  svg.addEventListener('dblclick', (e) => {
    const [lx, ly] = toLocal(e.clientX, e.clientY);
    zoomSmooth(lx, ly, e.shiftKey ? 0.5 : 2);
    onInteract?.();
  });

  // ---- Drag and pinch (pointer events cover mouse, pen and touch) ----
  const pointers = new Map();
  let lastPinch = null;

  const pinchState = () => {
    const [a, b] = [...pointers.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (pointers.size === 0) moved = false;
    cancelAnimation();
    measure(); // a gesture starts: where the map is now
    const [lx, ly] = toLocal(e.clientX, e.clientY);
    pointers.set(e.pointerId, { x: lx, y: ly, startX: e.clientX, startY: e.clientY });
    if (pointers.size === 2) lastPinch = pinchState();
  });

  svg.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    // Positions on the map plane (so dragging follows the finger in the 3D view too).
    const [lx, ly] = toLocal(e.clientX, e.clientY);
    const dx = lx - p.x;
    const dy = ly - p.y;
    p.x = lx;
    p.y = ly;

    if (pointers.size === 1) {
      if (!dragging && Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > 3) {
        dragging = moved = true;
        svg.setPointerCapture(e.pointerId);
        svg.classList.add('dragging');
        onInteract?.();
      }
      if (dragging) panBy(dx, dy);
    } else if (pointers.size === 2 && lastPinch) {
      const now = pinchState();
      panBy(now.cx - lastPinch.cx, now.cy - lastPinch.cy);
      zoomAt(now.cx, now.cy, now.dist / lastPinch.dist);
      lastPinch = now;
      dragging = moved = true;
      onInteract?.();
    }
  });

  const release = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size < 2) lastPinch = null;
    if (pointers.size === 0) {
      dragging = false;
      svg.classList.remove('dragging');
      if (previewing || unfinished) requestRender(true); // the gesture ended: draw it sharp
    }
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);

  // ---- Keyboard ----
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') zoomCenter(1.5);
    else if (e.key === '-' || e.key === '_') zoomCenter(1 / 1.5);
    else if (e.key === '0') (onHome ? onHome() : fit(bounds, { animate: true }));
    else return;
    onInteract?.();
  });

  // On resize the visible area changes (the view keeps its scale); the zoom level is
  // measured again against the new size (apply).
  // Until the user has moved the map, onResize may put the opening view back instead: the
  // map can be measured before the page has its final layout, and keeping that view's
  // top-left corner would leave Istanbul in a corner of the screen.
  // The size the view was set for (the first observer call compares against it too).
  let lastSize = { ...size() };
  new ResizeObserver(() => {
    const { w, h } = measure();
    if (lastSize && (lastSize.w !== w || lastSize.h !== h) && onResize?.()) {
      lastSize = { w, h };
      return;
    }
    lastSize = { w, h };
    // A wider window may now see past the pan limit: zoom in and move back inside.
    upp = Math.min(upp, maxUpp());
    [x, y] = clampView(x, y, upp);
    apply();
  }).observe(stage ?? svg);

  return {
    fit,
    frame,
    zoomIn: () => zoomCenter(1.5),
    zoomOut: () => zoomCenter(1 / 1.5),
    isDragging: () => dragging,
    unitsPerPixel: () => upp,
    // The map's size in pixels as last measured (no layout read).
    size: () => ({ ...size() }),
    // Screen (client) coordinates -> world coordinates.
    toWorld(clientX, clientY) {
      const [lx, ly] = toLocal(clientX, clientY);
      return { x: x + lx * upp, y: y + ly * upp };
    },
    // The stage was tilted or flattened: measure again once it has settled.
    remeasure: measure,
    // World point -> { x, y } on screen (relative to the map's box) and `scale`, how much
    // things there are shrunk by the 3D view's perspective (1 when flat).
    toScreen(wx, wy) {
      const lx = (wx - x) / upp;
      const ly = (wy - y) / upp;
      if (!tilt) return { x: lx, y: ly, scale: 1 };
      const { m, ox, oy } = tilt;
      const p = m.transformPoint(new DOMPoint(lx - ox, ly - oy, 0, 1));
      return { x: p.x / p.w + ox, y: p.y / p.w + oy, scale: 1 / p.w };
    },
    isTilted: () => Boolean(tilt),
    // Whether the gesture that produced the current click was a pan/pinch.
    didMove: () => moved,
    // Pan so world point (wx, wy) sits at the given fraction of the screen, keeping zoom.
    // Animate to world point (wx, wy) at `zoomLevel` (1 = whole network), placed at
    // fraction (fx, fy) of the screen.
    // smooth: ease in and out (slow camera moves) instead of a quick start.
    flyTo(wx, wy, zoomLevel, fx = 0.5, fy = 0.5, ms = 520, { smooth = false } = {}) {
      const { w, h } = size();
      const target = Math.min(Math.max(fitUpp / zoomLevel, minUpp()), maxUpp());
      animateTo(wx - w * target * fx, wy - h * target * fy, target, ms, smooth ? easeInOutCubic : easeOutCubic);
    },
    // Centre of the view in world coordinates and zoom (1 = whole network).
    // Top-left world corner and world units per screen pixel (for drawing over the map).
    origin() {
      return { x, y, upp };
    },
    // The world rectangle on show, grown by `margin` (a share of its size) on every side.
    visibleBox(margin = 0) {
      const { w, h } = size();
      const mx = w * upp * margin;
      const my = h * upp * margin;
      return { x0: x - mx, y0: y - my, x1: x + w * upp + mx, y1: y + h * upp + my };
    },
    getView() {
      const { w, h } = size();
      return { cx: x + (w * upp) / 2, cy: y + (h * upp) / 2, zoom: fitUpp / upp };
    },
    centerOn(wx, wy, fx = 0.5, fy = 0.5) {
      const { w, h } = size();
      animateTo(wx - w * upp * fx, wy - h * upp * fy, upp);
    },
    // Keep world point (wx, wy) at fraction (fx, fy) of the screen, every frame (following
    // a train): moves the drawn map cheaply, redrawing it when it has moved far or stops.
    // The point standing still (a train at a station, a passenger who has arrived) is not a
    // move: calling moving() every frame anyway put the sharp redraw off for ever, and the
    // map stayed a shifted picture with blank strips where it had moved from.
    // While it pans like this the map is drawn past its edges (.bleed: what lies beyond the
    // last sharp drawing shows instead of a blank strip, until the next redraw).
    panTo(wx, wy, fx = 0.5, fy = 0.5) {
      if (anim || pointers.size) return; // a fly-to or the user's own gesture comes first
      const { w, h } = size();
      const [nx, ny] = clampView(wx - w * upp * fx, wy - h * upp * fy, upp);
      if (Math.abs(nx - x) < upp * 0.02 && Math.abs(ny - y) < upp * 0.02) return;
      [x, y] = [nx, ny];
      if (!svg.classList.contains('bleed')) svg.classList.add('bleed');
      moving();
    },
    isAnimating: () => Boolean(anim),
  };
}
