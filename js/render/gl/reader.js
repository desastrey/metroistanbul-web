// The layers of the SVG map (js/render/mapRenderer.js and the others that add to it) read for the 3D
// view: their strokes, fills, circles, pictures, texts and signs, as the page's css has them now. So
// whatever a part of the app draws on the map is in the 3D view too, without knowing about it.
//
// createReader() -> { begin(), look(el), read(layer, out) }

import { rgba } from './gl.js';

const NONE = [0, 0, 0, 0];
const px = (text) => parseFloat(text) || 0;

// Path data as lists of points: [{ points: [x, y, x, y, …], closed }]. Curves in short steps.
export function pathPoints(d) {
  const out = [];
  let cur = null;
  let [x, y, x0, y0] = [0, 0, 0, 0];
  const go = (nx, ny) => {
    if (!cur) out.push((cur = { points: [x, y], closed: false }));
    cur.points.push(nx, ny);
    [x, y] = [nx, ny];
  };
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  let i = 0;
  let cmd = '';
  const n = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd >= 'a';
    const [ox, oy] = rel ? [x, y] : [0, 0];
    switch (cmd.toUpperCase()) {
      case 'M': {
        [x, y] = [ox + n(), oy + n()];
        [x0, y0] = [x, y];
        cur = null;
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L': go(ox + n(), oy + n()); break;
      case 'H': go(ox + n(), y); break;
      case 'V': go(x, oy + n()); break;
      case 'Q': {
        const [ax, ay, bx, by, cx, cy] = [x, y, ox + n(), oy + n(), ox + n(), oy + n()];
        for (let k = 1; k <= 16; k++) {
          const t = k / 16;
          go((1 - t) ** 2 * ax + 2 * (1 - t) * t * bx + t * t * cx, (1 - t) ** 2 * ay + 2 * (1 - t) * t * by + t * t * cy);
        }
        break;
      }
      case 'C': {
        const [ax, ay, bx, by, cx, cy, ex, ey] = [x, y, ox + n(), oy + n(), ox + n(), oy + n(), ox + n(), oy + n()];
        for (let k = 1; k <= 16; k++) {
          const t = k / 16;
          const u = 1 - t;
          go(u ** 3 * ax + 3 * u * u * t * bx + 3 * u * t * t * cx + t ** 3 * ex, u ** 3 * ay + 3 * u * u * t * by + 3 * u * t * t * cy + t ** 3 * ey);
        }
        break;
      }
      case 'Z':
        if (cur) cur.closed = true;
        [x, y] = [x0, y0];
        cur = null;
        break;
      default: i++; // (nothing on the map uses the others)
    }
  }
  return out;
}

const numbers = (text) => (text.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);

const TITLE = /<title>[^]*?<\/title>/g; // (each has its own: not to be seen)

