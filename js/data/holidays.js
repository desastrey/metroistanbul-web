// Public holidays and how Istanbul's public transport runs on them: its timetable, how many people
// travel, whether it is free. Kept by hand: add each year's when its dates are out.
//
// HOLIDAYS: [{ from: 'YYYY-MM-DD', days (1), name, run, crowd, free, … }]
//   run: the timetable of its days, 'saturday' | 'sunday', or one for each day; none: as the day of
//     the week has it. The night metro still goes by the day of the week (calendar.js).
//   crowd: how many people travel and where to (data/ridership.json, April 2024): 'bayram' (the days of
//     a religious holiday), 'national' (23 April, a Tuesday), 'eve' (the day before a religious
//     holiday), 'sunday'.
//   free: 'usual' where travel has been free on it, with nothing said for this one yet; fares are
//     counted in full, with a note. true: the fare is 0 (fares.js).
//   night: lines running past their usual hours the night after: [{ lines, until: 'HH:MM' past
//     midnight (26:00), or null for all night }], every NIGHT_SERVICE.headway seconds.
//   eve: the day before a holiday, not one itself.
//
// Where it comes from:
//   - dates: the calendar of official holidays for 2027 as published in December 2026 (Law no. 2429).
//     The afternoon of 28 October is a holiday too, but transport runs as on a weekday: left out;
//   - timetables: Metro İstanbul ran its Saturday timetable on all three days of Ramazan Bayramı 2025,
//     and in Kurban Bayramı 2026 its Sunday one on the first day and the Saturday one after it. For
//     the other holidays a Sunday's is assumed. Its own service gives the ordinary timetable
//     for all of these dates, so it can't be asked;
//   - New Year's Eve: on 31 December 2025 M1A to M9 ran all night, T1, T3, T4, T5, F1 and F4 until 02:00
//     (İBB, 27 December 2025). 2026's hasn't been announced (19 December);
//   - free travel: 1 January and both religious holidays in 2026, with an İstanbulkart in one's name;
//     the national days by İBB's earlier decisions, 1 May as in 2026. All of 2027's are taken as free
//     on every line, the Marmaray too (decided on 19 December 2026, before any was announced: check).

const NEW_YEARS_EVE = {
  name: 'New Year’s Eve',
  eve: true,
  night: [
    { lines: ['M1A', 'M1B', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8', 'M9'], until: null },
    { lines: ['T1', 'T3', 'T4', 'T5', 'F1', 'F4'], until: '26:00' },
  ],
};

export const HOLIDAYS = [
  { from: '2026-12-31', ...NEW_YEARS_EVE },
  { from: '2027-01-01', name: 'New Year’s Day', run: 'sunday', crowd: 'sunday', free: true },
  { from: '2027-03-08', name: 'Eve of Ramazan Bayramı', eve: true, crowd: 'eve' },
  { from: '2027-03-09', days: 3, name: 'Ramazan Bayramı', run: 'saturday', crowd: 'bayram', free: true },
  { from: '2027-04-23', name: 'National Sovereignty and Children’s Day', run: 'sunday', crowd: 'national', free: true },
  { from: '2027-05-01', name: 'Labour Day', run: 'sunday', crowd: 'sunday', free: true },
  { from: '2027-05-15', name: 'Eve of Kurban Bayramı', eve: true, crowd: 'eve' },
  { from: '2027-05-16', days: 4, name: 'Kurban Bayramı', run: ['sunday', 'saturday', 'saturday', 'saturday'], crowd: 'bayram', free: true }, // (its last day is 19 May too)
  { from: '2027-07-15', name: 'Democracy and National Unity Day', run: 'sunday', crowd: 'national', free: true },
  { from: '2027-08-30', name: 'Victory Day', run: 'sunday', crowd: 'national', free: true },
  { from: '2027-10-29', name: 'Republic Day', run: 'sunday', crowd: 'national', free: true },
  { from: '2027-12-31', ...NEW_YEARS_EVE },
];

const DAY_MS = 86400000;
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

// The holiday on a date: { …its entry, date, nth (1 for its first day), of (its days), run (that
// day's) }, or null.
export function holidayOn(date, list = HOLIDAYS) {
  for (const h of list) {
    const n = daysBetween(h.from, date);
    const of = h.days ?? 1;
    if (n >= 0 && n < of) return { ...h, date, nth: n + 1, of, run: (Array.isArray(h.run) ? h.run[n] : h.run) ?? null };
  }
  return null;
}

// The holidays still to come or going on at a date, the next first: their entries.
export const holidaysFrom = (date, list = HOLIDAYS) => list.filter((h) => daysBetween(date, h.from) + (h.days ?? 1) > 0).sort((a, b) => daysBetween(b.from, a.from));
