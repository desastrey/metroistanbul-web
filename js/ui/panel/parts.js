// Small helpers every view of the side panel uses: elements, rows, bars, amounts, service hours.

import { DAY, hasNightService, serviceHoursOn, usualGap } from '../../sim/scheduler.js';
import { HEADWAY_BANDS, NIGHT_SERVICE } from '../../sim/config.js';
import { lang, t, tn, weekdayShort } from '../i18n.js';
import { dayTypeOf } from '../../sim/ridership.js';
import { formatCount } from '../labels.js';
import { formatClock } from '../../sim/clock.js';
import { ICONS } from '../icons.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const hhmm = (t) => formatClock(t).slice(0, 5);

// "Runs 06:00 – 00:00 (Fri and Sat nights all night, every 20 min); less often outside the
// weekday 07–10 and 16–20 peaks and at weekends." / "Runs day and night; …".
export function serviceHoursText(svc) {
  if (svc.timetabled && svc.line.timetableFrom) return officialHoursText(svc);
  if (svc.timetabled) {
    // Şehir Hatları's departures: first and last boat each kind of day, and how many.
    const names = { weekday: 'weekdays', saturday: 'Saturdays', sunday: 'Sundays' };
    const parts = Object.entries(names).map(([kind, name]) => {
      const hm = serviceHoursOn(svc.line, kind);
      if (!hm) return t(`not on ${name}`);
      const n = ['0', '1'].reduce((a, d) => a + (svc.line.timetable[d]?.[kind]?.length ?? 0), 0);
      return `${t(`${name} {from} – {to}`, { from: hhmm(hm[0]), to: hhmm(hm[1]) })} (${tn(n, '{n} boat', '{n} boats')})`;
    });
    return t('By the Şehir Hatları schedule: {days}.', { days: parts.join(', ') });
  }
  const [open, close] = svc.hours;
  let hours = close - open >= DAY ? t('Runs day and night') : t('Runs {from} – {to}', { from: hhmm(open), to: hhmm(close) });
  // Days with hours of their own (lines.json "days"): "not on Sundays", "Saturdays 17:55 – 18:10".
  const days = { weekday: 'weekdays', friday: 'Fridays', saturday: 'Saturdays', sunday: 'Sundays' };
  const clock = (hm) => hm.replace(/^(\d+)/, (h) => String(Number(h) % 24).padStart(2, '0')); // 25:20 -> 01:20
  const own = Object.entries(svc.line.days ?? {}).map(([day, hm]) =>
    hm === false ? t(`not on ${days[day]}`) : t(`${days[day]} {from} – {to}`, { from: clock(hm[0]), to: clock(hm[1]) }),
  );
  if (own.length) hours += ` (${own.join(', ')})`;
  if (close - open < DAY && hasNightService(svc.line)) {
    const nights = NIGHT_SERVICE.weekdays.map((w) => weekdayShort(w)).join(t(' and '));
    hours += t(' ({nights} nights all night, every {n} min)', { nights, n: Math.round(Math.max(svc.headway, NIGHT_SERVICE.headway) / 60) });
  }
  const pad = (n) => String(n).padStart(2, '0');
  const peaks = HEADWAY_BANDS.weekday.filter((b) => b.factor === 1).map((b) => `${pad(b.from)}–${pad(b.to)}`);
  return t('{hours}; less often outside the weekday {peaks} peaks, and at weekends.', { hours, peaks: peaks.join(t(' and ')) });
}