export function createReader() {
  let looks = new Map(); // what tells two elements' css apart -> their look (within one reading)

  // How the page draws an element: null when it doesn't.
  function look(el, where = '') {
    const key = `${where}>${el.tagName}.${el.getAttribute('class')}|${el.getAttribute('style')}|${el.getAttribute('stroke')}|${el.getAttribute('fill')}|${el.getAttribute('opacity')}|${el.getAttribute('stroke-width')}|${el.getAttribute('stroke-dasharray')}|${el.getAttribute('stroke-opacity')}|${el.getAttribute('fill-opacity')}|${el.getAttribute('data-line')}|${el.getAttribute('pathLength')}`;
    let l = looks.get(key);
    if (l !== undefined) return l;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') l = null;
    else {
      // (with a pathLength the dash is the line drawing itself: ui/intro.js, historyLayer.js)
      const grows = el.hasAttribute('pathLength');
      const dash = grows || cs.strokeDasharray === 'none' ? [] : numbers(cs.strokeDasharray);
      const fade = (c, a) => (a === 1 || !c[3] ? c : [c[0], c[1], c[2], c[3] * a]);
      l = {
        key,
        alpha: px(cs.opacity),
        fill: cs.fill.startsWith('url') ? NONE : fade(rgba(cs.fill), px(cs.fillOpacity)),
        paint: cs.fill.startsWith('url') ? cs.fill : null,
        stroke: fade(rgba(cs.stroke), px(cs.strokeOpacity)),
        width: px(cs.strokeWidth),
        fixed: cs.vectorEffect === 'non-scaling-stroke',
        round: cs.strokeLinecap === 'round',
        dash: dash.length ? [dash[0], dash[1] ?? dash[0]] : null,
        grows,
        blend: cs.mixBlendMode,
        filter: cs.filter,
        bigger: cs.transform === 'none' || !cs.transform ? 1 : new DOMMatrix(cs.transform).a,
      };
      if (l.alpha <= 0) l = null;
    }
    looks.set(key, l);
    return l;
  }

  // ---- A sign (a group kept the same size on the screen) painted as a picture
  function painter(g) {
    const steps = [];
    const visit = (el, alpha) => {
      if (el.tagName === 'title' || el.classList.contains('lm-name')) return; // (labels.js writes the landmarks' names)
      const cs = getComputedStyle(el);
      if (cs.display === 'none') return;
      const a = alpha * px(cs.opacity);
      if (a <= 0) return;
      const t = el !== g && el.transform?.baseVal.numberOfItems ? el.transform.baseVal.consolidate().matrix : null;
      if (t) steps.push((c) => (c.save(), c.transform(t.a, t.b, t.c, t.d, t.e, t.f)));
      if (el.tagName === 'g') for (const child of el.children) visit(child, a);
      else {
        const [fill, stroke] = [cs.fill, cs.stroke];
        const width = px(cs.strokeWidth);
        const at = (k) => Number(el.getAttribute(k)) || 0;
        const some = (c) => c !== 'none' && rgba(c)[3] > 0;
        if (el.tagName === 'text') {
          const text = el.textContent;
          const font = `${cs.fontStyle === 'italic' ? 'italic ' : ''}${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
          const align = { start: 'left', middle: 'center', end: 'right' }[cs.textAnchor] ?? 'left';
          steps.push((c) => {
            c.font = font;
            c.textAlign = align;
            c.textBaseline = 'alphabetic';
            c.lineJoin = 'round';
            c.globalAlpha = a;
            if (some(stroke) && width) {
              c.strokeStyle = stroke;
              c.lineWidth = width;
              c.strokeText(text, at('x'), at('y'));
            }
            if (some(fill)) {
              c.fillStyle = fill;
              c.fillText(text, at('x'), at('y'));
            }
          });
        } else {
          const p = new Path2D(el.tagName === 'path' ? el.getAttribute('d') : undefined);
          if (el.tagName === 'circle') p.arc(at('cx'), at('cy'), at('r'), 0, 2 * Math.PI);
          else if (el.tagName === 'rect') {
            const [x, y, w, h] = [at('x'), at('y'), at('width'), at('height')];
            const r = Math.min(at('rx'), w / 2, h / 2);
            p.moveTo(x + r, y);
            p.arcTo(x + w, y, x + w, y + h, r);
            p.arcTo(x + w, y + h, x, y + h, r);
            p.arcTo(x, y + h, x, y, r);
            p.arcTo(x, y, x + w, y, r);
            p.closePath();
          } else if (el.tagName === 'line') {
            p.moveTo(at('x1'), at('y1'));
            p.lineTo(at('x2'), at('y2'));
          }
          const cap = cs.strokeLinecap;
          steps.push((c) => {
            c.globalAlpha = a;
            if (some(fill)) {
              c.fillStyle = fill;
              c.fill(p);
            }
            if (some(stroke) && width) {
              c.strokeStyle = stroke;
              c.lineWidth = width;
              c.lineCap = cap;
              c.lineJoin = 'round';
              c.stroke(p);
            }
          });
        }
      }
      if (t) steps.push((c) => c.restore());
    };
    visit(g, 1);
    return steps.length ? (c) => steps.forEach((s) => s(c)) : null;
  }
  const signs = new Map(); // how a sign is drawn -> { paint, box }
  // (a landmark's without its name)
  function box(g) {
    const name = g.querySelector('.lm-name');
    return (name ? g.firstElementChild : g).getBBox();
  }
  let era = 0; // counts how often the css may have changed
  // A sign as an item for sprites.js, standing at (x, y); scale: its size (1: as drawn).
  function sign(g, x, y, scale, alpha) {
    const key = `${era}|${g.getAttribute('class')}|${g.parentNode?.getAttribute?.('class')}|${g.innerHTML.replace(TITLE, '')}`;
    let s = signs.get(key);
    if (!s) {
      const paint = painter(g);
      const b = box(g);
      if (signs.size > 3000) signs.clear();
      signs.set(key, (s = { key: `s|${key}`, paint, x: b.x - 3, y: b.y - 3, w: b.width + 6, h: b.height + 6 }));
    }
    if (!s.paint || s.w > 420 || s.h > 200) return null;
    const { w, h } = s;
    return {
      id: `${g.getAttribute('class')}|${x.toFixed(2)}|${y.toFixed(2)}`,
      x, y, w: w * scale, h: h * scale, dx: (s.x + w / 2) * scale, dy: (s.y + h / 2) * scale, alpha,
      key: `${s.key}|${scale.toFixed(2)}`,
      paint: (c) => {
        c.scale(scale, scale);
        c.translate(-(s.x + w / 2), -(s.y + h / 2));
        s.paint(c);
      },
    };
  }

  // Everything a layer has, given to out:
  //   stroke(rings, look, alpha, scale of its widths, el), fill(rings, look, alpha, el),
  //   circle(x, y, r (map units), look, alpha, el, whether it is as big on the ground as drawn),
  //   picture(href, [x, y, w, h], alpha), text(el, look, alpha), sign(g, item)
  // upp: map units a pixel the layer was drawn for.
  function read(layer, out, upp) {
    const visit = (el, where, alpha, m) => {
      const tag = el.tagName;
      if (tag === 'title' || tag === 'defs' || el.getAttribute('visibility') === 'hidden') return;
      const l = look(el, where);
      if (!l) return;
      const a = alpha * l.alpha;
      const put = m ? (pts) => {
        const q = new Array(pts.length);
        for (let i = 0; i < pts.length; i += 2) {
          q[i] = m.a * pts[i] + m.c * pts[i + 1] + m.e;
          q[i + 1] = m.b * pts[i] + m.d * pts[i + 1] + m.f;
        }
        return q;
      } : (pts) => pts;
      const at = (k) => Number(el.getAttribute(k)) || 0;
      const shape = (rings, closed) => {
        if ((l.fill[3] || l.paint) && closed !== false) out.fill(rings.map((r) => put(r.points)), l, a, el);
        if (l.stroke[3] && l.width) out.stroke(rings.map((r) => ({ points: put(r.points), closed: r.closed })), l, a, m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1, el);
      };
      if (tag === 'g') {
        if (el.firstElementChild?.classList.contains('halo')) {
          out.text?.(el, l, a);
          return;
        }
        const t = el.transform.baseVal.numberOfItems ? el.transform.baseVal.consolidate().matrix : null;
        if (t && !el.classList.contains('platform-fixtures')) {
          const item = sign(el, t.e, t.f, Math.hypot(t.a, t.b) / upp, alpha); // (its own opacity is painted in)
          if (item) out.sign?.(el, item);
          return;
        }
        const next = t ?? m;
        const inside = `${where}>g.${el.getAttribute('class')}`;
        for (const child of el.children) visit(child, inside, a, next);
      } else if (tag === 'polyline' || tag === 'polygon') {
        const points = numbers(el.getAttribute('points') ?? '');
        if (points.length > 3) shape([{ points, closed: tag === 'polygon' }], tag === 'polygon');
      } else if (tag === 'line') shape([{ points: [at('x1'), at('y1'), at('x2'), at('y2')], closed: false }], false);
      else if (tag === 'path') {
        const d = el.getAttribute('d');
        if (d) shape(pathPoints(d));
      } else if (tag === 'circle') {
        const [x, y] = put([at('cx'), at('cy')]);
        out.circle(x, y, at('r') * (m ? Math.hypot(m.a, m.b) : 1), l, a, el, Boolean(m));
      } else if (tag === 'rect') {
        const [x, y, w, h] = [at('x'), at('y'), at('width'), at('height')];
        shape([{ points: [x, y, x + w, y, x + w, y + h, x, y + h], closed: true }]);
      } else if (tag === 'image') {
        const href = el.getAttribute('href');
        if (href) out.picture?.(href, [at('x'), at('y'), at('width'), at('height')], a);
      } else if (tag === 'text') out.text?.(el, l, a);
    };
    visit(layer, '', 1, null);
  }

  return {
    look,
    read,
    // The css may be another than at the last reading.
    begin() {
      looks = new Map();
      era++;
      signs.clear();
    },
  };
}
