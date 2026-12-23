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
{ from: '2027-05-01', name: 'Labor Day', run: 'sunday', crowd: 'sunday', free: true },
{ from: '2027-05-15', name: 'Eve of Kurban Bayramı', eve: true, crowd: 'eve' },
{ from: '2027-05-16', days: 4, name: 'Kurban Bayramı', run: ['sunday', 'saturday', 'saturday', 'saturday'], crowd: 'bayram', free: true },
{ from: '2027-07-15', name: 'Democracy and National Unity Day', run: 'sunday', crowd: 'national', free: true },
{ from: '2027-08-30', name: 'Victory Day', run: 'sunday', crowd: 'national', free: true },
{ from: '2027-10-29', name: 'Republic Day', run: 'sunday', crowd: 'national', free: true },
{ from: '2027-12-31', ...NEW_YEARS_EVE },
];
const DAY_MS = 86400000;
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
export function holidayOn(date, list = HOLIDAYS) {
for (const h of list) {
const n = daysBetween(h.from, date);
const of = h.days ?? 1;
if (n >= 0 && n < of) return { ...h, date, nth: n + 1, of, run: (Array.isArray(h.run) ? h.run[n] : h.run) ?? null };
}
return null;
}
export const holidaysFrom = (date, list = HOLIDAYS) => list.filter((h) => daysBetween(date, h.from) + (h.days ?? 1) > 0).sort((a, b) => daysBetween(b.from, a.from));
