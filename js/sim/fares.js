// Fares: what a journey costs on a full-fare (tam) or a student (öğrenci) İstanbulkart.
//
// The rules are İBB's "Elektronik Bilet Ücret Tarifesi" (Assembly decision 263 of 12.02.2026,
// valid from 16.02.2026: tuhim.ibb.gov.tr/media/27427/İstanbulkart.pdf). The amounts are those
// of the tariff from 20 July 2026 (decision 813 of 17.07.2026) as published on
// metrodurak.com/istanbul-toplu-tasima-ucretleri (October 2026; not an official page): each is
// February's × 1.1, rounded to the kuruş.
//   - a boarding costs `full`; boardings within `window` of the first one are transfers and
//     cost `transfers[0]`, `transfers[1]`, … (five at most; after that, or once the window
//     is over, a boarding is full fare again and starts a new window);
//   - every line gives a transfer (the boarding after it is one), but the Metrobüs, the
//     Marmaray, M11 (TCDD's Gayrettepe – İstanbul Havalimanı – Halkalı) and the airport buses
//     take none ("aktarma almaz/verir"): they cost the same wherever they come, start a window
//     when they come first and don't use up a transfer. So a journey and the same one the other
//     way round can cost differently: M1B then the Marmaray pays M1B's full fare, the Marmaray
//     then M1B a transfer;
//   - the Metrobüs, the Marmaray and M11 cost by the stops ridden (`metrobus`, `marmaray`, `m11`
//     bands). The gate takes the highest band, and the refund reader (iade cihazı) on the way out
//     gives back the rest: within 240 min on the Marmaray (not when leaving where one came in),
//     within 120 min on the Metrobüs, where it gives nothing between 01:00 and 06:00
//     (`metrobusNight`). The fares here are what is left after it;
//   - the airport buses cost a fixed amount whatever the card (`AIRPORT_BUSES`: sections 11 and
//     13: H-… and E-10 two full fares, E-3 three, SG-1 and SG-2 the coach fares);
//   - T6 Sirkeci – Kazlıçeşme is TCDD's, with a flat fare and transfer fares of its own (`own`:
//     section 10A; its July amounts aren't on the page above, so these are February's × 1.1 too).
// Metro, tram, funicular, cable car, Şehir Hatları ferry and İETT bus boardings all count as
// one flat boarding. Walking between stations is free, and the planner's bicycle legs are
// left out (a bike is one's own or paid to its company), as is the car of a park and ride journey. Changing between M1A and M1B, or
// onto the Seyrantepe shuttle, needs no new validation. Not modelled: the double fares of
// rail, bus and ferry runs between 00:30 and 05:30, the islands ferries' and the private
// operators' own fares, the other discounted cards (teachers and over 60s, students over 30).
// The student card has its own amounts for each of these (same page).
//
// A new line can be free for its first days (lines.json `freeUntil`, its last free day: M12 to
// 1 January 2027). How its gates count then isn't published. Here they are as if they weren't there:
// a free boarding is no transfer and starts no window, so a journey can come out dearer here than
// at the gates. On a public holiday announced as free (data/holidays.js `free: true`) every boarding
// but the airport buses' is, with an İstanbulkart in one's name.

import { holidayOn } from '../data/holidays.js';

