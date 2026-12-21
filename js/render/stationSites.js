// Actual OSM features near each station. Keep these in geographic coordinates:
// a diagram or a travel-time map deliberately moves the stations.
import { t } from '../ui/i18n.js';

function svgNode(name, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

export function createStationSites(svg, sites, network, bounds, select) {
  const layer = svgNode('g', { class: 'station-sites' });
  svg.querySelector('.stations').before(layer);
  const { project, metresPerUnit } = bounds;
  const items = [];
  const gates = new Map();
  let focused = null;
  function focus(point) {
    gates.get(focused)?.classList.remove('is-focused');
    focused = point && [point.lng, point.lat].join(',');
    gates.get(focused)?.classList.add('is-focused');
  }
  for (const [id, site] of Object.entries(sites)) {
    const station = network.stations.get(id);
    if (!station) continue;
    const [x, y] = project(station.lng, station.lat);
    items.push({ station, site, x, y });
  }

  function draw({ x0, x1, y0, y1 }, upp, hidden) {
    layer.replaceChildren();
    gates.clear();
    if (upp * metresPerUnit > 3) return;
    const pad = 320 / metresPerUnit;
    for (const { station, site, x, y } of items) {
      if (x < x0 - pad || x > x1 + pad || y < y0 - pad || y > y1 + pad || station.lines.every((l) => hidden.has(l))) continue;
      for (const path of site.platforms) {
        const closed = path[0][0] === path.at(-1)[0] && path[0][1] === path.at(-1)[1];
        const coords = path.map(([lng, lat]) => project(lng, lat));
        const points = coords.map((p) => p.join(',')).join(' ');
        const deck = svgNode(closed ? 'polygon' : 'polyline', { class: 'site-platform', points });
        layer.append(deck);
        const edge = deck.cloneNode();
        edge.setAttribute('class', 'platform-edge');
        layer.append(edge);
        if (upp * metresPerUnit < 1.6) {
          // Place illustrative benches and canopy lights along the longest straight section.
          let length = 0, angle = 0, mx = 0, my = 0;
          let area = 0;
          for (let i = 1; i < coords.length; i++) {
            const [a,b] = coords[i-1], [c,d] = coords[i];
            area += a*d - b*c;
            const distance = Math.hypot(c-a,d-b);
            if (distance <= length) continue;
            length = distance;
            angle = Math.atan2(d-b,c-a)*180/Math.PI;
            mx = (a+c)/2;
            my = (b+d)/2;
          }
          const span = length * metresPerUnit;
          if (span < 16) continue;
          const offset = closed ? Math.sign(area) * 2.4 : 0;
          const fixtures = svgNode('g', { class: 'platform-fixtures',
            transform: `translate(${mx} ${my}) rotate(${angle}) scale(${1/metresPerUnit}) translate(0 ${offset})` });
          const n = Math.min(12, Math.ceil(span/22));
          for (let i = 0; i < n; i++) {
            const x = span*((i+.5)/n-.5);
            fixtures.append(svgNode('rect', { x: x-2, y: -.8, width: 4, height: 1.6, rx: .35 }),
              svgNode('circle', { cx: x+3.5, cy: 0, r: .75 }));
          }
          layer.append(fixtures);
        }
      }
      site.entrances.forEach(([lng, lat, ref, name]) => {
        const [gx, gy] = project(lng, lat);
        const g = svgNode('g', { class: 'site-gate', transform: `translate(${gx} ${gy}) scale(${upp})` });
        const key = [lng, lat].join(',');
        gates.set(key, g);
        if (key === focused) g.classList.add('is-focused');
        const title = svgNode('title', {});
        title.textContent = [t('Entrance'), ref, name].filter(Boolean).join(' · ');
        if (upp * metresPerUnit < .8) {
          const stairs = svgNode('g', { class: 'gate-steps' });
          stairs.append(svgNode('rect', { x: -6, y: 6, width: 12, height: 12, rx: 1 }),
            svgNode('path', { d: 'M-5 10H5M-5 12H5M-5 14H5M-5 16H5' }));
          g.append(stairs);
        }
        g.append(title, svgNode('circle', { r: 13 }), svgNode('rect', { x: -8, y: -8, width: 16, height: 16, rx: 5 }));
        if (ref && ref.length <= 3) {
          const label = svgNode('text', { y: 3, 'text-anchor': 'middle', 'font-size': ref.length > 2 ? 8 : 10 });
          label.textContent = ref;
          g.append(label);
        } else {
          g.append(svgNode('path', { d: 'M-5 -1H2M-1 -4L2 -1L-1 2M1 -5H5V5H1' }));
        }
        g.addEventListener('click', (e) => {
          e.stopPropagation();
          select(station, e);
          focus({ lng, lat });
        });
        layer.append(g);
      });
    }
  }
  return { sites, draw, focus };
}