// "By Metro İstanbul's timetable (18 December 2026), both ways together: weekdays 05:57 – 00:00,
// 405 trips; Saturdays …; Sundays …. All night after Friday and Saturday, every 30 min."
export function officialHoursText(svc) {
  const { line } = svc;
  // (All the patterns of a line with several.)
  const timetables = [line.timetable, ...(line.services ?? []).map((p) => p.timetable)].filter(Boolean);
  const ways = timetables.flatMap((tt) => Object.values(tt));
  const night = hasNightService(line) ? usualGap(svc, 'friday', 25, 29) : null;
  const names = { weekday: 'weekdays', saturday: 'Saturdays', sunday: 'Sundays' };
  const days = Object.entries(names).map(([kind, name]) => {
    // (The night metro's trains, after midnight, are told apart at the end.)
    const times = ways.flatMap((way) => way[kind] ?? []).filter((m) => !night || m * 60 <= DAY);
    if (!times.length) return t(`not on ${name}`);
    const span = t(`${name} {from} – {to}`, { from: hhmm(Math.min(...times) * 60), to: hhmm(Math.max(...times) * 60) });
    return `${span}, ${t('{n} trips', { n: formatCount(times.length) })}`;
  });
  const date = new Date(`${line.timetableFrom}T12:00:00`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'long', year: 'numeric' });
  const said = t(ways.length > 1 ? 'By Metro İstanbul’s schedule ({date}), both ways together: {days}.' : 'By Metro İstanbul’s schedule ({date}): {days}.', { date, days: days.join('; ') });
  return said + (night ? t(' All night after Friday and Saturday, every {n} min.', { n: Math.round(night / 60) }) : '');
}

// How often a service runs and how long its trip takes: by a timetable, in the peaks and in the
// middle of the day.
export function howOften(svc) {
  const m = Math.round(svc.profile.duration / 60);
  const min = (gap) => (gap === null ? null : Math.round(gap / 60));
  if (!svc.timetabled) return t('every {n} min at peak · {m} min trip', { n: min(svc.headway), m });
  if (!svc.line.timetableFrom) return t('usually every {n} min · {m} min trip', { n: min(svc.headway), m });
  const n = min(svc.headway);
  const k = min(usualGap(svc, 'weekday', 11, 15));
  return k === null || k === n ? t('every {n} min · {m} min trip', { n, m }) : t('every {n} min at peak, {k} at midday · {m} min trip', { n, k, m });
}

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') for (const [name, value] of Object.entries(v)) name.startsWith('--') ? node.style.setProperty(name, value) : (node.style[name] = value);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) node[k] = v;
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// An icon (icons.js) in a span, for a button or a row.
export const ico = (name, className = 'ico') => h('span', { className, innerHTML: ICONS[name] });

// The heading of one of the overview's parts that open: an icon in its colour, the name, and
// anything else (a figure) on the right; css draws the chevron.
export const rowSummary = (icon, label, ...extra) =>
  h('summary', {}, ico(icon, `sum-icon sum-${icon}`), h('span', { className: 'sum-text' }, h('span', {}, label), ...extra));

// A station's name where there is little room for it: "Sabiha Gökçen Hvl." (in full in the title).
export const shortName = (name) => (name.length > 20 ? name.replace('Havalimanı', 'Hvl.') : name);

// The kind of day whose passengers a time has (ridership.js).
export const dayWords = (x) => [t('on a weekday'), t('on a Saturday'), t('on a Sunday'), t('on a religious holiday'), t('on a national holiday'), t('on the eve of a religious holiday')][dayTypeOf(x)];

// Replace el's children only if the rendered HTML differs.
export function patch(el, nodes) {
  const tmp = document.createElement('div');
  tmp.append(...nodes.flat().filter(Boolean));
  if (tmp.innerHTML !== el.innerHTML) el.replaceChildren(...tmp.childNodes);
}

// "36%" (English) / "%36" (Turkish).
export const pct = (v) => t('{p}%', { p: Math.round(v) });
// Million US dollars, rounded: "~$850 million", "~$1.4 billion".
export const money = (m) =>
  m >= 1000
    ? t('~${n} billion', { n: (m / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) })
    : t('~${n} million', { n: Math.round(m >= 100 ? m / 10 : m) * (m >= 100 ? 10 : 1) });

// A ranked list's row (.rank li): its value against the largest, as the bar under it (css),
// in a colour of its own if given.
export const rankBar = (value, max, color) => ({ '--share': Math.max(0, Math.min(1, max > 0 ? value / max : 0)).toFixed(3), ...(color ? { '--rank-bar': color } : {}) });

// Green → yellow → red for 0 → 1.
export const loadColor = (ratio) => `hsl(${Math.round(120 * (1 - Math.min(1, ratio)))} 75% 45%)`;
