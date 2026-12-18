// Live journey: the route planner's journey step by step, as it happens on the simulation
// clock. A card over the map says what to do now ("Board M2 towards Hacıosman · 3 min",
// "Get off at the next stop: Taksim"), what comes after and when you get there; the map
// follows you (a dot riding in the very vehicle of the plan) until you move it.
//
// Every simulated minute it looks for trouble, from where you will be next (the station you
// are walking or riding to, or the platform you are on):
//   - a ride running later than when it was planned (the vehicle's own delay, a breakdown),
//     so much that the next connection's wait is gone: "you would miss it", and a new way;
//   - arriving later than planned: how late, and a quicker way if there is one;
//   - a way quicker by MIN_GAIN or more (a line running again, say).
// "I missed it" plans again from the platform you are on, now; "Plan from where I am" from
// the place the browser says you are. Taking a new way keeps the part already travelled.
//
// For a phone in a pocket, it sets reminders (ui/reminders.js) for each step: time to leave,
// time to be on the platform, where to change, and the stop before the one to get off at.
//
// createGuide(opts) -> { start(plan, replan), stop(), tick(), layer, active(), plan() }
//   replan(origin, t, viaIds) -> plan | null: from a station or point at t to the journey's
//   end (through the stops still to make). opts: { stations, clock, vehicles(), legRoad(leg, plan), wrap, t, lineLabel,
//   reminders, pan(x, y, first) (first: zoom in to it too), onPlan(plan), onStop(), onTrip(id)
//   (a ride's badge clicked: that vehicle), locate() -> Promise<point|null>,
//   isLive(), goLive() }

import { END, START } from '../sim/planner.js';
import { createLocator } from '../render/journeyPlayer.js';
import { formatTL, textOn } from './labels.js';
import { realTime, shiftsOf } from '../sim/scheduler.js';

const CHECK_EVERY = 60; // s of simulated time
const MIN_GAIN = 180; // s: "a faster way"
const LATE_SHOW = 120; // s: "running late"
const AHEAD = 120; // s: reminders this long before boarding and leaving
const COLOR = '#1a73e8';

