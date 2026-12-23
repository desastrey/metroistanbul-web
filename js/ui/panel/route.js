// The route planner: the journey, its fare and crowding, playing it and going on it live.

import { PEOPLE_COLORS } from '../../render/journeyPlayer.js';
import { PARK_HOURS } from '../../sim/car.js';
import { busNet } from '../../sim/busnet.js';
import { BUS } from '../../sim/config.js';
import { fareBack, fareOf, monthCost, NEW_PASS, todayInIstanbul } from '../../sim/fares.js';
import { fromPark, PARK } from '../../sim/parkRide.js';
import { END, START } from '../../sim/planner.js';
import { isPoint, onOwn, walkLinks } from '../../sim/points.js';
import { DAY } from '../../sim/scheduler.js';
import { busStopId, stopOfId } from '../../sim/search.js';
import { lang, t, tn, tp } from '../i18n.js';
import { formatTL, lineLabel } from '../labels.js';
import { findLines, findStops } from '../busSearch.js';
import { announce } from '../keyboard.js';
import { createSearch } from '../topbar.js';
import { h, hhmm, patch, signed } from './parts.js';
import { expose } from '../../share.js';

export function createRouteView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    endName, planArriveBy, renderRouteLive, replan, setEndpoint, sharedRoute: () => (route.plan ? shared() : null), showRoute, whenTime,
  });
  expose(hub, {
    get ROUTE_BIKE_KEY() { return ROUTE_BIKE_KEY; },
    get ROUTE_STEP_FREE_KEY() { return ROUTE_STEP_FREE_KEY; },
    get PARK_HOURS_KEY() { return PARK_HOURS_KEY; },
    get route() { return route; },
    get viaIds() { return viaIds; },
    get routeEndFor() { return routeEndFor; },
    get fareDay() { return fareDay; },
    get fareOn() { return fareOn; },
    get endKey() { return endKey; },
    get fareCard() { return fareCard; },
    get tl() { return tl; },
    get dayAndMonth() { return dayAndMonth; },
    get dayOff() { return dayOff; },
    get mins() { return mins; },
    get whenShow() { return whenShow; },
  });
  const {
    badge, busBadge, ctx, equipment, handlers, header, holidayPanel, liveNotice, reducedMotion, root, seaRiskOf, setRoot, shutNotice, simNote,
    stationLink, stations,
  } = hub;

  // ---------------- Route planner ----------------

  // from, to: a station id, or a point off the network ({ lat, lng, label, … }, points.js:
  // picked on the map or where you are; label: 'Point on the map' or 'My location').
  // base: the same journey on today's network in a what-if scenario ({ duration } or null);
  // undefined outside a scenario.
  // when: leaving now, leaving at a time, or arriving by one (at: seconds into the day; the next
  // such moment from the clock: tomorrow's once today's has gone).
  // bike: to and from a point by bicycle too (remembered); flight: a flight from or to an airport
  // at the other end ({ at: seconds into the day, intl }), which sets `when`.
  // stepFree: step-free journeys only (remembered; sim/planner.js); withSteps: then the fastest
  // journey with steps allowed ({ duration } or null), to compare.
  const ROUTE_BIKE_KEY = 'metroistanbul.routeBike';
  const ROUTE_STEP_FREE_KEY = 'metroistanbul.routeStepFree';
  const PARK_HOURS_KEY = 'metroistanbul.parkHours';
  const route = {
    from: null, to: null, plan: null, base: undefined, inputs: null, when: { mode: 'now', at: null },
    bike: (() => {
      try {
        return localStorage.getItem(ROUTE_BIKE_KEY) === '1';
      } catch {
        return false;
      }
    })(),
    flight: { at: null, intl: false },
    stepFree: (() => {
      try {
        return localStorage.getItem(ROUTE_STEP_FREE_KEY) === '1';
      } catch {
        return false;
      }
    })(),
    withSteps: null,
    // Step-free: round the stations with a lift out of order now (data/facilities.js liftsToAvoid);
    // avoidAt: the equipment list it was planned with, around: the journey without it (to compare),
    // noWayRound: there is none, so the journey shown doesn't avoid them.
    // Park and ride (sim/parkRide.js): by car to a car park near a station, then by train;
    // byTrain: the journey by train all the way (to compare), noPark: no car park fits, so the
    // journey shown is that one.
    park: false,
    byTrain: null,
    noPark: false,
    parkWay: null, // (not asked for: what it would be, for "Other ways")
    avoidLifts: false,
    avoidAt: null,
    around: null,
    noWayRound: false,
    // Stations to stop at on the way (picking up a friend): station ids, null while unchosen.
    vias: [],
    // The way by car on the map (until the ends change), and its path ([[lat, lng]], or null).
    carWay: false,
    carPath: null,
    // Hours parked at the destination, for the car's parking fee (remembered).
    parkHours: (() => {
      try {
        const n = Number(localStorage.getItem(PARK_HOURS_KEY));
        return PARK_HOURS.includes(n) ? n : 2;
      } catch {
        return 2;
      }
    })(),
  };
  const MAX_VIAS = 3;
  const PICKUP = 60; // s at each stop on the way
  const viaIds = () => route.vias.filter(Boolean);
  // One journey through the stops on the way: each part planned from when the one before
  // arrives (+ PICKUP), the legs joined; vias: [{ id, at (arrival there), index (its first
  // leg after) }]. null if a part can't be made.
  function chainPlan(ends, t0, opts) {
    const parts = [];
    let t = t0;
    for (let k = 0; k + 1 < ends.length; k++) {
      if (endKey(ends[k]) === endKey(ends[k + 1])) continue;
      const p = ctx.plan(ends[k], ends[k + 1], t, opts);
      if (!p) return null;
      parts.push({ p, to: ends[k + 1] });
      t = p.arrive + PICKUP;
    }
    if (!parts.length) return null;
    const legs = [];
    const vias = [];
    parts.forEach(({ p, to }, k) => {
      legs.push(...p.legs);
      if (k < parts.length - 1) vias.push({ id: to, at: p.arrive, index: legs.length });
    });
    const first = parts[0].p;
    const last = parts.at(-1).p;
    return {
      legs, vias,
      depart: first.depart, firstBoard: first.firstBoard, leaveBy: first.leaveBy, arrive: last.arrive, duration: last.arrive - first.depart,
      transfers: parts.reduce((a, { p }) => a + p.transfers, 0) + parts.length - 1,
      points: { ...Object.assign({}, ...parts.map(({ p }) => p.points)), [START]: first.points?.[START] ?? null, [END]: last.points?.[END] ?? null },
      stepFree: first.stepFree,
      lift: last.lift,
    };
  }
  function endName(end) {
    if (!end) return '';
    if (!isPoint(end)) return stations.get(end).name;
    const mine = ctx.saved?.kindOf(end);
    return mine === 'home' ? t('Home') : mine === 'work' ? t('Work') : t(end.label ?? 'Point on the map');
  }

  // The name of a place a plan's leg starts or ends at (a station, a bus stop, one of its ends), and
  // a link to it.
  const nameAt = (plan, id) => (id === START ? endName(route.from) : id === END ? endName(route.to) : plan.points?.[id]?.label ?? stations.get(id)?.name ?? '');
  const placeLink = (plan, id) => (plan.points?.[id]?.stop !== undefined ? hub.stopLink(plan.points[id].stop) : stations.has(id) ? stationLink(stations.get(id)) : nameAt(plan, id));

  function stationField(label, key) {
    const input = h('input', { type: 'search', className: 'route-input', placeholder: t('A station or a place'), autocomplete: 'off', spellcheck: false, ariaLabel: label });
    const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
    createSearch({ input, results }, [...stations.values()], badge, (st) => setEndpoint(key, st.id), { keepValue: true, shortcut: false, saved: ctx.saved, buses: { findLines, findStops }, onPlace: (p) => setEndpoint(key, ctx.place(p)), chosen: () => endName(route[key]), clear: () => setEndpoint(key, null) });
    input.value = endName(route[key]);
    const box = h('label', { className: `route-field route-${key}` }, h('span', { className: 'route-dot', ariaHidden: 'true' }), h('span', { className: 'route-label' }, label), h('div', { className: 'search' }, input, results));
    return { box, input };
  }

  // The end a click on the map fills: one still to choose, else the one whose box had the
  // cursor, else the destination.
  const routeEndFor = (focused) => (!route.from ? 'from' : !route.to ? 'to' : focused ?? 'to');

  function setEndpoint(key, end) {
    route[key] = end;
    if (route.inputs) route.inputs[key].value = endName(end);
    replan();
  }

  // Phones: both ends given, the journey comes up to the top of the sheet; it was below what shows
  // of it, under the fields. (Once the sheet has settled: it goes down after typing, sheet.js.)
  const onSheet = window.matchMedia('(max-width: 700px)');
  function showResult() {
    if (!onSheet.matches) return;
    setTimeout(() => {
      if (hub.view.kind === 'route' && !root.contains(document.activeElement)) root.querySelector('.route-summary')?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }, 550);
  }

  // route.fast: the fastest journey; route.cheap: one that costs less (fares.js) and takes at
  // most CHEAP_SLOWER longer, or null; route.plan: the one shown (route.useCheap).
  const CHEAP_SLOWER = 45 * 60;
  // The moment route.when names (simulation time), or now.
  function whenTime() {
    const now0 = ctx.now();
    const { mode, at } = route.when;
    if (mode === 'now' || at === null) return now0;
    const t0 = Math.floor(now0 / DAY) * DAY + at;
    return t0 < now0 - 60 ? t0 + DAY : t0;
  }
  // Arriving by `by`: the journey that sets off latest and still gets there in time (the
  // planner only runs forwards: a search on the start time, to the minute, within
  // ARRIVE_LOOKBACK). null when nothing gets there in time.
  const ARRIVE_LOOKBACK = 4 * 3600;
  function planArriveBy(plan, by) {
    const inTime = (t) => {
      const p = plan(t);
      return p && p.arrive <= by ? p : null;
    };
    let best = inTime(by - ARRIVE_LOOKBACK);
    if (!best) return null;
    let lo = Math.max(by - ARRIVE_LOOKBACK, Math.min(best.leaveBy ?? best.depart, by));
    let hi = by;
    if (lo > by - ARRIVE_LOOKBACK) {
      const p = inTime(lo);
      if (p) best = p;
      else lo = by - ARRIVE_LOOKBACK;
    }
    while (hi - lo > 60) {
      const mid = Math.floor((lo + hi) / 120) * 60;
      if (mid <= lo) break;
      const p = inTime(mid);
      if (p) {
        best = p;
        lo = mid;
      } else hi = mid;
    }
    return best;
  }
  // ---- Crowding (main.js crowdOf: how full each stretch has been over the last half hour) ----
  // Known only for a journey setting off within the hour: later on, who knows.
  const CROWD_LEVELS = [[0.35, 'seats', 'Seats free'], [0.7, 'standing', 'Standing room'], [0.95, 'crowded', 'Crowded'], [Infinity, 'packed', 'Packed']];
  const crowdKnown = (plan) => Boolean(ctx.crowdOf) && Math.abs(plan.depart - ctx.now()) <= 3600;
  // Each stretch of a ride: [{ seconds, ratio }] (ratio null: not known).
  function rideStretches(leg) {
    const out = [];
    for (let k = 0; k + 1 < leg.stops.length; k++) {
      const svc = leg.svc; // (a loop's merged ride: the stretches of its second trip)
      const i = svc.stopIndex.get(leg.stops[k]);
      const stops = svc.profile.stops;
      if (i === undefined || stops[i + 1]?.station.id !== leg.stops[k + 1]) continue;
      out.push({ seconds: Math.max(0, stops[i + 1].arrive - stops[i].depart), ratio: ctx.crowdOf(svc, i) });
    }
    return out;
  }
  // How full a ride is, on average over its time: a level ([limit, id, label]) or null.
  function rideCrowd(leg) {
    const known = rideStretches(leg).filter((s) => s.ratio !== null);
    const secs = known.reduce((a, s) => a + s.seconds, 0);
    if (!secs) return null;
    const mean = known.reduce((a, s) => a + s.seconds * s.ratio, 0) / secs;
    return CROWD_LEVELS.find(([limit]) => mean < limit);
  }
  // Seconds of a journey spent in a crowded vehicle (seven tenths full or more).
  const crowdedSeconds = (plan) =>
    plan.legs.filter((l) => l.kind === 'ride').flatMap(rideStretches).reduce((a, s) => a + (s.ratio !== null && s.ratio >= 0.7 ? s.seconds : 0), 0);
  // A less crowded way (planner: crowded stretches count as longer), if it spares at least
  // two minutes in a crowd and takes at most CALM_SLOWER longer.
  const CALM_SLOWER = 20 * 60;
  function calmerPlan(fast, planFrom, opts) {
    if (!fast || !crowdKnown(fast) || !fast.legs.some((l) => l.kind === 'ride')) return null;
    const calm = planFrom((t0) => ctx.plan(route.from, route.to, t0, { ...opts, calm: true }));
    if (!calm || calm.duration - fast.duration > CALM_SLOWER) return null;
    const a = crowdedSeconds(fast);
    const b = crowdedSeconds(calm);
    if (a - b < 120) return null;
    calm.crowded = b;
    fast.crowded = a;
    return calm;
  }
  function setCalm(on) {
    route.useCalm = on && Boolean(route.calm);
    if (route.useCalm) route.useCheap = false;
    replan();
  }
  function calmBox(plan) {
    if (!route.calm) return null;
    const other = route.useCalm ? route.fast : route.calm;
    const dt = mins(Math.abs(other.duration - plan.duration));
    const label = route.useCalm
      ? t('Fastest: {n} min quicker, {m} min in a crowd', { n: dt, m: mins(other.crowded) })
      : t('Less crowded: {n} min longer, {m} min in a crowd instead of {k}', { n: dt, m: other.crowded >= 60 ? mins(other.crowded) : 0, k: mins(plan.crowded) });
    return h('button', { type: 'button', className: `btn fare-swap${route.useCalm ? '' : ' cheaper'} calm-swap`, onclick: () => setCalm(!route.useCalm) }, label);
  }

  // What it costs on its day (a week without dates: at today's fares).
  const fareDay = (plan) => ctx.dateOf?.(plan.depart) ?? undefined;
  const fareOn = (plan) => fareOf(plan, fareCard, fareDay(plan));

  // (auto: not asked for, time or the network having gone on: nothing is said)
  function replan(auto = false) {
    // A live journey on: the same ends keep its way (a fare card changed: its fare only);
    // other ends end it.
    if (ctx.isGuiding?.()) {
      if (guideKey === routeKey()) {
        if (route.plan) route.plan.fare = route.plan.legs.some((l) => !onOwn(l)) ? fareOn(route.plan) : null;
        if (hub.liveEl && hub.view.kind === 'route') patch(hub.liveEl, renderRouteLive());
        return;
      }
      ctx.stopGuide();
    }
    const key = `${endKey(route.from)}>${endKey(route.to)}`;
    const newEnds = key !== route.key;
    if (newEnds) route.useCheap = route.useCalm = route.carWay = false;
    route.key = key;
    const at = whenTime();
    const arriving = route.when.mode === 'arrive';
    const planFrom = (fn) => (arriving ? planArriveBy(fn, at) : fn(at));
    const opts = { bike: route.bike, stepFree: route.stepFree };
    const vias = viaIds();
    const parked = route.park && hub.parkable();
    const byTrain = (more) => planFrom((t0) => ctx.plan(route.from, route.to, t0, { ...opts, ...more }));
    const fastest = (more) => (!route.from || !route.to ? null
      : parked ? planFrom((t0) => ctx.parkRide(route.from, route.to, t0, { ...opts, ...more }))
      : vias.length ? planFrom((t0) => chainPlan([route.from, ...vias, route.to], t0, { ...opts, ...more }))
      : route.from !== route.to ? byTrain(more) : null);
    route.around = null;
    route.noWayRound = false;
    route.avoidAt = equipment()?.at ?? null;
    const avoid = hub.avoiding();
    if (avoid) {
      route.around = fastest({});
      route.fast = fastest({ avoid });
      if (route.fast) opts.avoid = avoid;
      else {
        route.fast = route.around;
        route.noWayRound = Boolean(route.around);
      }
    } else route.fast = fastest({});
    route.byTrain = parked ? byTrain(opts.avoid ? { avoid } : {}) : null;
    route.noPark = parked && !route.fast;
    if (route.noPark) route.fast = route.byTrain;
    route.parkWay = null;
    if (!parked && route.fast && hub.parkable()) {
      const p = ctx.parkRide(route.from, route.to, arriving ? route.fast.depart : at, { stepFree: opts.stepFree, avoid: opts.avoid });
      if (p && p.duration - route.fast.duration <= hub.PARK_SLOWER) route.parkWay = p;
    }
    // With stops on the way, or a car to the first station: only the fastest, and no comparing
    // with other ways or networks.
    const only = vias.length > 0 || Boolean(hub.carLeg(route.fast));
    route.cheap = null;
    if (only && route.fast) route.fast.fare = route.fast.legs.some((l) => !onOwn(l)) ? fareOn(route.fast) : null;
    if (only) route.useCheap = route.useCalm = false;
    else if (route.fast && ctx.cheaperPlans && route.fast.legs.some((l) => !onOwn(l))) {
      route.fast.fare = fareOn(route.fast);
      // (the cheaper ways set off when the fastest one does)
      for (const p of ctx.cheaperPlans(route.from, route.to, arriving ? route.fast.depart : at, opts)) {
        p.fare = fareOn(p);
        if (arriving && p.arrive > at) continue; // too late
        if (p.fare.total > route.fast.fare.total - 0.5 || p.duration - route.fast.duration > CHEAP_SLOWER) continue;
        if (!route.cheap || p.fare.total < route.cheap.fare.total || (p.fare.total === route.cheap.fare.total && p.duration < route.cheap.duration)) route.cheap = p;
      }
    } else if (route.fast) route.fast.fare = null;
    if (!route.cheap) route.useCheap = false;
    route.calm = route.useCheap || only ? null : calmerPlan(route.fast, planFrom, opts);
    if (!route.calm) route.useCalm = false;
    route.plan = route.useCalm ? route.calm : route.useCheap ? route.cheap : route.fast;
    if (route.plan === route.calm && route.calm) route.calm.fare = route.calm.legs.some((l) => !onOwn(l)) ? fareOn(route.calm) : null;
    route.base = route.plan && ctx.whatIf && !only ? ctx.whatIf.plan(route.from, route.to, route.plan.depart, opts) : undefined;
    // (step-free: the fastest way with steps, setting off when this one does)
    route.withSteps = route.stepFree && route.fast && !only ? ctx.plan(route.from, route.to, arriving ? route.fast.depart : at, { bike: route.bike }) : null;
    if (hub.liveEl && hub.view.kind === 'route') patch(hub.liveEl, renderRouteLive());
    if (newEnds && route.plan) showResult();
    if (!auto && hub.view.kind === 'route') sayRoute();
    const way = route.plan && [endKey(route.from), endKey(route.to), ...route.plan.legs.map((l) => `${l.kind}:${l.line?.code ?? l.code ?? ''}:${l.from}>${l.to}`)].join('|');
    const found = !auto && way !== route.way;
    if (found || !way) route.way = way;
    handlers.onRouteChange?.(route.from, route.to, route.plan, found);
    hub.showCarWay();
  }
  const endKey = (end) => (isPoint(end) ? `${end.lat},${end.lng}` : (end ?? ''));
  // The İstanbulkart the fares are for: 'full' or 'student' (sim/fares.js), remembered.
  const FARE_CARD_KEY = 'metroistanbul.fareCard';
  let fareCard = (() => {
    try {
      return localStorage.getItem(FARE_CARD_KEY) === 'student' ? 'student' : 'full';
    } catch {
      return 'full';
    }
  })();
  function setFareCard(id) {
    if (id === fareCard) return;
    fareCard = id;
    try {
      localStorage.setItem(FARE_CARD_KEY, id);
    } catch {}
    replan(); // the cheaper way may be another one for this card
  }
  // ---- Every day: what this journey costs in a month, paying each time or with a pass ----
  const MONTH_KEY = 'metroistanbul.month';
  const month = (() => {
    try {
      const m = JSON.parse(localStorage.getItem(MONTH_KEY) ?? 'null');
      if (m && m.days >= 1 && m.days <= 31) return { days: Math.round(m.days), both: m.both !== false, open: false };
    } catch {}
    return { days: 22, both: true, open: false };
  })();
  const saveMonth = () => {
    try {
      localStorage.setItem(MONTH_KEY, JSON.stringify({ days: month.days, both: month.both }));
    } catch {}
  };
  const tl0 = (x) => `${Math.round(x).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')} TL`;
  function monthBox(plan) {
    if (!plan.fare || !plan.fare.legs.length) return null;
    // (back: the same way the other way round, which can cost something else: fares.js; a line free
    // for its first days at its usual fare)
    const there = fareOf(plan, fareCard, null);
    const back = month.both ? fareBack(plan, fareCard, null) : null;
    const day = fareDay(plan) ?? todayInIstanbul();
    const m = monthCost(there, back, month.days, fareCard, day);
    const soon = day < NEW_PASS.from ? NEW_PASS[fareCard] : null;
    const free = [...new Set(plan.fare.legs.filter((x) => x.kind === 'free').map((x) => lineLabel(x.code)))];
    const trips = m.trips;
    const days = h('input', {
      type: 'number', min: 1, max: 31, step: 1, value: month.days, className: 'month-days', ariaLabel: t('Days a month'),
      onchange: (e) => {
        const v = Math.round(Number(e.target.value));
        if (v >= 1 && v <= 31) {
          month.days = v;
          saveMonth();
        }
        patch(hub.liveEl, renderRouteLive());
      },
    });
    const both = h('input', { type: 'checkbox', checked: month.both, onchange: (e) => { month.both = e.target.checked; saveMonth(); patch(hub.liveEl, renderRouteLive()); } });
    const passWins = m.pass < m.payEach;
    const diff = Math.abs(m.payEach - m.pass);
    // From how many trips a month the pass pays.
    const breakEven = m.payEach > 0 ? Math.ceil(m.price / (m.payEach / m.trips)) : null;
    const paid = [...there.legs, ...(back?.legs ?? [])];
    const notCovered = [...new Set(paid.filter((x) => x.limits == null).map((x) => lineLabel(x.code)))];
    // (boardings that take more than one of the pass's: by the distance, airport buses)
    const heavy = [...new Map(paid.filter((x) => x.limits > 1).map((x) => [`${x.code}:${x.limits}`, t('{line} counts as {n} boardings', { line: lineLabel(x.code), n: x.limits })])).values()];
    return h('details', { className: 'route-month', open: month.open, ontoggle: (e) => (month.open = e.target.open) },
      h('summary', {}, t('Every day? Monthly cost')),
      h('div', { className: 'month-form' },
        h('label', {}, days, ' ', t('days a month')),
        h('label', {}, both, ' ', t('there and back'))),
      h('ul', { className: 'month-rows' },
        h('li', { className: passWins ? '' : 'best' }, h('span', {}, t('Paying each time ({n} journeys)', { n: trips })), h('strong', { className: 'num' }, tl0(m.payEach))),
        h('li', { className: passWins ? 'best' : '' }, h('span', {}, fareCard === 'student' ? t('Student monthly pass') : t('Monthly pass (Mavi Kart)')), h('strong', { className: 'num' }, tl0(m.pass)))),
      h('p', { className: 'month-verdict' }, diff < 1 ? t('Both cost the same.') : passWins ? t('The pass saves {x} a month.', { x: tl0(diff) }) : t('Paying each time saves {x} a month.', { x: tl0(diff) })),
      h('p', { className: 'p-note muted' }, [
        breakEven ? t('The pass pays from {n} journeys a month.', { n: breakEven }) : null,
        m.over
          ? t('This way takes {used} of the pass’s boardings a month, {over} past its {limit}: those are paid as usual.', { used: m.used, over: m.over, limit: m.limit })
          : t('This way takes {used} of the pass’s {limit} boardings a month.', { used: m.used, limit: m.limit }),
        heavy.length ? `${heavy.join('; ')}.` : null,
        m.extra ? t('The pass isn’t valid on {lines}: {x} a month on top.', { lines: notCovered.join(', '), x: tl0(m.extra) }) : null,
        back ? t('The way back is the same way the other way round: {fare}.', { fare: tl(back.total) }) : null,
        free.length ? t('{lines} is counted at its usual fare.', { lines: free.join(', ') }) : null,
        soon ? t('From {date} the pass is {x} a month.', { date: hub.dayAndMonth(NEW_PASS.from), x: tl0(soon.price) }) : null,
        t('Prices: İBB tariff of 20 July 2026.'),
        fareCard === 'student' && !soon ? t('The pass: from {date}, by the Assembly’s decision of December 2026.', { date: hub.dayAndMonth(NEW_PASS.from) }) : null,
      ].filter(Boolean).join(' ')),
    );
  }

  function setCheap(on) {
    route.useCheap = on && Boolean(route.cheap);
    if (route.useCheap) route.useCalm = false;
    replan();
  }

  const tl = (x) => (x === 0 ? t('free of charge') : formatTL(x));
  // "31 December"
  const dayAndMonth = (date) => new Date(`${date}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'long' });
  // What one boarding costs, beside the leg it pays for.
  function fareChip(paid) {
    if (!paid) return null;
    if (paid.kind === 'free') return h('span', { className: 'fare-chip' }, t('free of charge'), paid.until ? h('small', {}, ` · ${t('last day {date}', { date: dayAndMonth(paid.until) })}`) : null);
    const what = paid.kind === 'transfer' ? t('transfer {n}', { n: paid.n }) : paid.kind === 'distance' ? tn(paid.n, '{n} stop', '{n} stops') : paid.kind === 'airport' ? t('airport bus fare') : fareCard === 'student' ? t('student fare') : t('full fare');
    return h('span', { className: 'fare-chip', title: what }, `${tl(paid.fare)}`, h('small', {}, ` · ${what}`));
  }
  // The fare of the journey on show, and the other way when one is cheaper or faster.
  function fareBox(plan) {
    if (!plan.fare) return null;
    const other = route.useCheap ? route.fast : route.cheap;
    let swap = null;
    if (other?.fare) {
      const dt = mins(Math.abs(other.duration - plan.duration));
      const label = route.useCheap
        ? t('Fastest: {fare}, {n} min quicker', { fare: tl(other.fare.total), n: dt })
        : other.duration - plan.duration >= 60
          ? t('Cheaper: {fare}, {n} min longer', { fare: tl(other.fare.total), n: dt })
          : t('Cheaper: {fare}, as quick', { fare: tl(other.fare.total) });
      swap = h('button', { type: 'button', className: `btn fare-swap${route.useCheap ? '' : ' cheaper'}`, onclick: () => setCheap(!route.useCheap) }, label);
    }
    // Which card: full fare or student (remembered).
    const cards = h('div', { className: 'fare-cards', role: 'group', ariaLabel: t('İstanbulkart') },
      [['full', t('Full fare')], ['student', t('Student')]].map(([id, label]) =>
        h('button', { type: 'button', className: fareCard === id ? 'on' : '', ariaPressed: String(fareCard === id), onclick: () => setFareCard(id) }, label)));
    return h('div', { className: 'route-fare' },
      h('div', { className: 'fare-head' },
        h('div', {}, h('strong', {}, tl(plan.fare.total)), ' ', h('span', { className: 'muted' }, route.useCheap ? t('· the cheapest way found') : fareCard === 'student' ? t('· student İstanbulkart') : t('· full-fare İstanbulkart'))),
        cards),
      backNote(plan),
      holidayPanel.fareNote(plan.depart) ? h('p', { className: 'fare-back muted' }, holidayPanel.fareNote(plan.depart)) : null,
      swap,
    );
  }
  // The same way back costing something else: why (the lines that take no transfer discount
  // give one to the boarding after them: fares.js).
  function backNote(plan) {
    const back = fareBack(plan, fareCard, fareDay(plan));
    if (Math.abs(back.total - plan.fare.total) < 0.01) return null;
    const lines = [...new Set([...plan.fare.legs, ...back.legs].filter((x) => x.noDiscount).map((x) => lineLabel(x.code)))];
    return h('p', { className: 'fare-back muted' }, lines.length
      ? t('The same way back costs {fare}: {lines} gives no transfer discount when boarded, but does to the boarding after it.', { fare: tl(back.total), lines: lines.join(', ') })
      : t('The same way back costs {fare}.', { fare: tl(back.total) }));
  }
  // A distance-priced ride (the Marmaray, the Metrobüs, M11): the gate takes the most, the
  // refund reader on the way out gives back the rest.
  function refundNote(paid) {
    if (paid?.kind !== 'distance') return null;
    const parts = [
      paid.night
        ? t('No refund between 01:00 and 06:00: the gate takes {charged}.', { charged: tl(paid.charged) })
        : paid.refund > 0
          ? t('The gate takes {charged}; tap your card on the refund reader on the way out and {refund} comes back.', { charged: tl(paid.charged), refund: tl(paid.refund) })
          : null,
      paid.noDiscount ? t('No transfer discount on this boarding.') : null,
    ].filter(Boolean);
    return parts.length ? h('div', { className: 'step-fare' }, parts.join(' ')) : null;
  }

  const mins = (s) => Math.max(1, Math.round(s / 60));

  // "08:12 → 09:03 · 1 transfer"
  function inShort(plan) {
    const onFoot = plan.legs.every((l) => l.kind === 'walk');
    const onBike = !onFoot && plan.legs.every((l) => l.kind === 'walk' || l.kind === 'bike') && plan.legs.length === 1;
    const car = hub.carLeg(plan);
    return [
      `${hhmm(plan.depart)} → ${hhmm(plan.arrive)}`,
      car ? t('{n} min by car', { n: mins(car.end - car.start) }) : null,
      onFoot ? t('on foot') : onBike ? t('by bicycle') : plan.transfers === 0 ? t('no transfers') : tn(plan.transfers, '{n} transfer', '{n} transfers'),
    ].filter(Boolean).join(' · ');
  }
  // Said once it is planned: how long, when, and by which lines; or why there is no way. With one
  // end only: which it is.
  function sayRoute() {
    const { from, to, plan } = route;
    if (!from || !to) return announce(from ? `${t('From')}: ${endName(from)}` : to && `${t('To')}: ${endName(to)}`);
    if (!plan) return announce(hub.liveEl.querySelector('.route-hint')?.textContent);
    const lines = plan.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus').map((l) => (l.kind === 'bus' ? l.code : lineLabel(l.line.code)));
    announce([t('{n} min', { n: mins(plan.duration) }), inShort(plan), lines.join(', ')].filter(Boolean).join(' · '));
  }

  function renderRouteLive() {
    return [hub.flightRow(), hub.stepFreeRow(), hub.accessRow(), ...renderRouteResult()];
  }
  // Nothing to board within a walk of a place.
  const farOut = (end) => isPoint(end) && !walkLinks(stations, end).length && !busNet()?.near(end.lat, end.lng, 2500).length;
  function renderRouteResult() {
    if (!route.from || !route.to) {
      return [h('p', { className: 'muted route-hint' }, t('Pick a start and a destination — type a name, click a station, or click anywhere on the map (right-click or press and hold works too).'))];
    }
    if (route.from === route.to && !viaIds().length) return [h('p', { className: 'muted route-hint' }, t('Start and destination are the same station.'))];
    const plan = route.plan;
    if (!plan && route.when.mode === 'arrive' && route.when.at !== null) {
      const far0 = [route.from, route.to].some(farOut);
      if (!far0) return [h('p', { className: 'muted route-hint' }, t('Nothing gets there by {time} (setting off up to 4 hours before).', { time: hub.hm(route.when.at) }))];
    }
    if (!plan) {
      const far = [route.from, route.to].find(farOut);
      if (far) return [h('p', { className: 'muted route-hint' }, t(far === route.from ? 'No station or bus stop within walking distance of the start.' : 'No station or bus stop within walking distance of the destination.'))];
      if (route.stepFree) return [h('p', { className: 'muted route-hint' }, t('No step-free route found.'))];
      return [h('p', { className: 'muted route-hint' }, t(isPoint(route.from) || isPoint(route.to) ? 'No route found.' : 'No route found between these stations.'))];
    }

    // (step-free: the lifts between the street and the train; config.js LIFT)
    const byLift = (s) => (s ? ` · ${t('about {n} min in elevators', { n: (s / 60).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 1 }) })}` : '');
    const steps = [];
    const paidAt = new Map((plan.fare?.legs ?? []).map((x) => [x.index, x]));
    const paidTo = new Map((plan.fare?.legs ?? []).map((x) => [x.last, x])); // (by the leg it ends with)
    const viaAt = new Map((plan.vias ?? []).map((v, k) => [v.index, { ...v, k }]));
    plan.legs.forEach((leg, index) => {
      const via = viaAt.get(index);
      if (via) {
        steps.push(h('li', { className: 'step via' },
          h('div', { className: 'step-title' }, h('span', { className: 'meet-tag small', style: { background: PEOPLE_COLORS[via.k + 1], color: '#fff' } }, hub.PEOPLE[via.k + 1]), ' ', t('Pick up your friend at {name}', { name: stations.get(via.id).name })),
          h('div', { className: 'step-meta num' }, t('{time} · {n} min to meet', { time: hhmm(via.at), n: Math.round(PICKUP / 60) }))));
      }
      if (leg.kind === 'car') {
        steps.push(hub.carStep(leg));
        return;
      }
      if (leg.kind === 'bike') {
        steps.push(
          h('li', { className: 'step bike' },
            h('div', { className: 'step-title' }, leg.to === END ? t('Cycle to your destination') : t('Cycle to {name}', { name: nameAt(plan, leg.to) })),
            h('div', { className: 'step-meta' }, leg.from === START || leg.to === END
              ? t('about {n} min, unlocking and locking the bike included', { n: mins(leg.end - leg.start) })
              : t('about {n} min', { n: mins(leg.end - leg.start) })),
          ),
        );
        return;
      }
      if (leg.kind === 'walk') {
        steps.push(
          h('li', { className: 'step walk' },
            h('div', { className: 'step-title' }, leg.to === END ? t('Walk to your destination') : t(stopOfId(leg.to) !== null ? 'Walk to the {name} bus stop' : 'Walk to {name}', { name: nameAt(plan, leg.to) })),
            h('div', { className: 'step-meta' }, t('about {n} min', { n: mins(leg.end - leg.start) }) + byLift(leg.lift)),
          ),
        );
        return;
      }
      if (leg.kind === 'bus') {
        // (link: a bus from station to station, a closure's or before the bus stops are loaded)
        const between = Boolean(leg.link);
        steps.push(
          h('li', { className: 'step bus' },
            h('div', { className: 'step-title' }, busBadge(leg.code), h('span', {}, ` ${leg.head ? t('toward {to}', { to: leg.head }) : t('İETT bus')}`), fareChip(paidAt.get(index))),
            h('div', { className: 'step-row' },
              h('span', {}, ...tp(between ? 'Get on near {station}' : 'Board at {station}', { station: placeLink(plan, leg.from) })),
              h('span', { className: 'num' }, `~${hhmm(leg.board)}`),
            ),
            h('div', { className: 'step-meta' },
              between ? t('{m} min on the bus · one about every {n} min', { m: mins(leg.ride), n: mins(leg.every) })
                : `${tn(leg.stops.length - 1, '{n} stop · {m} min', '{n} stops · {m} min', { m: mins(leg.ride) })} · ${t('one about every {n} min', { n: mins(leg.every) })}`,
              leg.wait >= 60 ? t(' · wait {n} min', { n: mins(leg.wait) }) : '',
            ),
            h('div', { className: 'step-row' },
              h('span', {}, ...tp(between ? 'Get off near {station}' : 'Get off at {station}', { station: placeLink(plan, leg.to) })),
              h('span', { className: 'num' }, `~${hhmm(leg.arrive)}`),
            ),
          ),
        );
        return;
      }
      const end = leg.svc.loop ? null : leg.svc.terminus;
      const crowd = crowdKnown(plan) ? rideCrowd(leg) : null;
      steps.push(
        h('li', { className: 'step ride', style: { color: leg.line.color } },
          h('div', { className: 'step-title' }, badge(leg.line.code), h('span', {}, leg.svc.loop ? t(' Loop') : t(' toward {to}', { to: end.name })), fareChip(paidAt.get(index))),
          h('div', { className: 'step-row' },
            h('span', {}, ...tp('Board at {station}', { station: stationLink(stations.get(leg.from)) })),
            h('span', { className: 'num' }, hhmm(leg.board)),
          ),
          h('div', { className: 'step-meta' },
            tn(leg.stops.length - 1, '{n} stop · {m} min', '{n} stops · {m} min', { m: mins(leg.arrive - leg.board) }) + (leg.wait >= 60 ? t(' · wait {n} min', { n: mins(leg.wait) }) : '') + byLift(leg.lift),
            crowd ? h('span', { className: `crowd-chip ${crowd[1]}`, title: t('How full it has been over the last half hour') }, t(crowd[2])) : null,
          ),
          leg.late >= 60 ? h('div', { className: 'step-late' }, signed(t('⚠ {n} min late (breakdown on the line)', { n: mins(leg.late) }))) : null,
          h('div', { className: 'step-row' },
            h('span', {}, ...tp('Get off at {station}', { station: stationLink(stations.get(leg.to)) })),
            h('span', { className: 'num' }, hhmm(leg.arrive)),
          ),
          refundNote(paidTo.get(index)),
        ),
      );
    });
    steps.push(h('li', { className: 'step arrive' }, h('div', { className: 'step-title' }, t('Arrive at {name}', { name: endName(route.to) })), h('div', { className: 'step-meta num' }, hhmm(plan.arrive) + byLift(plan.lift))));

    return [
      h('div', { className: 'route-summary' },
        h('div', { className: 'route-top' }, h('div', { className: 'route-total', role: 'heading', ariaLevel: '3' }, t('{n} min', { n: mins(plan.duration) })), hub.shareButton(shared)),
        h('div', { className: 'muted' }, inShort(plan)),
        hub.whenNote(plan),
        hub.stepFreeNote(plan),
        hub.compareNote(plan, route.base),
        fareBox(plan),
        hub.parkNote(plan),
        calmBox(plan),
        hub.carLeg(plan) ? hub.parkCostBox(plan) : monthBox(plan),
        routeActions(plan),
      ),
      shutNotice(plan),
      seaRiskOf(plan),
      liveNotice(plan.legs.filter((l) => l.line).map((l) => l.line.code)),
      hub.liftNotice(plan),
      h('ol', { className: 'steps' }, steps),
      hub.stepFreeAbout(plan),
      hub.otherWays(plan),
      plan.legs.some((l) => l.kind === 'bus')
        ? h('p', { className: 'p-note muted' }, t('İETT bus times are from İETT’s schedule (GTFS): the next bus, and its running time stretched by İBB’s traffic for the hour it sets off (April 2024, as for the car). Buses keep to their schedule less well than trains: you are at the stop {k} min early, and each bus counts as {n} minutes slower when choosing.', { n: Math.round(BUS.late / 60), k: Math.round(BUS.early / 60) }))
        : null,
    ];
  }

  // ---- Play it, go on it live, be reminded to leave ----
  // The live journey plans again from where you are (ui/guide.js) to the same end, through
  // the stops on the way still to make. more: the planner's inside and shut.
  function guideReplan(origin, t0, vias, more = {}) {
    const opts = { ...more, bike: route.bike, calm: route.useCalm, stepFree: route.stepFree, avoid: route.noWayRound ? null : hub.avoiding() };
    // (by car: another car park while still at the start, the trains only from the car park on)
    if (hub.carLeg(route.plan)) {
      const lot = route.plan.points?.[PARK];
      if (lot && endKey(origin) === endKey(lot)) return fromPark(ctx.plan(origin, route.to, t0, { ...opts, bike: false }));
      if (endKey(origin) === endKey(route.from)) return ctx.parkRide(origin, route.to, t0, opts);
    }
    const plan = vias.length ? chainPlan([origin, ...vias, route.to], t0, opts) : ctx.plan(origin, route.to, t0, opts);
    // (from a bus stop on the way: by its own id, the start is still where one set off)
    return origin?.stop !== undefined && endKey(origin) !== endKey(route.from) ? fromPark(plan, busStopId(origin.stop)) : plan;
  }
  // The day, where it isn't today: " · 27 December".
  function dayOff(time) {
    const date = ctx.dateOf?.(time);
    return date && date !== ctx.holidays?.realDate() ? ` · ${dayAndMonth(date)}` : '';
  }
  // The journey in words, to send with its link.
  function shared() {
    const { plan } = route;
    const title = `${endName(route.from)} → ${endName(route.to)}`;
    const lines = plan.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus').map((l) => (l.kind === 'bus' ? l.code : lineLabel(l.line.code)));
    return { title, text: [title + dayOff(plan.depart), `${inShort(plan)} · ${t('{n} min', { n: mins(plan.duration) })}`, lines.join(', ')].filter(Boolean).join('\n') };
  }
  const LEAVE_KEY = 'route:leave';
  const routeKey = () => `${endKey(route.from)}>${endKey(route.to)}|${viaIds().join(',')}|${route.bike}|${route.stepFree}|${route.stepFree && route.avoidLifts}|${route.park}`;
  let guideKey = null; // (the route the live journey was started on)
  function routeActions(plan) {
    const guiding = ctx.isGuiding?.();
    const buttons = h('div', { className: 'route-actions' },
      ctx.playJourney && !guiding ? h('button', { type: 'button', className: 'btn play-journey', onclick: () => playRoute(plan) }, signed(t('▶ Play the journey'))) : null,
      ctx.startGuide
        ? guiding
          ? h('button', { type: 'button', className: 'btn guide-start on', onclick: () => ctx.stopGuide() }, t('End the live journey'))
          : h('button', { type: 'button', className: 'btn guide-start', onclick: () => {
              guideKey = routeKey();
              ctx.startGuide(plan, guideReplan);
            } }, signed(t('🧭 Start the journey')))
        : null);
    // Be reminded a few minutes before setting off (when that is still to come).
    let remind = null;
    if (ctx.remind && !guiding) {
      const leave = plan.leaveBy ?? plan.depart;
      const set = ctx.reminder(LEAVE_KEY);
      const redraw = () => patch(hub.liveEl, renderRouteLive());
      if (set) {
        remind = h('div', { className: 'route-remind on' }, h('span', {}, signed(`🔔 ${t('Reminder at {time}', { time: hhmm(set.at) })}`)),
          h('button', { type: 'button', className: 'link-button', onclick: () => { ctx.unremind(LEAVE_KEY); redraw(); } }, t('Cancel')));
      } else {
        const lead = [5, 10, 15].filter((m) => leave - m * 60 > ctx.now() + 30);
        const first = plan.legs.find((l) => l.kind === 'ride' || l.kind === 'bus');
        const body = first
          ? t('{line} from {name} at {time}', { line: first.kind === 'bus' ? first.code : lineLabel(first.line.code), name: nameAt(plan, first.from), time: hhmm(first.board) })
          : t('To {name}', { name: endName(route.to) });
        if (lead.length) {
          remind = h('div', { className: 'route-remind' }, h('span', {}, signed(`🔔 ${t('Remind me before leaving:')}`)),
            h('div', { className: 'event-picker', role: 'group', ariaLabel: t('Remind me before leaving:') }, lead.map((m) => h('button', {
              type: 'button', className: 'btn',
              onclick: () => {
                ctx.remind({ key: LEAVE_KEY, at: leave - m * 60, title: t('Leave in {n} min', { n: m }), body });
                redraw();
              },
            }, t('{n} min', { n: m })))));
        }
      }
    }
    // The clock is simulated: a live journey or reminder means real time only at the real time.
    return h('div', {}, buttons, remind, simNote());
  }

  // The journey on the map; with stops on the way, the friends there wait and ride on with you.
  function playRoute(plan) {
    if (!plan.vias?.length) return ctx.playJourney([{ plan, label: '' }]);
    const people = [{ plan, label: hub.PEOPLE[0], color: PEOPLE_COLORS[0] }];
    plan.vias.forEach((v, k) => {
      const legs = plan.legs.slice(v.index);
      people.push({ label: hub.PEOPLE[k + 1], color: PEOPLE_COLORS[k + 1], pickup: v.id, plan: { ...plan, legs, vias: [], depart: v.at + PICKUP, firstBoard: v.at + PICKUP, leaveBy: v.at + PICKUP, duration: plan.arrive - v.at } });
    });
    ctx.playJourney(people);
  }
  function whenRow() {
    const input = h('input', {
      type: 'time',
      className: 'route-time',
      step: 300,
      ariaLabel: t('Time'),
      onchange: () => {
        const [hh, mm] = input.value.split(':').map(Number);
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
          route.when.at = hh * 3600 + mm * 60;
          replan();
        }
      },
    });
    const buttons = [];
    const show = () => {
      for (const b of buttons) {
        const on = b.dataset.mode === route.when.mode;
        b.classList.toggle('on', on);
        b.ariaPressed = String(on);
      }
      input.hidden = route.when.mode === 'now';
      if (route.when.at !== null) input.value = hub.hm(route.when.at);
    };
    for (const [mode, label] of [['now', 'Leave now'], ['leave', 'Leave at'], ['arrive', 'Arrive by']]) {
      buttons.push(
        h('button', {
          type: 'button',
          className: 'btn',
          dataset: { mode },
          onclick: () => {
            route.when.mode = mode;
            route.flight.at = null;
            // A time to start from: the next quarter hour, half an hour on (arriving: an hour).
            if (mode !== 'now' && route.when.at === null) {
              const tod = ((ctx.now() % DAY) + DAY) % DAY;
              route.when.at = (Math.ceil((tod + (mode === 'arrive' ? 3600 : 1800)) / 900) * 900) % DAY;
            }
            show();
            replan();
          },
        }, t(label)),
      );
    }
    show();
    whenShow = show;
    return h('div', { className: 'route-when' }, h('div', { className: 'event-picker', role: 'group', ariaLabel: t('When') }, buttons), input);
  }
  let whenShow = null; // (the when row's refresh, when a flight time sets it)

  function showRoute(next) {
    if (next.from !== undefined) route.from = next.from;
    if (next.to !== undefined) route.to = next.to;
    if (next.vias !== undefined) route.vias = next.vias.slice(0, MAX_VIAS);
    if (next.stepFree) route.stepFree = true; // (a shared link's; not remembered)
    if (next.park) route.park = true;
    if (next.now) route.when = { mode: 'now', at: null };
    if (next.when) route.when = { ...next.when }; // (a shared link's)
    const from = stationField(t('From'), 'from');
    const to = stationField(t('To'), 'to');
    route.inputs = { from: from.input, to: to.input };
    // Stops on the way (to pick up a friend): stations, each with a × to take it off again.
    const viaBoxes = route.vias.map((id, i) => {
      const input = h('input', { type: 'search', className: 'route-input', placeholder: t('Choose a station'), autocomplete: 'off', spellcheck: false, ariaLabel: t('Stop {n}', { n: i + 1 }) });
      const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
      const chosen = () => stations.get(route.vias[i])?.name ?? '';
      const set = (via) => {
        route.vias[i] = via;
        input.value = chosen();
        replan();
      };
      createSearch({ input, results }, [...stations.values()], badge, (st) => set(st.id), { keepValue: true, shortcut: false, saved: ctx.saved, chosen, clear: () => set(null) });
      input.value = chosen();
      const remove = h('button', { type: 'button', className: 'meet-remove', title: t('Remove'), ariaLabel: t('Remove stop {n}', { n: i + 1 }), onclick: () => { route.vias.splice(i, 1); showRoute({}); } }, '×');
      return h('label', { className: 'route-field route-via' }, h('span', { className: 'meet-tag small', ariaHidden: 'true', style: { background: PEOPLE_COLORS[i + 1], color: '#fff' } }, hub.PEOPLE[i + 1]), h('span', { className: 'route-label' }, t('Stop')), h('div', { className: 'search' }, input, results), remove);
    });
    const addVia = route.vias.length < MAX_VIAS
      ? h('button', { type: 'button', className: 'link-button route-add-via', onclick: () => {
          route.vias.push(null);
          showRoute({});
          setTimeout(() => document.querySelector('.route-via:last-of-type .route-input')?.focus(), 50);
        } }, signed(t('+ Pick up a friend on the way')))
      : null;
    const swap = h('button', {
      type: 'button', className: 'route-swap', title: t('Swap start and destination'), ariaLabel: t('Swap start and destination'),
      onclick: () => {
        [route.from, route.to] = [route.to, route.from];
        if (route.vias.length) {
          route.vias.reverse();
          showRoute({});
          return;
        }
        route.inputs.from.value = endName(route.from);
        route.inputs.to.value = endName(route.to);
        replan();
      },
    });
    // Where you are as the start (the browser asks first).
    const here = ctx.locate
      ? h('button', {
          type: 'button',
          className: 'link-button route-here',
          onclick: async () => {
            const point = await ctx.locate();
            if (point) setEndpoint('from', point);
          },
        }, t('Start from my location'))
      : null;
    // To an airport in one click (if it is open in this network).
    const airports = hub.AIRPORTS.filter((id) => stations.has(id));
    const fly = airports.length
      ? h('div', { className: 'route-airports' },
          airports.map((id) =>
            h('button', { type: 'button', className: 'link-button', onclick: () => setEndpoint('to', id) },
              signed(t('✈ To {name}', { name: stations.get(id).name })))))
      : null;
        swap.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16M3 8l4-4 4 4M17 20V4M21 16l-4 4-4-4"/></svg>';
    hub.liveEl = h('div', { className: 'p-live' });
    setRoot(
      header({ title: t('Plan a route'), sub: t('Simulation time {time}', { time: hhmm(ctx.now()) }), back: true }),
      h('div', { className: 'route-form' }, h('div', { className: 'route-fields' }, from.box, ...viaBoxes, to.box), swap),
      h('div', { className: 'route-quick' }, addVia, here, fly), // (css: a row of chips on phones)
      whenRow(),
      hub.liveEl,
    );
    replan();
    if (next.quiet) return; // (the start is being looked up: goTo)
    if (!route.from) setTimeout(() => from.input.focus(), 50);
    else if (!route.to) setTimeout(() => to.input.focus(), 50);
  }
}
