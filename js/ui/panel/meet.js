// The meeting point: where 2–4 people can meet most fairly, and each one's way there and home.

import { liftsOnTheWay } from '../../data/facilities.js';
import { PEOPLE_COLORS } from '../../render/journeyPlayer.js';
import { ASIA, EUROPE } from '../../sim/crossings.js';
import { isPoint, walkLinks } from '../../sim/points.js';
import { DAY } from '../../sim/scheduler.js';
import { t } from '../i18n.js';
import { announce } from '../keyboard.js';
import { lineLabel } from '../labels.js';
import { findLines, findStops } from '../busSearch.js';
import { createSearch } from '../topbar.js';
import { h, hhmm, patch, signed } from './parts.js';
import { expose } from '../../share.js';

export function createMeetView(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    fillMeet, recomputeMeet, renderMeetLive, sharedMeet: () => (meetList().length ? shared() : null), showMeet,
  });
  expose(hub, {
    get PEOPLE() { return PEOPLE; },
    get meet() { return meet; },
  });
  const {
    badge, ctx, dur, endKey, endName, handlers, header, hm, mins, planArriveBy, root, setRoot, stations,
  } = hub;

  // ---------------- Meeting point ----------------

  const MAX_PEOPLE = 4;
  const PEOPLE = ['A', 'B', 'C', 'D'];
  // ids: where each person starts, a station id or a point on the map (sim/points.js; null:
  // not chosen); focus: the meeting point shown on the map.
  // kind: which meeting places to list, all | stations | places (squares, shopping centres…)
  // when: set off now, or meet at a time of day (at: seconds since midnight), everyone leaving
  //   so as to get there then. prefs: side (EUROPE / ASIA or null), kinds (place kinds, empty:
  //   all), fewChanges, shortWalk (step-free: the route planner's choice, hub.route.stepFree).
  //   shared: the place a link was sent for, listed wherever it comes. cache: journeys worked out
  //   (arriving by, the way home).
  const meet = {
    ids: [null, null], focus: null, shared: null, result: null, minute: null, inputs: [], kind: 'all',
    when: { mode: 'now', at: null },
    prefs: { side: null, kinds: new Set(), fewChanges: false, shortWalk: false },
    prefsOpen: false,
    cache: new Map(),
  };
  // The place kinds to choose from (a park and the seaside together).
  const KIND_CHOICES = [['mall', ['mall'], 'Shopping centers'], ['square', ['square'], 'Squares'], ['park', ['park', 'seaside'], 'Parks and seaside'], ['landmark', ['landmark'], 'Landmarks'], ['area', ['area'], 'Neighborhoods']];
  // The moment to meet (simulation time; the next one, if today's has gone), or null: now.
  function meetTime() {
    const { mode, at } = meet.when;
    if (mode !== 'at' || at === null) return null;
    const now0 = ctx.now();
    const t0 = Math.floor(now0 / DAY) * DAY + at;
    return t0 < now0 - 60 ? t0 + DAY : t0;
  }
  // own: where this person starts, or goes home to: there they get on or off whatever its lifts do.
  function meetPlanOpts(own) {
    const avoid = hub.avoiding();
    return { fewChanges: meet.prefs.fewChanges, stepFree: hub.route.stepFree, avoid: avoid && ((id, code) => id !== own && avoid(id, code)) };
  }
  const optsKey = (opts) => `${opts.fewChanges}|${opts.stepFree}|${opts.avoid ? hub.equipment()?.at : ''}`;
  // What ctx.meet ranks by: journeys setting off now, or about an hour before the time to meet.
  function meetOpts() {
    const by = meetTime();
    const { side, kinds, fewChanges, shortWalk } = meet.prefs;
    const kindSet = kinds.size ? new Set(KIND_CHOICES.filter(([k]) => kinds.has(k)).flatMap(([, ks]) => ks)) : null;
    return { t: by === null ? ctx.now() : Math.max(ctx.now(), by - 3600), side, kinds: kindSet, fewChanges, shortWalk, stepFree: hub.route.stepFree, avoid: hub.avoiding(), keep: meet.shared };
  }
  const cached = (key, fn) => {
    if (!meet.cache.has(key)) {
      if (meet.cache.size > 300) meet.cache.clear();
      meet.cache.set(key, fn());
    }
    return meet.cache.get(key);
  };
  // Everyone's way to meeting place c: [{ i, id, plan (null: already there), late }]. Meeting
  // at a time, each sets off as late as still gets there by then (late: can't, so as soon as
  // they can).
  function meetPlans(c) {
    const dest = meetDest(c);
    const by = meetTime();
    const now0 = ctx.now();
    return meet.ids
      .map((id, i) => ({ id, i }))
      .filter(({ id }) => id)
      .map(({ id, i }) => {
        if (endKey(id) === endKey(dest)) return { i, id, plan: null, late: false };
        const opts = meetPlanOpts(id);
        if (by === null) return { i, id, plan: cached(`now|${Math.floor(now0 / 60)}|${c.id}|${endKey(id)}|${optsKey(opts)}`, () => ctx.plan(id, dest, now0, opts)), late: false };
        const plan = cached(`by|${by}|${c.id}|${endKey(id)}|${optsKey(opts)}`, () => planArriveBy((t0) => ctx.plan(id, dest, t0, opts), by));
        return plan ? { i, id, plan, late: false } : { i, id, plan: ctx.plan(id, dest, now0, opts), late: true };
      });
  }
  // When they all get there (meeting at a time: then, unless someone can't make it).
  function metTime(plans) {
    const by = meetTime();
    return Math.max(by ?? 0, ...plans.map((p) => (p.plan ? p.plan.arrive : by ?? ctx.now())));
  }
  // The last way home from the meeting place after `after`: { kind: 'last', last (latest time
  // to leave), plan } | { kind: 'night' | 'walk' } (all night: night trains, or on foot) |
  // { kind: 'none' }. A way home counts while it takes at most an hour longer than at `after`
  // (after the last train the planner waits for the morning's first). The latest such start is
  // found to the minute or two by halving, up to 04:30 (at least an hour on).
  function wayHome(dest, home, after) {
    const opts = meetPlanOpts(home);
    return cached(`home|${endKey(dest)}|${endKey(home)}|${Math.floor(after / 300)}|${optsKey(opts)}`, () => {
      const plan = (d) => ctx.plan(dest, home, d, opts);
      const base = plan(after);
      if (!base) return { kind: 'none' };
      const limit = base.duration + 3600;
      const ok = (d) => {
        const p = plan(d);
        return p && p.duration <= limit ? p : null;
      };
      let end = Math.floor(after / DAY) * DAY + 4.5 * 3600;
      while (end < after + 3600) end += DAY;
      const late = ok(end);
      if (late) return { kind: late.legs.every((l) => l.kind === 'walk' || l.kind === 'bike') ? 'walk' : 'night', plan: late };
      let lo = after;
      let hi = end;
      let best = base;
      while (hi - lo > 120) {
        const mid = Math.floor((lo + hi) / 120) * 60;
        const p = ok(mid);
        if (p) [lo, best] = [mid, p];
        else hi = mid;
      }
      return { kind: 'last', last: Math.max(lo, best.leaveBy ?? lo), plan: best };
    });
  }
  const MEET_KINDS = { all: 'Everywhere', stations: 'Stations', places: 'Places' };
  const SPOT_KINDS = { square: 'Square', landmark: 'Landmark', mall: 'Shopping center', park: 'Park', seaside: 'Seaside', area: 'Neighborhood' };
  const meetList = () => meet.result?.[meet.kind] ?? [];
  const meetName = (c) => (c.place ? c.place.label : stations.get(c.id).name);
  // Where to plan to: a station id, or a place's point.
  const meetDest = (c) => c.place ?? c.id;

  function meetField(i) {
    const input = h('input', { type: 'search', className: 'route-input', placeholder: t('Choose a station'), autocomplete: 'off', spellcheck: false, ariaLabel: t('Person {p}', { p: PEOPLE[i] }) });
    const results = h('ul', { className: 'search-results', role: 'listbox', hidden: true });
    createSearch({ input, results }, [...stations.values()], badge, (st) => setPerson(i, st.id), { keepValue: true, shortcut: false, saved: ctx.saved, buses: { findLines, findStops }, onPlace: (p) => setPerson(i, ctx.place(p)), chosen: () => endName(meet.ids[i]), clear: () => setPerson(i, null) });
    input.value = endName(meet.ids[i]);
    const remove =
      meet.ids.length > 2
        ? h('button', { type: 'button', className: 'meet-remove', title: t('Remove'), ariaLabel: t('Remove person {p}', { p: PEOPLE[i] }), onclick: () => removePerson(i) }, '×')
        : null;
    const box = h('label', { className: 'route-field meet-field' }, h('span', { className: 'meet-tag', ariaHidden: 'true', style: { background: PEOPLE_COLORS[i], color: '#fff' } }, PEOPLE[i]), h('div', { className: 'search' }, input, results), remove);
    meet.inputs[i] = input;
    return box;
  }

  function setPerson(i, id) {
    meet.ids[i] = id;
    if (meet.inputs[i]) meet.inputs[i].value = endName(id);
    meet.focus = meet.shared = null;
    recomputeMeet();
  }
  // A station or point in the next person still to choose (or one more, or the last).
  function fillMeet(id) {
    let i = meet.ids.findIndex((x) => !x);
    if (i < 0 && meet.ids.length < MAX_PEOPLE) {
      meet.ids.push(id);
      showMeet({});
      return;
    }
    if (i < 0) i = meet.ids.length - 1;
    setPerson(i, id);
  }
  function removePerson(i) {
    meet.ids.splice(i, 1);
    meet.focus = meet.shared = null;
    showMeet({});
  }

  // Rank meeting points again (people changed; or auto: another simulated minute, nothing to say).
  function recomputeMeet(auto = false) {
    const ids = meet.ids.filter(Boolean);
    meet.minute = Math.floor(ctx.now() / 60);
    meet.result = new Set(ids.map(endKey)).size >= 2 ? ctx.meet(ids, meetOpts()) : null;
    const best = meetList();
    if (!best.some((c) => c.id === meet.focus)) meet.focus = best[0]?.id ?? null;
    if (hub.liveEl && hub.view.kind === 'meet') patch(hub.liveEl, renderMeetLive());
    meetRoutes();
    if (!auto && hub.view.kind === 'meet') sayMeet();
  }
  // Said once it is worked out: where to meet, and when they are all there; or why there is no
  // place. With one person only: where they start.
  function sayMeet() {
    const set = meet.ids.flatMap((id, i) => (id ? [`${t('Person {p}', { p: PEOPLE[i] })}: ${endName(id)}`] : []));
    const of = (part) => hub.liveEl.querySelector(part)?.textContent;
    announce(set.length < 2 ? set[0] : of('.route-hint') ?? [of('.route-total'), of('.route-summary > .muted')].join('. '));
  }
  // Everyone's way to the meeting place chosen, on the map.
  function meetRoutes() {
    const c = meetList().find((x) => x.id === meet.focus);
    handlers.onMeetChange?.(meet.ids.filter(Boolean), meet.focus, c ? meetPlans(c).map((p) => p.plan) : []);
  }

  function renderMeetLive() {
    const ids = meet.ids.filter(Boolean);
    if (ids.length < 2) return [h('p', { className: 'muted route-hint' }, t('Pick where each person starts: type a station, click a station or any place on the map, or use your location.'))];
    if (new Set(ids.map(endKey)).size < 2) return [h('p', { className: 'muted route-hint' }, t('Everyone is already at the same place.'))];
    const stepFree = hub.route.stepFree;
    const far = ids.findIndex((id) => isPoint(id) && !walkLinks(stations, id, stepFree).length);
    if (far >= 0) return [h('p', { className: 'muted route-hint' }, t(stepFree ? 'Person {p} has no step-free way on foot to a station.' : 'Person {p} is too far from any station to walk to one.', { p: PEOPLE[meet.ids.indexOf(ids[far])] }))];
    // Stations, places (squares, shopping centres, parks…), or the best of both.
    const kinds = h('div', { className: 'seg meet-kinds', role: 'group', ariaLabel: t('Meeting place') },
      Object.entries(MEET_KINDS).map(([k, label]) =>
        h('button', { type: 'button', className: `seg-btn${meet.kind === k ? ' on' : ''}`, ariaPressed: String(meet.kind === k), dataset: { meetKind: k } }, t(label))));
    const cands = meetList();
    if (!cands.length) {
      const none = stepFree
        ? 'No place that everyone can reach step-free within 2 hours right now.'
        : meet.kind === 'places' ? 'No place that everyone can reach within 2 hours right now.' : 'No station that everyone can reach within 2 hours right now.';
      return [kinds, h('p', { className: 'muted route-hint' }, t(none)), hub.route.avoidLifts ? hub.liftBox(() => recomputeMeet()) : null];
    }
    const focus = cands.find((c) => c.id === meet.focus) ?? cands[0];
    const by = meetTime();
    const plans = meetPlans(focus);
    const metAt = metTime(plans);
    // (a lift out of order on a step-free way: data/facilities.js; swerve: on someone's way, and not
    // where they live)
    const brokenOn = (plan) => (plan?.stepFree ? liftsOnTheWay(plan, hub.facilities(), hub.equipment(), lineLabel) : []);
    let swerve = false;
    const tag = (i) => h('span', { className: 'meet-tag small', style: { background: PEOPLE_COLORS[i], color: '#fff' } }, PEOPLE[i]);
    const going = h('ul', { className: 'meet-people' }, plans.map((p) => {
      let text;
      let cls = '';
      if (!p.plan) text = t('Already there');
      else if (p.late) [text, cls] = [t('Can’t be there by then: {time} at the earliest', { time: hhmm(p.plan.arrive) }), 'warn'];
      else if (by !== null) text = t('Leave at {time} · {n} min', { time: hhmm(p.plan.leaveBy ?? p.plan.depart), n: mins(p.plan.arrive - (p.plan.leaveBy ?? p.plan.depart)) });
      else {
        const wait = metAt - p.plan.arrive;
        text = t('There at {time} · {n} min', { time: hhmm(p.plan.arrive), n: mins(p.plan.duration) }) + (wait >= 120 ? ` · ${t('waits {n} min', { n: mins(wait) })}` : '');
      }
      const broken = brokenOn(p.plan);
      swerve ||= broken.some((x) => x.id !== p.id);
      if (broken.length) [text, cls] = [`${text} · ${t('an elevator is out of order at {names}', { names: broken.map((x) => stations.get(x.id).name).join(', ') })}`, 'warn'];
      return h('li', { className: cls }, tag(p.i), h('span', {}, text));
    }));
    // Getting home again afterwards: the last train each one can take.
    const home = h('ul', { className: 'meet-people' }, plans.map((p) => {
      if (!p.plan) return h('li', {}, tag(p.i), h('span', {}, t('Home is right there')));
      const w = wayHome(meetDest(focus), p.id, metAt);
      swerve ||= brokenOn(w.plan).some((x) => x.id !== p.id);
      if (w.kind === 'night') return h('li', { className: 'good' }, tag(p.i), h('span', {}, t('Night trains: home at any hour')));
      if (w.kind === 'walk') return h('li', { className: 'good' }, tag(p.i), h('span', {}, t('Can walk home at any hour ({n} min)', { n: mins(w.plan.duration) })));
      if (w.kind === 'none') return h('li', { className: 'warn' }, tag(p.i), h('span', {}, t('No way home after meeting')));
      const first = w.plan.legs.find((l) => l.kind === 'ride' || l.kind === 'bus');
      const line = first ? (first.kind === 'bus' ? first.code : lineLabel(first.line.code)) : null;
      const left = w.last - metAt;
      const text = line ? t('Last way home: leave by {time} ({line})', { time: hhmm(w.last), line }) : t('Last way home: leave by {time}', { time: hhmm(w.last) });
      return h('li', { className: left < 2 * 3600 ? 'warn' : '' }, tag(p.i), h('span', {}, text + (left < 2 * 3600 ? ` · ${t('{n} after you meet', { n: dur(Math.max(0, left)) })}` : '')));
    }));
    // A place: what it is, and the walk from the nearest station.
    const about = (c) => c.place
      ? [t(SPOT_KINDS[c.place.spot.kind] ?? 'Place'), t('{n} min walk from {name}', { n: Math.max(1, Math.round(c.walk.seconds / 60)), name: stations.get(c.walk.id).name })].join(' · ')
      : null;
    return [
      kinds,
      h('div', { className: 'route-summary' },
        h('div', { className: 'route-top' }, h('div', { className: 'route-total', role: 'heading', ariaLevel: '3' }, meetName(focus)), hub.shareButton(shared)),
        focus.place ? h('div', { className: 'meet-about' }, about(focus)) : null,
        h('div', { className: 'muted' }, by === null
          ? t('Everyone is there within {n} min · leaving {time}', { n: mins(focus.worst), time: hhmm(ctx.now()) })
          : t('Everyone there at {time}', { time: hhmm(metAt) })),
        going,
        meetRemind(focus, plans),
        ctx.playJourney ? h('button', { type: 'button', className: 'btn play-journey', onclick: () => playMeet() }, signed(t('▶ Play the meet-up'))) : null,
        h('div', { className: 'meet-sub', role: 'heading', ariaLevel: '3' }, t('Getting home')),
        home,
      ),
      swerve || hub.route.avoidLifts ? hub.liftBox(() => recomputeMeet()) : null,
      stepFree ? h('p', { className: 'p-note muted' }, t('Step-free for everyone, there and home: only lines and buses boarded without steps, walks without stairs, with the time the elevators take (an estimate).')) : null,
      ids.some(isPoint) ? h('p', { className: 'p-note muted' }, t('From a place on the map the time includes the walk to the first station.')) : null,
      h('p', { className: 'p-note muted' }, t('Fairest first: where the person with the longest journey gets there soonest (then the shortest total); a square, shopping center or park with the walk from the station. Pick one to see everyone’s way there.')),
      h(
        'ol',
        { className: 'meet-list' },
        cands.map((c) =>
          h('li', {},
            h('button', { type: 'button', className: `meet-option${c.id === focus.id ? ' on' : ''}`, dataset: { meet: c.id }, ariaPressed: String(c.id === focus.id) },
              h('span', { className: 'meet-name' }, meetName(c), c.place ? h('span', { className: 'meet-kind' }, about(c)) : null),
              h('span', { className: 'meet-times' }, c.times.map((s, i) => h('span', { className: 'meet-time' }, h('span', { className: 'meet-tag small', style: { background: PEOPLE_COLORS[i], color: '#fff' } }, PEOPLE[i]), s === 0 ? t('here') : [h('span', { ariaHidden: 'true' }, `${mins(s)}′`), h('span', { className: 'sr-only' }, t('{n} min', { n: mins(s) }))], ' '))),
            ),
          ),
        ),
      ),
    ];
  }

  // Where and when to meet in words, and when each one leaves, to send with the link.
  function shared() {
    const cands = meetList();
    const c = cands.find((x) => x.id === meet.focus) ?? cands[0];
    const plans = meetPlans(c);
    const metAt = metTime(plans);
    const title = t('Let’s meet at {name}', { name: meetName(c) });
    const ways = plans.filter((p) => p.plan).map((p) => t('From {name}: leave at {a}, there at {b}', { name: endName(p.id), a: hhmm(p.plan.leaveBy ?? p.plan.depart), b: hhmm(p.plan.arrive) }));
    return { title, text: [`${title} · ${hhmm(metAt)}${hub.dayOff(metAt)}`, ...ways].join('\n') };
  }

  // Reminders for everyone's time to leave (five minutes before), at this meeting place.
  function meetRemind(c, plans) {
    if (!ctx.remind) return null;
    const keys = PEOPLE.map((_, i) => `meet:${i}`);
    const redraw = () => patch(hub.liveEl, renderMeetLive());
    if (keys.some((k) => ctx.reminder(k))) {
      return h('div', { className: 'route-remind on' }, h('span', {}, signed(`🔔 ${t('Reminders set for everyone’s time to leave')}`)),
        h('button', { type: 'button', className: 'link-button', onclick: () => { keys.forEach((k) => ctx.unremind(k)); redraw(); } }, t('Cancel')));
    }
    const now0 = ctx.now();
    const due = plans.filter((p) => p.plan && !p.late && (p.plan.leaveBy ?? p.plan.depart) - 300 > now0 + 30);
    if (!due.length) return null;
    return h('button', {
      type: 'button', className: 'btn route-remind-btn',
      onclick: () => {
        for (const p of due) {
          const leave = p.plan.leaveBy ?? p.plan.depart;
          ctx.remind({ key: `meet:${p.i}`, at: leave - 300, title: t('{p}: time to leave in 5 min', { p: PEOPLE[p.i] }), body: t('Meeting at {name} · leave at {time}', { name: meetName(c), time: hhmm(leave) }) });
        }
        redraw();
      },
    }, signed(`🔔 ${t('Remind everyone when to leave')}`));
  }

  // Everyone on their way to the meeting point, on the map (main.js journeyPlayer).
  function playMeet() {
    const c = meetList().find((x) => x.id === meet.focus) ?? meetList()[0];
    if (!c) return;
    const at = meetDest(c);
    const people = meetPlans(c).map(({ i, plan }) => ({ label: PEOPLE[i], color: PEOPLE_COLORS[i], at, plan }));
    ctx.playJourney(people, { meetAt: at });
  }

  root.addEventListener('click', (e) => {
    const kind = e.target.closest('[data-meet-kind]');
    if (kind) {
      meet.kind = kind.dataset.meetKind;
      if (!meetList().some((c) => c.id === meet.focus)) meet.focus = meetList()[0]?.id ?? null;
      patch(hub.liveEl, renderMeetLive());
      meetRoutes();
      return;
    }
    const opt = e.target.closest('[data-meet]');
    if (!opt) return;
    meet.focus = opt.dataset.meet;
    patch(hub.liveEl, renderMeetLive());
    meetRoutes();
  });

  // Set off now, or meet at a time (everyone leaving so as to get there then).
  function meetWhenRow() {
    const input = h('input', {
      type: 'time', className: 'route-time', step: 300, ariaLabel: t('Time to meet'),
      onchange: () => {
        const [hh, mm] = input.value.split(':').map(Number);
        if (Number.isFinite(hh) && Number.isFinite(mm)) {
          meet.when.at = hh * 3600 + mm * 60;
          recomputeMeet();
        }
      },
    });
    const buttons = [];
    const show = () => {
      for (const b of buttons) {
        const on = b.dataset.mode === meet.when.mode;
        b.classList.toggle('on', on);
        b.ariaPressed = String(on);
      }
      input.hidden = meet.when.mode === 'now';
      if (meet.when.at !== null) input.value = hm(meet.when.at);
    };
    for (const [mode, label] of [['now', 'Leave now'], ['at', 'Meet at']]) {
      buttons.push(h('button', {
        type: 'button', className: 'btn', dataset: { mode },
        onclick: () => {
          meet.when.mode = mode;
          // (first time: the next full half hour, an hour on)
          if (mode === 'at' && meet.when.at === null) {
            const tod = ((ctx.now() % DAY) + DAY) % DAY;
            meet.when.at = (Math.ceil((tod + 3600) / 1800) * 1800) % DAY;
          }
          show();
          recomputeMeet();
        },
      }, t(label)));
    }
    show();
    return h('div', { className: 'route-when meet-when' }, h('div', { className: 'event-picker' }, buttons), input);
  }

  // Preferences: which side, which kinds of place, fewer changes, little walking.
  let meetPrefsEl = null;
  function renderMeetPrefs() {
    if (!meetPrefsEl) return;
    const p = meet.prefs;
    const set = (fn) => () => {
      fn();
      renderMeetPrefs();
      recomputeMeet();
    };
    const btn = (on, label, onclick) => h('button', { type: 'button', className: `btn${on ? ' on' : ''}`, ariaPressed: String(on), onclick }, t(label));
    const active = (p.side !== null ? 1 : 0) + p.kinds.size + (p.fewChanges ? 1 : 0) + (p.shortWalk ? 1 : 0);
    patch(meetPrefsEl, [
      h('summary', {}, t('Preferences'), active ? h('span', { className: 'meet-prefs-count' }, String(active)) : null),
      h('div', { className: 'meet-pref' }, h('span', { className: 'route-access-label' }, t('Side')),
        h('div', { className: 'event-picker' },
          btn(p.side === null, 'Either', set(() => (p.side = null))),
          btn(p.side === EUROPE, 'Europe', set(() => (p.side = EUROPE))),
          btn(p.side === ASIA, 'Asia', set(() => (p.side = ASIA))))),
      h('div', { className: 'meet-pref' }, h('span', { className: 'route-access-label' }, t('Places')),
        h('div', { className: 'event-picker' }, KIND_CHOICES.map(([k, , label]) => btn(p.kinds.has(k), label, set(() => (p.kinds.has(k) ? p.kinds.delete(k) : p.kinds.add(k))))))),
      h('div', { className: 'meet-pref' }, h('span', { className: 'route-access-label' }, t('Journey')),
        h('div', { className: 'event-picker' },
          btn(p.fewChanges, 'Fewer changes', set(() => (p.fewChanges = !p.fewChanges))),
          btn(p.shortWalk, 'Little walking', set(() => (p.shortWalk = !p.shortWalk))))),
    ]);
  }

  function showMeet(next) {
    if (next.ids) {
      meet.ids = next.ids.slice(0, MAX_PEOPLE);
      while (meet.ids.length < 2) meet.ids.push(null);
      meet.focus = meet.shared = next.place ?? null;
      if (next.at !== undefined) meet.when = { mode: 'at', at: next.at };
    }
    meet.inputs = [];
    const fields = meet.ids.map((_, i) => meetField(i));
    const add =
      meet.ids.length < MAX_PEOPLE
        ? h('button', { type: 'button', className: 'link-button meet-add', onclick: () => { meet.ids.push(null); showMeet({}); setTimeout(() => meet.inputs.at(-1)?.focus(), 50); } }, signed(t('+ Add a person')))
        : null;
    // Where you are, as the next person still to choose (or one more).
    const here = ctx.locate
      ? h('button', {
          type: 'button',
          className: 'link-button route-here',
          onclick: async () => {
            const point = await ctx.locate();
            if (point) fillMeet(point);
          },
        }, t('Add my location'))
      : null;
    hub.liveEl = h('div', { className: 'p-live' });
    const prefs = h('details', { className: 'meet-prefs', open: meet.prefsOpen, ontoggle: (e) => (meet.prefsOpen = e.target.open) });
    meetPrefsEl = prefs;
    renderMeetPrefs();
    const steps = h('div', {});
    const renderSteps = () => patch(steps, [hub.stepFreeRow(() => {
      renderSteps();
      recomputeMeet();
    })]);
    renderSteps();
    setRoot(
      header({ title: t('Meeting point'), sub: t('Simulation time · {time}', { time: hhmm(ctx.now()) }), back: true }),
      h('div', { className: 'route-form meet-form' }, h('div', { className: 'route-fields' }, fields), add),
      here,
      meetWhenRow(),
      steps,
      prefs,
      hub.liveEl,
    );
    recomputeMeet();
    const empty = meet.ids.findIndex((id) => !id);
    if (empty >= 0) setTimeout(() => meet.inputs[empty]?.focus(), 50);
  }
}
