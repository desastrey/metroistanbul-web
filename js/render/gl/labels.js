// The texts of the 3D view: station names, line badges, waiting counts, districts and seas, standing
// upright on the map. Which can show goes by the same rules as on the flat map (mapRenderer.js
// layoutNames); which of those do, and where none covers another, sprites.js works out as the view
// moves. Their colors and sizes are the page's css for the same texts.
//
// createLabels({ parts, sprites, fixed, reader }) -> { names(), counts(), places(), landmarks(look, solid) }

import { textOn } from '../../ui/labels.js';
import { textSprite } from './sprites.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SAME_NAME = 70; // px between two stations of the same name, one of them named
const BADGE = { size: 11, h: 18, apart: 4, once: 130 }; // (ends nearer than `once` px: one badge a line)

export function createLabels({ parts, sprites, fixed, reader }) {
  // One text of each kind, never seen, for its css.
  const probes = document.createElementNS(SVG_NS, 'g');
  probes.setAttribute('class', 'scene-probe');
  const probe = (group, cls) => {
    const outer = document.createElementNS(SVG_NS, 'g');
    outer.setAttribute('class', group);
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', cls);
    const [halo, ink] = ['halo', 'ink'].map((name) => {
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('class', name);
      return text;
    });
    g.append(halo, ink);
    outer.append(g);
    probes.append(outer);
    return { outer, g, halo, ink };
  };
  const kinds = {
    name: probe('names', 'station-name'),
    major: probe('names', 'station-name major'),
    count: probe('crowd-labels', 'crowd-label'),
    busy: probe('crowd-labels', 'crowd-label busy'),
    crowded: probe('crowd-labels', 'crowd-label crowded'),
    badge: probe('line-badges', 'line-badge'),
  };
  parts.overlay.append(probes);

  const css = (c) => `rgba(${c.slice(0, 3).map((v) => Math.round(v * 255)).join(',')},${c[3]})`;
  // How texts of a kind look now: { color, halo, haloWidth, alpha }, or null when they don't show.
  function lookOf({ outer, g, halo, ink }) {
    const [a, b] = [reader.look(outer, 'probe'), reader.look(g, 'probe')];
    if (!a || !b) return null;
    const [h, i] = [reader.look(halo, `probe ${g.getAttribute('class')}`), reader.look(ink, `probe ${g.getAttribute('class')}`)];
    if (!i) return null;
    return { color: css(i.fill), halo: h && h.stroke[3] ? css(h.stroke) : null, haloWidth: h?.width ?? 0, alpha: a.alpha * b.alpha * i.alpha };
  }

  function names() {
    const looks = { name: lookOf(kinds.name), major: lookOf(kinds.major) };
    const items = [];
    const { zoom, upp, focus, selected, hubs, zooms } = parts;
    const all = zoom >= zooms.allNames;
    const transfers = zoom >= zooms.transferNames;
    const eligible = focus
      ? (d) => d.s.lines.includes(focus)
      : (d) => all || (transfers ? d.s.isTransfer && !d.s.pier : hubs.has(d.s.id));
    const rank = (d) => {
      if (d.s.id === selected) return 9000;
      if (!transfers && hubs.has(d.s.id)) return 5000 - hubs.get(d.s.id);
      return 1000 + d.priority * 10;
    };
    const list = parts.dots
      .filter((d) => !parts.stationHidden(d.s) && !d.merged && (eligible(d) || d.s.id === selected))
      .map((d) => [rank(d), d])
      .sort((a, b) => b[0] - a[0]);
    const named = new Map(); // a name -> where it is already
    for (const [order, d] of looks.name ? list : []) {
      const key = parts.baseName(d.s.name);
      const near = named.get(key) ?? [];
      if (near.some((o) => Math.hypot(o.x - d.s.x, o.y - d.s.y) < SAME_NAME * upp)) continue;
      named.set(key, [...near, d.s]);
      const major = d.s.isTransfer || d.s.id === selected;
      const look = looks[major ? 'major' : 'name'] ?? looks.name;
      const text = textSprite(d.s.name, { size: parts.nameSize(d), color: look.color, halo: look.halo, haloWidth: look.haloWidth });
      items.push({
        ...text, id: d.s.id, x: d.s.x - fixed.x, y: d.s.y - fixed.y, rank: order, alpha: look.alpha,
        // Over its station, clear of the mark (a height in px comes nearer together far off, as the mark does).
        up: Math.max(d.r, 3) * 1.35, dy: -text.h / 2 + 1, room: all && !focus ? 5 : 3,
        far: d.s.id === selected || focus ? 9 : hubs.has(d.s.id) ? 3 : major ? 2.3 : 1.7,
      });
    }
    sprites.set('names', items);
    badges();
  }

  // Each line's name in its color at its ends, side by side where several lines end.
  function badges() {
    const { zoom, upp, focus, zooms, mainTypes } = parts;
    const items = [];
    const shown = reader.look(kinds.badge.outer, 'probe');
    if (shown) {
      const rim = css(reader.look(parts.badges[0]?.g.firstChild ?? kinds.badge.g, 'badge')?.stroke ?? [1, 1, 1, 1]);
      const dotOf = new Map(parts.dots.map((d) => [d.s.id, d]));
      const at = new Map(); // station -> its badges
      const first = new Map(); // line -> its first badge's station
      for (const b of parts.badges) {
        const d = dotOf.get(b.id);
        if (!d || !parts.shows(d) || parts.lineHidden(b.line.code) || (focus && focus !== b.line.code)) continue;
        if (!(zoom >= zooms.transferNames || focus || mainTypes.has(b.line.type))) continue;
        // A short line (a cable car) is named once.
        const o = first.get(b.line.code);
        if (o && !focus && Math.hypot(o.s.x - d.s.x, o.s.y - d.s.y) / upp < BADGE.once) continue;
        first.set(b.line.code, d);
        at.set(d, [...(at.get(d) ?? []), b]);
      }
      for (const [d, list] of at) {
        let x = -list.reduce((sum, b) => sum + b.w + BADGE.apart, -BADGE.apart) / 2;
        for (const b of list) {
          const label = b.g.textContent;
          const { color } = b.line;
          items.push({
            id: `${b.line.code}|${b.end}`, x: d.s.x - fixed.x, y: d.s.y - fixed.y, up: -Math.max(d.r, 3) * 1.35, dx: x + b.w / 2, dy: BADGE.h / 2 + 1,
            w: b.w + 4, h: BADGE.h + 4, room: 1, rank: 1160, far: focus ? 9 : 2.3, alpha: shown.alpha,
            key: `b|${label}|${color}|${rim}`,
            paint(c) {
              const [w, h] = [b.w / 2, BADGE.h / 2];
              c.beginPath();
              c.arc(-w + h, 0, h, Math.PI / 2, -Math.PI / 2);
              c.arc(w - h, 0, h, -Math.PI / 2, Math.PI / 2);
              c.closePath();
              c.fillStyle = color;
              c.fill();
              c.strokeStyle = rim;
              c.lineWidth = 2;
              c.stroke();
              c.font = `800 ${BADGE.size}px -apple-system, system-ui, "Segoe UI", Roboto, sans-serif`;
              c.textAlign = 'center';
              c.fillStyle = textOn(color);
              c.fillText(label, 0, BADGE.size * 0.36);
            },
          });
          x += b.w + BADGE.apart;
        }
      }
    }
    sprites.set('badges', items);
  }

  // How many people wait, beside the stations where they pile up.
  function counts() {
    const looks = { '': lookOf(kinds.count), busy: lookOf(kinds.busy), crowded: lookOf(kinds.crowded) };
    const items = [];
    for (const d of parts.dots) {
      const look = looks[parts.crowdKind(d)];
      if (!look || !parts.countShows(d) || d.merged) continue;
      const text = textSprite(String(d.count), { size: 11, color: look.color, halo: look.halo, haloWidth: look.haloWidth });
      items.push({ ...text, id: d.s.id, x: d.s.x - fixed.x, y: d.s.y - fixed.y, dx: text.w / 2 + 4 + d.r, room: 1, rank: d.level >= 1 ? 1150 : 900, solid: d.level >= 1, far: d.level >= 1 ? 1.8 : 1.3, alpha: look.alpha });
    }
    sprites.set('counts', items);
  }

  // Districts and seas.
  function places() {
    const items = [];
    for (const p of parts.places) {
      const el = p.t.node ?? p.t;
      const group = reader.look(el.parentNode, 'place');
      const own = group && reader.look(el, el.parentNode.getAttribute('class'));
      if (!own) continue;
      const district = Boolean(p.name);
      let halo = null;
      if (district) halo = reader.look(el.firstChild, 'district');
      const text = textSprite(district ? p.name : el.textContent, {
        size: p.size, spacing: p.spacing, color: css(own.fill), italic: !district, halo: halo?.stroke[3] ? css(halo.stroke) : null, haloWidth: halo?.width ?? 0,
      });
      items.push({ ...text, id: `${district ? 'd' : 'w'}${items.length}|${text.key.slice(0, 40)}`, x: p.x - fixed.x, y: p.y - fixed.y, rank: district ? 300 : 350, room: 8, level: 0, far: district ? 2.5 : 2.9, alpha: group.alpha * own.alpha });
    }
    sprites.set('places', items);
  }

  // The landmarks' names, under their signs or models. solid: a set of those with a model.
  function landmarks(look, solid) {
    sprites.set('landmark-names', !look ? [] : parts.landmarks.map(({ name, x, y }) => {
      const model = solid?.has(name);
      const text = textSprite(name, { size: 10, color: css(model ? look.ink : look.fill), halo: css(look.halo), haloWidth: 3 });
      return { ...text, id: name, x: x - fixed.x, y: y - fixed.y, dy: text.h / 2 + (model ? 5 : 1), rank: model ? 990 : 700, far: 2, alpha: model ? 0.9 : look.alpha };
    }));
  }

  return {
    names, counts, places, landmarks,
    free: () => probes.remove(),
  };
}