const hhmm = (t) => {
  const s = ((Math.floor(t) % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const isRide = (leg) => leg.kind === 'ride' || leg.kind === 'bus';

export function createGuide({ stations, clock, vehicles, legRoad, wrap, t: tr, lineLabel, reminders, pan, onPlan, onStop, onTrip, locate, isLive, goLive }) {
  const { where } = createLocator({ stations, vehicles, legRoad });
  let g = null;

  // ---- The card ----
  const card = document.createElement('div');
  card.className = 'guide-card';
  card.hidden = true;
  card.setAttribute('role', 'status');
  wrap.append(card);
  card.addEventListener('click', async (e) => {
    const trip = e.target.closest('[data-guide-trip]');
    if (trip && g) return onTrip?.(trip.dataset.guideTrip);
    const b = e.target.closest('[data-act]');
    if (!b || !g) return;
    const act = b.dataset.act;
    if (act === 'close') stop();
    else if (act === 'follow') {
      g.follow = !g.follow;
      g.lastPan = null;
    } else if (act === 'switch' && g.alert?.plan) take(g.alert.plan, g.alert.merge);
    else if (act === 'dismiss' && g.alert) {
      g.dismissed.add(g.alert.sig);
      g.alert = null;
    } else if (act === 'missed') missed();
    else if (act === 'here') {
      const point = await locate();
      if (!point || !g) return;
      const k = currentIndex(clock.time);
      const alt = g.replan(point, clock.time, viasFrom(k));
      if (alt) take(alt, false, tr('New way from where you are: arrive {time}', { time: hhmm(alt.arrive) }));
      else say(tr('No way found from where you are.'));
    } else if (act === 'live') {
      goLive();
      if (!g) return;
      // (the journey was planned on the simulation's time: plan it again from now)
      const legs = g.plan.legs;
      const origin = legs[0].from === START ? g.plan.points?.[START] : legs[0].from;
      const alt = origin ? g.replan(origin, clock.time, viasFrom(0)) : null;
      if (alt) take(alt, false, tr('Planned again for the real time: arrive {time}', { time: hhmm(alt.arrive) }));
    }
    render(true);
  });
  // Moving the map yourself stops it following you.
  wrap.addEventListener('pointerdown', (e) => {
    if (!g || card.contains(e.target) || e.target.closest('.sim-controls, .zoom-controls, .side-panel, .reminder-pop')) return;
    if (g.follow) {
      g.follow = false;
      render(true);
    }
  });

  // ---- Names ----
  const nameOf = (plan, id) =>
    id === START ? plan.points?.[START]?.label ?? tr('your start')
      : id === END ? plan.points?.[END]?.label ?? tr('your destination')
        : stations.get(id)?.name ?? '';
  const lineOf = (leg) => (leg.kind === 'bus' ? leg.code : lineLabel(leg.line.code));
  const colorOf = (leg) => (leg.kind === 'bus' ? '#3a7bd5' : leg.line.color);
  const towards = (leg) => (leg.kind !== 'ride' ? tr('İETT bus') : leg.svc.loop ? tr('Loop') : tr('towards {to}', { to: leg.svc.terminus.name }));
  // (a ride's badge names its vehicle: a click on it opens that vehicle, main.js)
  const badge = (leg) => `<span class="gc-line"${leg.kind === 'ride' ? ` data-guide-trip="${esc(leg.trip)}"` : ''} style="background:${esc(colorOf(leg))};color:${esc(textOn(colorOf(leg)))}">${esc(lineOf(leg))}</span>`;

  // ---- How it is going ----
  // A ride's times with the delays known now (breakdowns: scheduler.js shifts, as the planner
  // sees them), against those it was planned with: { board, arrive } in seconds later (0: on
  // time). Without its trip (a bus, a loop's two trips) the vehicle's own lateness, if it is
  // on the map.
  function shiftOf(leg) {
    if (leg.kind !== 'ride') return { board: 0, arrive: 0 };
    const t = clock.time;
    const stops = leg.svc.profile.stops;
    const i = leg.svc.stopIndex.get(leg.from);
    const j = leg.svc.stopIndex.get(leg.to);
    if (leg.start !== undefined && !leg.then && i !== undefined && j !== undefined && j > i) {
      const sh = shiftsOf(leg.svc, leg.k, t);
      return { board: Math.max(0, leg.start + realTime(sh, stops[i].depart) - leg.board), arrive: Math.max(0, leg.start + realTime(sh, stops[j].arrive) - leg.arrive) };
    }
    const v = vehicles().find((x) => x.id === leg.trip);
    const late = v ? Math.max(0, (v.late ?? 0) - Math.max(0, leg.late ?? 0)) : 0;
    return { board: late, arrive: late };
  }
  // { arrive (expected), broken (index of a connection that would be missed, or -1), prev }
  function expected(plan, t) {
    let prev = null;
    let prevShift = null;
    for (let k = 0; k < plan.legs.length; k++) {
      const leg = plan.legs[k];
      if (!isRide(leg)) continue;
      const s = shiftOf(leg);
      // A connection still to make: getting to its platform (the time the plan allowed for
      // the change) after the late arrival, is the vehicle already gone?
      if (prev && t < leg.board + s.board) {
        const change = leg.board - Math.max(0, leg.wait ?? 0) - prev.arrive;
        if (prev.arrive + prevShift.arrive + change > leg.board + s.board) return { arrive: plan.arrive + prevShift.arrive, broken: k, prev };
      }
      prev = leg;
      prevShift = s;
    }
    return { arrive: plan.arrive + (prevShift?.arrive ?? 0), broken: -1 };
  }
  const currentIndex = (t) => {
    const w = where({ plan: g.plan }, t);
    const k = g.plan.legs.indexOf(w.leg);
    return k < 0 ? g.plan.legs.length : k;
  };
  const viasFrom = (k) => (g.plan.vias ?? []).filter((v) => v.index >= k).map((v) => v.id);
  // Where the journey could carry on from: { origin, at, k (its first leg still to come) }.
  function resumePoint(t) {
    const plan = g.plan;
    const w = where({ plan }, t);
    const k = plan.legs.indexOf(w.leg);
    const leg = w.leg;
    const station = (id) => (id === START ? plan.points?.[START] : id === END ? null : id);
    if (w.state === 'start') return { origin: station(plan.legs[0].from), at: t, k: 0 };
    if (w.state === 'walk' || w.state === 'bike') return leg.to === END ? null : { origin: leg.to, at: leg.end, k: k + 1 };
    if (w.state === 'wait' || w.state === 'change') return { origin: station(leg.from), at: t, k };
    if (w.state === 'ride' || w.state === 'bus') return leg.to === END ? null : { origin: leg.to, at: Math.max(t, leg.arrive + shiftOf(leg).arrive), k: k + 1 };
    return null;
  }
  const sigOf = (legs) => legs.filter(isRide).map((l) => `${lineOf(l)}:${l.from}>${l.to}`).join('|');
  // The plan with its legs from k on replaced by alt's; the rides kept take the delays known
  // now (alt carries on from the late arrival).
  function merged(alt, k) {
    const plan = g.plan;
    const shift = (v) => ({ ...v, index: v.index + k });
    const kept = plan.legs.slice(0, k).map((leg) => {
      if (!isRide(leg)) return leg;
      const s = shiftOf(leg);
      return s.board || s.arrive ? { ...leg, board: leg.board + s.board, arrive: leg.arrive + s.arrive, late: (leg.late ?? 0) + s.arrive } : leg;
    });
    return {
      ...alt,
      fare: undefined, // (worked out again for the whole way: the panel's guidePlan)
      legs: [...kept, ...alt.legs],
      vias: [...(plan.vias ?? []).filter((v) => v.index < k), ...(alt.vias ?? []).map(shift)],
      depart: plan.depart,
      firstBoard: plan.firstBoard,
      leaveBy: plan.leaveBy,
      duration: alt.arrive - plan.depart,
      points: { [START]: plan.points?.[START] ?? null, [END]: alt.points?.[END] ?? plan.points?.[END] ?? null },
    };
  }
  function check(t) {
    const r = resumePoint(t);
    if (!r || !r.origin) {
      g.alert = null;
      return;
    }
    const exp = expected(g.plan, t);
    const alt = g.replan(r.origin, r.at, viasFrom(r.k));
    const altSig = alt ? sigOf(alt.legs) : null;
    let alert = null;
    if (exp.broken >= 0) {
      const next = g.plan.legs[exp.broken];
      alert = {
        kind: 'missed',
        text: tr('{line} is running late: you would miss {next} at {name}.', { line: lineOf(exp.prev), next: lineOf(next), name: nameOf(g.plan, next.from) }),
        plan: alt,
      };
    } else if (exp.arrive > g.plan.arrive + LATE_SHOW) {
      alert = {
        kind: 'late',
        text: tr('Running {n} min late: arriving {time}.', { n: Math.round((exp.arrive - g.plan.arrive) / 60), time: hhmm(exp.arrive) }),
        plan: alt && alt.arrive < exp.arrive - 60 && altSig !== sigOf(g.plan.legs.slice(r.k)) ? alt : null,
      };
    } else if (alt && alt.arrive <= exp.arrive - MIN_GAIN && altSig !== sigOf(g.plan.legs.slice(r.k))) {
      alert = { kind: 'faster', text: tr('A faster way now: {n} min sooner.', { n: Math.round((exp.arrive - alt.arrive) / 60) }), plan: alt };
    }
    if (alert) {
      alert.merge = r.k === 0 ? false : r.k; // (from the start: the whole journey anew)
      alert.sig = `${alert.kind}|${altSig}`;
      if (g.dismissed.has(alert.sig)) alert = null;
    }
    // (said out loud once, when it first comes up)
    if (alert && alert.sig !== g.alert?.sig && alert.kind !== 'faster') reminders.notify(alert.kind === 'missed' ? tr('Connection in danger') : tr('Running late'), alert.text);
    g.alert = alert;
  }
  // Take a new way: from leg k on (merge), or the whole journey.
  function take(alt, k, note = null) {
    g.plan = k === false || k === undefined || k === null ? alt : merged(alt, k);
    g.alert = null;
    say(note ?? tr('New way: arrive {time}', { time: hhmm(g.plan.arrive) }));
    g.checkedAt = clock.time;
    g.trail = [];
    onPlan(g.plan);
    setReminders();
  }
  function missed() {
    const t = clock.time;
    const w = where({ plan: g.plan }, t);
    let k = g.plan.legs.indexOf(w.leg);
    // (riding by the timetable, but still on the platform: plan from where that ride starts)
    if (k < 0) return;
    if (w.state === 'walk' || w.state === 'bike') k += 1;
    const leg = g.plan.legs[k];
    if (!leg) return;
    const origin = leg.from === START ? g.plan.points?.[START] : leg.from;
    // (the one missed has gone, even if the timetable says it is still there)
    const after = isRide(leg) ? Math.max(t, leg.board + shiftOf(leg).board + 1) : t;
    const alt = g.replan(origin, after, viasFrom(k));
    if (alt) take(alt, k === 0 ? false : k, tr('Next way from {name}: arrive {time}', { name: nameOf(g.plan, leg.from), time: hhmm(alt.arrive) }));
    else say(tr('No way found from here now.'));
  }

  // A line on the card for a few seconds (a new way taken, none found).
  const NOTE_MS = 8000;
  function say(text) {
    g.note = text;
    g.noteAt = performance.now();
  }

  // ---- Reminders for each step (ui/reminders.js) ----
  function setReminders() {
    reminders.removeWhere('guide:');
    const plan = g.plan;
    const now = clock.time;
    const add = (key, at, title, body = '') => {
      if (at > now + 5) reminders.add({ key: `guide:${key}`, at, title, body });
    };
    const first = plan.legs[0];
    add('leave', (plan.leaveBy ?? plan.depart) - AHEAD, tr('Time to leave'), isRide(first)
      ? tr('{line} {towards} from {name} at {time}', { line: lineOf(first), towards: towards(first), name: nameOf(plan, first.from), time: hhmm(first.board) })
      : tr('Walk to {name}', { name: nameOf(plan, first.to) }));
    plan.legs.forEach((leg, k) => {
      if (!isRide(leg)) return;
      const prev = plan.legs[k - 1];
      if (prev && isRide(prev)) add(`change${k}`, prev.arrive, tr('Change at {name}', { name: nameOf(plan, leg.from) }), tr('{line} {towards} at {time}', { line: lineOf(leg), towards: towards(leg), time: hhmm(leg.board) }));
      else if (k > 0) add(`board${k}`, leg.board - AHEAD, tr('To the platform'), tr('{line} {towards} at {time}', { line: lineOf(leg), towards: towards(leg), time: hhmm(leg.board) }));
      // The stop before the one to get off at (timetabled rides; a bus: two minutes before).
      let at = leg.arrive - 120;
      if (leg.kind === 'ride') {
        const stops = leg.svc.profile.stops;
        const i = leg.svc.stopIndex.get(leg.from);
        const j = leg.svc.stopIndex.get(leg.to);
        if (i !== undefined && j !== undefined && j > i) at = leg.board + (stops[j - 1].depart - stops[i].depart);
      }
      const back = refundOf(plan, k);
      add(`off${k}`, at, tr('Get off at the next stop: {name}', { name: nameOf(plan, leg.to) }), back ? `${lineOf(leg)} · ${refundTip(back)}` : lineOf(leg));
    });
  }

  // The ride ending with leg k priced by the distance (the Marmaray, the Metrobüs, M11): what the
  // refund reader on the way out gives back (fares.js; the plan's fare is the panel's), or null.
  function refundOf(plan, k) {
    const paid = plan.fare?.legs?.find((x) => x.last === k && x.kind === 'distance');
    return paid && !paid.night && paid.refund > 0 ? paid.refund : null;
  }
  const refundTip = (x) => tr('On the way out, tap your card on the refund reader: {x} back', { x: formatTL(x) });

  // ---- Start, stop ----
  function start(plan, replan) {
    g = { plan, replan, follow: true, alert: null, dismissed: new Set(), checkedAt: -Infinity, note: null, lastPan: null, trail: [], arrivedAt: null };
    card.hidden = false;
    wrap.classList.add('guide-on');
    onPlan(plan);
    setReminders();
    render(true);
  }
  function stop() {
    if (!g) return;
    g = null;
    card.hidden = true;
    card.replaceChildren();
    wrap.classList.remove('guide-on');
    reminders.removeWhere('guide:');
    onStop?.();
  }

  // ---- Every frame ----
  let renderedAt = 0;
  function tick() {
    if (!g) return;
    const t = clock.time;
    if (Math.abs(t - g.checkedAt) >= CHECK_EVERY) {
      g.checkedAt = t;
      check(t);
    }
    const w = where({ plan: g.plan }, t);
    if (w && Number.isFinite(w.x)) {
      const last = g.trail.at(-1);
      if (w.state !== 'start' && (!last || Math.hypot(last.x - w.x, last.y - w.y) > 0.5)) g.trail.push({ x: w.x, y: w.y });
      if (g.follow && (!g.lastPan || Math.hypot(g.lastPan.x - w.x, g.lastPan.y - w.y) > 0.2)) {
        const first = !g.lastPan;
        g.lastPan = { x: w.x, y: w.y };
        pan(w.x, w.y, first);
      }
    }
    const now = performance.now();
    if (now - renderedAt > 250) {
      renderedAt = now;
      render();
    }
  }

  // What to do now, and after. -> { main (html), sub, count (s or null), urgent, next }
  function instruction(t) {
    const plan = g.plan;
    const w = where({ plan }, t);
    const legs = plan.legs;
    const k = legs.indexOf(w.leg);
    const leg = w.leg;
    const exp = expected(plan, t);
    const nextOf = (j) => {
      const n = legs[j];
      const via = (plan.vias ?? []).find((v) => v.index === j);
      const pick = via ? `${tr('Pick up your friend at {name}', { name: nameOf(plan, via.id) })} · ` : '';
      if (!n) return tr('Arrive at {name} · {time}', { name: nameOf(plan, legs.at(-1).to), time: hhmm(exp.arrive) });
      if (isRide(n)) return `${pick}${badge(n)} ${esc(towards(n))} · ${hhmm(n.board + shiftOf(n).board)}`;
      return pick + esc(n.kind === 'bike' ? tr('Cycle to {name}', { name: nameOf(plan, n.to) }) : tr('Walk to {name}', { name: nameOf(plan, n.to) }));
    };
    if (w.state === 'arrived') {
      g.arrivedAt ??= t;
      return { main: esc(tr('You have arrived ✓')), sub: esc(`${nameOf(plan, legs.at(-1).to)} · ${hhmm(plan.arrive)}`), count: null, next: null, done: true };
    }
    if (w.state === 'start') {
      const first = legs[0];
      const leave = plan.leaveBy ?? plan.depart;
      if (isRide(first)) return { main: `${badge(first)} ${esc(tr('Board at {name}', { name: nameOf(plan, first.from) }))}`, sub: esc(`${towards(first)} · ${hhmm(first.board + shiftOf(first).board)}`), count: first.board + shiftOf(first).board - t, next: nextOf(1) };
      return { main: esc(first.kind === 'bike' ? tr('Cycle to {name}', { name: nameOf(plan, first.to) }) : tr('Walk to {name}', { name: nameOf(plan, first.to) })), sub: esc(tr('Leave by {time}', { time: hhmm(leave) })), count: leave - t, next: nextOf(1) };
    }
    if (w.state === 'walk' || w.state === 'bike') {
      return { main: esc(w.state === 'bike' ? tr('Cycle to {name}', { name: nameOf(plan, leg.to) }) : tr('Walk to {name}', { name: nameOf(plan, leg.to) })), sub: esc(tr('There at {time}', { time: hhmm(leg.end) })), count: leg.end - t, next: nextOf(k + 1) };
    }
    if (w.state === 'wait' || w.state === 'change') {
      if (!isRide(leg)) return { main: esc(tr('Walk to {name}', { name: nameOf(plan, leg.to) })), sub: '', count: leg.start - t, next: nextOf(k + 1) };
      const s = shiftOf(leg).board;
      // Its vehicle standing at this platform: on you get.
      const v = leg.kind === 'ride' ? vehicles().find((x) => x.id === leg.trip) : null;
      const here = v && v.state === 'dwelling' && v.at?.id === leg.from;
      const late = s >= 60 ? ` · ${tr('{n} min late', { n: Math.round(s / 60) })}` : '';
      return {
        main: `${badge(leg)} ${esc(here ? tr('It’s at the platform: get on!') : towards(leg))}`,
        sub: esc(`${tr('From {name} at {time}', { name: nameOf(plan, leg.from), time: hhmm(leg.board + s) })}${late}`),
        count: leg.board + s - t,
        urgent: here,
        next: tr('Get off at {name}', { name: nameOf(plan, leg.to) }),
      };
    }
    // Riding: how many stops are left, from the vehicle itself when it is on the map.
    const s = shiftOf(leg).arrive;
    let left = null;
    if (w.vehicle?.next) {
      const i = leg.stops.indexOf(w.vehicle.next.id);
      if (i > 0) left = leg.stops.length - i;
    }
    if (left === null) {
      const f = (t - leg.board) / Math.max(1, leg.arrive - leg.board);
      left = Math.max(1, Math.round((1 - f) * (leg.stops.length - 1)));
    }
    const last = left <= 1;
    const back = refundOf(plan, k);
    return {
      tip: back ? refundTip(back) : null,
      main: `${badge(leg)} ${esc(last ? tr('Get off at the next stop: {name}', { name: nameOf(plan, leg.to) }) : tr('Get off at {name}', { name: nameOf(plan, leg.to) }))}`,
      sub: esc(`${tr(left === 1 ? '{n} stop left' : '{n} stops left', { n: left })} · ${hhmm(leg.arrive + s)}${s >= 60 ? ` · ${tr('{n} min late', { n: Math.round(s / 60) })}` : ''}`),
      count: leg.arrive + s - t,
      urgent: last,
      next: nextOf(k + 1),
    };
  }

  function render(force = false) {
    if (!g) return;
    const t = clock.time;
    const ins = instruction(t);
    const exp = expected(g.plan, t);
    const f = Math.max(0, Math.min(1, (t - g.plan.depart) / Math.max(1, exp.arrive - g.plan.depart)));
    const count = ins.count === null ? '' : ins.count < 60 ? `<b>${ins.count <= 0 ? tr('now') : '&lt;1'}</b><small>${ins.count <= 0 ? '' : tr('min')}</small>` : `<b>${Math.ceil(ins.count / 60)}</b><small>${tr('min')}</small>`;
    const lateBy = exp.arrive - g.plan.arrive;
    const alert = g.alert
      ? `<div class="gc-alert ${g.alert.kind}"><span>${esc(g.alert.text)}</span>${g.alert.plan ? `<button type="button" data-act="switch">${esc(tr('Take the new way · arrive {time}', { time: hhmm(g.alert.plan.arrive) }))}</button>` : ''}<button type="button" class="gc-x" data-act="dismiss" aria-label="${esc(tr('Dismiss'))}">✕</button></div>`
      : '';
    const html =
      `<div class="gc-head"><span class="gc-live"><i></i>${esc(tr('Live journey'))}</span>` +
      `<span class="gc-eta">${esc(tr('Arrive {time}', { time: hhmm(exp.arrive) }))}${lateBy >= 60 ? ` <em>+${Math.round(lateBy / 60)}</em>` : ''}</span>` +
      `<span class="gc-btns"><button type="button" data-act="follow" aria-pressed="${g.follow}" title="${esc(tr('Follow me on the map'))}">◎</button><button type="button" data-act="close" title="${esc(tr('End the live journey'))}">✕</button></span></div>` +
      `<div class="gc-now${ins.urgent ? ' urgent' : ''}${ins.done ? ' done' : ''}"><div class="gc-main"><strong>${ins.main}</strong>${ins.sub ? `<span>${ins.sub}</span>` : ''}</div>${count ? `<div class="gc-count">${count}</div>` : ''}</div>` +
      (ins.next ? `<div class="gc-next"><span>${esc(tr('Then'))}</span> ${ins.next}</div>` : '') +
      (ins.tip ? `<div class="gc-tip">💳 ${esc(ins.tip)}</div>` : '') +
      `<div class="gc-bar"><span style="width:${(100 * f).toFixed(1)}%"></span></div>` +
      alert +
      (g.note && performance.now() - g.noteAt < NOTE_MS ? `<div class="gc-note">${esc(g.note)}</div>` : '') +
      (isLive() ? '' : `<div class="gc-sim">${esc(tr('Times follow the simulation clock.'))} <button type="button" class="link-button" data-act="live">${esc(tr('Use the real time'))}</button></div>`) +
      (ins.done ? '' : `<div class="gc-actions"><button type="button" data-act="missed">${esc(tr('I missed it'))}</button><button type="button" data-act="here">📍 ${esc(tr('Plan from where I am'))}</button></div>`);
    if (force || card.innerHTML !== html) card.innerHTML = html;
  }

  // ---- On the map: you, and where you have been ----
  const layer = {
    draw({ ctx, toScreen, now }) {
      if (!g) return;
      const t = clock.time;
      const w = where({ plan: g.plan }, t);
      if (!w || !Number.isFinite(w.x)) return;
      if (g.trail.length > 1) {
        const pts = [...g.trail, w].map((p) => toScreen(p.x, p.y));
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        for (const [color, width] of [['#fff', 7], [COLOR, 3.5]]) {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.moveTo(...pts[0]);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(...pts[k]);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      const [x, y] = toScreen(w.x, w.y);
      const ph = (now / 1400) % 1;
      ctx.fillStyle = COLOR;
      ctx.globalAlpha = 0.25 * (1 - ph);
      ctx.beginPath();
      ctx.arc(x, y, 9 + 16 * ph, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = COLOR;
      ctx.beginPath();
      ctx.arc(x, y, 6.5, 0, Math.PI * 2);
      ctx.fill();
    },
  };

  return { start, stop, tick, layer, active: () => Boolean(g), plan: () => g?.plan ?? null };
}
