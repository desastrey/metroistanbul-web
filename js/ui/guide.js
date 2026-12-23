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
//   - a way quicker by MIN_GAIN or more (a line running again, say);
//   - at the real time, a fault Metro İstanbul announces on a line still to be ridden
//     (sim/faultsOnWay.js): no trains there, and a way round it (off the train before it, if one is
//     on it already); or late ones, and another way if that isn't much longer. No way it then
//     offers goes where no train runs.
// "I missed it" plans again from the platform you are on, now; "Plan from where I am" from
// the place the browser says you are. Taking a new way keeps the part already travelled.
//
// With "Follow my real location" (asked for once, then kept in this browser) it watches where the phone
// is, while the clock is at the real time, and compares that with the plan (sim/onWay.js): a train
// missed, one behind its times, a stop ridden past, another way taken. Two fixes in a row have to say
// so. Without a fix (a tunnel) it goes by the timetable, and says that. The place never leaves the page.
//
// For a phone in a pocket, it sets reminders (ui/reminders.js) for each step: time to leave,
// time to be on the platform, where to change, and the stop before the one to get off at. With
// "Say it aloud" (off until pressed, then kept in this browser) it says those, and what comes up.
//
// createGuide(opts) -> { start(plan, replan), stop(), tick(), layer, active(), plan() }
//   replan(origin, t, viaIds, { inside, shut }) -> plan | null: from a station or point at t to the
//   journey's end (through the stops still to make; the others: planner.js plan). opts: { stations, clock, vehicles(), legRoad(leg, plan), busAt(leg, t), wrap, t, lineLabel,
//   reminders, pan(x, y, first) (first: zoom in to it too), onPlan(plan), onStop(), onTrip(id)
//   (a ride's badge clicked: that vehicle), locate() -> Promise<point|null>,
//   faults() -> what is announced now (faultsOnWay.js readFaults), voice (ui/speech.js) or null,
//   isLive(), goLive(), point(lat, lng) -> a point (main.js makePoint), stopPoint(id) -> a bus stop
//   (search.js busStopId) as one }

import { END, START } from '../sim/planner.js';
import { hitAt, shutOf } from '../sim/faultsOnWay.js';
import { onOwn } from '../sim/points.js';
import { stopOfId } from '../sim/search.js';
import { createLocator } from '../render/journeyPlayer.js';
import { patchHtml } from './dom.js';
import { announce } from './keyboard.js';
import { formatTL, textOn } from './labels.js';
import { realTime, shiftsOf } from '../sim/scheduler.js';
import { ACCURACY, judge, wayOf } from '../sim/onWay.js';

const CHECK_EVERY = 60; // s of simulated time
const MIN_GAIN = 180; // s: "a faster way"
const LATE_SHOW = 120; // s: "running late"
const AHEAD = 120; // s: reminders this long before boarding and leaving
const COLOR = '#1a73e8';
const GPS_KEY = 'metroistanbul.guide-gps';
const VOICE_KEY = 'metroistanbul.guide-voice';
const ROUND = 15 * 60; // s: this much longer to go round a line said to run late, unless it says how late
const FIX_FRESH = 45_000; // ms: an older fix says nothing about now
const SURE = 12_000; // ms between two fixes that say the same, to believe it

