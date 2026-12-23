import { addDays, daysBetween, HOLIDAYS, holidayOn } from '../data/holidays.js';
const DAY_KINDS = ['weekday', 'weekday', 'weekday', 'weekday', 'friday', 'saturday', 'sunday'];
const CROWDS = { bayram: 3, national: 4, eve: 5, sunday: 2 };
const NUMBERS = { weekday: 0, friday: 0, saturday: 1, sunday: 2 };
let state = { monday: null, list: HOLIDAYS, month: null };
let apart = false;
export const setDaysApart = (on) => (apart = on);
let known = new Map();
let months = new Map();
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
