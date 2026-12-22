// The geographic layers use the same local OSM extract as the street tiles.
// Only the visible station blocks and major roads get drawing geometry.
import { makePath, pointAlong } from '../model/path.js';
import { dayType, hourOf, geohash5 } from '../sim/roadgraph.js';

const MOST = 700; // buildings drawn, the tallest
const ns = 'http://www.w3.org/2000/svg';
const node = (tag, cls) => {
  const el = document.createElementNS(ns, tag);
  el.setAttribute('class', cls);
  return el;
};

export function seasonFor(month) {
  return ['winter', 'spring', 'summer', 'fall'][Math.floor(month % 12 / 3)];
}

export function createCity(svg, bounds, traffic, options, state) {
  const { project, unproject, metresPerUnit: unit } = bounds;
  const skyline = node('g', 'city-blocks');
  svg.querySelector('.places').before(skyline);
  // A mapped building may also have its own detailed landmark model.
  const models = [...svg.querySelectorAll('.lm-model')].map(m => [+m.dataset.x, +m.dataset.y]);
  // The point the buildings' meters are counted from: the middle of the city, for short numbers.
  const [ox, oy] = project(28.98, 41.03);
  const origin = { x: ox, y: oy };
  const data = {};
  let scene;
  let routes = [];
  let cached = null;
  function load(key, url) {
    if (key in data) return;
    data[key] = null;
    fetch(url).then((r) => {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(({ items }) => {
      data[key] = items;
      if (key === 'roads') {
        for (const points of items) {
          // (each point after the first is written as its difference from the one before)
          for (let i = 4; i < points.length; i++) points[i] += points[i - 2];
          let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
          for (let i = 2; i < points.length; i += 2) {
            west = Math.min(west, points[i]);
            east = Math.max(east, points[i]);
            south = Math.min(south, points[i + 1]);
            north = Math.max(north, points[i + 1]);
          }
          points.box = { west, east, south, north };
        }
      }
      if (scene) update(...scene);
    }).catch((err) => console.warn('City layer unavailable', key, err));
  }

  function roadPath(road) {
    const pts = [];
    for (let i = 2; i < road.length; i += 2) pts.push(project(road[i]/1e5, road[i+1]/1e5));
    return makePath(pts);
  }

  function update(box, upp, tilt) {
    scene = [box, upp, tilt];
    // Reuse the padded scene during vehicle tracking and short pans.
    const key = [upp, tilt, options.cars, options.buildings, !!data.roads, !!data.blocks].join('/');
    if (cached?.key === key && box.x0 >= cached.x0 && box.x1 <= cached.x1 &&
        box.y0 >= cached.y0 && box.y1 <= cached.y1) return;
    const padX = (box.x1-box.x0)*.1, padY = (box.y1-box.y0)*.1;
    cached = box = {key, x0: box.x0-padX, x1: box.x1+padX, y0: box.y0-padY, y1: box.y1+padY};
    const mpp = upp * unit;
    routes = [];
    skyline.replaceChildren();
    if (options.cars && mpp <= 14) {
      load('roads', 'data/arterials.json');
      const [w,n] = unproject(box.x0, box.y0);
      const [e,s] = unproject(box.x1, box.y1);
      for (const road of data.roads ?? []) {
        const b = road.box;
        if (b.east < w*1e5 || b.west > e*1e5 || b.north < s*1e5 || b.south > n*1e5) continue;
        const path = (road.path ??= roadPath(road));
        const speeds = traffic?.cells[geohash5(road[3]/1e5, road[2]/1e5)] ?? traffic?.city;
        routes.push({ path, fast: road[0], oneWay: road[1], seed: road[2] % 97 / 97,
          speeds, max: speeds ? Math.max(1, ...speeds.flat()) : 1 });
      }
    }
    svg.classList.toggle('has-road-traffic', routes.length > 0);
    if (!tilt || !options.buildings || mpp > 6) return;
    load('blocks', 'data/buildings.json');
    const visible = [];
    const pad = 650 / unit;
    for (const [lng, lat, rings] of data.blocks ?? []) {
      const [x,y] = project(lng,lat);
      if (x < box.x0-pad || x > box.x1+pad || y < box.y0-pad || y > box.y1+pad) continue;
      for (const ring of rings) {
        const cx = x + ring[1]/unit, cy = y - ring[2]/unit;
        if (cx < box.x0-20 || cx > box.x1+20 || cy < box.y0-20 || cy > box.y1+40) continue;
        if (ring[0] < 3*mpp) continue;
        visible.push({x, y, ring, cy});
      }
    }
    if (visible.length > MOST) {
      visible.sort((a,b) => b.ring[0]-a.ring[0]);
      visible.length = MOST;
    }
    // Back to front. The rail network, station labels and gates stay above the roofs.
    visible.sort((a,b) => a.cy-b.cy);
    const near = mpp < 2.4;
    const shapes = visible.map(({x, y, ring}) => {
      const shape = (ring.shape ??= buildingShape((x-origin.x)*unit, (y-origin.y)*unit, ring));
      if (near) shape.windows ??= windowPath(shape, ring);
      shape.base ??= ring[0] >= 20 && models.some(([mx,my]) => Math.hypot(shape.cx-(mx-origin.x)*unit, shape.cy-(my-origin.y)*unit) < 12);
      return shape;
    });
    const fragment = document.createDocumentFragment();
    for (const layer of layersOf(shapes)) {
      // (by station: a path across the whole view is painted again for every tile of it)
      const parts = new Map();
      for (const shape of layer) {
        const key = `${shape.ox}/${shape.oy}/${shape.base}`;
        if (parts.has(key)) parts.get(key).push(shape);
        else parts.set(key, [shape]);
      }
      for (const part of parts.values()) fragment.append(blockNode(part, near));
    }
    skyline.append(fragment);
  }

  // One group for buildings that don't overlap on screen: a path for all their roofs, one for
  // all their lit walls… A path each came to 3,300 of them in the centre, painted every frame.
  function blockNode(shapes, near) {
    const g = node('g', shapes[0].base ? 'building landmark-base' : 'building');
    g.setAttribute('transform', `translate(${origin.x} ${origin.y}) scale(${1/unit})`);
    for (const [cls, key] of [['foot-shadow','shadow'],['wall-dark','dark'],['wall-light','light'],...(near ? [['lit-windows','windows']] : []),['roof','roof']]) {
      const d = shapes.map((shape) => shape[key]).join('');
      if (!d) continue;
      const path = node('path', cls);
      path.setAttribute('d', d);
      g.append(path);
    }
    return g;
  }

  function draw({ctx, view, width, height, colors, alpha, toScreen}) {
    if (!routes.length || !options.cars || view.upp * unit > 14) return;
    const { time, motion, night, visible } = state();
    if (!visible) return;
    const day = dayType(time), hour = hourOf(time);
    const k = Math.max(.55, Math.min(2.3, 1.9 / (view.upp * unit)));
    ctx.save();
    let budget = width < 700 ? 260 : 650;
    for (const {path, fast, oneWay, seed, speeds, max} of routes) {
      const speed = speeds ? Math.max(.24, speeds[day][hour]/max) : .7;
      const length = path.length * unit;
      const count = Math.max(1, Math.floor(length / ((fast ? 115 : 165) * (.55 + speed))));
      const phase = seed + motion * .001 * (fast ? 21 : 13) * speed / length;
      for (let i = 0; i < count * (oneWay ? 1 : 2); i++) {
        const reverse = i >= count;
        const f = (phase + i/count + (reverse ? .31 : 0)) % 1;
        const p = pointAlong(path, reverse ? 1-f : f);
        const [x,y] = toScreen(p.x,p.y);
        if (x < -10 || x > width+10 || y < -10 || y > height+10) continue;
        const a = p.angle*Math.PI/180 + (reverse ? Math.PI : 0);
        ctx.save();
        ctx.translate(x,y);
        ctx.rotate(a);
        ctx.scale(k,k);
        if (!oneWay) ctx.translate(0, 1.4);
        ctx.globalAlpha = alpha * Math.min(1, Math.min(f, 1-f)*length/28) * .88;
        ctx.fillStyle = colors.dark ? '#96979c' : '#626973';
        ctx.fillRect(-2,-.85,4,1.7);
        ctx.fillStyle = '#ff493a';
        ctx.fillRect(-2.8,-1,1.6,2);
        ctx.fillStyle = '#fff1be';
        ctx.fillRect(1,-1,2,2);
        if (night > .05) {
          ctx.globalAlpha *= night * .4;
          ctx.fillRect(2,-1.5,5,3);
          ctx.fillStyle = '#ff4b37';
          ctx.fillRect(-5,-1.4,3,2.8);
        }
        ctx.restore();
        if (--budget === 0) break;
      }
      if (!budget) break;
    }
    ctx.restore();
  }
  return { update, draw };
}

// Puts shapes (back to front) in layers to draw one after the other, each as far back as it
// can go: none overlaps another of its layer, and what it covers is in a layer before it.
export function layersOf(shapes) {
  const layers = [];
  shapes.forEach((shape, i) => {
    let at = 0;
    for (let j = 0; j < i; j++) {
      const other = shapes[j];
      if (other.layer >= at && shape.x0 < other.x1 && shape.x1 > other.x0 && shape.y0 < other.y1 && shape.y1 > other.y0) at = other.layer+1;
    }
    shape.layer = at;
    (layers[at] ??= []).push(shape);
  });
  return layers;
}

const m = (v) => Math.round(v*10)/10;

// A building as SVG path data, in meters east and south of the origin its station is at (ox, oy)
// from, with the box it covers. Its height is projected into the map plane for the CSS
// rotateX(52deg), like the vehicle walls. ring: [height, east, north, east, north, …].
export function buildingShape(ox, oy, [h,...ring]) {
  const rise = Math.round(h * Math.tan(52*Math.PI/180));
  const sx = rise*.22, sy = rise*.95-rise;
  const n = ring.length/2;
  let area = 0, cx = 0, cy = 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i+2)%ring.length;
    area += ring[i]*ring[j+1] - ring[j]*ring[i+1];
    const a = ox+ring[i], b = oy-ring[i+1];
    cx += a/n;
    cy += b/n;
    x0 = Math.min(x0, a);
    x1 = Math.max(x1, a+sx);
    y0 = Math.min(y0, b-rise);
    y1 = Math.max(y1, b, b+sy);
  }
  let roof = '', shadow = '', light = '', dark = '';
  const faces = []; // the walls seen, for their windows
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i+2)%ring.length;
    const a = ox+ring[i], b = oy-ring[i+1], dx = ring[j]-ring[i], dy = ring[i+1]-ring[j+1];
    roof += `${i ? 'L' : 'M'}${m(a)} ${m(b-rise)}`;
    shadow += `${i ? 'L' : 'M'}${m(a+sx)} ${m(b+sy)}`;
    if (dx*area <= 0) continue;
    const wall = `M${m(a)} ${m(b)}l${dx} ${dy}v-${rise}l${-dx} ${-dy}Z`;
    if (dy/dx < 0) dark += wall;
    else light += wall;
    if (Math.abs(dx) > 6) faces.push([i, a, b, dx, dy]);
  }
  // (a meter around for the edges' strokes)
  return { ox, oy, cx, cy, rise, faces, dark, light, roof: roof+'Z', shadow: shadow+'Z', x0: x0-1, y0: y0-1, x1: x1+1, y1: y1+1 };
}

function windowPath({ faces, rise }, [h]) {
  let d = '';
  for (const [i, a, b, dx, dy] of faces) {
    for (let f = 4; f < rise-2; f += 5) {
      if ((f+h+i)%3) d += `M${m(a)} ${m(b-f)}l${dx} ${dy}`;
    }
  }
  return d;
}
