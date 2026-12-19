// Weather at sea: fog and gales that stop the ferries.
//
// Şehir Hatları and the private operators keep their boats at the pier when the sea or the
// sight is too bad: in fog (Istanbul's winter mornings; the Bosphorus is closed to ships
// then too), in a lodos (the south-west gale that breaks over the Sea of Marmara's piers:
// Kadıköy, Moda, Bostancı, Maltepe, Kartal and the islands) and in a poyraz (the north-east
// gale from the Black Sea, at the upper end of the Bosphorus). The cable cars stop in a gale.
//
// createSeaWeather keeps the weather of the days around the clock, in one of three modes:
//   'season' (the default): each day draws its own weather from the month's chances
//     (SEA_CLIMATE), with a generator seeded by the day and the month, as breakdowns are
//     (incidents.js): jumping in time or replaying a day gives the same weather;
//     On a real day the forecast covers (data/weather.js) its weather is the forecast's instead,
//     and none is made up: boats stay in where they are likely to be cancelled, and where they only
//     may be, they run and the panels say so (risks);
//   a kind's id ('fog' | 'lodos' | 'poyraz'): that weather every day at its hours, as an
//     event day comes back every day;
//   'off': a calm sea.
// Its spells are written onto the services as svc.cancel = [[t0, t1], …] (simulation time,
// scheduler.js cancelledAt): their trips setting off in between don't run, so the vehicles,
// the departure lists, the route planner and the passengers' route choice (no boat for an
// hour: the pier is left out, passengers.js) all follow; boats already under way finish their
// trip. People waiting at a pier for a cancelled boat go another way (passengers.js sweep).
// Closure estimates and critical stretches (the worker) keep the timetable as it is.

import { cancelledAt, DAY, startsOn } from './scheduler.js';

const hm = (s) => {
  const [h, m] = s.split(':').map(Number);
  return h * 3600 + m * 60;
};

// Lines a gale stops: ferry lines calling at any of `piers` (station ids), and the cable
// cars with `cablecars`. Fog stops every ferry. `look`: the weather drawn over the map
// meanwhile (render/weather.js). Names and notes are shown translated (i18n.js).
export const SEA_WEATHER = [
  {
    id: 'fog',
    name: 'Fog',
    from: '05:30',
    to: '11:00',
    allFerries: true,
    ships: true, // the Bosphorus is closed to ship traffic too
    look: 'fog',
    note: 'Thick fog on a winter morning: every ferry stays at the pier and the Bosphorus is closed to ships until it lifts.',
  },
  {
    id: 'lodos',
    name: 'Lodos gale',
    from: '13:00',
    to: '23:30',
    piers: ['kadikoy-iskele', 'haydarpasa-iskele', 'moda-iskele', 'bostanci-iskele', 'maltepe-iskele', 'kartal-iskele', 'kinaliada-iskele', 'burgazada-iskele', 'heybeliada-iskele', 'buyukada-iskele'],
    cablecars: true,
    look: 'rain',
    note: 'A south-west gale over the Sea of Marmara: the boats from Kadıköy, Moda, Bostancı, Maltepe and Kartal and to the islands are cancelled, and the cable cars stop.',
  },
  {
    id: 'poyraz',
    name: 'Poyraz gale',
    from: '06:00',
    to: '16:00',
    piers: ['yenikoy-iskele', 'beykoz-iskele', 'buyukdere-iskele', 'sariyer-iskele', 'rumeli-kavagi-iskele', 'anadolu-kavagi-iskele', 'poyraz-iskele'],
    cablecars: true,
    look: 'rain',
    note: 'A north-east gale from the Black Sea: the boats to the upper Bosphorus (Yeniköy, Beykoz, Sarıyer, the Kavaks, Poyraz) are cancelled, and the cable cars stop.',
  },
];

// How likely a day of each month (January first) is to have each weather bad enough to stop
// boats, and when it comes: its start between `start` (HH:MM) and how many hours it lasts.
// Rough guesses, not from data (fog thickest in December–February mornings, gales from
// November to March, a summer poyraz now and then): about one winter day in four, almost
// none in summer. A day has one weather at most (fog first, then lodos, then poyraz).
export const SEA_CLIMATE = {
  fog: { chance: [0.15, 0.12, 0.08, 0.05, 0.02, 0.01, 0, 0, 0.01, 0.05, 0.1, 0.15], start: ['04:30', '07:30'], hours: [2, 6] },
  lodos: { chance: [0.08, 0.08, 0.06, 0.03, 0.01, 0, 0, 0, 0.01, 0.03, 0.06, 0.08], start: ['05:00', '16:00'], hours: [6, 15] },
  poyraz: { chance: [0.05, 0.05, 0.04, 0.02, 0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.04, 0.05], start: ['04:00', '14:00'], hours: [5, 12] },
};

// Small seeded random generator (mulberry32), as in incidents.js.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// Codes of the lines weather kind w stops, in the network's order.
export function linesStopped(lines, w) {
  if (!w) return [];
  const piers = new Set(w.piers ?? []);
  return lines
    .filter((l) => (l.type === 'ferry' && (w.allFerries || l.stationIds.some((id) => piers.has(id)))) || (l.type === 'cablecar' && w.cablecars))
    .map((l) => l.code);
}