export const FARES = {
  full: 46.2,
  transfers: [34.4, 26.42, 17.18, 17.18, 17.18],
  window: 2 * 3600,
  // [up to this many stops, fare, the monthly pass's boardings it takes]
  metrobus: [[1, 33.08, 1], [2, 39.57, 1], [3, 46.2, 1], [9, 52.81, 2], [15, 58.0, 2], [21, 60.69, 2], [27, 62.67, 2], [33, 64.03, 2], [43, 68.59, 2]],
  metrobusNight: [1 * 3600, 6 * 3600], // no refund: the highest band whatever the distance
  // [up to this many stations, fare, the monthly pass's boardings it takes]
  marmaray: [[7, 37.4, 1], [14, 47.74, 2], [21, 55.11, 2], [28, 63.56, 3], [35, 74.24, 3], [43, 82.17, 4]],
  m11: [[3, 37.4, 1], [6, 42.34, 2], [8, 47.89, 2], [10, 53.74, 2], [12, 59.9, 3], [14, 66.39, 3], [16, 73.19, 3]],
  // Lines with fares of their own: line code -> { full, transfers }
  own: { T6: { full: 37.4, transfers: [26.58, 20.17, 12.75, 12.75, 12.75] } },
};
// Airport buses: one fixed fare (TL) on any card, and the monthly pass's boardings it takes
// (null: the pass isn't valid on it).
export const AIRPORT_BUSES = {
  'H-1': { fare: 92.4, limits: 2 },
  'H-2': { fare: 92.4, limits: 2 },
  'H-3': { fare: 92.4, limits: 2 },
  'H-6': { fare: 92.4, limits: 2 },
  'H-8': { fare: 92.4, limits: 2 },
  'E-10': { fare: 92.4, limits: 2 },
  'E-3': { fare: 138.6, limits: 3 },
  'SG-1': { fare: 300.3, limits: null },
  'SG-2': { fare: 485.1, limits: null },
};
export const STUDENT_FARES = {
  ...FARES,
  full: 22.55,
  transfers: [11.21, 10.62, 9.26, 9.26, 9.26],
  metrobus: [[1, 14.58, 1], [2, 15.87, 1], [3, 18.48, 1], [9, 21.09, 2], [15, 22.55, 2], [21, 22.55, 2], [27, 22.55, 2], [33, 22.55, 2], [43, 22.55, 2]],
  marmaray: [[7, 18.13, 1], [14, 22.32, 2], [21, 26.58, 2], [28, 30.23, 3], [35, 35.53, 3], [43, 37.13, 4]],
  m11: [[3, 18.13, 1], [6, 20.8, 2], [8, 23.39, 2], [10, 25.97, 2], [12, 28.55, 3], [14, 31.13, 3], [16, 33.72, 3]],
  own: { T6: { full: 18.13, transfers: [7.95, 7.47, 6.38, 6.38, 6.38] } },
};
// Monthly passes (aylık abonman, the Mavi Kart): the price and the boardings a month it gives,
// from the tariff of 20.07.2026 (3,628 TL and 180 for the full card, 653 TL and 200 for the
// student one). It is valid on every line but SG-1 and SG-2. A long Metrobüs, Marmaray or M11
// ride and an airport bus take more than one boarding (the bands' third number,
// `AIRPORT_BUSES`); the refund reader gives back the rest of the most one could ride, as it
// does with money.
// From 1 January 2027 the student one is 200 TL, a boarding a lira (the Assembly's December 2026
// session, unanimously: Milli Gazete 17.12.2026, Bianet 18.12.2026; nothing else in the tariff was
// said to change).
export const MONTHLY_PASS = { full: { price: 3628, limit: 180 }, student: { price: 653, limit: 200 } };
export const NEW_PASS = { from: '2027-01-01', student: { price: 200, limit: 200 } };
// The pass of a card on a date ("YYYY-MM-DD").
export const passOn = (card, day = todayInIstanbul()) => (day >= NEW_PASS.from ? NEW_PASS[card] : null) ?? MONTHLY_PASS[card] ?? MONTHLY_PASS.full;

// A journey made on `days` days a month, there (fare: fareOf) and, given `back` (fareBack), back
// again: paying each time, against a monthly pass.
// -> { trips, payEach, pass, price, limit, used (the pass's boardings it takes a month), over
//    (those past its limit, paid as usual, at what its boardings cost on average), extra (what
//    the pass doesn't cover, paid on top), multi (some boarding takes more than one) }
// day: the date it is for (the pass's price then).
export function monthCost(fare, back, days, card = 'full', day = todayInIstanbul()) {
  const P = passOn(card, day);
  const ways = back ? [fare, back] : [fare];
  let limits = 0;
  let covered = 0;
  let extra = 0;
  let multi = false;
  for (const f of ways) {
    for (const x of f.legs) {
      if (x.limits == null) {
        extra += x.fare;
        continue;
      }
      limits += x.limits;
      covered += x.fare;
      if (x.limits > 1) multi = true;
    }
  }
  const used = limits * days;
  const over = Math.max(0, used - P.limit);
  const pass = P.price + extra * days + (limits ? (over * covered) / limits : 0);
  return { trips: days * ways.length, payEach: days * ways.reduce((sum, f) => sum + f.total, 0), pass, price: P.price, limit: P.limit, used, over, extra: extra * days, multi };
}

// The cards a fare can be worked out for: 'full' | 'student'.
export const FARE_CARDS = { full: FARES, student: STUDENT_FARES };

// Line codes one can change between without validating again.
const SAME_GATE = [['M1A', 'M1B'], ['M2', 'M2S']];
const sameGate = (a, b) => a === b || SAME_GATE.some(([x, y]) => (a === x && b === y) || (a === y && b === x));

const band = (bands, n) => bands.find(([upTo]) => n <= upTo) ?? bands.at(-1);
const timeOfDay = (t) => ((t % 86400) + 86400) % 86400;

// Distance-priced line? 'metrobus' | 'marmaray' | 'm11' | null
export function distanceFare(line) {
  return line.type === 'bus' ? 'metrobus' : line.type === 'marmaray' ? 'marmaray' : line.code === 'M11' ? 'm11' : null;
}

