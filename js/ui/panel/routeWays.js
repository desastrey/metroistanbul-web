// The route planner's other ways: by bicycle to the station, step-free, to a flight, by car, park
// and ride, and how they compare.

import { liftsOnTheWay, liftsToAvoid } from '../../data/facilities.js';
import { bikeTrip, FUEL_PRICE, PARK_HOURS, PARK_MINUTES, parkingAt, TAXI, taxiTrip, TOLLS, transitCO2, walkTrip } from '../../sim/car.js';
import { fareBack, todayInIstanbul } from '../../sim/fares.js';
import { MIN_WAY, parkFee, PD_HALF_UNTIL } from '../../sim/parkRide.js';
import { isPoint, metresBetween } from '../../sim/points.js';
import { DAY } from '../../sim/scheduler.js';
import { lang, t, tn, tp } from '../i18n.js';
import { lineLabel } from '../labels.js';
import { h, hhmm, ico, patch, pct, signed } from './parts.js';
import { expose } from '../../share.js';

export function createRouteWays(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    accessRow, carStep, compareNote, flightRow, liftBox, liftNotice, otherWays, parkCostBox, parkingSection, parkNote, showCarWay, stepFreeNote, stepFreeRow,
    whenNote,
  });
  expose(hub, {
    get avoiding() { return avoiding; },
    get stepFreeAbout() { return stepFreeAbout; },
    get AIRPORTS() { return AIRPORTS; },
    get dur() { return dur; },
    get PARK_SLOWER() { return PARK_SLOWER; },
    get carLeg() { return carLeg; },
    get parkable() { return parkable; },
    get hm() { return hm; },
  });
  const {
    badge, busBadge, ctx, dayAndMonth, equipment, EQUIPMENT, facilities, fareDay, liveBadge, liveTime, mins, PARK_HOURS_KEY, renderRouteLive, replan,
    route, ROUTE_BIKE_KEY, ROUTE_STEP_FREE_KEY, stationLink, stations, tl, viaIds, whenTime,
  } = hub;

  // ---- To and from a place: on foot, or by bicycle too ----
  // (Only a place off the network is left or reached by bike: a station is already a station.)
  function accessRow() {
    if ((!isPoint(route.from) && !isPoint(route.to)) || route.stepFree) return null;
    const pick = (bike) =>
      h('button', {
        type: 'button', className: `btn${route.bike === bike ? ' on' : ''}`, ariaPressed: String(route.bike === bike),
        onclick: () => {
          if (route.bike === bike) return;
          route.bike = bike;
          try {
            localStorage.setItem(ROUTE_BIKE_KEY, bike ? '1' : '0');
          } catch {}
          replan();
        },
      }, bike ? t('By bicycle') : t('On foot'));
    return h('div', { className: 'route-access' },
      h('span', { className: 'route-access-label' }, t('To and from stations')),
      h('div', { className: 'event-picker', role: 'group', ariaLabel: t('To and from stations') }, pick(false), pick(true)),
    );
  }

  // ---- Step-free: no steps on the way, for a wheelchair, a pushchair or a heavy suitcase ----
  // (One choice for the route, the meeting point and the travel times; changed: what to do then.)
  function stepFreeRow(changed = replan) {
    const pick = (on) =>
      h('button', {
        type: 'button', className: `btn${route.stepFree === on ? ' on' : ''}`, ariaPressed: String(route.stepFree === on),
        onclick: () => {
          if (route.stepFree === on) return;
          route.stepFree = on;
          try {
            localStorage.setItem(ROUTE_STEP_FREE_KEY, on ? '1' : '0');
          } catch {}
          changed();
        },
      }, signed(on ? t('♿ Step-free') : t('Any way')));
    return h('div', { className: 'route-access' },
      h('span', { className: 'route-access-label' }, t('Steps')),
      h('div', { className: 'event-picker', role: 'group', ariaLabel: t('Steps') }, pick(false), pick(true)),
    );
  }
  // How the step-free journey compares with the fastest one with steps.
  function stepFreeNote(plan) {
    if (!plan.stepFree || !route.withSteps) return null;
    const dt = Math.round((plan.duration - route.withSteps.duration) / 60);
    return h('div', { className: 'muted' }, dt >= 1 ? t('{n} min longer than with steps', { n: dt }) : t('As quick as with steps'));
  }
  // The lifts out of order now on a step-free journey's way, and going round their stations
  // (planner.js avoid), as long as the app knows of any.
  // (the same function until the list is another: the travel times are kept with it)
  let lifts = { facilities: null, equipment: null, avoid: null };
  function avoiding() {
    if (!route.stepFree || !route.avoidLifts) return null;
    const of = { facilities: facilities(), equipment: equipment() };
    if (lifts.facilities !== of.facilities || lifts.equipment !== of.equipment) lifts = { ...of, avoid: liftsToAvoid(of.facilities, of.equipment, lineLabel) };
    return lifts.avoid;
  }
  function setAvoidLifts(on) {
    route.avoidLifts = on;
    replan();
  }
  function liftNotice(plan) {
    if (!plan.stepFree) return null;
    const list = liftsOnTheWay(plan, facilities(), equipment(), lineLabel);
    const swap = (on, label) => h('button', { type: 'button', className: 'btn btn-small', onclick: () => setAvoidLifts(on) }, label);
    if (route.avoidLifts && !route.noWayRound) {
      if (!route.around || ctx.isGuiding?.()) return null;
      const dt = Math.round((plan.duration - route.around.duration) / 60);
      return h('div', { className: 'lift-round' },
        h('span', { className: 'muted' }, dt >= 1 ? t('Avoids stations with an elevator out of order: {n} min longer', { n: dt }) : t('Avoids stations with an elevator out of order')),
        ' ', swap(false, t('Don’t go round them')));
    }
    if (!list.length) return null;
    return h('section', { className: 'disruptions live-notice lift-notice' },
      h('h3', {}, t('An elevator is out of order on this way')),
      h('ul', { className: 'live-list' }, list.map((x) =>
        h('li', { className: 'live-item' }, liveBadge(x.lines[0]), h('div', {}, stationLink(stations.get(x.id)), h('span', { className: 'live-when' },
          x.lifts >= x.out ? tn(x.lifts, '{out} of its {n} elevator', '{out} of its {n} elevators', { out: x.out }) : EQUIPMENT.lift(x.out)))))),
      h('p', { className: 'p-note muted' }, t('Metro İstanbul doesn’t say which elevator it is: the way to your platform may still be open. Ask the station staff before you set off.')),
      ctx.isGuiding?.() ? null
        : route.noWayRound ? h('p', { className: 'p-note' }, t('There is no step-free way round these stations.'))
        : swap(true, t('Go round these stations')));
  }
  // For the travel times and the meeting point, step-free: how many stations have a lift out of order
  // now, and going round them or not (the same choice). Not known which lift it is, so they count
  // unless asked. changed: what to do then; here: the station one starts from, which is never avoided.
  function liftBox(changed, here = null) {
    if (!route.stepFree) return null;
    if (!facilities() || !equipment()) return ctx.live ? h('p', { className: 'p-note muted' }, t('Which elevators are out of order isn’t known right now.')) : null;
    const ids = new Set(facilities().faults(equipment()).filter((x) => x.kind === 'lift' && stations.has(x.id)).map((x) => x.id));
    if (!ids.size) return null;
    const own = here && ids.has(here.id) ? h('p', { className: 'p-note' }, t('An elevator is out of order at {names}.', { names: here.name })) : null;
    const swap = (on, label) => h('button', { type: 'button', className: 'btn btn-small', onclick: () => {
      route.avoidLifts = on;
      changed();
    } }, label);
    if (route.avoidLifts) {
      return h('div', { className: 'lift-round' },
        h('span', { className: 'muted' }, tn(ids.size, 'Avoids {n} station with an elevator out of order', 'Avoids {n} stations with an elevator out of order')),
        ' ', swap(false, t('Don’t go round them')), own);
    }
    return h('section', { className: 'disruptions live-notice lift-notice' },
      h('h3', {}, tn(ids.size, 'An elevator is out of order at {n} station', 'Elevators are out of order at {n} stations')),
      own,
      h('p', { className: 'p-note muted' }, t('Metro İstanbul doesn’t say which elevator it is, so the times count these stations as open.')),
      swap(true, t('Go round these stations')));
  }
  // What a step-free journey leaves out and can't know.
  const stepFreeAbout = (plan) =>
    plan.stepFree
      ? h('p', { className: 'p-note muted' }, t('Step-free: walks along streets and paths without steps or escalators (OpenStreetMap; steps with a wheelchair ramp mapped on them count as step-free), and only lines boarded without steps. Left out: T2 and T3 (heritage trams with steps), the private motorboats (boarded over the side) and the cable cars (not known). OpenStreetMap has elevators at or beside every metro and Marmaray station; İETT’s buses and Şehir Hatları’s ferries are counted. The elevators’ time is an estimate: about a minute and a half between the street and a platform, three at the deepest stations, and half of that at a change. Elevators out of order are known only at Metro İstanbul’s stations; slopes, curbs and the gap to the train aren’t known.'))
      : null;

  // ---- Flights: to an airport by a departure time, from one after landing ----
  const AIRPORTS = ['istanbul-havalimani', 'sabiha-gokcen'];
  // Minutes to be at the airport before a flight leaves, and to be out of it after one lands.
  const FLIGHT_BEFORE = { domestic: 90, intl: 150 };
  const FLIGHT_AFTER = { domestic: 25, intl: 50 };
  const airportEnd = () => (AIRPORTS.includes(route.to) ? 'to' : AIRPORTS.includes(route.from) ? 'from' : null);
  function setFlight(at, intl) {
    route.flight = { at, intl };
    // No time yet: only the buttons and the note change (nothing to plan by).
    if (at === null) {
      if (hub.liveEl && hub.view.kind === 'route') patch(hub.liveEl, renderRouteLive());
      return;
    }
    const kind = intl ? 'intl' : 'domestic';
    if (airportEnd() === 'to') route.when = { mode: 'arrive', at: (at - FLIGHT_BEFORE[kind] * 60 + DAY) % DAY };
    else route.when = { mode: 'leave', at: (at + FLIGHT_AFTER[kind] * 60) % DAY };
    hub.whenShow?.();
    replan();
  }
  function flightRow() {
    const end = airportEnd();
    if (!end) return null;
    const leaving = end === 'to';
    const input = h('input', {
      type: 'time', className: 'route-time', step: 300, ariaLabel: leaving ? t('Flight departs') : t('Flight lands'),
      value: route.flight.at === null ? '' : hm(route.flight.at),
      onchange: (e) => {
        const [hh, mm] = e.target.value.split(':').map(Number);
        if (Number.isFinite(hh) && Number.isFinite(mm)) setFlight(hh * 3600 + mm * 60, route.flight.intl);
      },
    });
    const kind = (intl) =>
      h('button', { type: 'button', className: `btn${route.flight.intl === intl ? ' on' : ''}`, ariaPressed: String(route.flight.intl === intl), onclick: () => setFlight(route.flight.at, intl) },
        intl ? t('International') : t('Domestic'));
    const k = route.flight.intl ? 'intl' : 'domestic';
    const note = route.flight.at === null
      ? t(leaving ? 'Give the flight’s time: the journey is planned to be at the airport {n} min before it.' : 'Give the landing time: the journey starts {n} min after it (bags and passport control).', { n: leaving ? FLIGHT_BEFORE[k] : FLIGHT_AFTER[k] })
      : t(leaving ? 'At the airport {n} min before the flight, by {time}.' : 'Leaving the terminal {n} min after landing, at {time}.', { n: leaving ? FLIGHT_BEFORE[k] : FLIGHT_AFTER[k], time: hm(route.when.at ?? 0) });
    return h('div', { className: 'route-flight' },
      h('div', { className: 'route-flight-row' },
        h('span', { className: 'route-access-label' }, signed(leaving ? t('✈ Flight departs') : t('✈ Flight lands'))),
        input,
        h('div', { className: 'event-picker' }, kind(false), kind(true)),
      ),
      h('div', { className: 'route-when-note muted' }, note),
    );
  }

  // ---- The same journey by car, by bicycle and on foot (sim/car.js; rough) ----
  const endPos = (end) => (isPoint(end) ? end : stations.get(end));
  const dur = (s) => {
    const m = mins(s);
    return m < 60 ? t('{n} min', { n: m }) : t('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 });
  };
  const kg = (x) => `${x.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: x < 10 ? 1 : 0 })} kg`;
  const roughTL = (x) => `${Math.round(x).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US')} TL`;
  // The car's way on the map while the route is shown and it is asked for.
  function showCarWay() {
    ctx.showCarWay?.(hub.view.kind === 'route' && route.carWay && route.plan ? route.carPath : null);
  }
  function setCarWay(on) {
    route.carWay = on;
    if (hub.liveEl && hub.view.kind === 'route') patch(hub.liveEl, renderRouteLive());
    showCarWay();
  }
  function setParkHours(n) {
    route.parkHours = n;
    try {
      localStorage.setItem(PARK_HOURS_KEY, String(n));
    } catch {
      // Not remembered.
    }
    if (hub.liveEl && hub.view.kind === 'route') patch(hub.liveEl, renderRouteLive());
  }
  // Parking at the destination: the hours to pick, and the fee for them.
  function parkingRow(b) {
    const park = parkingAt(b, route.parkHours);
    if (!park) return null;
    if (park.airport) return h('div', { className: 'step-meta' }, t('Parking: the airport’s own parking lots, left out'));
    if (park.outside) return h('div', { className: 'step-meta' }, t('Parking: no İSPARK in {district}, left out', { district: park.outside }));
    const select = h('select', { className: 'lp-period way-hours', onchange: (e) => setParkHours(Number(e.target.value)) },
      PARK_HOURS.map((n) => h('option', { value: String(n), defaultSelected: n === route.parkHours }, tn(n, '{n} hour', '{n} hours'))));
    select.setAttribute('aria-label', t('Hours parked'));
    return h('div', { className: 'step-meta way-park' },
      ...tp('Parking: {fee} for {hours} at an İSPARK parking lot ({district}, zone {zone})', { hours: select, fee: tl(park.fee), district: park.district, zone: park.zone }));
  }
  // ---- Park and ride (sim/parkRide.js): by car to a car park near a station, then by train ----
  const PARK_SLOWER = 30 * 60; // (slower than the trains all the way by more than this: not worth naming)
  const carLeg = (plan) => plan?.legs.find((l) => l.kind === 'car') ?? null;
  const parkable = () => {
    const a = endPos(route.from);
    const b = endPos(route.to);
    return Boolean(ctx.parkRide && a && b) && !viaIds().length && metresBetween(a, b) >= MIN_WAY;
  };
  function setPark(on) {
    route.park = on;
    if (on) route.useCheap = route.useCalm = false;
    replan();
  }
  // How full a car park is right now (data/parks.js createParkSpaces; asked for when shown).
  function spacesNow(park) {
    if (!ctx.parkSpaces) return null;
    ctx.parkSpaces.ask();
    const now = ctx.parkSpaces.of(park.id);
    if (!now) return null;
    const time = liveTime(now.at);
    if (!now.open) return h('span', { className: 'park-now full' }, t('closed now'));
    return h('span', { className: `park-now${now.free === 0 ? ' full' : ''}` }, now.free === 0 ? t('full at {time}', { time }) : tn(now.free, '{n} space free at {time}', '{n} spaces free at {time}', { time }));
  }
  const parkFacts = (park) => [
    tn(park.spaces, '{n} space', '{n} spaces'),
    park.covered ? t('covered') : null,
    park.hours ? t('open {from} – {to}', { from: hm(park.hours.open), to: hm(park.hours.close) }) : t('open day and night'),
  ].filter(Boolean).join(' · ');
  function carStep(leg) {
    const { park } = leg;
    const spaces = spacesNow(park);
    return h('li', { className: 'step car' },
      h('div', { className: 'step-title' }, t('Drive to {name}', { name: park.name })),
      h('div', { className: 'step-meta' }, t('{km} km in traffic, about {n} min with parking', { km: (leg.metres / 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: leg.metres < 10000 ? 1 : 0 }), n: mins(leg.end - leg.start) })),
      h('div', { className: 'step-meta' }, `İSPARK · ${parkFacts(park)}`),
      spaces ? h('div', { className: 'step-meta' }, spaces) : null);
  }
  // Against the trains all the way, and back to them.
  function parkNote(plan) {
    if (!route.park || ctx.isGuiding?.()) return null;
    const off = h('button', { type: 'button', className: 'btn btn-small', onclick: () => setPark(false) }, t('By public transport all the way'));
    if (route.noPark) return h('div', { className: 'park-note' }, h('span', { className: 'muted' }, t('No parking lot on the way fits this journey.')), ' ', off);
    if (!carLeg(plan)) return null;
    const d = route.byTrain ? Math.round((route.byTrain.duration - plan.duration) / 60) : null;
    const text = d === null ? t('No way by public transport alone') : d >= 2 ? t('{n} min quicker than by public transport alone', { n: d }) : d <= -2 ? t('{n} min longer than by public transport alone', { n: -d }) : t('About as long as by public transport alone');
    return h('div', { className: 'park-note' }, h('span', { className: 'muted' }, text), ' ', route.byTrain ? off : null);
  }
  // What a day with it costs, there and back, beside the car all the way.
  function parkCostBox(plan) {
    const leg = carLeg(plan);
    const back = plan.fare ? fareBack(plan, hub.fareCard, fareDay(plan)) : null;
    const fares = (plan.fare?.total ?? 0) + (back?.total ?? 0);
    const select = h('select', { className: 'lp-period way-hours', onchange: (e) => setParkHours(Number(e.target.value)) },
      PARK_HOURS.map((n) => h('option', { value: String(n), defaultSelected: n === route.parkHours }, tn(n, '{n} hour', '{n} hours'))));
    select.setAttribute('aria-label', t('Hours parked'));
    const fee = parkFee(leg.park, route.parkHours);
    const mine = 2 * (leg.fuel + leg.toll) + fee + fares;
    // The car all the way: its petrol and tolls twice, and parking there (if İSPARK has any).
    const a = endPos(route.from);
    const b = endPos(route.to);
    const car = ctx.carTrip?.(a, b, plan.depart);
    const there = car && !car.none ? parkingAt(b, route.parkHours) : null;
    const whole = car && !car.none ? 2 * (car.fuel + car.toll) + (there?.fee ?? 0) : null;
    const half = leg.park.pd && (fareDay(plan) ?? todayInIstanbul()) <= PD_HALF_UNTIL;
    const row = (label, parts, total, best) => h('li', { className: best ? 'best' : '' }, h('span', {}, label, h('small', { className: 'muted' }, parts.filter(Boolean).join(' + '))), h('strong', { className: 'num' }, roughTL(total)));
    return h('div', { className: 'park-cost' },
      h('div', { className: 'park-cost-head' }, ...tp('There and back, parked for {hours}', { hours: select })),
      h('ul', { className: 'month-rows' },
        row(t('Park and ride'), [
          t('~{fuel} gas', { fuel: roughTL(2 * leg.fuel) }),
          leg.toll ? t('{toll} tolls', { toll: tl(2 * leg.toll) }) : null,
          t('{fee} parking', { fee: tl(fee) }),
          t('{fare} fares', { fare: tl(fares) }),
        ], mine, whole !== null && mine <= whole),
        whole !== null
          ? row(t('By car all the way'), [
              t('~{fuel} gas', { fuel: roughTL(2 * car.fuel) }),
              car.toll ? t('{toll} tolls', { toll: tl(2 * car.toll) }) : null,
              there?.fee ? t('{fee} parking', { fee: tl(there.fee) }) : t('parking there not known'),
            ], whole, whole < mine)
          : null),
      half ? h('p', { className: 'p-note muted' }, t('İSPARK’s park and ride parking lots were announced at half price until {date} for a car registered in the İstanbulkart app whose driver goes on by public transport. Which of them take part isn’t listed, so the full price is counted.', { date: dayAndMonth(PD_HALF_UNTIL) })) : null,
    );
  }
  // In the list of other ways, unless it is the journey on show.
  function parkRideRow(vs) {
    const p = route.parkWay;
    if (!p || route.park || ctx.isGuiding?.()) return null;
    const leg = carLeg(p);
    const codes = p.legs.filter((l) => l.kind === 'ride' || l.kind === 'bus');
    return h('li', { className: 'way' },
      h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('Park and ride')), h('strong', { className: 'num' }, dur(p.duration)), vs(p.duration)),
      h('div', { className: 'step-meta way-lines' }, t('{n} min by car', { n: mins(leg.end - leg.start) }), ` → ${leg.park.name} → `, codes.map((l) => (l.kind === 'bus' ? busBadge(l.code, false) : badge(l.line.code)))),
      h('button', { type: 'button', className: 'btn btn-small btn-icon way-onmap', onclick: () => setPark(true) }, ico('parking'), t('Plan it that way')));
  }
  // Car parks near a station (its panel): the nearest two, with what they cost and how full they are.
  const PARK_NEAR = 450; // m in a straight line
  function parkingSection(station) {
    const list = (ctx.parks?.() ?? [])
      .map((park) => ({ park, m: metresBetween(station, park) }))
      .filter((x) => x.m <= PARK_NEAR)
      .sort((x, y) => x.m - y.m)
      .slice(0, 2);
    if (!list.length) return null;
    return h('section', { className: 'parking' },
      h('h3', {}, t('Parking nearby')),
      h('ul', { className: 'live-list' }, list.map(({ park, m }) =>
        h('li', { className: 'live-item' }, ico('parking', 'ico park-ico'), h('div', {},
          h('div', {}, park.name),
          h('span', { className: 'live-when' }, `${t('{n} m', { n: Math.max(10, Math.round(m / 10) * 10) })} · ${parkFacts(park)}`),
          h('span', { className: 'live-when' }, t('{hour} for an hour, {day} for a day', { hour: tl(park.fees[0]), day: tl(park.fees.at(-1)) })),
          spacesNow(park))))),
      h('p', { className: 'p-note muted' }, t('İSPARK’s parking lots, at its 2026 prices.')));
  }
  function otherWays(plan) {
    const a = endPos(route.from);
    const b = endPos(route.to);
    route.carPath = null;
    if (!a || !b) return null;
    const vs = (s) => {
      const d = Math.round((s - plan.duration) / 60);
      if (Math.abs(d) < 2) return h('span', { className: 'way-vs' }, t('about as long'));
      return h('span', { className: `way-vs ${d < 0 ? 'quicker' : 'slower'}` }, d < 0 ? t('{n} min quicker', { n: -d }) : t('{n} min longer', { n: d }));
    };
    const rows = [parkRideRow(vs)];
    const car = ctx.carTrip?.(a, b, plan.depart);
    if (car?.none === 'islands') rows.push(h('li', { className: 'way' }, h('span', { className: 'way-name' }, t('By car')), h('span', { className: 'muted' }, t('no cars on the Princes’ Islands'))));
    else if (car) {
      route.carPath = car.path;
      const costs = [t('~{fuel} gas', { fuel: roughTL(car.fuel) })];
      for (const x of car.tolls) costs.push(t('{fare} {name}', { fare: tl(x.fare), name: x.sgs ? t('free-flow toll points') : x.name }));
      rows.push(
        h('li', { className: 'way' },
          h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('By car')), h('strong', { className: 'num' }, dur(car.seconds)), vs(car.seconds)),
          h('div', { className: 'step-meta' },
            `${t('{km} km in traffic at {time}, {p} min to park', { km: (car.metres / 1000).toFixed(car.metres < 10000 ? 1 : 0), time: hhmm(plan.depart), p: PARK_MINUTES })} · ${kg(car.co2)} CO₂`),
          h('div', { className: 'step-meta' }, costs.join(' + ')),
          parkingRow(b),
          car.path
            ? h('button', { type: 'button', className: `btn btn-small way-onmap${route.carWay ? ' on' : ''}`, ariaPressed: String(route.carWay), onclick: () => setCarWay(!route.carWay) }, route.carWay ? t('Hide from the map') : t('Show on the map'))
            : null,
        ),
      );
      const taxi = taxiTrip(car);
      if (taxi) {
        const wait = Math.round(taxi.wait / 60);
        rows.push(
          h('li', { className: 'way' },
            h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('By taxi')), h('strong', { className: 'num' }, dur(taxi.seconds)), vs(taxi.seconds)),
            h('div', { className: 'step-meta' }, taxi.toll > 0
              ? t('~{fare} on the meter + {toll} tolls · about {n} min for one to come', { fare: roughTL(taxi.fare), toll: tl(taxi.toll), n: wait })
              : t('~{fare} on the meter · about {n} min for one to come', { fare: roughTL(taxi.fare), n: wait })),
          ),
        );
      }
    }
    const bike = bikeTrip(a, b);
    if (bike && !(plan.legs.length === 1 && plan.legs[0].kind === 'bike')) {
      rows.push(h('li', { className: 'way' }, h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, t('By bicycle')), h('strong', { className: 'num' }, dur(bike.seconds)), vs(bike.seconds)), h('div', { className: 'step-meta' }, t('{km} km, no CO₂', { km: (bike.metres / 1000).toFixed(1) }))));
    }
    const walk = walkTrip(a, b, plan.stepFree);
    if (walk && !(plan.legs.length === 1 && plan.legs[0].kind === 'walk')) {
      rows.push(h('li', { className: 'way' }, h('div', { className: 'way-head' }, h('span', { className: 'way-name' }, plan.stepFree ? t('On foot, without steps') : t('On foot')), h('strong', { className: 'num' }, dur(walk.seconds)), vs(walk.seconds)), h('div', { className: 'step-meta' }, t('{km} km', { km: (walk.metres / 1000).toFixed(1) }))));
    }
    if (!rows.some(Boolean)) return null;
    const riding = plan.legs.some((l) => l.kind === 'ride' || l.kind === 'bus');
    const co2 = riding ? transitCO2(plan, stations) : 0;
    return h('div', { className: 'route-ways' },
      h('div', { className: 'route-ways-title', role: 'heading', ariaLevel: '3' }, t('Other ways')),
      h('ul', { className: 'ways' }, rows.filter(Boolean)),
      riding && car?.co2 ? h('div', { className: 'step-meta' }, t('This journey: ~{kg} CO₂ a person, {r} of the car’s.', { kg: kg(co2), r: pct(Math.max(1, (100 * co2) / car.co2)) })) : null,
      h('p', { className: 'p-note muted' }, [
        t('Rough estimates.'),
        car?.path
          ? t('The car and the taxi go along the main roads (OpenStreetMap) at İBB’s traffic speeds for that hour (April 2024), the quickest way with a lira of tolls counting as two seconds; {p} min to park.', { p: PARK_MINUTES })
          : t('The car and the taxi take the straight line × 1.35 (over a bridge or the Eurasia Tunnel across the Bosphorus) at İBB’s traffic speeds for that hour (April 2024); {p} min to park.', { p: PARK_MINUTES }),
        t('Gas at {price} per liter (December 2026); tolls by KGM’s 2026 tariffs (the Bosphorus bridges {bridge} each way, the Eurasia Tunnel {tunnel}); İSPARK’s 2026 prices for its parking lots.', { price: tl(FUEL_PRICE), bridge: tl(TOLLS.bridge), tunnel: tl(TOLLS.tunnel) }),
        t('Taxis by İBB’s tariff from 20 July 2026: {start} to start, {km} a km (or {hour} an hour in slow traffic), at least {min}; tolls on top.', { start: tl(TAXI.start), km: tl(TAXI.km), hour: tl(TAXI.hour), min: tl(TAXI.min) }),
        t('Bicycles at 14 km/h along the streets, never over a bridge; İsbike, İBB’s bike share, has not run since the end of 2023, so it is your own bike or a private company’s.'),
      ].join(' ')),
    );
  }

  // Leaving at a time / arriving by one: when to set off, and how early it gets there.
  function whenNote(plan) {
    const { mode } = route.when;
    if (mode === 'now') return null;
    const day = Math.floor(whenTime() / DAY) > Math.floor(ctx.now() / DAY) ? ` ${t('(tomorrow)')}` : '';
    if (mode === 'leave') return h('div', { className: 'route-when-note' }, t('Leaving at {time}', { time: hm(route.when.at) }) + day);
    const spare = Math.round((whenTime() - plan.arrive) / 60);
    const leave = plan.leaveBy ?? plan.depart;
    return h('div', { className: 'route-when-note' },
      h('strong', {}, t('Leave by {time}', { time: hhmm(leave) })),
      ' · ',
      spare >= 1 ? t('there {n} min before {time}', { n: spare, time: hm(route.when.at) }) : t('there just in time for {time}', { time: hm(route.when.at) }),
      day,
    );
  }

  // What-if: how this journey compares with today's network.
  function compareNote(plan, base) {
    if (base === undefined) return null;
    // Timeline: this is a past year, and `base` today's journey.
    if (ctx.whatIf.past) {
      if (!base) return null;
      const gain = plan.duration - base.duration;
      if (gain >= 60) return h('div', { className: 'route-compare better' }, t('Today: {m} min, {n} min faster', { n: mins(gain), m: mins(base.duration) }));
      // (Today can take a little longer: other timetables, or fewer changes preferred.)
      if (gain <= -60) return h('div', { className: 'route-compare' }, t('Today: {m} min', { m: mins(base.duration) }));
      return h('div', { className: 'route-compare' }, t('Same as today ({m} min)', { m: mins(base.duration) }));
    }
    if (!base) return h('div', { className: 'route-compare better' }, t('Not possible on today’s network'));
    const saved = base.duration - plan.duration;
    if (saved >= 60) return h('div', { className: 'route-compare better' }, t('{n} min faster than today ({m} min)', { n: mins(saved), m: mins(base.duration) }));
    return h('div', { className: 'route-compare' }, t('Same as on today’s network ({m} min)', { m: mins(base.duration) }));
  }

  // Leave now, leave at a time, or arrive by one.
  const hm = (sec) => `${String(Math.floor(sec / 3600) % 24).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`;
}