// forecast(d): day d's weather by the forecast (data/weather.js riskRuns: [] with none, or not known
// yet), or null for a day it doesn't cover.
// The weather of the days around the clock. lines: the network's lines; services: its services.
// Spells: { id, kind (SEA_WEATHER entry), t0, t1 (simulation time), lines: [codes], peak (by the
// forecast: its gusts or sight; else not there) }.
export function createSeaWeather(services, lines, { mode = 'season', month = 1, forecast = () => null } = {}) {
  const byId = new Map(SEA_WEATHER.map((w) => [w.id, w]));
  const stopsOf = new Map(SEA_WEATHER.map((w) => [w.id, linesStopped(lines, w)]));
  const days = new Map(); // day index -> its spells
  let shownDay = null;

  // Day d's spells in the current mode (a pure function of d, the mode and the month).
  function spellsOf(d) {
    const base = d * DAY;
    const spell = (kind, t0, t1) => ({ id: `${d}:${kind.id}`, kind, t0, t1, lines: stopsOf.get(kind.id) });
    if (mode === 'off') return [];
    if (byId.has(mode)) {
      const kind = byId.get(mode);
      return [spell(kind, base + hm(kind.from), base + hm(kind.to))];
    }
    const real = forecast(d);
    if (real) {
      return real.filter((x) => x.stop).map((x) => ({ ...spell(byId.get(x.id), base + x.stop[0], base + x.stop[1]), id: `${d}:${x.id}:${x.stop[0]}`, peak: x.peak }));
    }
    const r = rng(Math.imul(d + 1000, 2654435761) ^ (month * 40503));
    for (const kind of SEA_WEATHER) {
      const c = SEA_CLIMATE[kind.id];
      if (!(r() < c.chance[month - 1])) continue;
      const [a, b] = c.start.map(hm);
      const t0 = base + Math.round((a + r() * (b - a)) / 300) * 300; // on 5 minutes
      const len = Math.round(((c.hours[0] + r() * (c.hours[1] - c.hours[0])) * 3600) / 300) * 300;
      return [spell(kind, t0, t0 + len)];
    }
    return [];
  }

  // Write the spells kept onto the services.
  function apply() {
    const spans = new Map(); // line code -> [[t0, t1]]
    for (const list of days.values()) {
      for (const s of list) for (const code of s.lines) (spans.get(code) ?? spans.set(code, []).get(code)).push([s.t0, s.t1]);
    }
    for (const svc of services) svc.cancel = spans.get(svc.line.code) ?? null;
  }

  // Make sure the spells of days d − 1 … d + 1 around time t are kept; true if they changed.
  function ensure(t) {
    const d = Math.floor(t / DAY);
    if (d === shownDay) return false;
    shownDay = d;
    let changed = false;
    for (const x of days.keys()) {
      if (x < d - 1 || x > d + 1) {
        if (days.get(x).length) changed = true;
        days.delete(x);
      }
    }
    for (const x of [d - 1, d, d + 1]) {
      if (days.has(x)) continue;
      const list = spellsOf(x);
      days.set(x, list);
      if (list.length) changed = true;
    }
    if (changed) apply();
    return changed;
  }

  // Start over in a new mode or month (the caller then calls ensure).
  function reset() {
    days.clear();
    shownDay = null;
    apply();
  }

  const all = () => [...days.values()].flat();
  return {
    get mode() {
      return mode;
    },
    setMode(m) {
      mode = m === 'off' || byId.has(m) ? m : 'season';
      reset();
    },
    setMonth(m) {
      month = m;
      reset();
    },
    // Other dates for the same day numbers, or another forecast: every day's weather again.
    restart: () => reset(),
    ensure,
    // The spell going on at time t, or null.
    at: (t) => all().find((s) => s.t0 <= t && t < s.t1) ?? null,
    // Spells touching day d (those kept: d around the clock).
    on: (d) => all().filter((s) => s.t1 > d * DAY && s.t0 < (d + 1) * DAY).sort((a, b) => a.t0 - b.t0),
    // By the forecast, on day d: the hours boats may be cancelled in ({ id, kind, t0, t1, lines, peak,
    // likely: whether they are likely to be in some of it }), or null where it doesn't say (another mode,
    // a day it doesn't cover).
    risks(d) {
      const real = mode === 'season' ? forecast(d) : null;
      return real?.map((x) => ({ id: `${d}:${x.id}:${x.from}`, kind: byId.get(x.id), t0: d * DAY + x.from, t1: d * DAY + x.to, lines: stopsOf.get(x.id), peak: x.peak, likely: x.stop !== null })) ?? null;
    },
    // The next spell starting after t, looking up to `days` days ahead (computed, not kept), or null.
    next(t, ahead = 21) {
      const d0 = Math.floor(t / DAY);
      for (let d = d0; d <= d0 + ahead; d++) {
        const s = (days.get(d) ?? spellsOf(d)).find((x) => x.t0 > t);
        if (s) return s;
      }
      return null;
    },
    // Share of days with some weather that stops boats, in this month (mode 'season').
    chance() {
      const m = month - 1;
      return 1 - SEA_WEATHER.reduce((p, w) => p * (1 - SEA_CLIMATE[w.id].chance[m]), 1);
    },
    // Ferry sailings cancelled on day d: trips setting off from their first pier during a spell
    // (cable car runs not counted).
    sailings(d) {
      let n = 0;
      for (const svc of services) {
        if (!svc.cancel || svc.line.type !== 'ferry') continue;
        const base = d * DAY;
        for (const s of startsOn(svc, d)) if (cancelledAt(svc, base + s)) n++;
      }
      return n;
    },
  };
}
