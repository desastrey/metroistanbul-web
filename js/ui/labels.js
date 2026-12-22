// Display names shared by the UI.

import { lang, t } from './i18n.js';

const TRANSFER_LABELS = { METROBUS: 'Metrobüs' };
// Line codes shown differently from their id (M2S is the M2 Seyrantepe shuttle).
const LINE_LABELS = { MARMARAY: 'Marmaray', M2S: 'M2', METROBUS: 'Metrobüs' };

export const lineLabel = (code) => LINE_LABELS[code] ?? code;
// Lines from lines.json with their own `label` (what-if branches) register it here.
export function registerLineLabels(lines) {
  for (const l of lines) if (l.label && l.label !== l.code) LINE_LABELS[l.code] = l.label;
}

// Line codes with one entry per visible label (M2 and M2S both show as one "M2").
export function uniqueByLabel(codes) {
  const seen = new Set();
  return codes.filter((c) => !seen.has(lineLabel(c)) && seen.add(lineLabel(c)));
}
export const transferLabel = (code) => TRANSFER_LABELS[code] ?? LINE_LABELS[code] ?? code;

// What one vehicle of a line type is called in the UI.
const VEHICLE = { metro: 'train', marmaray: 'train', tram: 'tram', funicular: 'funicular', bus: 'bus', ferry: 'ferry', cablecar: 'cabin', vehicle: 'vehicle' };
const vehicleKey = (type) => VEHICLE[type] ?? 'train';
// A line's type, or what runs it for now (T3 while its track is renewed: data/closures.js).
export const vehicleOf = (line) => line.vehicle ?? line.type;
export const vehicleName = (type) => t(vehicleKey(type));
const PLURAL = { bus: 'buses', ferry: 'ferries' };
export const vehiclesName = (type) => t(PLURAL[vehicleKey(type)] ?? `${vehicleKey(type)}s`);

// A depot (data/depots.json): "Seyrantepe depot"; the Metrobüs's have no tracks: "Edirnekapı garage".
export const depotName = (depot) => t(depot.tracks?.length ? '{name} depot' : '{name} garage', { name: depot.name });

// "now", "45 s", "3 min"
export function formatEta(seconds) {
  if (seconds <= 0) return t('now');
  if (seconds < 60) return t('{n} s', { n: Math.ceil(seconds) });
  return t('{n} min', { n: Math.round(seconds / 60) });
}

export const formatCount = (n) => n.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
// Turkish lira: "46,20 TL" (Turkish), "46.20 TL" (English).
export const formatTL = (x) => `${x.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;

// Readable text colour on a coloured badge: dark on light colours (M9 yellow,
// Metrobüs), white on dark ones. Uses WCAG relative luminance.
export function textOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#fff';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contrast with white vs with near-black (#1d1d1b, L≈0.012); pick the higher.
  return (1.05 / (L + 0.05) >= (L + 0.05) / 0.062) ? '#fff' : '#1d1d1b';
}

// Breakdowns (sim/incidents.js): what happened, and where the vehicle stopped.
const INCIDENT_KINDS = { vehicle: 'Vehicle failure', signal: 'Signalling fault', door: 'Door fault', medical: 'Passenger taken ill', slow: 'Trains running late' };
export const incidentLabel = (kind) => t(INCIDENT_KINDS[kind] ?? INCIDENT_KINDS.vehicle);
// "Şişli – Gayrettepe" (between two stations) or "at Şişli".
export const incidentPlace = (inc) => (inc.next ? `${inc.at.name} – ${inc.next.name}` : t('at {station}', { station: inc.at.name }));
