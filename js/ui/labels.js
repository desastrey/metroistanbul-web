import { formatClock } from '../sim/clock.js';
import { windowEnd } from '../sim/scheduler.js';
import { lang, t, weekdayShort } from './i18n.js';
export { textOn } from '../model/color.js';
const TRANSFER_LABELS = { METROBUS: 'Metrobüs' };
const LINE_LABELS = { MARMARAY: 'Marmaray', M2S: 'M2', METROBUS: 'Metrobüs' };
export const lineLabel = (code) => LINE_LABELS[code] ?? code;
export function registerLineLabels(lines) {
for (const l of lines) if (l.label && l.label !== l.code) LINE_LABELS[l.code] = l.label;
}
export function uniqueByLabel(codes) {
const seen = new Set();
return codes.filter((c) => !seen.has(lineLabel(c)) && seen.add(lineLabel(c)));
}
export const transferLabel = (code) => TRANSFER_LABELS[code] ?? LINE_LABELS[code] ?? code;
const VEHICLE = { metro: 'train', marmaray: 'train', tram: 'tram', funicular: 'funicular', bus: 'bus', ferry: 'ferry', cablecar: 'cabin', vehicle: 'vehicle' };
const vehicleKey = (type) => VEHICLE[type] ?? 'train';
export const vehicleOf = (line) => line.vehicle ?? line.type;
export const vehicleName = (type) => t(vehicleKey(type));
const PLURAL = { bus: 'buses', ferry: 'ferries' };
export const vehiclesName = (type) => t(PLURAL[vehicleKey(type)] ?? `${vehicleKey(type)}s`);
export const depotName = (depot) => t(depot.tracks?.length ? '{name} depot' : '{name} garage', { name: depot.name });
export const WEEKEND = [5, 6];
export const WORKDAYS = [0, 1, 2, 3, 4];
export function closedWhen({ hours, days }) {
if (!days) return hours ? t('{from}–{to} every day', { from: hours[0], to: hours[1] }) : t('All day');
const on = String(days) === String(WEEKEND) ? t('Weekends') : String(days) === String(WORKDAYS) ? t('Weekdays') : days.map(weekdayShort).join(', ');
return hours ? `${on} ${hours.join('–')}` : t('{days}, all day', { days: on });
}
export function opensAt(window, now) {
const end = windowEnd(window, now);
return (end - now > 86400 ? `${weekdayShort(((Math.floor(end / 86400) % 7) + 7) % 7)} ` : '') + formatClock(end).slice(0, 5);
}
export function formatEta(seconds) {
if (seconds <= 0) return t('now');
if (seconds < 60) return t('{n} s', { n: Math.ceil(seconds) });
return t('{n} min', { n: Math.round(seconds / 60) });
}
export const formatCount = (n) => n.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
export const formatTL = (x) => `${x.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
const INCIDENT_KINDS = { vehicle: 'Vehicle failure', signal: 'Signalling fault', door: 'Door fault', medical: 'Passenger taken ill', slow: 'Trains running late' };
export const incidentLabel = (kind) => t(INCIDENT_KINDS[kind] ?? INCIDENT_KINDS.vehicle);
export const incidentPlace = (inc) => (inc.next ? `${inc.at.name} – ${inc.next.name}` : t('at {station}', { station: inc.at.name }));
