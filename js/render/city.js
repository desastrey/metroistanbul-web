// The major roads' traffic: cars along the roads in view, as fast and as many as the hour's traffic
// has them. And the buildings near the stations, for the 3D view (gl/buildings.js), fetched when it
// first shows them.
//
// createCity(svg, bounds, traffic, options, state) -> { update(box, upp), draw(env), solid(env),
//   buildings(ready) }: draw with a 2D canvas, solid for the 3D view (as extras.js); buildings: their
//   data, or null until they are here, when ready() is called
import { makePath, pointAlong } from '../model/path.js';
import { dayType, hourOf, geohash5 } from '../sim/roadgraph.js';

const CARS_TO = 14; // metres a pixel: further out than this there are no cars

export function seasonFor(month) {
  return ['winter', 'spring', 'summer', 'fall'][Math.floor(month % 12 / 3)];
}

export function createCity(svg, bounds, traffic, options, state) {
  const { project, unproject, metresPerUnit: unit } = bounds;
  const data = {}; // 'roads' | 'blocks' -> what the file has, null while it comes
  let scene;
  let routes = [];
  let cached = null;
  function load(key, url, ready) {
    if (key in data) return;
    data[key] = null;
    fetch(url).then((r) => {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(({ items }) => {
      data[key] = items;
      ready?.();
    }).catch((err) => console.warn('City layer unavailable', key, err));
  }
  function readRoads() {
    for (const points of data.roads) {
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
    if (scene) update(...scene);
  }

  function roadPath(road) {
    const pts = [];
    for (let i = 2; i < road.length; i += 2) pts.push(project(road[i]/1e5, road[i+1]/1e5));
    return makePath(pts);
  }

  function update(box, upp) {
    scene = [box, upp];
    // Reuse the padded scene during vehicle tracking and short pans.
    const key = [upp, options.cars, !!data.roads].join('/');
    if (cached?.key === key && box.x0 >= cached.x0 && box.x1 <= cached.x1 &&
        box.y0 >= cached.y0 && box.y1 <= cached.y1) return;
    const padX = (box.x1-box.x0)*.1, padY = (box.y1-box.y0)*.1;
    cached = box = {key, x0: box.x0-padX, x1: box.x1+padX, y0: box.y0-padY, y1: box.y1+padY};
    routes = [];
    if (options.cars && upp * unit <= CARS_TO) {
      load('roads', 'data/arterials.json', readRoads);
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
  }

  // The cars in view: put(x, y, the way it goes, how big, opacity, a number of its own, beside its
  // road's middle), at most `budget` of them.
  function each({ view, width, height, alpha, toScreen }, { time, motion }, budget, put) {
    const day = dayType(time), hour = hourOf(time);
    const k = Math.max(.55, Math.min(2.3, 1.9 / (view.upp * unit)));
    routes.forEach(({path, fast, oneWay, seed, speeds, max}, r) => {
      if (budget <= 0) return;
      const speed = speeds ? Math.max(.24, speeds[day][hour]/max) : .7;
      const length = path.length * unit;
      const count = Math.max(1, Math.floor(length / ((fast ? 115 : 165) * (.55 + speed))));
      const phase = seed + motion * .001 * (fast ? 21 : 13) * speed / length;
      for (let i = 0; i < count * (oneWay ? 1 : 2) && budget > 0; i++) {
        const reverse = i >= count;
        const f = (phase + i/count + (reverse ? .31 : 0)) % 1;
        const p = pointAlong(path, reverse ? 1-f : f);
        const [x,y] = toScreen(p.x,p.y);
        if (x < -10 || x > width+10 || y < -10 || y > height+10) continue;
        const a = p.angle*Math.PI/180 + (reverse ? Math.PI : 0);
        put(x, y, a, k, alpha * Math.min(1, Math.min(f, 1-f)*length/28), (r * 7 + i * 13) % 97 / 97, oneWay ? 0 : 1.4 * k);
        budget--;
      }
    });
  }
  const shown = (view) => routes.length && options.cars && view.upp * unit <= CARS_TO;

  function draw(env) {
    const { ctx, view, width, colors } = env;
    if (!shown(view)) return;
    const now = state();
    if (!now.visible) return;
    const { night } = now;
    ctx.save();
    each(env, now, width < 700 ? 260 : 650, (x, y, a, k, alpha, own, aside) => {
      ctx.save();
      ctx.translate(x,y);
      ctx.rotate(a);
      ctx.translate(0, aside);
      ctx.scale(k,k);
      ctx.globalAlpha = alpha * .88;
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
    });
    ctx.restore();
  }
  function solid(env) {
    if (!shown(env.view)) return;
    const now = state();
    if (!now.visible) return;
    each(env, now, env.screen.w < 700 ? 420 : 1100, (x, y, a, k, alpha, own, aside) => {
      env.put.car(...env.at(x - Math.sin(a) * aside, y + Math.cos(a) * aside), a, k, alpha, own, now.night);
    });
  }
  return {
    update, draw, solid,
    buildings(ready) {
      load('blocks', 'data/buildings.json', ready);
      return data.blocks;
    },
  };
}
