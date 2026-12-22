// Draws vehicles on a <canvas> laid over the map, facing their direction of travel,
// with a look per line type (metro, Marmaray, tram, funicular, Metrobüs, ferry, cable car).
//
// Vehicles used to be SVG paths inside the map. Moving ~500 of them every frame made
// the browser repaint the whole map (coastline, lines, labels) 60 times a second; on
// a separate canvas only the vehicles are redrawn and the map is painted only when
// it is panned or zoomed.
//
// Vehicles between two trips (simulation.js idleAt) are drawn too: waiting at a terminus, those there is no
// platform for in the sidings beyond it, and fainter on their way from or to the depot.
//
// In the 3D view the vehicles are bodies drawn by the graphics card (gl/vehicles.js): which, where
// and how faint is still worked out here (setPainter).
//
// Options: colour by occupancy, fade lines that aren't in focus (or everything while a
// route is shown), keep a side offset on track shared by several lines, fade vehicles
// in and out at the ends of their trips, and a pulsing halo on the selected one.

import { PLAIN_ZOOM, lineWidthAt } from '../sim/config.js';
import { textOn } from '../ui/labels.js';

// Occupancy colour: neutral grey when nearly empty, then yellow → orange → red when full
// (the same scale as the station crowd colours).
export function occupancyColor(ratio) {
  if (ratio < 0.25) return '#c9c9c4';
  const t = Math.min(1, (ratio - 0.25) / 0.75);
  return `hsl(${Math.round(50 * (1 - t))} 90% ${Math.round(60 - 12 * t)}%)`;
}

// Vehicles are drawn smaller when zoomed out so the overview isn't crowded:
// SIZE_AT_FIT × full size when the whole network fits, growing with zoom
// until full size at about FULL_SIZE_ZOOM× (then constant on screen).
const SIZE_AT_FIT = 0.45;
const FULL_SIZE_ZOOM = 5;
const MIN_SIZE = 0.35;
// Zoomed in further, vehicles keep growing a little (up to CLOSE_SIZE at CLOSE_ZOOM)
// so their windows and cabins can be seen.
const CLOSE_ZOOM = 40;
const CLOSE_SIZE = 2.4;
const DETAIL_FROM = 0.62; // windows, nose caps and ferry cabins only from this size up
const CARS_FROM = 1.05; // separate cars (gangways, roof units, lights) from this size up
// Zoomed out further than PLAIN_ZOOM every vehicle is a plain mark (drawMarks): a train a short
// bar inside its own line, white or dark by the line's colour, with no edge, shadow or wake.
// Whole trains with white rims there cut the lines into dashes and crowded the map. Lengths in
// px at full size, by line type; they shrink with the vehicles' size.
const BAR = { metro: 15, marmaray: 19, tram: 10, funicular: 7, cablecar: 5, bus: 7 };
const BAR_WIDTH = 0.42; // of the line's width
const BAR_LIGHT = '#ffffff';
const BAR_DARK = '#23262c';
const BOAT = 0.14; // a ferry's hull, of its full size; a little more closer in (+ 0.16 × size)
// Only the selected vehicle is drawn as a dot or a capsule with its halo there.
const DOTS_BELOW = 0.75;
const BERTH_WIDTH = 14; // a ferry's beam (11.2 shape units) and a gap, between berths
const BERTH_OUT = 15; // its centre half a length (32 units) out from the pier
const EMPTY_ALPHA = 0.6; // a vehicle running empty, between a line and its depot
const FLIPS = new Set(['metro', 'marmaray', 'tram', 'funicular', 'cablecar']); // these drive off the other way without turning round
// Beside each other in the sidings beyond a terminus: straight on, one to a side, one to the other…
const sidingSide = (slot) => (slot % 2 ? -1 : 1) * Math.floor(slot / 2);

function sizeForZoom(zoom) {
  const r = Math.sqrt(Math.max(zoom, 0));
  if (zoom > FULL_SIZE_ZOOM) {
    const t = (r - Math.sqrt(FULL_SIZE_ZOOM)) / (Math.sqrt(CLOSE_ZOOM) - Math.sqrt(FULL_SIZE_ZOOM));
    return 1 + (CLOSE_SIZE - 1) * Math.min(1, t);
  }
  // Grows with sqrt(zoom): SIZE_AT_FIT at zoom 1, 1 at FULL_SIZE_ZOOM.
  const t = (r - 1) / (Math.sqrt(FULL_SIZE_ZOOM) - 1);
  return Math.max(MIN_SIZE, SIZE_AT_FIT + (1 - SIZE_AT_FIT) * t);
}

// A row of small windows: one rounded rectangle at each x (left edge), height 2.6.
const windowRow = (p, xs, w = 2.6) => xs.forEach((x) => roundRect(p, x, -1.3, w, 2.6, 0.8));

const FADE_MS = 350; // fade in at the start of a trip, out at the end
const TURN_RATE = 0.25; // fraction of the remaining turn applied per frame
const DIMMED_ALPHA = 0.12; // other lines while one is in focus
const ROUTE_ALPHA = 0.25; // all vehicles while a planned route is shown
const CULL_PX = 68; // vehicles further than this outside the canvas are skipped
const OFF_MARGIN = 40; // px: more than any shared-track lane offset

// Ferries are white in both themes, with a dark outline, so they read as boats.
const HULL = '#fbfaf6';
// Trains, trams and buses: a light grey body with a stripe in the line colour along the
// roof (a whole body in the line colour made the map look like a box of crayons).
const BODY = '#e9e7e1'; // fallback; the theme's --vehicle
const HULL_EDGE = '#1d1d1b';
const RIM = 'rgba(255, 255, 255, 0.95)'; // edge of small vehicles, drawn in their line's colour
const WAKE = 'rgba(255, 255, 255, 0.85)';

const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
let reducedMotion = Boolean(motionQuery?.matches);
motionQuery?.addEventListener?.('change', (e) => (reducedMotion = e.matches));

// ---- Shapes, in screen pixels at full size, pointing east (+x), centred on the vehicle.

const roundRect = (p, x, y, w, h, r) => {
  p.moveTo(x + r, y);
  p.arcTo(x + w, y, x + w, y + h, r);
  p.arcTo(x + w, y + h, x, y + h, r);
  p.arcTo(x, y + h, x, y, r);
  p.arcTo(x, y, x + w, y, r);
  p.closePath();
};

function shape(build) {
  const p = new Path2D();
  build(p);
  return p;
}

