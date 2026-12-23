// The map as the page shows it, as pictures to draw on a canvas: for the saved picture and the video
// (app/recording.js).
//
// A browser draws a page's elements on a canvas only as the picture of an SVG that holds a copy of them.
// The copy here takes the page's own stylesheet along, so the elements go in as they are (a library that
// wrote every style of every element into it took seconds each time). What such an SVG can't be trusted
// with, the pictures inside it (Safari draws it before they are there), is left out of it: the map is cut
// into the parts before, between and after its pictures (relief, land cover, tiles), and those are drawn
// on the canvas themselves.
//
// createPagePicture(wrap) -> {
//   map(): layers of the map under the vehicles, over(): of what lies over them (the names), page(skip):
//     of the rest of the page over the map, without the elements that have one of the classes in skip;
//     each a promise of a list of layers
//   draw(g, layers, k): on a canvas's context, k canvas pixels to one of the page's
// }

const SVG_NS = 'http://www.w3.org/2000/svg';
const STROKE = 30; // px, more than half of the widest: not counted in an element's box
const PATIENCE = 8000; // ms for a picture to be made (now and then Safari never says it is), and
const TRIES = 3; // … how many times it is tried

const readAsUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    Object.assign(reader, { onload: () => resolve(reader.result), onerror: () => reject(reader.error) });
    reader.readAsDataURL(blob);
  });

function loaded(src, anonymous = false) {
  const once = () =>
    new Promise((resolve, reject) => {
      const image = new Image();
      if (anonymous) image.crossOrigin = 'anonymous';
      const late = setTimeout(() => reject(new Error('A picture took too long')), PATIENCE);
      image.onload = () => {
        clearTimeout(late);
        resolve(image);
      };
      image.onerror = () => {
        clearTimeout(late);
        reject(new Error('A picture could not be read'));
      };
      image.src = src;
    });
  let tries = once();
  for (let i = 1; i < TRIES; i++) tries = tries.catch(once);
  return tries;
}

