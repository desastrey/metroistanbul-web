// Which date each day of the simulation is, and how that day runs.
//
// Simulation time counts from a Monday, 00:00 (config.js): day d is weekday d mod 7. Opened today, or
// on a date of its own, that Monday has a date, so day d has one and may be a public holiday
// (data/holidays.js): another timetable, other numbers of passengers. A link with only a day of the
// week, a past year or another month chosen is an ordinary week without dates.
//
// One calendar for the page, as the demand curve is (demand.js); the estimates worker is sent it
// (calendarState()).
//
//   setCalendar(monday, list?)  day 0's date, 'YYYY-MM-DD', or null for a week without dates
//   setCalendarMonth(m)         the month (1–12) of a week without dates, or null
//   monthOf(d)                  its month: its date's, or the one set (null: none)
//   dateOf(d), dayOf(date)      between day numbers and dates (null without dates)
//   holidayOf(d)                data/holidays.js holidayOn, or null
//   runsAs(d)                   its timetable: 'weekday' | 'friday' | 'saturday' | 'sunday'
//   nightAs(d)                  whose night follows it: the same, by the day of the week
//   dayNumber(d)                its timetable as 0 (weekday), 1 (Saturday), 2 (Sunday)
//   trafficDay(d)               the same for the roads: a holiday is like a Sunday
//   crowdDay(d)                 its passengers, an index of data/ridership.json's kinds of day
//   dayKey(d)                   the same for two days that run alike, in the same month (for results
//                               kept by kind of day)
//   setDaysApart(on)            every day of the week is one of its own in dayKey (a closure on some days)

import { addDays, daysBetween, HOLIDAYS, holidayOn } from '../data/holidays.js';

const DAY_KINDS = ['weekday', 'weekday', 'weekday', 'weekday', 'friday', 'saturday', 'sunday'];
const CROWDS = { bayram: 3, national: 4, eve: 5, sunday: 2 };
const NUMBERS = { weekday: 0, friday: 0, saturday: 1, sunday: 2 };

let state = { monday: null, list: HOLIDAYS, month: null };
let apart = false;
export const setDaysApart = (on) => (apart = on);
let known = new Map(); // day -> its holiday or null
let months = new Map(); // day -> its month (asked for each passenger who sets off: working it out from the date took a quarter of their time)

export function setCalendar(monday, list = HOLIDAYS) {
  state = { ...state, monday, list };
  known = new Map();
  months = new Map();
}
export function setCalendarMonth(month) {
  state = { ...state, month };
}
export const calendarState = () => state;
export const hasDates = () => state.monday !== null;

const weekday = (d) => ((d % 7) + 7) % 7;
// The Monday of a date's week.
export const mondayOf = (date) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
export const dateOf = (d) => (state.monday === null ? null : addDays(state.monday, d));
export const dayOf = (date) => (state.monday === null ? null : daysBetween(state.monday, date));
export function monthOf(d) {
  if (state.monday === null) return state.month;
  let m = months.get(d);
  if (m === undefined) months.set(d, (m = Number(dateOf(d).slice(5, 7))));
  return m;
}

export function holidayOf(d) {
  if (state.monday === null) return null;
  let h = known.get(d);
  if (h === undefined) known.set(d, (h = holidayOn(dateOf(d), state.list)));
  return h;
}
export const runsAs = (d) => holidayOf(d)?.run ?? DAY_KINDS[weekday(d)];
export const nightAs = (d) => DAY_KINDS[weekday(d)];
export const dayNumber = (d) => NUMBERS[runsAs(d)];
export function trafficDay(d) {
  const h = holidayOf(d);
  return h && !h.eve ? 2 : NUMBERS[DAY_KINDS[weekday(d)]];
}
export const crowdDay = (d) => CROWDS[holidayOf(d)?.crowd] ?? NUMBERS[DAY_KINDS[weekday(d)]];
export function dayKey(d) {
  const h = holidayOf(d);
  const month = monthOf(d);
  const kind = h ? `${runsAs(d)}|${nightAs(d)}|${h.crowd ?? ''}|${h.night ? 'night' : ''}${apart ? `|${weekday(d)}` : ''}` : NUMBERS[DAY_KINDS[weekday(d)]] === 0 && !apart ? 'wd' : String(weekday(d));
  return month === null ? kind : `${kind}|${month}`;
}