// ---- Rail vehicles, seen from above: a train of cars (metro 4, Marmaray 5, tram 3
// articulated sections, Metrobüs an articulated bus, funicular 1 stepped car), each with a
// rounded body in the line colour, a lighter roof ridge and darker sides (so it reads as a
// rounded roof), roof units, dark gangways between cars, a windscreen and headlights at the
// front and red tail lights at the back.
// doors (per car, per side): the silver livery of the metro, Marmaray and trams (as on
// Istanbul's newer metro trains): a white-silver body, doors in the line colour along both
// sides with dark windows between them, black bellows between cars and a dark cab end.
// oneSide: doors only on the right of travel (buses); the left side shows windows only.
function consist({ cars, len, w, gap, nose = 2.6, r = 1.6, units = 1, doors = 0, oneSide = false }) {
  const L = cars * len + (cars - 1) * gap;
  const x0 = -L / 2;
  const carX = Array.from({ length: cars }, (_, i) => x0 + i * (len + gap));
  const hw = w / 2;
  const body = new Path2D();
  carX.forEach((x, i) => {
    const front = i === cars - 1; // the leading car (pointing +x) gets a rounded nose
    if (!front) {
      roundRect(body, x, -hw, len, w, r);
      return;
    }
    const xe = x + len;
    body.moveTo(x + r, -hw);
    body.lineTo(xe - nose, -hw);
    body.quadraticCurveTo(xe, -hw, xe, 0);
    body.quadraticCurveTo(xe, hw, xe - nose, hw);
    body.lineTo(x + r, hw);
    body.arcTo(x, hw, x, hw - r, r);
    body.lineTo(x, -hw + r);
    body.arcTo(x, -hw, x + r, -hw, r);
    body.closePath();
  });
  const ridge = shape((p) => carX.forEach((x, i) => roundRect(p, x + 0.9, -w * 0.17, len - (i === cars - 1 ? nose + 0.6 : 1.8), w * 0.34, w * 0.17)));
  const sides = shape((p) =>
    carX.forEach((x) => {
      p.rect(x + 0.4, -hw + 0.4, len - 0.8, w * 0.16);
      p.rect(x + 0.4, hw - 0.4 - w * 0.16, len - 0.8, w * 0.16);
    }),
  );
  const roofUnits = shape((p) =>
    carX.forEach((x) => {
      for (let u = 0; u < units; u++) roundRect(p, x + ((u + 1) * len) / (units + 1) - 0.9, -w * 0.12, 1.8, w * 0.24, 0.4);
    }),
  );
  const gangways = shape((p) => carX.slice(1).forEach((x) => p.rect(x - gap - 0.15, -w * 0.3, gap + 0.3, w * 0.6)));
  const xe = carX.at(-1) + len;
  const windscreen = shape((p) => {
    p.moveTo(xe - nose - 0.6, -hw + 0.7);
    p.quadraticCurveTo(xe - 0.5, -hw + 0.9, xe - 0.55, 0);
    p.quadraticCurveTo(xe - 0.5, hw - 0.9, xe - nose - 0.6, hw - 0.7);
    p.closePath();
  });
  const headlights = shape((p) => {
    p.arc(xe - 0.9, -hw * 0.55, 0.55, 0, Math.PI * 2);
    p.moveTo(xe - 0.9 + 0.55, hw * 0.55);
    p.arc(xe - 0.9, hw * 0.55, 0.55, 0, Math.PI * 2);
  });
  const taillights = shape((p) => {
    p.rect(x0 + 0.15, -hw * 0.7, 0.6, 1.1);
    p.rect(x0 + 0.15, hw * 0.7 - 1.1, 0.6, 1.1);
  });
  // Zoomed out the whole train is one smooth capsule (separate little cars would look like
  // a string of beads at that size).
  const capsule = shape((p) => {
    p.moveTo(x0 + r, -hw);
    p.lineTo(xe - nose, -hw);
    p.quadraticCurveTo(xe, -hw, xe, 0);
    p.quadraticCurveTo(xe, hw, xe - nose, hw);
    p.lineTo(x0 + r, hw);
    p.arcTo(x0, hw, x0, hw - r, r);
    p.lineTo(x0, -hw + r);
    p.arcTo(x0, -hw, x0 + r, -hw, r);
    p.closePath();
  });
  const capsuleRidge = shape((p) => roundRect(p, x0 + 1, -w * 0.17, L - nose - 1.6, w * 0.34, w * 0.17));
  const look = { body, ridge, sides, roofUnits, gangways, windscreen, headlights, taillights, capsule, capsuleRidge, length: L, width: w, nose, r, doorsACar: doors };
  if (!doors) return look;

  // ---- Silver livery. Along each side: the band where the windows and doors show from
  // above (the car's sides curving down), doors in the line colour, windows between.
  const band = w * 0.24; // depth of the side band
  const doorW = Math.min(1.5, (len / doors) * 0.38);
  // Facing +x on screen (y down), the right of travel is +y.
  const sideRects = (p, xa, xb, inset, depth, right = false) => {
    if (xb - xa < 0.2) return;
    if (!right) p.rect(xa, -hw + inset, xb - xa, depth);
    p.rect(xa, hw - inset - depth, xb - xa, depth);
  };
  const doorCentres = carX.map((x, i) => {
    // The leading car's last door stays clear of the nose.
    const usable = len - (i === cars - 1 ? nose * 0.6 : 0);
    return Array.from({ length: doors }, (_, d) => x + (usable * (d + 0.5)) / doors);
  });
  Object.assign(look, { carX, len, doorX: doorCentres.flat(), doorW, band });
  look.doors = shape((p) => doorCentres.flat().forEach((cx) => sideRects(p, cx - doorW / 2, cx + doorW / 2, 0, band, oneSide)));
  // Windows: each stretch between doors (and the car ends) as one or two panes.
  look.windows = shape((p) =>
    carX.forEach((x, i) => {
      if (oneSide) {
        // Left side: windows the whole length, a pillar every ~2 units.
        const xa = x + 0.5;
        const xb = x + len - (i === cars - 1 ? nose + 0.3 : 0.5);
        const n = Math.max(1, Math.round((xb - xa) / 2.1));
        const step = (xb - xa) / n;
        for (let k = 0; k < n; k++) p.rect(xa + k * step + 0.1, -hw + w * 0.04, step - 0.2, band * 0.7);
      }
      const end = x + len - (i === cars - 1 ? nose + 0.3 : 0.35);
      const edges = [x + 0.35, ...doorCentres[i].flatMap((cx) => [cx - doorW / 2 - 0.22, cx + doorW / 2 + 0.22]), end];
      for (let k = 0; k < edges.length; k += 2) {
        const [xa, xb] = [edges[k], edges[k + 1]];
        // Two panes with a pillar between them where the stretch is long enough.
        if (xb - xa > 2.2) {
          const mid = (xa + xb) / 2;
          sideRects(p, xa, mid - 0.15, w * 0.04, band * 0.7, oneSide);
          sideRects(p, mid + 0.15, xb, w * 0.04, band * 0.7, oneSide);
        } else sideRects(p, xa, xb, w * 0.04, band * 0.7, oneSide);
      }
    }),
  );
  // Glass in the upper half of each door, and the seam between its two leaves.
  look.doorGlass = shape((p) =>
    doorCentres.flat().forEach((cx) => {
      sideRects(p, cx - doorW / 2 + 0.2, cx - 0.07, w * 0.04, band * 0.6, oneSide);
      sideRects(p, cx + 0.07, cx + doorW / 2 - 0.2, w * 0.04, band * 0.6, oneSide);
    }),
  );
  // Black bellows between cars, ribbed, nearly as wide as the train.
  look.bellows = shape((p) => carX.slice(1).forEach((x) => roundRect(p, x - gap - 0.3, -hw + 0.5, gap + 0.6, w - 1, 0.3)));
  look.bellowRibs = shape((p) =>
    carX.slice(1).forEach((x) => {
      for (const f of [0.25, 0.5, 0.75]) {
        const rx = x - gap - 0.3 + (gap + 0.6) * f;
        p.moveTo(rx, -hw + 0.7);
        p.lineTo(rx, hw - 0.7);
      }
    }),
  );
  // The back of the train: the dark end of the last car (couplers, cab door).
  look.rearEnd = shape((p) => roundRect(p, x0, -hw + 0.3, 0.75, w - 0.6, 0.35));
  // Roof equipment: low grey boxes along the middle of each car.
  look.roofGear = shape((p) =>
    carX.forEach((x, i) => {
      const usable = len - (i === cars - 1 ? nose + 0.4 : 0.8);
      roundRect(p, x + 0.8 + usable * 0.18, -w * 0.1, usable * 0.22, w * 0.2, 0.3);
      roundRect(p, x + 0.8 + usable * 0.55, -w * 0.1, usable * 0.22, w * 0.2, 0.3);
    }),
  );
  // A thin line-colour strip down the middle of the roof: the line still reads from afar.
  look.roofStripe = shape((p) => roundRect(p, x0 + 0.9, -w * 0.045, L - nose - 1.2, w * 0.09, w * 0.045));
  look.halfWidth = hw;
  return look;
}