export function createPagePicture(wrap) {
  const stage = wrap.querySelector('.stage');
  const root = document.documentElement;

  // ---- The page's styles, with its fonts written in (a picture loads no files) ----
  let styles = null;
  const ownStyles = () => (styles ??= (async () => {
    // (the file itself: written out from its rules, a border with a color of ours in it is lost)
    const sheets = [...document.styleSheets].map((s) => s.href).filter((href) => href?.startsWith(location.origin));
    const text = await Promise.all(sheets.map(async (href) => {
      let css = await (await fetch(href)).text();
      for (const [whole, file] of [...css.matchAll(/url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/g)]) {
        const res = await fetch(new URL(file, href));
        css = css.replace(whole, `url(${await readAsUrl(await res.blob())})`);
      }
      return css;
    }));
    const still = '*, *::before, *::after { animation: none !important; transition: none !important; }';
    const el = document.createElementNS(SVG_NS, 'style');
    el.textContent = [...text, still].join('\n');
    return new XMLSerializer().serializeToString(el);
  })().catch((err) => {
    styles = null; // (asked for again the next time)
    throw err;
  }));

  // An SVG the size of the map, as a picture. `inside`: elements, in the map's box and under its classes.
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const made = new Map(); // the last ones: what is in it -> promise of the picture (the names seldom change)
  async function pictureOf(inside, html) {
    const [w, h] = [wrap.clientWidth, wrap.clientHeight];
    const out = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({ width: w, height: h, viewBox: `0 0 ${w} ${h}`, class: root.className, 'data-theme': root.dataset.theme ?? (dark.matches ? 'dark' : 'light') })) out.setAttribute(k, v);
    const body = getComputedStyle(document.body);
    out.setAttribute('style', `${root.getAttribute('style') ?? ''}; font: ${body.font}; line-height: ${parseFloat(body.lineHeight) / parseFloat(body.fontSize) || 1.4}; color: ${body.color}`);
    let box;
    if (html) {
      const frame = document.createElementNS(SVG_NS, 'foreignObject');
      frame.setAttribute('width', w);
      frame.setAttribute('height', h);
      box = wrap.cloneNode(false);
      box.setAttribute('style', `${box.getAttribute('style') ?? ''}; position: absolute; inset: 0; width: ${w}px; height: ${h}px; background: none`);
      frame.append(box);
      out.append(frame);
    } else {
      box = document.createElementNS(SVG_NS, 'g');
      box.setAttribute('class', wrap.className);
      out.append(box);
    }
    box.append(...inside);
    const text = new XMLSerializer().serializeToString(out);
    const at = text.indexOf('>') + 1;
    const whole = text.slice(0, at) + (await ownStyles()) + text.slice(at);
    if (!made.has(whole)) {
      if (made.size > 5) made.delete(made.keys().next().value);
      made.set(whole, draw(whole, html).catch((err) => {
        made.delete(whole);
        throw err;
      }));
    }
    return made.get(whole);
  }
  async function draw(whole, html) {
    // (with a page's elements in it only a data: address leaves the canvas readable)
    if (html) return loaded(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(whole)}`);
    const url = URL.createObjectURL(new Blob([whole], { type: 'image/svg+xml' }));
    try {
      return await loaded(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // ---- An SVG of the page (the map, or the one over the vehicles) in parts ----
  const pictures = new Map(); // the map's own: href -> promise of the Image
  function pictureAt(href) {
    if (!pictures.has(href)) {
      if (pictures.size > 300) pictures.clear();
      pictures.set(href, loaded(href, /^https?:/.test(href)).catch(() => null));
    }
    return pictures.get(href);
  }
  // Hidden, or out of view.
  function unseen(node, box) {
    if (!node.getClientRects().length) return true;
    const r = node.getBoundingClientRect();
    return r.right < box.left - STROKE || r.left > box.right + STROKE || r.bottom < box.top - STROKE || r.top > box.bottom + STROKE;
  }
  async function partsOf(svg) {
    const box = wrap.getBoundingClientRect();
    const layers = []; // promises, in order
    const above = []; // the elements being gone through, from the svg down: { node, copy (in the part begun) }
    const defs = [...svg.children].filter((n) => n.localName === 'defs');
    let part = null;
    const copyOf = () => {
      if (!part) {
        part = svg.cloneNode(false);
        part.append(...defs.map((d) => d.cloneNode(true)));
      }
      let to = part;
      for (const a of above) {
        if (!a.copy) to.append((a.copy = a.node.cloneNode(false)));
        to = a.copy;
      }
      return to;
    };
    const close = () => {
      if (part) layers.push(pictureOf([part]).then((image) => ({ image })));
      part = null;
      for (const a of above) a.copy = null;
    };
    const opacityOf = (node) => {
      let a = 1;
      for (let n = node; n && n !== wrap; n = n.parentElement) a *= Number(getComputedStyle(n).opacity);
      return a;
    };
    const visit = (node) => {
      if (['defs', 'title', 'desc'].includes(node.localName)) return;
      if (node.localName === 'image') {
        const href = node.getAttribute('href');
        const alpha = opacityOf(node);
        if (!href || !alpha || unseen(node, box)) return;
        close();
        const m = node.getScreenCTM();
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((a) => Number(node.getAttribute(a)));
        const { mixBlendMode: blend } = getComputedStyle(node);
        const place = [m.a, m.b, m.c, m.d, m.e - box.left, m.f - box.top];
        layers.push(pictureAt(href).then((image) => image && { image, alpha, blend, place, at: [x, y, w, h] }));
        return;
      }
      if (node.localName === 'clipPath' || node.localName.endsWith('Gradient') || node.localName === 'pattern') return void copyOf().append(node.cloneNode(true));
      if (unseen(node, box)) return;
      if (node.localName === 'g' && node.childElementCount) {
        above.push({ node, copy: null });
        for (const child of node.children) visit(child);
        above.pop();
      } else if (node.localName !== 'g') copyOf().append(node.cloneNode(true));
    };
    for (const child of svg.children) visit(child);
    close();
    return (await Promise.all(layers)).filter(Boolean);
  }

  // ---- The rest of the page over the map ----
  async function page(skip) {
    const copy = (node) => {
      if (node.nodeType !== Node.ELEMENT_NODE) return node.cloneNode(true);
      if (node instanceof HTMLCanvasElement || skip.some((c) => node.classList.contains(c))) return null;
      const css = getComputedStyle(node);
      if (css.display === 'none' || css.visibility === 'hidden') return null;
      if (node instanceof SVGElement) return node.cloneNode(true);
      const out = node.cloneNode(false);
      out.append(...[...node.childNodes].map(copy).filter(Boolean));
      return out;
    };
    const inside = [...wrap.children].filter((n) => n !== stage).map(copy).filter(Boolean);
    return inside.length ? [{ image: await pictureOf(inside, true) }] : [];
  }

  return {
    map: () => partsOf(stage.querySelector('.map:not(.map-overlay)')),
    over: () => partsOf(stage.querySelector('.map-overlay')),
    page,
    draw(g, layers, k) {
      for (const { image, alpha = 1, blend = 'normal', place, at } of layers) {
        g.save();
        g.globalAlpha = alpha;
        if (blend !== 'normal') g.globalCompositeOperation = blend;
        if (place) {
          g.setTransform(...place.map((v) => v * k));
          g.drawImage(image, ...at);
        } else g.drawImage(image, 0, 0, wrap.clientWidth * k, wrap.clientHeight * k);
        g.restore();
      }
    },
  };
}
