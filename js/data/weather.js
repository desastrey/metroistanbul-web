// The weather forecast for Istanbul, today and the next two days: where it may keep the ferries at the
// pier, and when it rains. Real, unlike the season's chances (sim/seaWeather.js SEA_CLIMATE).
//
// From Open-Meteo (open-meteo.com: free, no key, any page may ask; CC BY 4.0, credited where it is
// shown), for two places that are always the same, so the question says nothing about the visitor: the
// Sea of Marmara off Kadıköy (lodos) and the mouth of the Bosphorus (poyraz). Asked when the
// page opens and every REFRESH while it is in view, kept for the browser session. Without an answer
// the app goes on without it, and one older than KEEP isn't used.
//
// createForecast(onChange) -> {
//   state(): 'asking' | 'ok' | 'none' (couldn't be reached)
//   at(): when it was asked (ms), or null
//   covers(date): is it one of the days asked for ('YYYY-MM-DD', from today in Istanbul)
//   risks(date): riskRuns (below) of that day, or null without an answer for it
//   rain(date, hour): mm in that hour, or null
// }
// readForecast(answer) -> { 'YYYY-MM-DD': { south, north: { gust, dir, sight: [24] }, rain: [24] } }
// riskRuns(day) -> [{ id: 'fog' | 'lodos' | 'poyraz', from, to (s from midnight), stop: [from, to] | null,
//   peak }]: hours in which boats may be cancelled, and those in which they are likely to be (stop);
//   peak: the strongest gust (km/h), or in fog how far one sees (m).

import { todayInIstanbul } from '../sim/fares.js';
import { addDays } from './holidays.js';

const DAYS = 3;
const PLACES = [[40.98, 29.0], [41.15, 29.06]]; // south, north
const ASK = `https://api.open-meteo.com/v1/forecast?latitude=${PLACES.map((p) => p[0]).join(',')}&longitude=${PLACES.map((p) => p[1]).join(',')}`
  + `&hourly=wind_gusts_10m,wind_direction_10m,visibility,precipitation&wind_speed_unit=kmh&timezone=Europe%2FIstanbul&forecast_days=${DAYS}`;
const REFRESH = 60 * 60 * 1000;
const RETRY = 5 * 60 * 1000;
const KEEP = 6 * 60 * 60 * 1000;
const TIMEOUT = 15 * 1000;
const STORE = 'metroistanbul.forecast';

// From when on boats may be cancelled, and are likely to be. Estimates: the operators publish no
// limits. Gusts of 50 km/h are a strong wind on the Beaufort scale (7), of 65 a gale (8).
const GUST = { maybe: 50, stop: 65 };
const SIGHT = { maybe: 1000, stop: 400 }; // m: fog is under a kilometre
const within = (dir, from, to) => (from <= to ? dir >= from && dir <= to : dir >= from || dir <= to);
const blowing = (place, from, to) => (day, h) => (within(day[place].dir[h], from, to) ? day[place].gust[h] : 0);
const KINDS = [
  { id: 'fog', value: (day, h) => Math.min(day.south.sight[h] ?? Infinity, day.north.sight[h] ?? Infinity), reaches: (v, level) => v <= SIGHT[level], worse: Math.min },
  { id: 'lodos', value: blowing('south', 160, 280), reaches: (v, level) => v >= GUST[level], worse: Math.max },
  { id: 'poyraz', value: blowing('north', 340, 100), reaches: (v, level) => v >= GUST[level], worse: Math.max },
];

export function riskRuns(day) {
  const runs = [];
  for (const { id, value, reaches, worse } of KINDS) {
    let run = null;
    for (let h = 0; h < 24; h++) {
      const v = value(day, h);
      if (!reaches(v, 'maybe')) continue;
      // (One quieter hour in between doesn't end it.)
      if (!run || h * 3600 - run.to > 3600) runs.push((run = { id, from: h * 3600, to: 0, stop: null, peak: v }));
      run.to = (h + 1) * 3600;
      run.peak = worse(run.peak, v);
      if (reaches(v, 'stop')) run.stop = [run.stop?.[0] ?? h * 3600, (h + 1) * 3600];
    }
  }
  return runs.sort((a, b) => a.from - b.from);
}

export function readForecast(answer) {
  const places = [answer].flat().map((x) => x?.hourly);
  if (places.length !== PLACES.length || places.some((x) => !Array.isArray(x?.time))) throw new Error('not the answer expected');
  const days = {};
  const [south, north] = places;
  south.time.forEach((time, i) => {
    const [date, clock] = String(time).split('T');
    const h = Number(clock?.slice(0, 2));
    if (!(h >= 0 && h < 24)) return;
    const day = (days[date] ??= { south: { gust: [], dir: [], sight: [] }, north: { gust: [], dir: [], sight: [] }, rain: [] });
    for (const [to, from] of [[day.south, south], [day.north, north]]) {
      to.gust[h] = from.wind_gusts_10m?.[i] ?? 0;
      to.dir[h] = from.wind_direction_10m?.[i] ?? 0;
      to.sight[h] = from.visibility?.[i] ?? null;
    }
    day.rain[h] = Math.max(south.precipitation?.[i] ?? 0, north.precipitation?.[i] ?? 0);
  });
  // (Whole days only.)
  for (const [date, day] of Object.entries(days)) if (day.rain.length !== 24 || day.rain.includes(undefined)) delete days[date];
  return days;
}

export function createForecast(onChange = () => {}) {
  let last = null; // { at, days }
  let asked = -Infinity; // when it may be asked again is counted from here (ms)
  let asking = false;
  try {
    last = JSON.parse(sessionStorage.getItem(STORE));
    if (last) asked = last.at;
  } catch {
    // No session storage: ask.
  }
  const now = () => (last && Date.now() - last.at < KEEP ? last : null);

  async function ask() {
    if (asking || document.hidden || Date.now() - asked < REFRESH) return;
    asking = true;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT);
    const was = JSON.stringify(now()?.days ?? null);
    try {
      const res = await fetch(ASK, { signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      last = { at: Date.now(), days: readForecast(await res.json()) };
      asked = last.at;
      try {
        sessionStorage.setItem(STORE, JSON.stringify(last));
      } catch {
        // Not kept: asked again the next time the page loads.
      }
    } catch (err) {
      console.info('The weather forecast is not available:', err.message);
      asked = Date.now() - REFRESH + RETRY;
    }
    clearTimeout(timer);
    asking = false;
    if (!last || JSON.stringify(now()?.days ?? null) !== was) onChange();
  }
  setInterval(ask, 60 * 1000);
  document.addEventListener('visibilitychange', ask);
  window.addEventListener('online', () => {
    if (!now()) asked = -Infinity;
    ask();
  });
  ask();

  return {
    state: () => (now() ? 'ok' : asking || asked === -Infinity ? 'asking' : 'none'),
    at: () => now()?.at ?? null,
    covers(date) {
      const today = todayInIstanbul();
      return date !== null && date >= today && date < addDays(today, DAYS);
    },
    risks: (date) => (now()?.days[date] ? riskRuns(now().days[date]) : null),
    rain: (date, hour) => now()?.days[date]?.rain[hour] ?? null,
  };
}
