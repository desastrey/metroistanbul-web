// Closures: shown on the map, listed in the banner and the overview.

import { closedAt, closureKey, isTimed } from '../data/closures.js';
import { smoothSegs } from '../model/path.js';
import { dayKey } from '../sim/calendar.js';
import { insideWindow } from '../sim/scheduler.js';
import { t as tr } from '../ui/i18n.js';
import { closedWhen, lineLabel, opensAt } from '../ui/labels.js';
import { DAY, wrap } from './page.js';

export function createClosuresMap(hub) {
  const {
    banner, bounds, clock, closedNowAll, closureName, estimate, incidentsChanged, map, scenario, serviceChanges, setClosures, showToast, timed,
  } = hub;

  // ---- Closures: shown on the map, listed in the banner and the overview ----
  // Today's service changes first: their stretch drawn as a closed one.
  // (Stations passed, not open yet or not served for now: a ✕ with the name where each is.)
  const workMarks = serviceChanges.flatMap((w) =>
    w.passed
      ? w.passed.map((st) => ({ name: `${lineLabel(w.line)} ${st.name} · ${w.mark}`, label: st.name, at: bounds.project(st.lng, st.lat) }))
      : [{ name: `${lineLabel(w.line)} ${w.from} – ${w.to} · ${tr('out of service')}`, pts: w.stretch.map(([lng, lat]) => bounds.project(lng, lat)) }],
  );
  const describeClosure = (c) => closureName(c) + (c.days ? ` (${closedWhen(c)})` : c.hours ? ` (${c.hours.join('–')})` : '');
  if (!closedNowAll.length && workMarks.length) map.showClosures(workMarks);
  if (closedNowAll.length) {
    const known = new Map(); // stations before the closures
    for (const line of scenario.data.lines) for (const st of line.stations) if (!known.has(st.id)) known.set(st.id, st);
    // Where to draw each: a station's place, or the track of the stretch.
    const items = closedNowAll.map((c) => {
      if (c.station) {
        const st = known.get(c.station);
        return { c, name: describeClosure(c), at: bounds.project(st.lng, st.lat) };
      }
      const line = scenario.data.lines.find((l) => l.code === c.line);
      const ids = line.stations.map((st) => st.id);
      const n = ids.length;
      let i = ids.indexOf(c.a);
      let j = ids.indexOf(c.b);
      const segs = scenario.tracks?.[c.line];
      const hasTrack = segs && segs.length === n - 1 + (line.loop ? 1 : 0);
      // (The line's own curves: loader.js attachTracks.)
      const curved = hasTrack ? segs.map((s) => s.map(([lng, lat]) => bounds.project(lng, lat))) : null;
      const shape = curved && line.type !== 'ferry' ? smoothSegs(curved, line.loop) : curved;
      const seg = (k) => shape?.[k] ?? [line.stations[k], line.stations[(k + 1) % n]].map((st) => bounds.project(st.lng, st.lat));
      const ks = [];
      if (line.loop && Math.abs(i - j) === n - 1) ks.push(n - 1);
      else {
        if (i > j) [i, j] = [j, i];
        for (let k = i; k < j; k++) ks.push(k);
      }
      const pts = ks.map(seg).flatMap((part, m) => (m ? part.slice(1) : part));
      return { c, name: describeClosure(c), pts };
    });
    // (Outside its hours one is drawn faint: the trains run there now.)
    let shownKey = null;
    hub.watchClosures = (quiet = false) => {
      const key = timed.key(clock.time);
      if (key === shownKey) return;
      const was = shownKey;
      shownKey = key;
      map.showClosures([...workMarks, ...items.map((it) => ({ ...it, later: Boolean(it.c.window) && !insideWindow(it.c.window, clock.time), name: `${it.name} · ${tr('closed')}` }))]);
      if (was === null || quiet) return;
      const [before, after] = [was, key].map((k) => new Set(k.split(',').filter(Boolean)));
      const say = (n, text) => showToast(`${closureName(timed.applied[n])} · ${text}`);
      for (const n of after) if (!before.has(n)) say(n, tr('closed until {time}', { time: opensAt(timed.applied[n].window, clock.time) }));
      for (const n of before) if (!after.has(n)) say(n, tr('open again'));
      incidentsChanged({ redraw: false }); // (journeys and travel times are worked out again)
    };
    hub.watchClosures();

    const impacts = new Map(); // day type -> estimate (a promise)
    hub.closed = {
      list: closedNowAll.map((c) => ({ key: closureKey(c), name: closureName(c), text: describeClosure(c), hours: c.hours ?? null, days: c.days ?? null })),
      reopen: (key) => setClosures(closedNowAll.filter((c) => closureKey(c) !== key)),
      // when: { hours: ['22:00', '06:00'] or null for all day, days: [5, 6] or null for every day }.
      setWhen: (key, when) => setClosures(closedNowAll.map((c) => (closureKey(c) === key ? closedAt(c, when) : c))),
      // Is anything closed at some time of the simulated day?
      today() {
        const dayStart = Math.floor(clock.time / DAY) * DAY;
        return closedNowAll.some((c) => !isTimed(c)) || timed.everActive(dayStart, dayStart + DAY);
      },
      reopenAll: () => setClosures([]),
      // Rough cost of the closures on the simulated day of the week (sim/closureImpact.js, in
      // the estimates worker): a promise of it, or of null; cached.
      impact() {
        const dayStart = Math.floor(clock.time / DAY) * DAY;
        const key = dayKey(Math.floor(clock.time / DAY));
        if (!impacts.has(key)) impacts.set(key, estimate('closure', { dayStart }));
        return impacts.get(key);
      },
    };

    // The overview may already be showing (it is the first panel): show it again with them.
    if (hub.panel.view().kind === 'overview') hub.panel.show({ kind: 'overview' });

    const text = tr('Closed: {list} · trains turn back or run through, passengers find another way', { list: hub.closed.list.map((c) => c.text).join(', ') });
    if (scenario.opened.length) {
      const textEl = banner.querySelector('.scenario-text');
      textEl.textContent = `${textEl.textContent} · ${text}`;
    } else {
      banner.querySelector('.scenario-tag').textContent = tr('Closed');
      banner.querySelector('.scenario-text').textContent = text;
      const exit = banner.querySelector('.scenario-exit');
      exit.textContent = tr('Reopen all');
      exit.addEventListener('click', () => setClosures([]));
      banner.hidden = false;
      wrap.classList.add('has-scenario', 'has-closures');
    }
  }
}