// Today in Istanbul, "YYYY-MM-DD".
// (Kept for a second: it is asked for several times a frame, and working it out is slow.)
let todaySecond = -1;
let todayText = '';
export function todayInIstanbul() {
  const second = Math.floor(Date.now() / 1000);
  if (second !== todaySecond) {
    todaySecond = second;
    todayText = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  return todayText;
}
export const isFree = (line, day = todayInIstanbul()) => Boolean(line?.freeUntil && day && day <= line.freeUntil);

// The fare of a plan (planner.js): { total, legs: [{ index, last, code, fare, kind, n, limits,
// … }] }:
//   index, last: the first and the last leg in plan.legs it pays for (the same ride, or rides
//   with no gate between them);
//   kind: 'full' | 'transfer' | 'distance' | 'airport' (a fixed fare) | 'free' (until); n: the transfer's number
//   (1 = the first) or the stops ridden for a distance fare;
//   limits: the monthly pass's boardings it takes (null: not valid on it);
//   noDiscount: a line that takes no transfer, boarded where another would have been one;
//   a distance fare also has charged (what the gate takes), refund (what the refund reader gives
//   back on the way out) and night (the Metrobüs between 01:00 and 06:00: no refund).
// card: 'full' or 'student' (FARE_CARDS). day: the date it is for (lines free for now, public
// holidays), or null for the usual fares. Without one it is for a day of an ordinary week, now: the
// lines free today, but no holiday, though today may be one.
export function fareOf(plan, card = 'full', day = undefined) {
  const F = FARE_CARDS[card] ?? FARES;
  const out = [];
  const freeDay = Boolean(day) && holidayOn(day)?.free === true;
  if (day === undefined) day = todayInIstanbul();
  let windowFrom = -Infinity;
  let used = 0; // discounted transfers in this window
  let lastCode = null;
  let lastTo = null;
  plan.legs.forEach((leg, index) => {
    if (leg.kind !== 'ride' && leg.kind !== 'bus') {
      lastCode = null;
      return;
    }
    const code = leg.kind === 'bus' ? `bus:${leg.code}` : leg.line.code;
    // Staying on board, or across a platform with no gate.
    if (lastCode && leg.from === lastTo && sameGate(lastCode, code)) {
      const prev = out.at(-1);
      if (prev) {
        prev.last = index;
        // A distance fare runs on: price the whole ride once.
        if (prev.kind === 'distance' && leg.kind === 'ride' && distanceFare(leg.line)) {
          prev.n += leg.stops.length - 1;
          Object.assign(prev, distancePrice(F, leg.line, prev.n, prev.board));
        }
      }
      lastTo = leg.to;
      return;
    }
    lastCode = code;
    lastTo = leg.to;
    const at = leg.board;
    const name = leg.kind === 'bus' ? leg.code : leg.line.code;
    if (freeDay ? !(leg.kind === 'bus' && AIRPORT_BUSES[leg.code]) : leg.kind === 'ride' && isFree(leg.line, day)) {
      out.push({ index, last: index, code: name, kind: 'free', n: 0, board: at, fare: 0, limits: 0, until: freeDay ? null : leg.line.freeUntil });
      return;
    }
    const fresh = at - windowFrom > F.window;
    // A line that takes no transfer: the same fare wherever it comes.
    const airport = leg.kind === 'bus' ? AIRPORT_BUSES[leg.code] : null;
    if (airport || (leg.kind === 'ride' && distanceFare(leg.line))) {
      const n = airport ? 0 : leg.stops.length - 1;
      const price = airport ? { fare: airport.fare, limits: airport.limits } : distancePrice(F, leg.line, n, at);
      out.push({ index, last: index, code: name, kind: airport ? 'airport' : 'distance', n, board: at, noDiscount: !fresh && used < F.transfers.length, ...price });
      if (fresh) {
        windowFrom = at;
        used = 0;
      }
      return;
    }
    const own = (leg.kind === 'ride' && F.own?.[leg.line.code]) || F;
    if (fresh || used >= F.transfers.length) {
      windowFrom = at;
      used = 0;
      out.push({ index, last: index, code: name, kind: 'full', n: 0, board: at, fare: own.full, limits: 1 });
      return;
    }
    out.push({ index, last: index, code: name, kind: 'transfer', n: used + 1, board: at, fare: own.transfers[used], limits: 1 });
    used++;
  });
  const total = Math.round(out.reduce((sum, x) => sum + x.fare, 0) * 100) / 100;
  return { total, legs: out };
}

// The same way back: its legs the other way round, each as long before the end as it was after
// the start (so the transfer window and the Metrobüs's night work out alike). It can cost
// something else: which line comes first decides which boarding is a transfer.
export function fareBack(plan, card = 'full', day = undefined) {
  const mirror = plan.depart + plan.arrive;
  const legs = plan.legs
    .slice()
    .reverse()
    .map((leg) => ({
      ...leg,
      from: leg.to,
      to: leg.from,
      ...(leg.board !== undefined && leg.arrive !== undefined ? { board: mirror - leg.arrive, arrive: mirror - leg.board } : {}),
      ...(leg.stops ? { stops: leg.stops.slice().reverse() } : {}),
    }));
  return fareOf({ ...plan, legs }, card, day);
}

// A distance-priced ride of n stops boarded at `at`: { fare (what it comes to, the refund
// taken), limits, charged (what the gate takes), refund, night }
function distancePrice(F, line, n, at) {
  const kind = distanceFare(line);
  const bands = F[kind];
  const top = bands.at(-1);
  if (kind === 'metrobus') {
    const s = timeOfDay(at);
    const [a, b] = F.metrobusNight;
    if (s >= a && s < b) return { fare: top[1], limits: top[2], charged: top[1], refund: 0, night: true };
  }
  const [, fare, limits] = band(bands, n);
  return { fare, limits, charged: top[1], refund: Math.round((top[1] - fare) * 100) / 100, night: false };
}