const LOOKS = {
  // Long, narrow cars like the real ones (the silver livery's doors and windows need the
  // length; the earlier near-square cars read as beads).
  metro: consist({ cars: 4, len: 8.4, w: 6.6, gap: 0.6, nose: 2.4, r: 1.3, doors: 3 }),
  marmaray: consist({ cars: 5, len: 8, w: 7, gap: 0.6, nose: 2.8, r: 1.3, doors: 3 }),
  tram: consist({ cars: 3, len: 8, w: 6, gap: 0.7, nose: 2.2, r: 1.2, doors: 2 }),
  // Funicular: two cars in the silver livery, the stepped floor showing across the roofs.
  funicular: consist({ cars: 2, len: 7.6, w: 7.4, gap: 0.6, nose: 1.8, r: 1.2, doors: 3 }),
  // Metrobüs: an articulated bus, white with windows all round, doors on the right only,
  // black bellows between the halves.
  bus: consist({ cars: 2, len: 10.8, w: 6.6, gap: 1.2, nose: 1.2, r: 1.4, doors: 3, oneSide: true }),
  // İETT city bus (busFleet.js): one short body, a little smaller than the rail vehicles.
  cityBus: consist({ cars: 1, len: 11, w: 5.6, gap: 0, nose: 1.2, r: 1.4, doors: 2, oneSide: true }),
};
// Representative formations, not vehicle assignments for individual departures.
// Lengths are compressed for the map. Keep a distinct cab, roof and door layout.
const FLEET = new Map();
function fleet(codes, cars, len, w, doors, nose, options = {}) {
  const look = consist({ cars, len, w, doors, nose, gap: options.gap ?? 0.65, r: options.r ?? 1.2 });
  Object.assign(look, { cars, height: w * 0.62, scale: Math.min(1, 54 / look.length), ...options });
  for (const code of codes.split(' ')) FLEET.set(code, look);
}
fleet('M1A M1B', 4, 10, 5.8, 3, 1.3, { r: 0.7, trim: '#c42c34' });
fleet('M2', 8, 8.8, 6.6, 4, 2.5, { trim: '#127873' });
fleet('M2S M6', 4, 9.2, 6.2, 3, 1.7, { r: 0.8, trim: '#395c88' });
fleet('M3 M9', 4, 10.2, 6.4, 4, 2.1);
fleet('M4', 4, 10.6, 6.6, 4, 2.9, { trim: '#bb234d' });
fleet('M5', 6, 9.6, 6.5, 4, 3.1, { trim: '#583f77' });
fleet('M7 M8 M12', 4, 10.5, 6.3, 4, 3.4, { r: 1.6 });
fleet('M11', 4, 12.5, 6.4, 3, 4, { trim: '#128c9f' });
fleet('MARMARAY', 10, 8.2, 6.6, 3, 2.3, { trim: '#1479ab' });
fleet('T1', 5, 6.7, 5.5, 2, 2.8, { gap: 0.35 });
fleet('T2', 1, 15, 6, 2, 1, { heritage: true, trim: '#ba2528' });
fleet('T3', 2, 10, 5.7, 2, 1.6, { heritage: true, trim: '#b03e24' });
fleet('T4', 3, 10.1, 5.9, 3, 1.6);
fleet('T5', 5, 6.3, 5.5, 2, 3, { gap: 0.35, trim: '#00a69a' });
fleet('T6', 4, 9, 6.1, 3, 2.8);
const fleetOf = (line) => line.vehicle === 'vehicle' ? null : FLEET.get(line.code) ?? FLEET.get(line.label);
export const carCount = (line) => fleetOf(line)?.cars ?? 0;
const lookOf = (line) => line.vehicle === 'vehicle' ? LOOKS.cityBus : fleetOf(line) ?? LOOKS[line.type] ?? LOOKS.metro;

// Funicular: the stepped floor of each car on the slope, as lines across the roofs.
LOOKS.funicular.steps = shape((p) => {
  for (const x of [-6.2, -4.4, -2.6, 1.4, 3.2, 5]) {
    p.moveTo(x, -2.4);
    p.lineTo(x, 2.4);
  }
});

// ---- Ferries: a Şehir Hatları boat from above. White hull with a pointed bow, a band in
// the line colour along the hull, a grey deck, the white two-deck cabin with its window
// rows, the bridge at the front and the funnel (line colour, black top), and a wake.
LOOKS.ferry = {
  hull: shape((p) => {
    p.moveTo(-13, -5.6);
    p.lineTo(4, -5.6);
    p.bezierCurveTo(10, -5.6, 14.5, -3.4, 17, 0);
    p.bezierCurveTo(14.5, 3.4, 10, 5.6, 4, 5.6);
    p.lineTo(-13, 5.6);
    p.quadraticCurveTo(-15, 5.6, -15, 3.6);
    p.lineTo(-15, -3.6);
    p.quadraticCurveTo(-15, -5.6, -13, -5.6);
    p.closePath();
  }),
  deck: shape((p) => {
    p.moveTo(-12.6, -4.3);
    p.lineTo(4, -4.3);
    p.bezierCurveTo(9, -4.3, 12.6, -2.6, 14.6, 0);
    p.bezierCurveTo(12.6, 2.6, 9, 4.3, 4, 4.3);
    p.lineTo(-12.6, 4.3);
    p.quadraticCurveTo(-13.8, 4.3, -13.8, 3.1);
    p.lineTo(-13.8, -3.1);
    p.quadraticCurveTo(-13.8, -4.3, -12.6, -4.3);
    p.closePath();
  }),
  cabin: shape((p) => roundRect(p, -10.5, -3.4, 16, 6.8, 2.2)),
  upper: shape((p) => roundRect(p, -7.5, -2.3, 10.5, 4.6, 1.6)),
  windows: shape((p) => {
    for (let x = -9.4; x < 4.6; x += 2) {
      roundRect(p, x, -3.05, 1.2, 0.7, 0.3);
      roundRect(p, x, 2.35, 1.2, 0.7, 0.3);
    }
  }),
  bridge: shape((p) => {
    p.moveTo(3, -2.3);
    p.quadraticCurveTo(6.2, -2.1, 6.4, 0);
    p.quadraticCurveTo(6.2, 2.1, 3, 2.3);
    p.closePath();
  }),
  funnel: shape((p) => roundRect(p, -5.6, -1.4, 3.2, 2.8, 1.2)),
  funnelTop: shape((p) => roundRect(p, -5.2, -0.9, 2.4, 1.8, 0.8)),
  wake: shape((p) => {
    p.moveTo(-14, -3.5);
    p.lineTo(-27, -8);
    p.moveTo(-14, 3.5);
    p.lineTo(-27, 8);
  }),
};
// Cable cars: a small square cabin seen from above, hanging from its cable.
LOOKS.cablecar = {
  body: shape((p) => roundRect(p, -4.5, -4.5, 9, 9, 2.2)),
  windows: shape((p) => roundRect(p, -2.6, -2.6, 5.2, 5.2, 1.2)),
  cable: shape((p) => {
    p.moveTo(-10, 0);
    p.lineTo(10, 0);
  }),
};
// Height of each vehicle in shape units, for the 3D view (gl/vehicles.js): roughly as tall as wide
// for trains, lower for buses.
for (const k of ['metro', 'marmaray', 'tram', 'funicular']) LOOKS[k].height = LOOKS[k].width * 0.62;
LOOKS.bus.height = LOOKS.bus.width * 0.55;
LOOKS.cityBus.height = LOOKS.cityBus.width * 0.55;
LOOKS.cablecar.scale = 1.1;
LOOKS.metro.scale = 1;
LOOKS.marmaray.scale = 1;
LOOKS.tram.scale = 1;
LOOKS.funicular.scale = 1;
LOOKS.bus.scale = 1;
LOOKS.cityBus.scale = 0.8;
// (1.3 drew a boat wider than two trains and as long as one; on the Bosphorus at the peak they
// crowded the water)
LOOKS.ferry.scale = 0.95;

