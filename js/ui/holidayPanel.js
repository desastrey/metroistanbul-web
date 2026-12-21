// The overview's "Public holidays" (data/holidays.js): what is different on the day on the clock when
// it is one, or on the next day, and those to come, each a click away.
//
// createHolidayPanel({ h, rowSummary, holidays }) -> { section() -> the element or null,
//   note(time) -> a sentence about that day's timetable (the line panel's) or null,
//   fareNote(time) -> one about free travel (the route's) or null }
// holidays: main.js ctx.holidays, or null (a past year).

import { addDays, daysBetween } from '../data/holidays.js';
import { lang, t, tn } from './i18n.js';

const LISTED = 6; // holidays shown before "All of them"

export function createHolidayPanel({ h, rowSummary, holidays }) {
  const when = (date, opts = { day: 'numeric', month: 'long' }) => new Date(`${date}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', opts);
  // March 9–11 in English, 9–11 Mart in Turkish.
  const dates = (x) => {
    const days = x.days ?? 1;
    if (days === 1) return when(x.from);
    const last = addDays(x.from, days - 1);
    if (x.from.slice(5, 7) !== last.slice(5, 7)) return `${when(x.from)} – ${when(last)}`;
    return lang === 'en' ? `${when(x.from)}–${Number(last.slice(8))}` : `${Number(x.from.slice(8))}–${when(last)}`;
  };
  const RUNS = { saturday: 'Trains, trams and ferries run to the Saturday schedule.', sunday: 'Trains, trams and ferries run to the Sunday schedule.' };
  const CROWDS = {
    bayram: 'As many passengers as on the religious holiday of April 2024: no morning rush, the fullest hours in the afternoon and evening.',
    national: 'As many passengers as on the national holiday of April 2024 (the 23rd).',
    eve: 'As many passengers as on the eve of the religious holiday of April 2024: far fewer than on a weekday.',
    sunday: 'As many passengers as on a Sunday.',
  };

  function freeText(x) {
    if (x.free === true) return t('Public transport is free with a personalized İstanbulkart.');
    return x.free ? t('Travel has usually been free with a personalized İstanbulkart; it isn’t announced for this day yet, so fares are counted in full.') : null;
  }
  function nightText(x) {
    if (!x.night) return null;
    const all = x.night.filter((n) => !n.until).flatMap((n) => n.lines);
    const late = x.night.filter((n) => n.until);
    return [
      t('All night, as a year before: {lines}.', { lines: all.join(', ') }),
      ...late.map((n) => t('Until {time}: {lines}.', { time: `${String(Number(n.until.slice(0, 2)) % 24).padStart(2, '0')}${n.until.slice(2)}`, lines: n.lines.join(', ') })),
    ].join(' ');
  }

  // A holiday (or the day before one) in a card: what is different on it.
  function card(x, title) {
    const facts = [x.run ? t(RUNS[x.run]) : null, nightText(x), x.crowd ? t(CROWDS[x.crowd]) : null, freeText(x)].filter(Boolean);
    return h('div', { className: 'event-card holiday-card' },
      h('strong', {}, t(x.name)),
      h('div', { className: 'muted' }, title),
      h('ul', { className: 'holiday-facts' }, facts.map((s) => h('li', {}, s))));
  }
  const ESTIMATE = 'Schedules, nights and free travel are as on the same holidays before. Metro İstanbul and İBB announce each one’s a few days ahead: check theirs.';

  // The holidays to come: a click sets the clock to one (New Year's Eve: to its night).
  function list() {
    const today = holidays.realDate();
    const ahead = holidays.ahead().filter((x) => !x.eve || x.night);
    const row = (x) => {
      const n = daysBetween(today, x.from);
      return h('li', {}, h('button', { type: 'button', className: 'holiday-row', onclick: () => holidays.goTo(x.from, x.night ? 23 * 3600 + 1800 : undefined) },
        h('span', {}, h('strong', {}, t(x.name)), h('span', { className: 'muted' }, `${dates(x)}, ${when(x.from, { weekday: 'long' })}`)),
        h('span', { className: 'muted holiday-in' }, n <= 0 ? t('today') : n === 1 ? t('tomorrow') : tn(n, 'in {n} day', 'in {n} days'))));
    };
    if (!ahead.length) return h('p', { className: 'p-note muted' }, t('The next holidays aren’t in the app yet.'));
    return h('div', {},
      h('ul', { className: 'holiday-list' }, ahead.slice(0, LISTED).map(row)),
      ahead.length > LISTED ? h('details', { className: 'holiday-more' }, h('summary', {}, t('All of them')), h('ul', { className: 'holiday-list' }, ahead.slice(LISTED).map(row))) : null,
    );
  }

  return {
    section() {
      if (!holidays) return null;
      const on = holidays.on();
      const next = on ? null : holidays.on(1);
      const x = on ?? next;
      const note = () => h('p', { className: 'p-note muted' }, t(ESTIMATE));
      if (!x) {
        return h('details', { className: 'event-day' }, rowSummary('holiday', t('Public holidays')),
          h('p', { className: 'p-note muted' }, t('Another schedule, other passengers and often free travel. Pick one to see the network on that day.')), list(), note());
      }
      const which = [on ? null : t('Tomorrow'), when(x.date, { weekday: 'long', day: 'numeric', month: 'long' }), x.of > 1 ? t('day {n} of {of}', { n: x.nth, of: x.of }) : null].filter(Boolean).join(' · ');
      return h('section', { className: 'event-day on' },
        h('h3', {}, t('Public holidays')),
        card(x, which),
        holidays.isToday() ? null : h('div', { className: 'p-actions' }, h('button', { type: 'button', className: 'btn', onclick: () => holidays.realDay() }, t('Back to today'))),
        note(),
        h('details', {}, h('summary', {}, t('Other holidays')), list()));
    },
    note(time) {
      const x = holidays?.at(time);
      return x?.run ? `${t(x.name)}: ${t(RUNS[x.run])}` : null;
    },
    fareNote(time) {
      const x = holidays?.at(time);
      const text = x && freeText(x);
      return text ? `${t(x.name)}: ${text}` : null;
    },
  };
}
