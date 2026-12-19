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
        const points = path.map(([lng, lat]) => project(lng, lat).join(',')).join(' ');
        layer.append(svgNode(closed ? 'polygon' : 'polyline', { class: 'site-platform', points }));
      }
      site.entrances.forEach(([lng, lat, ref, name]) => {
        const [gx, gy] = project(lng, lat);
        const g = svgNode('g', { class: 'site-gate', transform: `translate(${gx} ${gy}) scale(${upp})` });
        const key = [lng, lat].join(',');
        gates.set(key, g);
        if (key === focused) g.classList.add('is-focused');
        const title = svgNode('title', {});
        title.textContent = [t('Entrance'), ref, name].filter(Boolean).join(' · ');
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
