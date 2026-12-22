// Playing journeys on the map: one person's route (the route planner) or 2–4 friends on their
// way to a meeting point. The simulation clock is set to when they leave and runs fast enough
// for the whole thing to take about PLAY_SECONDS; each person is a marker in their colour that
// walks, cycles, waits on the platform and rides inside the real vehicle of their plan (the
// trip id of each ride leg, planner.js), leaving a trail behind. A small panel over the map
// (the "HUD") has the time, where everyone is and Pause / Replay / Close; when the last one
// arrives the clock stops, and at a meeting point everyone gathers round it with confetti.
// Closing puts the clock back where it was.
//
// While it plays the map wrap has the class journey-play (css: only the routes, quietly), and
// main.js draws only the vehicles in rides().
//
// createJourneyPlayer(opts) -> { start(people, { meetAt }), stop(), tick(), layer, playing(), rides() }
//   people: [{ plan, label, color, at }] — plan from planner.plan, or null for someone already
//   at the meeting point (`at`, a station id); label: 'A'… or '' for the route planner's one.
//   opts: { stations, clock, vehicles(), legRoad(leg, plan), busAt(leg, t), jumpTo(t), frame(bounds), wrap (element for the HUD),
//   t (i18n), lineLabel(code), viewOk() (still the panel that started it), syncClock() (the
//   clock's buttons follow), onStop() }

import { END, START } from '../sim/planner.js';
import { isPoint, onOwn } from '../sim/points.js';
import { stopOfId } from '../sim/search.js';
import { patchHtml } from '../ui/dom.js';
import { announce } from '../ui/keyboard.js';