const hhmm = (t) => {
  const s = ((Math.floor(t) % 86400) + 86400) % 86400;
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const isRide = (leg) => !onOwn(leg);

export function createGuide({ stations, clock, vehicles, legRoad, busAt, wrap, t: tr, lineLabel, reminders, pan, onPlan, onStop, onTrip, locate, isLive, goLive, point: pointOf, stopPoint, faults = () => [], voice = null }) {
  const { where } = createLocator({ stations, vehicles, legRoad, busAt });
  let g = null;

  // ---- The card ----
  const card = document.createElement('div');
  card.className = 'guide-card';
  card.hidden = true;
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', tr('Live journey'));
  wrap.append(card);
  card.addEventListener('click', async (e) => {
    const trip = e.target.closest('[data-guide-trip]');
    if (trip && g) return onTrip?.(trip.dataset.guideTrip);
    const b = e.target.closest('[data-act]');
    if (!b || !g) return;
    const act = b.dataset.act;
    if (act === 'close') stop();
    else if (act === 'gps') watch(g.watching === null, true);
    else if (act === 'voice') aloud(!g.voice, true);
    else if (act === 'follow') {
      g.follow = !g.follow;
      g.lastPan = null;
    } else if (act === 'switch' && g.alert?.plan) {
      const { plan, merge, cut, fault } = g.alert;
      if (fault) g.around.add(fault);
      if (cut) g.plan = { ...g.plan, legs: g.plan.legs.map((leg, k) => (k === cut.k ? cut.leg : leg)) };
      take(plan, merge);
    }
    else if (act === 'dismiss' && g.alert) {
      g.dismissed.add(g.alert.sig);
      g.alert = null;
    } else if (act === 'missed') missed();
    else if (act === 'here') {
      const point = await locate();
      if (!point || !g) return;
      const k = currentIndex(clock.time);
      const alt = replan(point, clock.time, viasFrom(k));
      if (alt) take(alt, false, tr('New way from where you are: arrive {time}', { time: hhmm(alt.arrive) }));
      else say(tr('No way found from where you are.'));
    } else if (act === 'live') {
      goLive();
      if (!g) return;
      // (the journey was planned on the simulation's time: plan it again from now)
      const legs = g.plan.legs;
      const origin = legs[0].from === START ? g.plan.points?.[START] : legs[0].from;
      const alt = origin ? replan(origin, clock.time, viasFrom(0)) : null;
      if (alt) take(alt, false, tr('Planned again for the real time: arrive {time}', { time: hhmm(alt.arrive) }));
    }
    render();
  });
  // Moving the map yourself stops it following you.
  wrap.addEventListener('pointerdown', (e) => {
    if (!g || card.contains(e.target) || e.target.closest('.sim-controls, .zoom-controls, .side-panel, .reminder-pop')) return;
    if (g.follow) {
      g.follow = false;
      render();
    }
  });

  // ---- Names ----
  const nameOf = (plan, id) =>
    id === START ? plan.points?.[START]?.label ?? tr('your start')
      : id === END ? plan.points?.[END]?.label ?? tr('your destination')
        : plan.points?.[id]?.label ?? stations.get(id)?.name ?? ''; // (a car park: parkRide.js PARK)
  // A leg on one's own, as what to do.
  const goOn = (plan, leg) => tr(leg.kind === 'car' ? 'Drive to {name}' : leg.kind === 'bike' ? 'Cycle to {name}' : stopOfId(leg.to) !== null ? 'Walk to the {name} bus stop' : 'Walk to {name}', { name: nameOf(plan, leg.to) });
  const lineOf = (leg) => (leg.kind === 'bus' ? leg.code : lineLabel(leg.line.code));
  const colorOf = (leg) => (leg.kind === 'bus' ? '#3a7bd5' : leg.line.color);
  const towards = (leg) => (leg.kind !== 'ride' ? (leg.head ? tr('toward {to}', { to: leg.head }) : tr('İETT bus')) : leg.svc.loop ? tr('Loop') : tr('toward {to}', { to: leg.svc.terminus.name }));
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
  // A way on, never where Metro İstanbul says no train runs, nor by a line one chose to go round.
  // inside: from a station's platforms.
  const announced = () => (isLive() ? faults() : []);
  function replan(origin, t, vias, inside = false, more = []) {
    const shut = [...announced().filter((f) => f.closed || g.around.has(f.sig)), ...more];
    return g.replan(origin, t, vias, { inside: inside && typeof origin === 'string', shut: shut.length ? shutOf(shut) : null });
  }
  // Where the journey could carry on from: { origin, at, k (its first leg still to come), inside (a
  // station one is in by then) }.
  function resumePoint(t) {
    const plan = g.plan;
    const w = where({ plan }, t);
    const k = plan.legs.indexOf(w.leg);
    const leg = w.leg;
    const station = (id) => (id === END ? null : plan.points?.[id] ?? (id === START ? null : id));
    if (w.state === 'start') return { origin: station(plan.legs[0].from), at: t, k: 0 };
    if (onOwn(leg) && w.state === leg.kind) return leg.to === END ? null : { origin: station(leg.to), at: leg.end, k: k + 1 };
    if (w.state === 'wait' || w.state === 'change') return { origin: station(leg.from), at: t, k, inside: true };
    if (w.state === 'ride' || w.state === 'bus') return leg.to === END ? null : { origin: station(leg.to), at: Math.max(t, leg.arrive + shiftOf(leg).arrive), k: k + 1, inside: true };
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
      points: { ...plan.points, ...alt.points, [START]: plan.points?.[START] ?? null, [END]: alt.points?.[END] ?? plan.points?.[END] ?? null },
    };
  }
  // ---- Where one really is ----
  // Watch the phone's location or stop. asked: by a press (then remembered).
  function watch(on, asked = false) {
    if (!g) return;
    if (asked) {
      try { localStorage.setItem(GPS_KEY, on ? '1' : '0'); } catch { /* not kept */ }
    }
    if (g.watching !== null) navigator.geolocation.clearWatch(g.watching);
    g.watching = null;
    g.fix = g.told = g.verdict = null;
    if (!on) return;
    if (!navigator.geolocation) return say(tr('This browser can’t tell where you are.'));
    const mine = g;
    g.watching = navigator.geolocation.watchPosition(
      (pos) => g === mine && fixed({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, at: Date.now() }),
      (err) => {
        if (g !== mine || err.code !== 1) return; // (no fix for now: a tunnel)
        say(tr('Location access was refused.'));
        watch(false, true);
        render();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 },
    );
  }
  const fresh = () => (g.fix && Date.now() - g.fix.at < FIX_FRESH ? g.fix : null);
  // A new fix: what it says about the journey, once two in a row say the same.
  function fixed(fix) {
    g.fix = fix;
    const now = isLive() ? judge(wayOf(g.plan, { stations, shiftOf }), clock.time, fix) : null;
    if (!now) return;
    const sig = `${now.kind}|${now.k}|${now.id ?? ''}`;
    if (g.told?.sig !== sig) g.told = { sig, at: fix.at };
    const sure = now.kind === 'ok' || fix.at - g.told.at >= SURE;
    if (!sure) return;
    const was = g.verdict;
    g.verdict = { ...now, sig };
    if (was?.sig !== sig || (now.kind === 'late' && Math.abs(now.late - was.late) >= 120)) {
      g.checkedAt = clock.time;
      check(clock.time);
    }
  }
  // What to say about it, with a way on from there; or null: nothing wrong.
  function whereAlert(t) {
    const v = fresh() && isLive() ? g.verdict : null;
    if (!v || v.kind === 'ok') return null;
    const plan = g.plan;
    const leg = plan.legs[v.k];
    if (!leg) return null;
    if (v.kind === 'missed') {
      const left = leg.board + shiftOf(leg).board;
      const alt = replan(plan.points?.[leg.from] ?? leg.from, Math.max(t, left + 1), viasFrom(v.k), true);
      return { kind: 'missed', text: tr('By your location you are still at {name}: {line} left at {time}.', { name: nameOf(plan, leg.from), line: lineOf(leg), time: hhmm(left) }), plan: alt, merge: v.k === 0 ? false : v.k, title: tr('Missed it?') };
    }
    if (v.kind === 'passed') {
      return { kind: 'missed', text: tr('By your location you have ridden past {name}.', { name: nameOf(plan, leg.to) }), plan: replan(plan.points?.[v.id] ?? stopPoint?.(v.id) ?? v.id, t, viasFrom(v.k + 1), true), merge: false, title: tr('Past your stop') };
    }
    if (v.kind === 'off') {
      return { kind: 'missed', text: tr('By your location you are away from this way.'), plan: replan(pointOf(g.fix.lat, g.fix.lng), t, viasFrom(v.k)), merge: false, title: tr('Another way?') };
    }
    // Behind the timetable: is the next connection gone?
    const n = Math.round(v.late / 60);
    const off = leg.arrive + v.late;
    const k = plan.legs.findIndex((x, i) => i > v.k && isRide(x));
    const next = plan.legs[k];
    const change = next ? next.board - Math.max(0, next.wait ?? 0) - leg.arrive : 0;
    if (next && off + change > next.board + shiftOf(next).board) {
      return { kind: 'missed', text: tr('By your location {line} is about {n} min behind: you would miss {next} at {name}.', { line: lineOf(leg), n, next: lineOf(next), name: nameOf(plan, next.from) }), plan: leg.to === END ? null : replan(plan.points?.[leg.to] ?? leg.to, off, viasFrom(v.k + 1), true), merge: v.k + 1, title: tr('Connection in danger') };
    }
    return next ? null : { kind: 'late', text: tr('By your location {line} is about {n} min behind.', { line: lineOf(leg), n }), plan: null, merge: false, title: tr('Running late') };
  }
  // ---- What Metro İstanbul announces ----
  const faultText = (f) => {
    const name = (id) => stations.get(id)?.name ?? '';
    if (f.kind === 'stretch') return tr('Metro İstanbul: no {line} trains between {a} and {b}.', { line: f.line, a: name(f.a), b: name(f.b) });
    if (f.kind === 'station') return tr('Metro İstanbul: {line} trains don’t stop at {name}.', { line: f.line, name: name(f.a) });
    if (f.kind === 'line') return tr('Metro İstanbul: the {line} isn’t running.', { line: f.line });
    if (f.kind === 'late') return f.minutes ? tr('Metro İstanbul: {line} trains are up to {n} min late.', { line: f.line, n: f.minutes }) : tr('Metro İstanbul: {line} trains are running late.', { line: f.line });
    return tr('Metro İstanbul reports a fault on the {line}.', { line: f.line });
  };
  // A ride's i-th stop: when the train is there by the timetable.
  const stopTime = (leg, i) => {
    const { stops } = leg.svc.profile;
    return leg.board + stops[leg.svc.stopIndex.get(leg.stops[i])].arrive - stops[leg.svc.stopIndex.get(leg.from)].depart;
  };
  // The first one on a ride still to come (closed: where no train runs; else the others), with a way
  // round it; or null.
  function faultAlert(t, closed) {
    const { plan } = g;
    const w = where({ plan }, t);
    const now = plan.legs.indexOf(w.leg);
    if (now < 0 || w.state === 'arrived') return null;
    const riding = w.state === 'ride';
    // (the next stop of the train one is on: what is behind it doesn't matter)
    let next = 0;
    if (riding && !w.leg.then) {
      const late = shiftOf(w.leg).arrive;
      next = w.leg.stops.findIndex((_, i) => i > 0 && stopTime(w.leg, i) + late > t);
      if (next < 0) next = w.leg.stops.length - 1;
    }
    for (const f of announced()) {
      const sig = `fault|${f.sig}`;
      if (f.closed !== closed || g.dismissed.has(sig) || (!closed && g.around.has(f.sig))) continue;
      const k = plan.legs.findIndex((leg, i) => i >= now && hitAt(leg, f, i === now && riding ? next : 0) >= 0);
      if (k < 0) continue;
      const alert = { kind: closed ? 'missed' : 'late', sig, fault: f.sig, title: tr('Fault on your way'), text: faultText(f), quote: f.text, plan: null, merge: false };
      if (riding && k === now) {
        // On it already: off at the last stop before.
        const i = hitAt(w.leg, f, next);
        if (closed && !w.leg.then && i >= next) {
          const leg = { ...w.leg, to: w.leg.stops[i], stops: w.leg.stops.slice(0, i + 1), arrive: stopTime(w.leg, i) };
          alert.plan = replan(leg.to, leg.arrive + shiftOf(w.leg).arrive, viasFrom(k + 1), true);
          alert.merge = k + 1;
          alert.cut = { k, leg };
          if (alert.plan) alert.text += ` ${tr('Get off at {name}', { name: nameOf(plan, leg.to) })}.`;
        }
      } else {
        const r = resumePoint(t);
        const alt = r?.origin ? replan(r.origin, r.at, viasFrom(r.k), r.inside, closed ? [] : [f]) : null;
        if (alt && (closed || alt.arrive - expected(plan, t).arrive <= (f.minutes ? f.minutes * 60 : ROUND))) alert.plan = alt;
        alert.merge = r?.k ? r.k : false;
      }
      if (closed && !alert.plan) alert.text += ` ${tr('No way round it was found.')}`;
      return alert;
    }
    return null;
  }

  // Puts an alert up, unless it was closed before; said out loud when it first comes up.
  function raise(alert, altSig) {
    if (alert) {
      alert.sig ??= `${alert.kind}|${alert.text.replace(/\d+/g, '')}|${altSig}`;
      if (g.dismissed.has(alert.sig)) alert = null;
    }
    if (alert && alert.sig !== g.alert?.sig && alert.kind !== 'faster') {
      reminders.notify(alert.title, alert.text);
      if (g.voice) voice.say(`${alert.title}. ${alert.text}`);
    }
    g.alert = alert;
  }
  function check(t) {
    const seen = whereAlert(t);
    if (seen) return raise(seen, seen.plan ? sigOf(seen.plan.legs) : '');
    const shut = faultAlert(t, true);
    if (shut) return raise(shut);
    const r = resumePoint(t);
    if (!r || !r.origin) {
      g.alert = null;
      return;
    }
    const exp = expected(g.plan, t);
    const alt = replan(r.origin, r.at, viasFrom(r.k), r.inside);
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
      alert.title = alert.kind === 'missed' ? tr('Connection in danger') : tr('Running late');
    }
    if (!alert || alert.kind === 'faster') alert = faultAlert(t, false) ?? alert;
    raise(alert, altSig);
  }
  // Take a new way: from leg k on (merge), or the whole journey.
  function take(alt, k, note = null) {
    g.plan = k === false || k === undefined || k === null ? alt : merged(alt, k);
    g.alert = g.told = g.verdict = null;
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
    if (w.state === w.leg.kind && onOwn(w.leg)) k += 1;
    const leg = g.plan.legs[k];
    if (!leg) return;
    const origin = g.plan.points?.[leg.from] ?? leg.from;
    // (the one missed has gone, even if the timetable says it is still there)
    const after = isRide(leg) ? Math.max(t, leg.board + shiftOf(leg).board + 1) : t;
    const alt = replan(origin, after, viasFrom(k), true);
    if (alt) take(alt, k === 0 ? false : k, tr('Next way from {name}: arrive {time}', { name: nameOf(g.plan, leg.from), time: hhmm(alt.arrive) }));
    else say(tr('No way found from here now.'));
  }

  // A line on the card for a few seconds (a new way taken, none found).
  const NOTE_MS = 8000;
  function say(text) {
    g.note = text;
    g.noteAt = performance.now();
  }

  // ---- Said aloud (ui/speech.js) ----
  // asked: by a press (then remembered). Something is said at once: a browser speaks only after a
  // press, and one hears that it works.
  function aloud(on, asked = false) {
    if (!voice?.canSpeak()) return;
    g.voice = on;
    if (asked) {
      try { localStorage.setItem(VOICE_KEY, on ? '1' : '0'); } catch { /* not kept */ }
    }
    if (!on) return voice.hush();
    voice.say(tr('Live journey'));
    if (asked) say(tr('It is said aloud when to leave, change and get off, while this page is open and the screen is on.'));
  }

  // ---- Reminders for each step (ui/reminders.js) ----
  function setReminders() {
    reminders.removeWhere('guide:');
    const plan = g.plan;
    const now = clock.time;
    // title, names: as i18n.js t() takes them.
    const add = (key, at, title, names = {}, body = '') => {
      if (at > now + 5) reminders.add({ key: `guide:${key}`, at, title: tr(title, names), body, fired: () => g?.voice && voice.say(title, names) });
    };
    const first = plan.legs[0];
    add('leave', (plan.leaveBy ?? plan.depart) - AHEAD, 'Time to leave', {}, isRide(first)
      ? tr('{line} {towards} from {name} at {time}', { line: lineOf(first), towards: towards(first), name: nameOf(plan, first.from), time: hhmm(first.board) })
      : goOn(plan, first));
    plan.legs.forEach((leg, k) => {
      if (!isRide(leg)) return;
      const prev = plan.legs[k - 1];
      if (prev && isRide(prev)) add(`change${k}`, prev.arrive, 'Change at {name}', { name: nameOf(plan, leg.from) }, tr('{line} {towards} at {time}', { line: lineOf(leg), towards: towards(leg), time: hhmm(leg.board) }));
      else if (k > 0) add(`board${k}`, leg.board - AHEAD, leg.kind === 'bus' ? 'To the bus stop' : 'To the platform', {}, tr('{line} {towards} at {time}', { line: lineOf(leg), towards: towards(leg), time: hhmm(leg.board) }));
      // The stop before the one to get off at.
      let at = leg.times ? Math.min(leg.arrive - 60, leg.times.at(-2)) : leg.arrive - 120;
      if (leg.kind === 'ride') {
        const stops = leg.svc.profile.stops;
        const i = leg.svc.stopIndex.get(leg.from);
        const j = leg.svc.stopIndex.get(leg.to);
        if (i !== undefined && j !== undefined && j > i) at = leg.board + (stops[j - 1].depart - stops[i].depart);
      }
      const back = refundOf(plan, k);
      add(`off${k}`, at, 'Get off at the next stop: {name}', { name: nameOf(plan, leg.to) }, back ? `${lineOf(leg)} · ${refundTip(back)}` : lineOf(leg));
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
    g = { plan, replan, follow: true, alert: null, dismissed: new Set(), checkedAt: -Infinity, note: null, lastPan: null, trail: [], arrivedAt: null, watching: null, fix: null, told: null, verdict: null, around: new Set(), voice: false };
    card.hidden = false;
    wrap.classList.add('guide-on');
    onPlan(plan);
    setReminders();
    let gps = null;
    try { gps = localStorage.getItem(GPS_KEY); } catch { /* as if never asked */ }
    if (gps === '1') watch(true);
    try { if (localStorage.getItem(VOICE_KEY) === '1') aloud(true); } catch { /* as if never asked */ }
    render();
  }
  function stop() {
    if (!g) return;
    watch(false);
    if (g.voice) voice.hush();
    g = null;
    const had = card.contains(document.activeElement);
    card.hidden = true;
    card.replaceChildren();
    wrap.classList.remove('guide-on');
    reminders.removeWhere('guide:');
    onStop?.(had);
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
      return pick + esc(goOn(plan, n));
    };
    if (w.state === 'arrived') {
      g.arrivedAt ??= t;
      if (g.watching !== null && t - g.arrivedAt > 120 && (g.verdict?.kind ?? 'ok') === 'ok') watch(false); // (there: no more need of it)
      return { main: esc(tr('You have arrived ✓')), sub: esc(`${nameOf(plan, legs.at(-1).to)} · ${hhmm(plan.arrive)}`), count: null, next: null, done: true };
    }
    if (w.state === 'start') {
      const first = legs[0];
      const leave = plan.leaveBy ?? plan.depart;
      if (isRide(first)) return { main: `${badge(first)} ${esc(tr('Board at {name}', { name: nameOf(plan, first.from) }))}`, sub: esc(`${towards(first)} · ${hhmm(first.board + shiftOf(first).board)}`), count: first.board + shiftOf(first).board - t, next: nextOf(1) };
      return { main: esc(goOn(plan, first)), sub: esc(tr('Leave by {time}', { time: hhmm(leave) })), count: leave - t, next: nextOf(1) };
    }
    if (w.state === leg.kind && onOwn(leg)) {
      return { main: esc(goOn(plan, leg)), sub: esc(tr('There at {time}', { time: hhmm(leg.end) })), count: leg.end - t, next: nextOf(k + 1) };
    }
    if (w.state === 'wait' || w.state === 'change') {
      if (!isRide(leg)) return { main: esc(goOn(plan, leg)), sub: '', count: leg.start - t, next: nextOf(k + 1) };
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
    if (leg.times) left = leg.times.filter((x) => x > t).length;
    else if (w.vehicle?.next) {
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

  function render() {
    if (!g) return;
    const t = clock.time;
    const ins = instruction(t);
    const exp = expected(g.plan, t);
    const f = Math.max(0, Math.min(1, (t - g.plan.depart) / Math.max(1, exp.arrive - g.plan.depart)));
    const count = ins.count === null ? '' : ins.count < 60 ? `<b>${ins.count <= 0 ? tr('now') : '&lt;1'}</b><small>${ins.count <= 0 ? '' : tr('min')}</small>` : `<b>${Math.ceil(ins.count / 60)}</b><small>${tr('min')}</small>`;
    const lateBy = exp.arrive - g.plan.arrive;
    const alert = g.alert
      ? `<div class="gc-alert ${g.alert.kind}"><span>${esc(g.alert.text)}${g.alert.quote ? `<q lang="tr">${esc(g.alert.quote)}</q>` : ''}</span>${g.alert.plan ? `<button type="button" data-act="switch">${esc(tr('Take the new way · arrive {time}', { time: hhmm(g.alert.plan.arrive) }))}</button>` : ''}<button type="button" class="gc-x" data-act="dismiss" aria-label="${esc(tr('Dismiss'))}">✕</button></div>`
      : '';
    const html =
      `<div class="gc-head"><span class="gc-live"><i></i>${esc(tr('Live journey'))}</span>` +
      `<span class="gc-eta">${esc(tr('Arrive {time}', { time: hhmm(exp.arrive) }))}${lateBy >= 60 ? ` <em>+${Math.round(lateBy / 60)}</em>` : ''}</span>` +
      `<span class="gc-btns"><button type="button" data-act="follow" aria-pressed="${g.follow}" title="${esc(tr('Follow me on the map'))}" aria-label="${esc(tr('Follow me on the map'))}">◎</button><button type="button" data-act="close" title="${esc(tr('End the live journey'))}" aria-label="${esc(tr('End the live journey'))}">✕</button></span></div>` +
      `<div class="gc-now${ins.urgent ? ' urgent' : ''}${ins.done ? ' done' : ''}"><div class="gc-main"><strong>${ins.main}</strong>${ins.sub ? `<span>${ins.sub}</span>` : ''}</div>${count ? `<div class="gc-count">${count}</div>` : ''}</div>` +
      (ins.next ? `<div class="gc-next"><span>${esc(tr('Then'))}</span> ${ins.next}</div>` : '') +
      (ins.tip ? `<div class="gc-tip">💳 ${esc(ins.tip)}</div>` : '') +
      `<div class="gc-bar"><span style="width:${(100 * f).toFixed(1)}%"></span></div>` +
      alert +
      (g.note && performance.now() - g.noteAt < NOTE_MS ? `<div class="gc-note">${esc(g.note)}</div>` : '') +
      (isLive() ? '' : `<div class="gc-sim">${esc(tr('Times follow the simulation clock.'))} <button type="button" class="link-button" data-act="live">${esc(tr('Use the real time'))}</button></div>`) +
      (g.watching === null ? '' : `<div class="gc-gps">📍 ${esc(!isLive() ? tr('Your location is compared with the journey at the real time only') : fresh() ? (g.fix.accuracy <= ACCURACY ? tr('Following your real location') : tr('Your location is too rough here: going by the schedule')) : tr('No location now (a tunnel?): going by the schedule'))}</div>`) +
      (ins.done || !navigator.geolocation ? '' : `<button type="button" class="link-button gc-watch" data-act="gps" aria-pressed="${g.watching !== null}">${esc(g.watching === null ? tr('Follow my real location') : tr('Stop following my location'))}</button>`) +
      (ins.done || !voice?.canSpeak() ? '' : `<button type="button" class="link-button gc-watch" data-act="voice" aria-pressed="${g.voice}">${esc(g.voice ? tr('Stop saying it aloud') : tr('Say it aloud'))}</button>`) +
      (ins.done ? '' : `<div class="gc-actions"><button type="button" data-act="missed">${esc(tr('I missed it'))}</button><button type="button" data-act="here">📍 ${esc(tr('Plan from where I am'))}</button></div>`);
    if (html !== g.shown) {
      g.shown = html;
      patchHtml(card, html); // (in place: a button that has the focus keeps it)
    }
    // Said when there is something else to do, and what comes up; not each minute less.
    const now = [g.alert?.text, `${plain(ins.main)}. ${plain(ins.sub ?? '')}`];
    const news = now.filter((x, i) => x && x !== g.said?.[i]);
    g.said = now;
    if (news.length) announce(news.join('. '));
  }
  const plain = (html) => {
    const box = document.createElement('template');
    box.innerHTML = html.replaceAll('<', ' <');
    return box.content.textContent.replace(/\s+/g, ' ').trim();
  };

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
      // The phone's own place: a ring as wide as it is sure of.
      const fix = g.watching === null || !isLive() ? null : fresh();
      const at = fix && pointOf(fix.lat, fix.lng);
      if (at && Number.isFinite(at.x)) {
        const [fx, fy] = toScreen(at.x, at.y);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(fx, fy, 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#e8710a';
        ctx.lineWidth = 3;
        ctx.stroke();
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