// options.sideOffset(code, fromId, toId) -> px offset to the left of travel (shared track).
// options.loadOf(train) -> occupancy 0..1 (used when colouring by occupancy).
// options.view() -> { x, y, upp }: the map's top-left world corner and world units per pixel.
// options.isRouteMode() -> true while a planned route is shown (vehicles fade).
// options.stationMark(id) -> { x, y (world), r (px), half (px), axis, stroke } or null: a
// station's mark as the map draws it (half and axis: a pill across lines side by side),
// null when it isn't drawn; its outline is drawn again over a train standing there.
// options.berth(ferry) -> { nx, ny, ox, oy, slot, w } or null: near a pier, a ferry moves
// `slot` boat widths along (nx, ny) (the shore) and half a boat out along (ox, oy) (to sea),
// by share w (1 at the pier), so boats of different lines lie side by side on the water
// instead of on top of each other.
export function createTrainRenderer(canvas, { sideOffset, loadOf, loadsByCar, view, isRouteMode, berth, stationMark } = {}) {
  const ctx = canvas.getContext('2d');
  const state = new Map(); // vehicle (keyOf) -> { angle, born, sx, sy, train }
  let leaving = []; // [{ s, until }] vehicles fading out after their trip ended
  let size = 1; // fraction of full on-screen size
  let plain = false; // zoomed out: marks instead of vehicles (PLAIN_ZOOM)
  let zoomNow = 1;
  let lineW = 5; // the lines' width on screen, px
  let lastTrains = [];
  let selectedId = null; // a trip's id or a vehicle's (fleet.js)
  // The same vehicle on one trip and the next, where that is known.
  const keyOf = (t) => t.unit ?? t.id;
  const isSelected = (t) => selectedId !== null && (t.id === selectedId || t.unit === selectedId);
  let layers = []; // extra layers (setLayers, drawLayer)
  let hiddenLines = new Set();
  let byLoad = false;
  let focusCode = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let solid = null; // the 3D view, which draws the vehicles itself (setPainter)

  // Theme colours, re-read now and then (cheap, and follows theme switches).
  let colors = null;
  let colorsAt = -Infinity;
  function themeColors(now) {
    if (colors && now - colorsAt < 500) return colors;
    colorsAt = now;
    const cs = getComputedStyle(canvas);
    colors = {
      ink: cs.getPropertyValue('--ink').trim() || '#1d1d1b',
      body: cs.getPropertyValue('--vehicle').trim() || BODY,
      land: cs.getPropertyValue('--land').trim() || '#f4f2ec',
      dark: cs.getPropertyValue('color-scheme').includes('dark'),
      boat: cs.getPropertyValue('--boat').trim() || HULL,
      // An interchange's ring: its dark outline on a light map, its light fill on a dark one.
      transferRing: cs.getPropertyValue(cs.getPropertyValue('color-scheme').includes('dark') ? '--transfer-fill' : '--transfer-stroke').trim() || '#1d1d1b',
    };
    return colors;
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    // (Nothing is kept here while the 3D view draws the vehicles.)
    canvas.width = solid ? 1 : Math.max(1, Math.round(width * dpr));
    canvas.height = solid ? 1 : Math.max(1, Math.round(height * dpr));
    draw(lastTrains);
  }
  new ResizeObserver(resize).observe(canvas);

  function update(all) {
    lastTrains = hiddenLines.size ? all.filter((t) => !hiddenLines.has(t.line.code)) : all;
    draw(lastTrains);
  }

  function drawVehicle(t, sx, sy, angle, alpha, c, now) {
    const look = lookOf(t.line);
    const k = size * look.scale;
    // (İETT buses aren't coloured by crowding: who rides them isn't known.)
    const loaded = byLoad && !t.bus;
    const fill = loaded ? occupancyColor(loadOf?.(t) ?? 0) : t.line.color;
    // Coloured by crowding, the colour is the information: fill the whole body then.
    const body = loaded ? fill : c.body;
    const selected = isSelected(t);
    const detail = k >= DETAIL_FROM;
    const a = (angle * Math.PI) / 180;
    const cos = Math.cos(a) * k * dpr;
    const sin = Math.sin(a) * k * dpr;
    ctx.setTransform(cos, sin, -sin, cos, sx * dpr, sy * dpr);
    ctx.globalAlpha = alpha;
    const line = Math.max(0.75, 1.5 * Math.min(size, 1)) / k; // outline width in screen px, in shape units

    if (size < DOTS_BELOW) {
      ctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);
      const r = 2 + 2 * size; // ~3 px across the overview
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, 2 * Math.PI);
      if (selected) {
        const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin((now / 1600) * 2 * Math.PI);
        ctx.shadowColor = c.ink;
        ctx.shadowBlur = (3 + 5 * pulse) * dpr;
      }
      // In the line's colour with a white rim: a bead on its line, not a gap in it.
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = selected ? 2 : 1;
      ctx.strokeStyle = selected ? c.ink : c.dark ? c.land : 'rgba(255, 255, 255, 0.7)';
      ctx.stroke();
      return;
    }

    // Pulsing halo (1.6 s period) around the selected vehicle, cast by its body.
    const halo = () => {
      if (!selected) return;
      const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin((now / 1600) * 2 * Math.PI);
      ctx.shadowColor = c.ink;
      ctx.shadowBlur = (3 + 5 * pulse) * dpr;
    };

    // A soft shadow down and to the right of every vehicle (the same direction on screen
    // whichever way it faces), so they sit above the map.
    const shadowAt = (path) => {
      const ox = (1.1 * Math.cos(a) + 1.6 * Math.sin(a)) / Math.max(0.5, k);
      const oy = (-1.1 * Math.sin(a) + 1.6 * Math.cos(a)) / Math.max(0.5, k);
      ctx.translate(ox, oy);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fill(path);
      ctx.translate(-ox, -oy);
    };

    if (t.line.type === 'ferry') {
      if (detail && t.state === 'moving') {
        ctx.strokeStyle = WAKE;
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.globalAlpha = alpha * 0.6;
        ctx.stroke(look.wake);
        ctx.globalAlpha = alpha;
      }
      shadowAt(look.hull);
      halo();
      ctx.fillStyle = HULL;
      ctx.fill(look.hull);
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#c9cdd2';
      ctx.fill(look.deck);
      // A band in the line colour along the hull, between its edge and the deck.
      ctx.strokeStyle = fill;
      ctx.lineWidth = 1.3;
      ctx.stroke(look.deck);
      ctx.fillStyle = HULL;
      ctx.fill(look.cabin);
      if (detail) {
        ctx.fillStyle = '#eef0f2';
        ctx.fill(look.upper);
        ctx.fillStyle = 'rgba(30, 45, 60, 0.75)';
        ctx.fill(look.windows);
        ctx.fill(look.bridge);
        ctx.fillStyle = fill;
        ctx.fill(look.funnel);
        ctx.fillStyle = '#1d1d1b';
        ctx.fill(look.funnelTop);
      }
      ctx.lineJoin = 'round';
      ctx.lineWidth = selected ? 3 / k : line;
      ctx.strokeStyle = HULL_EDGE;
      ctx.stroke(look.hull);
      if (detail) {
        ctx.lineWidth = line * 0.5;
        ctx.stroke(look.cabin);
      }
      return;
    }

    if (t.line.type === 'cablecar') {
      shadowAt(look.body);
      // The cable at the cabin's roof: it hangs from it.
      ctx.strokeStyle = c.ink;
      ctx.lineWidth = line;
      ctx.stroke(look.cable);
      halo();
      ctx.fillStyle = body;
      ctx.fill(look.body);
      ctx.shadowBlur = 0;
      if (detail) {
        ctx.fillStyle = byLoad ? 'rgba(255, 255, 255, 0.72)' : fill;
        ctx.fill(look.windows);
      }
      ctx.lineWidth = selected ? 3 / k : line;
      ctx.stroke(look.body);
      return;
    }

    // Trains, trams, funiculars, Metrobüs. Small: one capsule in the line's colour with a
    // white rim and a lighter ridge, so it reads as a train on its line (a silver capsule
    // over the line cut it into dashes).
    if (size < CARS_FROM) {
      shadowAt(look.capsule);
      halo();
      ctx.fillStyle = fill;
      ctx.fill(look.capsule);
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.fill(look.capsuleRidge);
      ctx.lineJoin = 'round';
      ctx.lineWidth = selected ? 3 / k : 1.4 / k;
      ctx.strokeStyle = selected ? c.ink : RIM;
      ctx.stroke(look.capsule);
      return;
    }
    if (look.doors && !byLoad) {
      drawLivery(ctx, look, fill, selected, line, c, k, shadowAt, halo);
      if (look.cars && t.doors) {
        const width = look.doorW * (reducedMotion ? 1 : t.doors);
        ctx.fillStyle = '#17202b';
        for (const x of look.doorX) ctx.fillRect(x - width / 2, look.halfWidth - look.band, width, look.band + width);
      }
      return;
    }
    shadowAt(look.body);
    halo();
    ctx.fillStyle = body;
    ctx.fill(look.body);
    if (byLoad && look.cars && loadsByCar) {
      ctx.save();
      ctx.clip(look.body);
      loadsByCar(t, look.cars).forEach((car, i) => {
        ctx.fillStyle = occupancyColor(car.ratio);
        ctx.fillRect(look.carX[i], -look.halfWidth, look.len, look.width);
      });
      ctx.restore();
    }
    ctx.shadowBlur = 0;
    // Rounded roof: darker sides, and the ridge as the line-colour stripe.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.12)';
    ctx.fill(look.sides);
    ctx.fillStyle = byLoad ? 'rgba(255, 255, 255, 0.26)' : fill;
    ctx.fill(look.ridge);
    if (detail) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fill(look.gangways);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fill(look.roofUnits);
      ctx.fillStyle = 'rgba(12, 18, 28, 0.78)';
      ctx.fill(look.windscreen);
      ctx.fillStyle = '#fff6cf';
      ctx.fill(look.headlights);
      ctx.fillStyle = '#ff4a3d';
      ctx.fill(look.taillights);
      if (look.steps || look.bellows) {
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.lineWidth = 0.5;
        ctx.stroke(look.steps ?? look.bellows);
      }
    }
    // A thin darker edge (an ink outline on every car made trains look like strings of beads).
    ctx.lineJoin = 'round';
    ctx.lineWidth = selected ? 3 / k : line * 0.7;
    ctx.strokeStyle = selected ? c.ink : 'rgba(0, 0, 0, 0.55)';
    ctx.stroke(look.body);
  }

  // Silver livery (consist doors): body shaded from the roof's middle to its sides,
  // windows, doors in the line colour, bellows, roof gear and the cab ends.
  const silver = new Map(); // look -> gradient across the body (user space, so reusable)
  function drawLivery(ctx, look, color, selected, line, c, k, shadowAt = () => {}, halo = () => {}) {
    let g = silver.get(look);
    if (!g) {
      const hw = look.halfWidth;
      g = ctx.createLinearGradient(0, -hw, 0, hw);
      g.addColorStop(0, '#b9c0cc');
      g.addColorStop(0.2, '#e4e8ef');
      g.addColorStop(0.5, '#f8f9fb');
      g.addColorStop(0.8, '#e4e8ef');
      g.addColorStop(1, '#b9c0cc');
      silver.set(look, g);
    }
    shadowAt(look.body);
    halo();
    ctx.fillStyle = '#3a3e45';
    ctx.fill(look.bellows);
    ctx.fillStyle = look.heritage ? '#ffe7bc' : g;
    ctx.fill(look.body);
    ctx.shadowBlur = 0;
    const fine = k >= 1.4; // windows and door glass only once they are a few pixels across
    ctx.fillStyle = look.heritage ? look.trim : color;
    ctx.fill(look.doors);
    if (fine) {
      ctx.fillStyle = 'rgba(38, 44, 54, 0.88)';
      ctx.fill(look.windows);
      ctx.fillStyle = 'rgba(20, 26, 36, 0.55)';
      ctx.fill(look.doorGlass);
      ctx.fillStyle = '#c4c9d1';
      ctx.fill(look.roofGear);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = 0.22;
      ctx.stroke(look.bellowRibs);
      if (look.steps) {
        ctx.strokeStyle = 'rgba(40, 46, 56, 0.35)';
        ctx.lineWidth = 0.3;
        ctx.stroke(look.steps);
      }
    } else {
      ctx.fillStyle = 'rgba(38, 44, 54, 0.6)';
      ctx.fill(look.windows);
    }
    if (glow > 0.01) {
      ctx.save();
      ctx.globalAlpha *= glow;
      ctx.fillStyle = '#ffdf95';
      ctx.fill(look.windows);
      if (fine) {
        ctx.fillStyle = '#fff1bf';
        ctx.fill(look.doorGlass);
      }
      ctx.restore();
    }
    // Close up the doors carry the line colour; smaller, a wide stripe along the roof does.
    ctx.fillStyle = look.trim ?? color;
    ctx.fill(fine && !look.heritage ? look.roofStripe : look.ridge);
    if (look.heritage && fine) {
      ctx.strokeStyle = '#413b36';
      ctx.lineWidth = 0.35;
      ctx.beginPath();
      ctx.moveTo(-3, 0);
      ctx.lineTo(0, -1.6);
      ctx.lineTo(3, 0);
      ctx.lineTo(0, 1.6);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.fillStyle = '#2b2f36';
    ctx.fill(look.rearEnd);
    ctx.fillStyle = 'rgba(12, 18, 28, 0.85)';
    ctx.fill(look.windscreen);
    ctx.fillStyle = '#fff6cf';
    ctx.fill(look.headlights);
    ctx.fillStyle = '#ff4a3d';
    ctx.fill(look.taillights);
    ctx.lineJoin = 'round';
    ctx.lineWidth = selected ? 3 / k : line * 0.6;
    ctx.strokeStyle = selected ? c.ink : 'rgba(20, 24, 32, 0.6)';
    ctx.stroke(look.body);
  }

  // Breakdowns (sim/incidents.js): a red ring spreads again and again from a vehicle that
  // has broken down, with a "!" badge; vehicles held up behind it get a thin amber ring.
  const ALERT = '#e5322d';
  const HELD = '#f2a516';
  function drawAlerts(queue, now) {
    for (const q of queue) {
      const t = q.t;
      if (!t.held) continue;
      ctx.setTransform(dpr, 0, 0, dpr, q.sx * dpr, q.sy * dpr);
      const r0 = size < DOTS_BELOW ? 5 : 6 + 7 * size;
      if (!t.broken) {
        ctx.globalAlpha = q.alpha * 0.9;
        ctx.beginPath();
        ctx.arc(0, 0, r0 * 0.85, 0, 2 * Math.PI);
        ctx.strokeStyle = HELD;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        continue;
      }
      const p = reducedMotion ? 0.4 : (now % 1400) / 1400;
      ctx.globalAlpha = q.alpha * (1 - p);
      ctx.beginPath();
      ctx.arc(0, 0, r0 + p * 12, 0, 2 * Math.PI);
      ctx.strokeStyle = ALERT;
      ctx.lineWidth = 2;
      ctx.stroke();
      // The badge, up and to the right.
      const b = Math.max(5, 4 + 2.5 * size);
      const bx = r0 * 0.75;
      const by = -r0 * 0.75;
      ctx.globalAlpha = q.alpha;
      ctx.beginPath();
      ctx.arc(bx, by, b, 0, 2 * Math.PI);
      ctx.fillStyle = ALERT;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = `800 ${Math.round(b * 1.5)}px -apple-system, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', bx, by + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  // Zoomed out, every vehicle is a mark (BAR): drawn together, one path per colour, width and
  // alpha, so hundreds take a few dozen canvas calls. The bar is the line's own contrast colour
  // (textOn, as its badge's text). Coloured by crowding it is as wide as the line and has that
  // colour. Ferries are small plain hulls; İETT buses faint specks on their streets.
  // Vehicles of a line closer than a bar and a half to one already drawn are left out (the
  // Metrobüs, a bus every few seconds, was a solid string hiding its own line), and over the
  // whole city closer than BAR_APART px (every line looked like a railway's sleepers). Those
  // shown stay until another is well into their space, and they come and go gradually.
  // The selected vehicle, with its halo, goes on its own, last.
  const BOAT_APART = 9; // px
  const BAR_APART = 34; // px at zoom 1, less closer in
  const WAYS_FROM = 2.4; // from this zoom each way is spaced on its own
  const SHOW_RATE = 0.12; // of the way to shown or hidden, a frame
  const BUS_SPECK = { r: 1.3, alpha: 0.75, apart: 9 }; // px
  const barColors = new Map(); // line colour -> its bars'
  const barColor = (color) => {
    let b = barColors.get(color);
    if (!b) barColors.set(color, (b = textOn(color) === '#fff' ? BAR_LIGHT : BAR_DARK));
    return b;
  };
  // Which of them are shown, each with its kind, its length (px) and how far it has come (seen).
  function pickMarks(queue) {
    const out = [];
    const taken = new Map(); // line -> Map(screen cell -> the mark drawn there)
    const grow = Math.min(1, 0.25 + 0.75 * size);
    const apart = BAR_APART / Math.max(1, zoomNow) ** 0.8;
    // (Standing at an interchange, a train is under its ring: a bar struck the ring through.)
    const fade = (q, to) => {
      const was = q.s.shown ?? to;
      q.s.shown = reducedMotion || Math.abs(to - was) < 0.06 ? to : was + (to - was) * SHOW_RATE;
      return Math.round(q.s.shown * 6) / 6;
    };
    const shownFirst = [...queue].sort((a, b) => Number((b.s.shown ?? 0) > 0.5) - Number((a.s.shown ?? 0) > 0.5));
    for (const q of shownFirst) {
      if (isSelected(q.t)) {
        q.seen = 1;
        q.kind = null;
        out.push(q);
        continue;
      }
      if (q.own) continue; // (drawOwnBuses)
      if (q.t.idle === 'waiting') continue; // (at the end of its line: under the station)
      const { type, code } = q.t.line;
      const kind = q.t.bus ? 'speck' : type === 'ferry' ? 'boat' : 'bar';
      if (kind === 'bar' && q.t.state === 'dwelling' && q.t.at && !byLoad && (stationMark?.(q.t.at.id)?.r ?? 0) > lineW * 0.5) continue;
      q.len = (BAR[type] ?? BAR.metro) * grow;
      {
        // (Each way on its own: trains passing each other both show. Boats at one pier: one.)
        const way = q.t.bus ? 'bus' : kind === 'boat' ? 'boat' : zoomNow < WAYS_FROM ? code : `${code}|${q.angle < 90 && q.angle >= -90 ? 0 : 1}`;
        const cell = q.t.bus ? BUS_SPECK.apart : kind === 'boat' ? BOAT_APART : Math.max(q.len * 1.5, apart);
        let cells = taken.get(way);
        if (!cells) taken.set(way, (cells = new Map()));
        const cx = Math.floor(q.sx / cell);
        const cy = Math.floor(q.sy / cell);
        let near = false;
        for (let i = cx - 1; i <= cx + 1 && !near; i++) {
          for (let j = cy - 1; j <= cy + 1 && !near; j++) {
            const o = cells.get(i * 1e5 + j);
            if (o && Math.hypot(o.sx - q.sx, o.sy - q.sy) < cell * (q.s.shown > 0.5 ? 0.75 : 1)) near = true;
          }
        }
        q.seen = fade(q, near ? 0 : 1);
        if (!near) cells.set(cx * 1e5 + cy, q);
        if (!q.seen) continue;
      }
      q.kind = kind;
      out.push(q);
    }
    return out;
  }
  function drawMarks(queue, c, now) {
    const groups = new Map(); // key -> { kind, color, width, alpha, list }
    const single = [];
    for (const q of pickMarks(queue)) {
      const { kind } = q;
      if (!kind) {
        single.push(q);
        continue;
      }
      const { type, color } = q.t.line;
      const alpha = q.alpha * q.seen;
      const fill = kind === 'speck' ? color : byLoad ? occupancyColor(loadOf?.(q.t) ?? 0) : kind === 'bar' ? barColor(color) : c.boat;
      // (Funiculars, cable cars and the Metrobüs are drawn narrower: css.)
      const share = type === 'funicular' ? 0.7 : type === 'cablecar' ? 0.7 : type === 'bus' ? 0.8 : 1;
      const width = lineW * share * (byLoad ? 0.85 : BAR_WIDTH);
      const k = `${kind}|${fill}|${width}|${alpha}`;
      let g = groups.get(k);
      if (!g) groups.set(k, (g = { kind, fill, width, alpha, list: [] }));
      g.list.push(q);
    }
    ctx.lineCap = 'round';
    // Buses first (underneath), then boats, then the trains.
    const RANK = { speck: 0, boat: 1, bar: 2 };
    for (const g of [...groups.values()].sort((a, b) => RANK[a.kind] - RANK[b.kind])) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = ctx.strokeStyle = g.fill;
      ctx.globalAlpha = g.alpha * (g.kind === 'speck' ? BUS_SPECK.alpha : 1);
      if (g.kind === 'boat') {
        const k = (BOAT + 0.16 * size) * dpr;
        for (const q of g.list) {
          const a = (q.angle * Math.PI) / 180;
          ctx.setTransform(Math.cos(a) * k, Math.sin(a) * k, -Math.sin(a) * k, Math.cos(a) * k, q.sx * dpr, q.sy * dpr);
          ctx.fill(LOOKS.ferry.hull);
        }
        continue;
      }
      ctx.beginPath();
      for (const q of g.list) {
        if (g.kind === 'speck') {
          ctx.moveTo(q.sx + BUS_SPECK.r, q.sy);
          ctx.arc(q.sx, q.sy, BUS_SPECK.r, 0, 2 * Math.PI);
          continue;
        }
        const a = (q.angle * Math.PI) / 180;
        const half = Math.max(0.5, (q.len - g.width) / 2); // (the round ends add a width)
        ctx.moveTo(q.sx - Math.cos(a) * half, q.sy - Math.sin(a) * half);
        ctx.lineTo(q.sx + Math.cos(a) * half, q.sy + Math.sin(a) * half);
      }
      if (g.kind === 'speck') ctx.fill();
      else {
        if (byLoad) {
          // (an edge in the land's colour, to set the crowding's colour off the line's)
          ctx.lineWidth = g.width + 2;
          ctx.strokeStyle = c.land;
          ctx.stroke();
          ctx.strokeStyle = g.fill;
        }
        ctx.lineWidth = g.width;
        ctx.stroke();
      }
    }
    for (const q of single) drawVehicle(q.t, q.sx, q.sy, q.angle, q.alpha, c, now);
  }

  // The buses of the line in the panel, on its way drawn in the same blue: too small to be seen as
  // themselves, a bead each with an arrow the way it goes.
  const OWN_BUS = { r: 6.5, below: 16 }; // px: the bead's, and a bus drawn shorter gets one
  function drawOwnBuses(queue, c, now) {
    const look = LOOKS.cityBus;
    if (!plain && look.length * look.scale * size >= OWN_BUS.below) return;
    for (const q of queue) {
      if (!q.own) continue;
      const picked = isSelected(q.t);
      const a = (q.angle * Math.PI) / 180;
      const k = (picked ? 1.35 : 1) * dpr;
      ctx.setTransform(Math.cos(a) * k, Math.sin(a) * k, -Math.sin(a) * k, Math.cos(a) * k, q.sx * dpr, q.sy * dpr);
      ctx.globalAlpha = q.alpha;
      if (picked) {
        const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin((now / 1600) * 2 * Math.PI);
        ctx.shadowColor = c.ink;
        ctx.shadowBlur = (3 + 5 * pulse) * dpr;
      }
      ctx.beginPath();
      ctx.arc(0, 0, OWN_BUS.r, 0, 2 * Math.PI);
      ctx.fillStyle = q.t.line.color;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(3.6, 0);
      ctx.lineTo(-2, -3);
      ctx.lineTo(-0.8, 0);
      ctx.lineTo(-2, 3);
      ctx.closePath();
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Ferry wakes: each moving ferry leaves a trail of foam where it has been (world
  // positions, so it stays on the water while panning), widening and fading with age.
  // A ferry slowing down to a pier leaves a shorter trail; stopped, it fades away.
  const WAKE_MS = 2600;
  function noteWake(s, t, now) {
    if (t.line.type !== 'ferry') return;
    s.trail ??= [];
    const last = s.trail.at(-1);
    // (Only when it has actually moved: paused, or stopped at a pier, the trail just fades.)
    const x = s.wx ?? t.x; // (where it is drawn: beside the pier when berthing)
    const y = s.wy ?? t.y;
    const moved = !last || Math.hypot(x - last.x, y - last.y) > 0.05;
    if (t.state === 'moving' && moved && (!last || now - last.t > 70)) s.trail.push({ x, y, t: now });
    while (s.trail.length && now - s.trail[0].t > WAKE_MS) s.trail.shift();
  }
  // Each piece of them: from, to (px) and its age, 0 … 1.
  function* wakesNow(v, now) {
    for (const s of state.values()) {
      const tr = s.trail;
      if (!tr || tr.length < 2) continue;
      for (let i = 1; i < tr.length; i++) {
        const age = (now - tr[i].t) / WAKE_MS;
        if (age < 1) yield [(tr[i - 1].x - v.x) / v.upp, (tr[i - 1].y - v.y) / v.upp, (tr[i].x - v.x) / v.upp, (tr[i].y - v.y) / v.upp, age];
      }
    }
  }
  function drawWakes(v, now) {
    if (reducedMotion) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    for (const [x0, y0, x1, y1, age] of wakesNow(v, now)) {
      ctx.globalAlpha = 0.32 * (1 - age) ** 1.4;
      ctx.lineWidth = (2 + 14 * age) * Math.max(0.5, size) * dpr;
      ctx.beginPath();
      ctx.moveTo(x0 * dpr, y0 * dpr);
      ctx.lineTo(x1 * dpr, y1 * dpr);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Departure pulses: when a vehicle leaves a station a ring in its line colour spreads
  // from it and fades, so busy stations beat like a pulse in the rush hour.
  const PULSE_MS = 1100;
  const MAX_PULSES = 400;
  let pulsesOn = true;
  let pulses = []; // { x, y (world), color, start }
  const lastState = new Map(); // trip id -> 'dwelling' | 'moving'
  function notePulses(trains, now) {
    if (!pulsesOn || reducedMotion) return;
    for (const t of trains) {
      if (t.idle || t.bus) continue;
      const was = lastState.get(t.id);
      lastState.set(t.id, t.state);
      if (was === 'dwelling' && t.state === 'moving' && pulses.length < MAX_PULSES) {
        pulses.push({ x: t.at.x, y: t.at.y, color: t.line.color, start: now });
      }
    }
    if (lastState.size > trains.length * 2) {
      const ids = new Set(trains.map((t) => t.id));
      for (const id of lastState.keys()) if (!ids.has(id)) lastState.delete(id);
    }
  }
  // Those spreading now: [x, y, radius (px), color, opacity].
  function pulsesNow(v, now) {
    pulses = pulses.filter((p) => now - p.start < PULSE_MS);
    const maxR = Math.max(10, 26 * Math.min(1.4, size + 0.3));
    return pulses.map((p) => {
      const f = (now - p.start) / PULSE_MS;
      return [(p.x - v.x) / v.upp, (p.y - v.y) / v.upp, maxR * (0.25 + 0.75 * f), p.color, 0.7 * (1 - f) ** 1.5];
    });
  }
  function drawPulses(v, now) {
    if (!pulses.length) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineWidth = 2;
    for (const [x, y, r, color, alpha] of pulsesNow(v, now)) {
      if (x < -40 || y < -40 || x > width + 40 || y > height + 40) continue;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Night lights: a soft glow in the line colour under each vehicle (0 by day, 1 at night).
  // One small radial-gradient sprite per colour, drawn additively.
  let glow = 0;
  const glowSprites = new Map();
  function glowSprite(color) {
    let c = glowSprites.get(color);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, color);
    grad.addColorStop(0.35, `${color}88`);
    grad.addColorStop(1, `${color}00`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glowSprites.set(color, c);
    return c;
  }
  // How strongly a vehicle glows: light colours (Metrobüs cream, M9 yellow) and lines with
  // vehicles packed close together (Metrobüs: one a minute) would otherwise add up to a
  // white band, so they glow less.
  const GLOW_BY_TYPE = { bus: 0.35, tram: 0.8 };
  const glowWeights = new Map();
  function glowWeight(line) {
    let w = glowWeights.get(line.code);
    if (w !== undefined) return w;
    const m = /^#?([0-9a-f]{6})$/i.exec(line.color ?? '');
    const [r, g, b] = m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) : [0.5, 0.5, 0.5];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    w = (GLOW_BY_TYPE[line.type] ?? 1) * (1 - 0.55 * lum);
    glowWeights.set(line.code, w);
    return w;
  }
  function drawGlows(list) {
    if (glow < 0.05 || !list.length) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // 'screen' brightens like light but never past the colour itself (additive 'lighter'
    // turned overlapping glows white).
    ctx.globalCompositeOperation = 'screen';
    const r = Math.max(8, 16 * size) * dpr;
    // (Zoomed out, the İETT buses' glows would only be a haze over the city: left out.)
    const dots = plain;
    for (const q of list) {
      if (dots && q.t.bus) continue;
      ctx.globalAlpha = glow * 0.22 * q.alpha * glowWeight(q.t.line);
      ctx.drawImage(glowSprite(q.t.line.color), q.sx * dpr - r, q.sy * dpr - r, 2 * r, 2 * r);
    }
    // Headlights: a warm beam ahead of every moving vehicle drawn as itself (not as a dot).
    if (!dots) {
      const beam = beamSprite();
      for (const q of list) {
        const moving = q.t.state === 'moving' && !q.t.held;
        const look = lookOf(q.t.line);
        const k = size * look.scale * dpr;
        const a = (q.angle * Math.PI) / 180;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        // From the nose (about 15 shape units ahead of the middle), 46 long and 26 wide.
        ctx.setTransform(cos * k, sin * k, -sin * k, cos * k, q.sx * dpr, q.sy * dpr);
        const nose = look.length ? look.length / 2 - 1 : 13;
        if (look.doors && size >= CARS_FROM) {
          ctx.globalAlpha = glow * q.alpha * 0.9;
          ctx.drawImage(glowSprite('#ff382e'), -nose - 9, -8, 16, 16);
          ctx.drawImage(glowSprite('#fff1b8'), nose - 8, -9, 18, 18);
          ctx.globalAlpha *= moving ? 0.85 : 0.28;
          const offset = look.halfWidth * 0.55;
          for (const y of [-offset, offset]) ctx.drawImage(beam, nose, y - 10, 54, 20);
        } else if (moving) {
          ctx.globalAlpha = glow * 0.5 * q.alpha * (q.t.bus ? 0.6 : 1);
          ctx.drawImage(beam, nose, -13, 46, 26);
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  // A headlight beam pointing right: brightest at its left end, fading and widening ahead.
  let beamCanvas = null;
  function beamSprite() {
    if (beamCanvas) return beamCanvas;
    const c = document.createElement('canvas');
    c.width = 92;
    c.height = 52;
    const g = c.getContext('2d');
    g.beginPath();
    g.moveTo(0, 22);
    g.lineTo(92, 0);
    g.lineTo(92, 52);
    g.lineTo(0, 30);
    g.closePath();
    const along = g.createLinearGradient(0, 0, 92, 0);
    along.addColorStop(0, 'rgba(255, 236, 190, 0.95)');
    along.addColorStop(0.45, 'rgba(255, 226, 170, 0.35)');
    along.addColorStop(1, 'rgba(255, 220, 160, 0)');
    g.fillStyle = along;
    g.fill();
    // Soft sides (canvas filters aren't in every Safari): keep the middle, fade the edges.
    const across = g.createLinearGradient(0, 0, 0, 52);
    across.addColorStop(0, 'rgba(0, 0, 0, 0)');
    across.addColorStop(0.5, 'rgba(0, 0, 0, 1)');
    across.addColorStop(1, 'rgba(0, 0, 0, 0)');
    g.globalCompositeOperation = 'destination-in';
    g.fillStyle = across;
    g.fillRect(0, 0, 92, 52);
    beamCanvas = c;
    return c;
  }

  function draw(trains) {
    if (!width || !view) return;
    const now = performance.now();
    const c = themeColors(now);
    // (The 3D view sees more of the ground than the flat map: its own box of it.)
    const v = solid ? solid.view() : view();
    const [width_, height_] = solid ? [v.w, v.h] : [width, height];
    const baseAlpha = isRouteMode?.() ? ROUTE_ALPHA : 1;
    const env = { ctx, dpr, size, plain, now, width: width_, height: height_, view: v, colors: c, alpha: baseAlpha, toScreen: (x, y) => [(x - v.x) / v.upp, (y - v.y) / v.upp] };
    if (!solid) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const l of layers) if (!l.over) drawLayer(l, env);
    }

    const seen = new Set();
    let selected = null;
    // Vehicles are collected first so the night glows can go underneath all of them.
    const queue = [];
    // A focused İETT bus line ("bus:19F", the bus panel) stands out at full strength over the
    // faded map (its way is drawn as a route); everything else fades as with a route.
    const busFocus = focusCode?.startsWith('bus:') ? focusCode.slice(4) : null;
    const drawOne = (s, t, fade) => {
      const alpha = busFocus
        ? t.bus && t.code === busFocus
          ? fade
          : baseAlpha * fade * 0.6
        : baseAlpha * fade * (focusCode && t.line.code !== focusCode ? DIMMED_ALPHA : 1) * (t.idle && t.idle !== 'waiting' ? EMPTY_ALPHA : 1);
      queue.push({ sx: s.sx, sy: s.sy, angle: s.angle, t, alpha, s, own: Boolean(busFocus) && t.bus && t.code === busFocus });
    };

    for (const t of trains) {
      const key = keyOf(t);
      seen.add(key);
      let s = state.get(key);
      if (!s) {
        s = { angle: t.angle, born: reducedMotion ? -Infinity : now };
        state.set(key, s);
      }
      // Turn smoothly towards the track heading instead of snapping (e.g. leaving a station), but for a train
      // that sets off the other way.
      const diff = ((((t.angle - s.angle) % 360) + 540) % 360) - 180;
      const flips = !t.bus && Math.abs(diff) > 120 && FLIPS.has(t.line.type);
      s.angle = reducedMotion || flips || Math.abs(diff) < 0.5 ? t.angle : s.angle + diff * TURN_RATE;
      let sx = (t.x - v.x) / v.upp;
      let sy = (t.y - v.y) / v.upp;
      s.train = t;
      // Far off the canvas: no lane to work out (a lane is a few px; the margin covers it).
      if (sx < -CULL_PX - OFF_MARGIN || sy < -CULL_PX - OFF_MARGIN || sx > width_ + CULL_PX + OFF_MARGIN || sy > height_ + CULL_PX + OFF_MARGIN) {
        s.sx = sx;
        s.sy = sy;
        s.wx = s.wy = undefined;
        noteWake(s, t, now);
        continue;
      }
      // Shared track: shift sideways onto this line's lane (İETT buses keep to their street).
      const off = t.bus ? 0 : (sideOffset?.(t.line.code, t.lane ? t.lane[0] : t.at?.id, t.lane ? t.lane[1] : t.next?.id) ?? 0);
      if (off) {
        const a = (t.angle * Math.PI) / 180;
        sx += Math.sin(a) * off;
        sy -= Math.cos(a) * off;
      }
      // A ferry at or near a pier: its own berth along the shore (drawn as boats, not marks).
      const b = t.line.type === 'ferry' && !plain ? berth?.(t) : null;
      if (b) {
        const k = b.w * size * LOOKS.ferry.scale;
        // (Waiting for another of its line to leave: behind it.)
        const out = BERTH_OUT + (t.away ? t.away * t.slot * 36 : 0);
        sx += (b.nx * b.slot * BERTH_WIDTH + b.ox * out) * k;
        sy += (b.ny * b.slot * BERTH_WIDTH + b.oy * out) * k;
      } else if (t.away) {
        // In the sidings: beyond the terminus the way it came, beside each other.
        const look = lookOf(t.line);
        const k = size * look.scale;
        const a = (t.heading * Math.PI) / 180;
        const along = t.away * ((look.length ?? 20) * k + 4);
        const aside = t.away * sidingSide(t.slot) * ((look.width ?? 9) * k + 3);
        sx += Math.cos(a) * along - Math.sin(a) * aside;
        sy += Math.sin(a) * along + Math.cos(a) * aside;
      }
      s.sx = sx;
      s.sy = sy;
      s.wx = v.x + sx * v.upp;
      s.wy = v.y + sy * v.upp;
      noteWake(s, t, now);
      if (sx < -CULL_PX || sy < -CULL_PX || sx > width_ + CULL_PX || sy > height_ + CULL_PX) continue;
      if (isSelected(t)) {
        selected = s; // drawn last, on top
        continue;
      }
      drawOne(s, t, Math.min(1, (now - s.born) / FADE_MS));
    }

    // Trips that just ended fade out where they stopped.
    for (const [id, s] of state) {
      if (seen.has(id)) continue;
      state.delete(id);
      if (!reducedMotion && s.train) leaving.push({ s, until: now + FADE_MS });
    }
    if (leaving.length) {
      leaving = leaving.filter((l) => l.until > now && !hiddenLines.has(l.s.train.line.code));
      for (const l of leaving) {
        // Keep up with panning and zooming while fading.
        const t = l.s.train;
        drawOne({ ...l.s, sx: (t.x - v.x) / v.upp, sy: (t.y - v.y) / v.upp }, t, (l.until - now) / FADE_MS);
      }
    }

    if (selected) drawOne(selected, selected.train, 1);
    notePulses(trains, now);
    const moving = !isRouteMode?.() && !plain; // (the wakes and the pulses show)
    if (solid) {
      const shown = plain ? pickMarks(queue) : queue;
      if (plain) for (const q of shown) q.alpha *= q.seen;
      solid.paint({
        env, now, size, plain, glow, byLoad, colors: c, upp: v.upp, still: reducedMotion, layers,
        queue: plain ? [...shown, ...queue.filter((q) => q.own)] : queue,
        wakes: moving && !reducedMotion ? [...wakesNow(v, now)] : [],
        pulses: moving ? pulsesNow(v, now) : [],
        rings: stationMark && !plain ? ringsNow(queue, v, c) : [],
        ...SOLID,
      });
      return;
    }
    if (moving) {
      drawWakes(v, now);
      drawPulses(v, now);
    }
    drawGlows(queue);
    if (plain) drawMarks(queue, c, now);
    else for (const q of queue) drawVehicle(q.t, q.sx, q.sy, q.angle, q.alpha, c, now);
    if (busFocus) drawOwnBuses(queue, c, now);
    if (stationMark && !plain) drawStationRings(queue, v, c);
    drawAlerts(queue, now);
    for (const l of layers) if (l.over) drawLayer(l, env);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  // A train standing at a station covered its mark, close up the whole station (the pills
  // across M1A and M1B too): the station's outline is drawn again over it, a thin ring with
  // an edge in the land's colour, the train still seen inside. Rail only (ferries lie off
  // their piers, İETT buses at their own stops), as faded as the train.
  function ringsNow(queue, v, c) {
    const at = new Map(); // station id -> alpha
    for (const { t, alpha } of queue) {
      if (t.state !== 'dwelling' || !t.at || t.bus || t.away > 0.3 || t.line.type === 'ferry') continue;
      at.set(t.at.id, Math.max(at.get(t.at.id) ?? 0, alpha));
    }
    return [...at].map(([id, alpha]) => {
      const m = stationMark(id);
      return m && { ...m, sx: (m.x - v.x) / v.upp, sy: (m.y - v.y) / v.upp, stroke: m.stroke ?? c.transferRing, alpha };
    }).filter(Boolean);
  }
  function drawStationRings(queue, v, c) {
    for (const m of ringsNow(queue, v, c)) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(m.sx, m.sy);
      ctx.beginPath();
      if (m.axis) {
        ctx.rotate(Math.atan2(m.axis[0], -m.axis[1]));
        roundRect(ctx, -m.half - m.r, -m.r, 2 * (m.half + m.r), 2 * m.r, m.r);
      } else {
        ctx.arc(0, 0, m.r, 0, 2 * Math.PI);
      }
      ctx.globalAlpha = m.alpha;
      ctx.lineWidth = 4;
      ctx.strokeStyle = c.land;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = m.stroke;
      ctx.stroke();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  // What the 3D view (gl/vehicles.js) asks of the vehicles while it draws them.
  const SOLID = {
    lookOf, isSelected, glowWeight, dotsBelow: DOTS_BELOW, carsFrom: CARS_FROM,
    loadColor: (t) => occupancyColor(loadOf?.(t) ?? 0),
    carColors: (t, n) => loadsByCar?.(t, n).map((car) => occupancyColor(car.ratio)) ?? null,
    // The livery from above, its middle at 0, 0, k px a unit; night: how lit its windows are.
    roof(line, brush, k, night) {
      const look = lookOf(line);
      if (!look.doors) return;
      const was = glow;
      glow = night;
      drawLivery(brush, look, line.color, false, 0.9 / k, null, k);
      glow = was;
    },
  };

  // Extra layers drawn with the vehicles (js/render/extras.js): under them, or over them
  // with `over`. draw(env) gets { ctx, dpr, size, now, width, height, view, colors, alpha,
  // toScreen(x, y) -> screen px } and draws in screen px (the transform is set to dpr); for the
  // 3D view solid(env) instead; one without it is drawn flat over that, while on() (gl/scene.js).
  function drawLayer(l, env) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    l.draw(env);
  }

  // Redraw at the new zoom right away (matters while paused).
  // (Runs every frame while zooming: just note the size; the animation loop redraws
  // the vehicles each frame anyway, so drawing here too would do it twice.)
  function setScale(unitsPerPixel, zoom = 1) {
    size = sizeForZoom(zoom);
    plain = zoom < PLAIN_ZOOM;
    lineW = lineWidthAt(zoom);
    zoomNow = zoom;
  }

  function setSelected(id) {
    selectedId = id;
    draw(lastTrains);
  }

  // Nearest vehicle to world point (x, y) within maxDist world units, or null (an İETT bus
  // only where buses are drawn: busFleet.js).
  function hitTest(x, y, maxDist) {
    let best = null;
    let bestD = maxDist;
    const upp = view().upp;
    for (const t of lastTrains) {
      const pose = state.get(keyOf(t));
      let dx = x - (pose?.wx ?? t.x);
      let dy = y - (pose?.wy ?? t.y);
      // Select a long train along its full length, including its cab and tail.
      const look = !plain && fleetOf(t.line);
      if (look) {
        const angle = ((pose?.angle ?? t.angle) * Math.PI) / 180;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const half = look.length * look.scale * size * upp / 2;
        const along = Math.max(-half, Math.min(half, dx * cos + dy * sin));
        dx -= along * cos;
        dy -= along * sin;
      }
      const d = Math.hypot(dx, dy);
      if (d <= bestD) {
        bestD = d;
        best = t;
      }
    }
    return best;
  }

  function setHiddenLines(hidden) {
    hiddenLines = hidden;
  }

  // Colour vehicles by occupancy instead of line colour.
  function setColorByLoad(on) {
    byLoad = on;
    draw(lastTrains);
  }

  // Fade vehicles of other lines while one line is in focus (null clears; "bus:19F": an İETT
  // bus line's buses).
  function setFocusLine(code) {
    focusCode = code;
    draw(lastTrains);
  }

  // Redraw without new positions (e.g. after the theme or route view changed).
  const redraw = () => draw(lastTrains);

  return {
    update,
    preview(line) {
      const look = fleetOf(line);
      if (!look) return null;
      const image = document.createElement('canvas');
      image.width = 560;
      image.height = 84;
      const brush = image.getContext('2d');
      const k = Math.min(10, 530 / look.length);
      brush.setTransform(k, 0, 0, k, 280, 42);
      drawLivery(brush, look, line.color, false, 2 / k, null, k);
      return { image, cars: look.cars };
    },
    setLayers(list) {
      layers = list;
    },
    setScale,
    setSelected,
    hitTest,
    setHiddenLines,
    setColorByLoad,
    setFocusLine,
    redraw,
    // Rings spreading from stations as vehicles leave them.
    setPulses(on) {
      pulsesOn = on;
      if (!on) pulses = [];
    },
    // 0 (day) … 1 (night): how strongly vehicles glow.
    setGlow(level) {
      glow = level;
    },
    // The 3D view (gl/scene.js) draws the vehicles from now on: { view() -> { x, y, upp, w, h },
    // paint(scene) }; null: this canvas again.
    setPainter(painter) {
      solid = painter;
      resize();
    },
  };
}