export const PEOPLE_COLORS = ['#e5336b', '#2f7fe0', '#ee8a1c', '#1f9d5a'];
const PLAY_SECONDS = 16; // real seconds for the whole journey
const MIN_SPEED = 20;
const MAX_SPEED = 900;
const HOLD = 90; // simulated seconds after the last arrival before the clock stops
const TRAIL_MAX = 6000;

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hhmm = (t) => {
  const s = ((Math.floor(t) % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
};

// Where someone on a journey is at time t: createLocator({ stations, vehicles, legRoad, busAt }) ->
// { where(person, t), posOf(plan, id), placeOf(at), placeName(at) }. where -> { x, y, state,
// leg } (state: start | walk | bike | car (driving, then parking) | wait | ride | bus | change | arrived; riding in a vehicle
// on the map, x and y are its own and `vehicle` is it). Used by the player and the live
// journey guide (ui/guide.js). legRoad(leg, plan) -> the way of a walk, a ride by bicycle or a bus
// between two stations along the streets ([x, y]; mapRenderer.legRoad) or null: straight. busAt(leg, t) -> { x, y } of the İETT bus
// of a leg (busFleet.js), or null: straight from stop to stop.
export function createLocator({ stations, vehicles, legRoad = () => null, busAt = () => null }) {
  const posOf = (plan, id) => {
    const p = plan.points?.[id] ?? (id === START || id === END ? null : stations.get(id));
    return p ? { x: p.x, y: p.y } : null;
  };
  // A meeting place: a station id, or a point ({ x, y, label }: a square, a shopping centre…).
  const placeOf = (at) => (isPoint(at) ? at : stations.get(at));
  const placeName = (at) => (isPoint(at) ? at.label : stations.get(at)?.name);
  const lerp = (a, b, f) => ({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  // Along the stations of a ride or bus leg, by distance, a fraction f of the way.
  const along = (plan, ids, f) => alongPts(ids.map((id) => posOf(plan, id)).filter(Boolean), f);
  // Along points ({ x, y }), by distance, a fraction f of the way.
  function alongPts(pts, f) {
    if (pts.length < 2) return pts[0] ?? null;
    const seg = pts.slice(1).map((p, k) => Math.hypot(p.x - pts[k].x, p.y - pts[k].y));
    let d = f * seg.reduce((a, b) => a + b, 0);
    for (let k = 0; k < seg.length; k++) {
      if (d <= seg[k] || k === seg.length - 1) return lerp(pts[k], pts[k + 1], seg[k] ? clamp(d / seg[k], 0, 1) : 1);
      d -= seg[k];
    }
    return pts.at(-1);
  }
  const startOf = (leg) => (leg.kind === 'ride' ? leg.board - leg.wait : leg.start);
  const endOf = (leg) => (leg.kind === 'ride' || leg.kind === 'bus' ? leg.arrive : leg.end);

  // { x, y, state, leg } at time t. state: start | walk | bike | car | wait | ride | bus | change | arrived.
  function where(person, t) {
    const { plan } = person;
    if (!plan) {
      const s = placeOf(person.at);
      return { x: s.x, y: s.y, state: 'arrived', at: person.at };
    }
    const legs = plan.legs;
    if (t <= plan.depart) return { ...posOf(plan, legs[0].from), state: 'start', leg: legs[0] };
    for (const leg of legs) {
      if (t < startOf(leg)) return { ...posOf(plan, leg.from), state: 'change', leg };
      if (t > endOf(leg)) continue;
      if (onOwn(leg)) {
        // (a car is at the car park when its drive is over; the rest is parking)
        const secs = leg.drive ?? leg.end - leg.start;
        const f = clamp(secs > 0 ? (t - leg.start) / secs : 1, 0, 1);
        const road = legRoad(leg, plan);
        if (road) return { ...alongPts(road.map(([x, y]) => ({ x, y })), f), state: leg.kind, leg };
        return { ...lerp(posOf(plan, leg.from), posOf(plan, leg.to), f), state: leg.kind, leg };
      }
      if (t < leg.board) return { ...posOf(plan, leg.from), state: 'wait', leg };
      const bus = leg.kind === 'bus' && !leg.link ? busAt(leg, t) : null;
      if (bus) return { x: bus.x, y: bus.y, state: 'bus', leg };
      const f = clamp((t - leg.board) / Math.max(1, leg.arrive - leg.board), 0, 1);
      const road = leg.link ? legRoad(leg, plan) : null;
      if (road) return { ...alongPts(road.map(([x, y]) => ({ x, y })), f), state: 'bus', leg };
      if (leg.kind === 'ride') {
        // In the vehicle itself when it is on the map (a loop's next trip after the turn).
        const id = leg.then && t >= leg.then.at ? leg.then.trip : leg.trip;
        const v = vehicles().find((x) => x.id === id);
        if (v) return { x: v.x, y: v.y, state: 'ride', leg, vehicle: v };
      }
      return { ...along(plan, leg.stops, f), state: leg.kind === 'bus' ? 'bus' : 'ride', leg };
    }
    return { ...posOf(plan, legs.at(-1).to), state: 'arrived', leg: legs.at(-1) };
  }
  return { where, posOf, placeOf, placeName };
}

export function createJourneyPlayer({ stations, clock, vehicles, legRoad, busAt, jumpTo, frame, wrap, t: tr, lineLabel, viewOk, syncClock, onStop }) {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let play = null;

  // ---- HUD ----
  const hud = document.createElement('div');
  hud.className = 'journey-hud';
  hud.hidden = true;
  hud.setAttribute('role', 'region');
  hud.setAttribute('aria-label', tr('The journey on the map'));
  wrap.append(hud);
  hud.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !play) return;
    if (b.dataset.act === 'pause') {
      clock.playing = !clock.playing;
      syncClock?.();
      renderHud();
    }
    else if (b.dataset.act === 'replay') restart();
    else if (b.dataset.act === 'close') stop();
  });

  const { where, posOf, placeOf, placeName } = createLocator({ stations, vehicles, legRoad, busAt });

  // ---- Start, stop ----
  function start(people, { meetAt = null } = {}) {
    const was = play?.was ?? { time: clock.time, speed: clock.speed, playing: clock.playing };
    if (play) play = null;
    const plans = people.map((p) => p.plan).filter(Boolean);
    if (!plans.length) return;
    const t0 = Math.min(...plans.map((p) => p.depart));
    const t1 = Math.max(...plans.map((p) => p.arrive));
    const speed = clamp((t1 - t0) / PLAY_SECONDS, MIN_SPEED, MAX_SPEED);
    play = { people, meetAt, t0, t1, speed, was, trails: people.map(() => []), done: false, partyAt: 0, confetti: [] };
    hud.hidden = false;
    wrap.classList.add('journey-play');
    play.rides = new Set(plans.flatMap((p) => p.legs.flatMap((l) => [l.trip, l.then?.trip].filter(Boolean))));
    renderHud();
    // Frame everything they will pass (above the HUD, shown first).
    const pts = [];
    for (const p of people) {
      if (!p.plan) pts.push(placeOf(p.at));
      else for (const leg of p.plan.legs) for (const id of leg.stops ?? [leg.from, leg.to]) pts.push(posOf(p.plan, id));
    }
    const ok = pts.filter(Boolean);
    const box = { minX: Math.min(...ok.map((p) => p.x)), maxX: Math.max(...ok.map((p) => p.x)), minY: Math.min(...ok.map((p) => p.y)), maxY: Math.max(...ok.map((p) => p.y)) };
    const pad = 12 + 0.08 * Math.max(box.maxX - box.minX, box.maxY - box.minY);
    frame({ minX: box.minX - pad, maxX: box.maxX + pad, minY: box.minY - pad, maxY: box.maxY + pad });
    if (Math.abs(clock.time - t0) > 20) jumpTo(t0);
    clock.speed = speed;
    clock.playing = true;
    syncClock?.();
    renderHud();
  }
  function restart() {
    if (!play) return;
    start(play.people, { meetAt: play.meetAt });
  }
  // Back to the clock as it was (unless `keepClock`).
  function stop({ keepClock = false } = {}) {
    if (!play) return;
    const { was } = play;
    play = null;
    const had = hud.contains(document.activeElement);
    hud.hidden = true;
    hud.replaceChildren();
    wrap.classList.remove('journey-play');
    if (!keepClock) {
      if (Math.abs(clock.time - was.time) > 1) jumpTo(was.time);
      clock.speed = was.speed;
      clock.playing = was.playing;
      syncClock?.();
    }
    onStop?.(had);
  }

  // Every frame: trails, the end, the HUD.
  let hudAt = 0;
  function tick() {
    if (!play) return;
    if (!viewOk()) return stop();
    const t = clock.time;
    // The user moved the clock far away (the time slider): leave it there.
    if (t < play.t0 - 600 || t > play.t1 + 6 * 3600) return stop({ keepClock: true });
    play.people.forEach((p, i) => {
      const w = where(p, t);
      if (!w || !Number.isFinite(w.x)) return;
      const trail = play.trails[i];
      const last = trail.at(-1);
      if (w.state !== 'start' && w.state !== 'arrived' && (!last || Math.hypot(w.x - last[0], w.y - last[1]) > 0.15)) {
        trail.push([w.x, w.y]);
        if (trail.length > TRAIL_MAX) trail.splice(0, trail.length - TRAIL_MAX);
      }
    });
    if (!play.done && t >= play.t1 + HOLD) {
      play.done = true;
      clock.playing = false;
      syncClock?.();
      play.partyAt = performance.now();
      if (!reducedMotion) makeConfetti();
      renderHud();
    }
    const now = performance.now();
    if (now - hudAt > 120) {
      hudAt = now;
      renderHud();
    }
  }

  // ---- HUD content ----
  const stationName = (plan, id) => (id === START || id === END ? null : plan?.points?.[id]?.label ?? stations.get(id)?.name);
  function status(p, w) {
    const t = clock.time;
    // (the end a meeting place off the network: its own name)
    const name = (id) => (id === END ? (p.plan.points?.[END]?.spot ? p.plan.points[END].label : null) : stationName(p.plan, id));
    switch (w.state) {
      case 'start':
        // (picked up on the way: waiting there; meeting at a time, some set off later)
        if (p.pickup) return tr('Waiting at {name} to be picked up', { name: stations.get(p.pickup)?.name ?? '' });
        return p.plan && p.plan.depart - clock.time > 90 ? tr('Leaves at {time}', { time: hhmm(p.plan.leaveBy ?? p.plan.depart) }) : tr('Setting off');
      case 'walk':
        return !name(w.leg.to) ? tr('Walking to the destination') : tr(stopOfId(w.leg.to) !== null ? 'Walking to the {name} bus stop' : 'Walking to {name}', { name: name(w.leg.to) });
      case 'bike':
        return !name(w.leg.to) ? tr('Cycling to the destination') : tr('Cycling to {name}', { name: name(w.leg.to) });
      case 'car':
        return t > w.leg.start + w.leg.drive ? tr('Parking at {name}', { name: w.leg.park.name }) : tr('Driving to {name}', { name: w.leg.park.name });
      case 'wait':
        return tr('Waiting for {line} at {name}', { line: w.leg.kind === 'bus' ? w.leg.code : lineLabel(w.leg.line.code), name: name(w.leg.from) });
      case 'change':
        return tr('Changing at {name}', { name: name(w.leg.from) ?? '' });
      case 'ride':
        return tr('On {line} → {name}', { line: lineLabel(w.leg.line.code), name: name(w.leg.to) });
      case 'bus':
        return tr('On bus {line} → {name}', { line: w.leg.code, name: name(w.leg.to) });
      default:
        return p.plan ? tr('There at {time} ✓', { time: hhmm(p.plan.arrive) }) : tr('Already there ✓');
    }
  }
  function renderHud() {
    if (!play) return;
    const t = clock.time;
    const f = clamp((t - play.t0) / Math.max(1, play.t1 - play.t0), 0, 1);
    const doing = play.people.map((p) => status(p, where(p, t)));
    const rows = play.people.map((p, i) => `<li><span class="jh-tag" style="background:${p.color}"${p.label ? '' : ' aria-hidden="true"'}>${p.label || '●'}</span><span class="jh-status">${esc(doing[i])}</span></li>`);
    const meet = play.meetAt ? placeName(play.meetAt) : null;
    const title = play.done
      ? meet
        ? tr('Everyone met at {name} · {time}', { name: meet, time: hhmm(play.t1) })
        : tr('Arrived · {time}', { time: hhmm(play.t1) })
      : meet
        ? tr('On the way to {name}', { name: meet })
        : tr('On the way');
    const button = (act, name, sign) => `<button type="button" data-act="${act}" title="${esc(name)}" aria-label="${esc(name)}">${sign}</button>`;
    const html =
      `<div class="jh-head"><strong class="jh-time">${hhmm(t)}</strong><span class="jh-title">${esc(title)}</span>` +
      `<span class="jh-btns">${play.done ? '' : button('pause', clock.playing ? tr('Pause') : tr('Play'), clock.playing ? '❚❚' : '▶')}` +
      `${button('replay', tr('Play again'), '↺')}${button('close', tr('Close'), '✕')}</span></div>` +
      `<div class="jh-bar"><span style="width:${(100 * f).toFixed(1)}%"></span></div><ul class="jh-people">${rows.join('')}</ul>`;
    if (html !== play.shown) {
      play.shown = html;
      patchHtml(hud, html); // (in place: a button that has the focus keeps it)
    }
    // Said when somebody does something else, and at the end; not with each minute.
    const now = [play.done ? title : null, ...play.people.map((p, i) => (p.label ? `${p.label}: ${doing[i]}` : doing[i]))];
    const news = now.filter((x, i) => x && x !== play.said?.[i]);
    play.said = now;
    if (news.length) announce(news.join('. '));
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // ---- Confetti at the meeting point (or the destination) ----
  function makeConfetti() {
    const colors = play.people.map((p) => p.color);
    play.confetti = Array.from({ length: 70 }, (_, k) => {
      const a = Math.random() * Math.PI * 2;
      const v = 90 + Math.random() * 170;
      return { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, spin: (Math.random() - 0.5) * 12, color: colors[k % colors.length], w: 4 + Math.random() * 4, h: 2 + Math.random() * 3 };
    });
  }

  // ---- Drawing, on the vehicle canvas over the vehicles ----
  function drawPerson(ctx, x, y, p, w, now) {
    const r = 10;
    if (w.state === 'wait' || w.state === 'change' || w.state === 'start') {
      // A ring breathing while they wait.
      const ph = reducedMotion ? 0.5 : (now % 1400) / 1400;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2;
      ctx.globalAlpha = 0.75 * (1 - ph);
      ctx.beginPath();
      ctx.arc(x, y, r + 2 + 12 * ph, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (w.state === 'ride' || w.state === 'bus') {
      ctx.strokeStyle = w.state === 'bus' ? '#2f6fd0' : w.leg.line.color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(x, y, r + 3.5, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.fillStyle = p.color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    if (p.label) {
      ctx.font = '700 11.5px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(p.label, x, y + 0.5);
    } else {
      ctx.beginPath();
      ctx.arc(x, y - 2.6, 2.4, 0, 2 * Math.PI);
      ctx.moveTo(x + 4.6, y + 5);
      ctx.arc(x, y + 5, 4.6, 0, Math.PI, true);
      ctx.fill();
    }
    if (w.state === 'bike' || w.state === 'walk' || w.state === 'car') {
      // A small badge: on foot, by bike or at the wheel.
      ctx.font = '700 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(w.state === 'bike' ? '🚲' : w.state === 'car' ? '🚗' : '🚶', x + r + 6, y - r);
    }
  }

  const layer = {
    over: true,
    draw({ ctx, toScreen, now }) {
      if (!play) return;
      const t = clock.time;
      // Trails: a light casing, then the person's colour.
      play.trails.forEach((trail, i) => {
        if (trail.length < 2) return;
        const pts = trail.map(([x, y]) => toScreen(x, y));
        for (const [width, color, alpha] of [[7, 'rgba(255,255,255,0.85)', 1], [3.5, play.people[i].color, 0.95]]) {
          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = width;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(...pts[0]);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(...pts[k]);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      });
      // People; those who have arrived stand round the meeting point.
      // Others in the same place (riding together after a pick-up): side by side.
      const n = play.people.length;
      const placed = [];
      play.people.forEach((p, i) => {
        const w = where(p, t);
        if (!w || !Number.isFinite(w.x)) return;
        let [x, y] = toScreen(w.x, w.y);
        if (w.state === 'arrived' && n > 1) {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
          x += Math.cos(a) * 15;
          y += Math.sin(a) * 15;
        } else {
          const near = placed.filter((q) => Math.hypot(q.x0 - x, q.y0 - y) < 8).length;
          placed.push({ x0: x, y0: y });
          x += near * 14;
        }
        drawPerson(ctx, x, y, p, w, now);
      });
      // Everyone there: rings in their colours and confetti from the meeting point.
      if (play.done) {
        const end = play.meetAt ? placeOf(play.meetAt) : where(play.people[0], t);
        const [cx, cy] = toScreen(end.x, end.y);
        const s = (now - play.partyAt) / 1000;
        play.people.forEach((p, i) => {
          const ph = ((s + i * 0.35) % 1.6) / 1.6;
          if (s > 4.8 && ph < 0.05) return;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 3;
          ctx.globalAlpha = (1 - ph) * (s < 4.8 ? 0.9 : 0.4);
          ctx.beginPath();
          ctx.arc(cx, cy, 24 + 46 * ph, 0, 2 * Math.PI);
          ctx.stroke();
        });
        ctx.globalAlpha = 1;
        if (s < 3.2) {
          for (const c of play.confetti) {
            const x = cx + c.vx * s;
            const y = cy + c.vy * s + 260 * s * s;
            ctx.save();
            ctx.globalAlpha = clamp(1.4 - s / 2.4, 0, 1);
            ctx.translate(x, y);
            ctx.rotate(c.spin * s);
            ctx.fillStyle = c.color;
            ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
            ctx.restore();
          }
        }
      }
    },
  };

  return { start, stop, tick, layer, playing: () => Boolean(play), rides: () => play?.rides ?? new Set() };
}
