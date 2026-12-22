// Every İETT bus line stop by stop: data/busnet.bin (tools/build_busnet.py, from İETT's GTFS
// timetable, its route shapes and İBB's hourly traffic), fetched once the map is up (main.js).
// The Metrobüs isn't in it: it is a line of the network. (The passengers of the simulation take
// the links between rail stations instead: buses.js.)
//
// A line runs several patterns: a variant of its way with its own stops and departures. One's
// times at its stops are İETT's from end to end, spread by the hops between them, and stretched
// by the traffic of the streets each goes along for the time it sets off (between two hours,
// between their traffic). So a bus never overtakes one of its own pattern that left before it.
//
// readBusNet(buffer) -> net | null (not such a file). Numbers and typed arrays:
//   lines: [{ code, name, first, end }]: its patterns are first … end − 1, the busiest first each
//     way; names: [text]
//   stops: count; lat, lng, name (names), to (the way it looks, names; 0: none), code (İETT's
//     number on its sign)
//   patterns: count; pLine, pWay (0: G, 1: D, 2: neither), pHead (names), pSeconds (end to end at
//     a weekday noon), pStart: pattern p's stops are at pStart[p] … pStart[p + 1] − 1 of seqStop
//     (its stops) and seqHop (the hop on from each)
//   hops: count; hopFrom, hopTo, hopSeconds (at noon, against the others), their points at
//     ptStart[h] … of ptLng, ptLat (1e-5°)
//   depStart, deps: departures in minutes after midnight, of pattern p on a kind of day k (0
//     weekday, 1 Saturday, 2 Sunday) at depStart[p * 3 + k] …
//   atStart, atPattern, atPos: which patterns call at a stop, and as which of their stops
// and
//   prepare(t): before asking for buses around t (the kinds of day around it)
//   offset(s, dep) -> seconds a bus setting off at dep takes to s (an index of seqStop)
//   nextAt(p, i, t, until) -> { time, dep, day, k } | null: its first bus at its stop i at or
//     after t (the same object every time); laterAt(p, i, t, n) -> [{ … }], the next n
//   eachOnWay(p, t, (dep, day, k) => …): its buses between their first stop and their last at t
//   tripTimes(p, dep) -> Float64Array: when it is at each of its stops
//   near(lat, lng, metres) -> [{ stop, metres }] nearest first, in a straight line;
//     eachNear(lat, lng, metres, (stop, metres) => …), in no order
//   lineOf(code) -> its number in lines, or undefined; stopOf(code) -> a stop by İETT's number;
//     title(n) -> names[n] in small letters
//   road(p, i, j) -> [[lng, lat]] its streets from its stop i to its stop j
// setBusNet(buffer) -> whether it could be read; busNet() -> net | null

import { dayNumber, trafficDay } from './calendar.js';

const DAY = 86400;
const BASE = 50; // (a byte of the cells' times: 1/BASE)
const BUCKET = 0.005; // ° of the grid that finds the stops near a place
const SLOWEST = 5; // times a weekday noon's: no hour is slower (the traffic's MIN_RATIO)
const WINDOW = 9; // days whose kinds are kept (from two before the time asked about)

let current = null;
export const busNet = () => current;
export function setBusNet(buffer) {
  const net = buffer && readBusNet(buffer);
  if (net) current = net;
  return Boolean(net);
}

export function readBusNet(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'BN01') return null;
  const jsonLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + jsonLength)));
  let o = 8 + jsonLength;
  const uv = () => {
    let v = 0;
    let mul = 1;
    let b;
    do {
      b = bytes[o++];
      v += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return v;
  };
  const zv = () => {
    const v = uv();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };

  // The stops.
  const stops = uv();
  const lat = new Float64Array(stops);
  const lng = new Float64Array(stops);
  const name = new Uint16Array(stops);
  const to = new Uint16Array(stops);
  const code = new Uint32Array(stops);
  for (let i = 0, la = 0, lo = 0; i < stops; i++) {
    lat[i] = (la += zv()) / 1e5;
    lng[i] = (lo += zv()) / 1e5;
    name[i] = uv();
    to[i] = uv();
    code[i] = uv();
  }
  // The traffic cells: pace[cell * 72 + kind * 24 + hour].
  const cells = uv();
  const pace = new Uint8Array(cells * 72);
  for (let c = 0; c < cells; c++) {
    uv();
    uv();
    pace.set(bytes.subarray(o, o + 72), c * 72);
    o += 72;
  }
  // The hops, by the stop they leave.
  const hopStart = new Uint32Array(stops + 1);
  const hopFrom = [];
  const hopTo = [];
  const hopSeconds = [];
  const cellStart = [0];
  const hopCells = [];
  const ptStart = [0];
  const ptLng = [];
  const ptLat = [];
  for (let i = 0; i < stops; i++) {
    const n = uv();
    for (let k = 0; k < n; k++) {
      hopFrom.push(i);
      hopTo.push(i + zv());
      hopSeconds.push(uv());
      for (let c = uv(); c > 0; c--) hopCells.push(uv());
      cellStart.push(hopCells.length);
      let x = Math.round(lng[i] * 1e5);
      let y = Math.round(lat[i] * 1e5);
      for (let q = uv(); q > 0; q--) {
        ptLng.push((x += zv()));
        ptLat.push((y += zv()));
      }
      ptStart.push(ptLng.length);
    }
    hopStart[i + 1] = hopFrom.length;
  }
  // The patterns.
  const patterns = uv();
  const pLine = new Uint16Array(patterns);
  const pWay = new Uint8Array(patterns);
  const pHead = new Uint16Array(patterns);
  const pSeconds = new Uint32Array(patterns);
  const pStart = new Uint32Array(patterns + 1);
  const seqStop = [];
  const seqHop = [];
  const depStart = new Uint32Array(patterns * 3 + 1);
  const deps = [];
  for (let p = 0, line = 0; p < patterns; p++) {
    pLine[p] = line += uv();
    pWay[p] = uv();
    pHead[p] = uv();
    pSeconds[p] = uv();
    let s = uv();
    const n = uv();
    for (let k = 0; k < n; k++) {
      const h = hopStart[s] + bytes[o++];
      seqStop.push(s);
      seqHop.push(h);
      s = hopTo[h];
    }
    seqStop.push(s);
    seqHop.push(0xffff);
    pStart[p + 1] = seqStop.length;
    for (let k = 0; k < 3; k++) {
      let m = 0;
      for (let q = uv(); q > 0; q--) deps.push((m += uv()));
      depStart[p * 3 + k + 1] = deps.length;
    }
  }
  const lines = head.lines.map(([c, n]) => ({ code: c, name: n, first: patterns, end: 0 }));
  for (let p = 0; p < patterns; p++) {
    const l = lines[pLine[p]];
    l.first = Math.min(l.first, p);
    l.end = p + 1;
  }
  return withTimes({
    source: head.source, built: head.built, names: head.names, lines, stops, lat, lng, name, to, code, cells, pace,
    hops: hopFrom.length, hopStart, hopFrom: Uint16Array.from(hopFrom), hopTo: Uint16Array.from(hopTo), hopSeconds: Uint16Array.from(hopSeconds),
    cellStart: Uint32Array.from(cellStart), hopCells: Uint16Array.from(hopCells),
    ptStart: Uint32Array.from(ptStart), ptLng: Int32Array.from(ptLng), ptLat: Int32Array.from(ptLat),
    patterns, pLine, pWay, pHead, pSeconds, pStart, seqStop: Uint16Array.from(seqStop), seqHop: Uint16Array.from(seqHop),
    depStart, deps: Uint16Array.from(deps),
  });
}

// "KADIKÖY - KİRAZLITEPE" -> "Kadıköy – Kirazlıtepe": İETT writes its names in capitals.
export const busTitle = (name) =>
  name &&
  name
    .toLocaleLowerCase('tr')
    .replace(/(^|[\s/.(-])(\p{L})/gu, (_, a, c) => a + c.toLocaleUpperCase('tr'))
    .replace(/ - /g, ' – ');

function withTimes(net) {
  const { stops, lat, lng, pace, hops, hopSeconds, cellStart, hopCells, patterns, pSeconds, pStart, seqStop, seqHop, depStart, deps } = net;
  const total = seqStop.length;

  // ---- Which patterns call at a stop (not where they end: nobody gets on there) ----
  const atStart = new Uint32Array(stops + 1);
  for (let p = 0; p < patterns; p++) for (let s = pStart[p]; s < pStart[p + 1]; s++) atStart[seqStop[s] + 1]++;
  for (let i = 0; i < stops; i++) atStart[i + 1] += atStart[i];
  const atPattern = new Uint16Array(total);
  const atPos = new Uint16Array(total);
  const fill = atStart.slice(0, stops);
  for (let p = 0; p < patterns; p++) {
    for (let s = pStart[p]; s < pStart[p + 1]; s++) {
      const k = fill[seqStop[s]]++;
      atPattern[k] = p;
      atPos[k] = s - pStart[p];
    }
  }

  // ---- Times ----
  // Seconds to each stop at a weekday noon, and setting off at the middle of an hour of a kind of
  // day (tables, made when first asked for: 1 ms).
  const scale = new Float64Array(patterns);
  const noon = new Float32Array(total);
  for (let p = 0; p < patterns; p++) {
    let sum = 0;
    for (let s = pStart[p]; s < pStart[p + 1] - 1; s++) sum += hopSeconds[seqHop[s]];
    scale[p] = sum > 0 ? pSeconds[p] / sum : 0;
    let at = 0;
    for (let s = pStart[p]; s < pStart[p + 1]; s++) {
      noon[s] = at;
      if (s < pStart[p + 1] - 1) at += hopSeconds[seqHop[s]] * scale[p];
    }
  }
  const tables = new Array(72).fill(null);
  function table(kind, hour) {
    const q = kind * 24 + hour;
    if (tables[q]) return tables[q];
    const time = new Float32Array(hops);
    for (let h = 0; h < hops; h++) {
      let sum = 0;
      for (let c = cellStart[h]; c < cellStart[h + 1]; c++) sum += pace[hopCells[c] * 72 + q];
      time[h] = (hopSeconds[h] * sum) / (cellStart[h + 1] - cellStart[h]) / BASE;
    }
    const out = new Float32Array(total);
    for (let p = 0; p < patterns; p++) {
      let at = 0;
      const end = pStart[p + 1] - 1;
      for (let s = pStart[p]; s <= end; s++) {
        out[s] = at;
        if (s < end) at += time[seqHop[s]] * scale[p];
      }
    }
    return (tables[q] = out);
  }
  // Around the time asked about: the days' timetables, and each hour's table.
  let day0 = NaN;
  let hour0 = 0;
  const kinds = new Uint8Array(WINDOW);
  const roads = new Uint8Array(WINDOW);
  const hourTables = new Array(WINDOW * 24);
  function prepare(t) {
    const d = Math.floor(t / DAY) - 2;
    let same = d === day0;
    day0 = d;
    hour0 = d * 24;
    for (let i = 0; i < WINDOW; i++) {
      const k = dayNumber(d + i);
      const r = trafficDay(d + i);
      if (kinds[i] !== k || roads[i] !== r) same = false; // (other dates)
      kinds[i] = k;
      roads[i] = r;
    }
    if (!same) hourTables.fill(null);
  }
  const tableOf = (h) => (hourTables[h] ??= table(roads[Math.floor(h / 24)], h % 24));
  function offset(s, dep) {
    const x = dep / 3600 - 0.5 - hour0;
    const h = Math.min(hourTables.length - 2, Math.max(0, Math.floor(x)));
    const a = tableOf(h)[s];
    return a + (tableOf(h + 1)[s] - a) * (x - h);
  }

  const got = { time: 0, dep: 0, day: 0, k: 0 };
  function nextAt(p, i, t, until = Infinity) {
    const s = pStart[p] + i;
    const today = Math.floor(t / DAY);
    let time = Infinity;
    // From the day of the first that could still be on its way (one of the day before can leave
    // after midnight: minutes past 1440).
    for (let d = Math.max(day0, Math.floor((t - noon[s] * SLOWEST) / DAY) - 1); d - day0 < WINDOW - 1; d++) {
      const q = p * 3 + kinds[d - day0];
      const end = depStart[q + 1];
      let lo = depStart[q];
      if (lo === end) continue;
      const base = d * DAY;
      const first = base + deps[lo] * 60;
      if (first > until || first >= time) break;
      let hi = end;
      if (d < today && base + deps[end - 1] * 60 + offset(s, base + deps[end - 1] * 60) < t) continue; // (all gone by)
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const dep = base + deps[mid] * 60;
        if (dep + offset(s, dep) < t) lo = mid + 1;
        else hi = mid;
      }
      if (lo === end) continue;
      const dep = base + deps[lo] * 60;
      const at = dep + offset(s, dep);
      if (at < time) {
        time = at;
        got.time = at;
        got.dep = dep;
        got.day = d;
        got.k = lo - depStart[q];
      }
      if (d >= today) break;
    }
    return time <= until && time < Infinity ? got : null;
  }
  function laterAt(p, i, t, n, until = Infinity) {
    const out = [];
    for (let x = nextAt(p, i, t, until); x && out.length < n; x = nextAt(p, i, x.time + 0.5, until)) out.push({ ...x });
    return out;
  }
  function eachOnWay(p, t, fn) {
    const end = pStart[p + 1] - 1;
    const today = Math.floor(t / DAY);
    for (let d = today - 1; d <= today; d++) {
      const q = p * 3 + kinds[d - day0];
      const first = depStart[q];
      const base = d * DAY;
      let lo = first;
      let hi = depStart[q + 1];
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (base + deps[mid] * 60 <= t) lo = mid + 1;
        else hi = mid;
      }
      // (From the last to set off back: once one is there, so are those before it.)
      for (let k = lo - 1; k >= first; k--) {
        const dep = base + deps[k] * 60;
        if (dep + offset(end, dep) <= t) break;
        fn(dep, d, k - first);
      }
    }
  }
  function tripTimes(p, dep) {
    prepare(dep);
    return Float64Array.from({ length: pStart[p + 1] - pStart[p] }, (_, i) => dep + offset(pStart[p] + i, dep));
  }

  // ---- Places ----
  const buckets = new Map();
  for (let i = 0; i < stops; i++) {
    const k = Math.floor(lng[i] / BUCKET) * 100000 + Math.floor(lat[i] / BUCKET);
    const b = buckets.get(k);
    if (b) b.push(i);
    else buckets.set(k, [i]);
  }
  function eachNear(la, ln, metres, fn) {
    const kx = Math.cos((la * Math.PI) / 180) * 111320;
    const bx = Math.floor(ln / BUCKET);
    const by = Math.floor(la / BUCKET);
    const rx = Math.ceil(metres / kx / BUCKET);
    const ry = Math.ceil(metres / 110574 / BUCKET);
    for (let x = bx - rx; x <= bx + rx; x++) {
      for (let y = by - ry; y <= by + ry; y++) {
        const b = buckets.get(x * 100000 + y);
        if (!b) continue;
        for (const i of b) {
          const dx = (lng[i] - ln) * kx;
          const dy = (lat[i] - la) * 110574;
          const m2 = dx * dx + dy * dy;
          if (m2 <= metres * metres) fn(i, Math.sqrt(m2));
        }
      }
    }
  }
  function near(la, ln, metres) {
    const out = [];
    eachNear(la, ln, metres, (stop, m) => out.push({ stop, metres: m }));
    return out.sort((a, b) => a.metres - b.metres);
  }
  const byCode = new Map(net.lines.map((l, k) => [l.code, k]));
  const titles = [];
  const title = (n) => (titles[n] ??= busTitle(net.names[n]));
  function road(p, i = 0, j = pStart[p + 1] - pStart[p] - 1) {
    const out = [];
    const add = (x, y) => {
      const last = out.at(-1);
      if (!last || last[0] !== x || last[1] !== y) out.push([x, y]);
    };
    for (let s = pStart[p] + i; s < pStart[p] + j; s++) {
      const h = seqHop[s];
      if (net.ptStart[h] === net.ptStart[h + 1]) {
        // (its street isn't known: straight)
        add(lng[seqStop[s]], lat[seqStop[s]]);
        add(lng[seqStop[s + 1]], lat[seqStop[s + 1]]);
      } else for (let q = net.ptStart[h]; q < net.ptStart[h + 1]; q++) add(net.ptLng[q] / 1e5, net.ptLat[q] / 1e5);
    }
    return out;
  }

  let bySign = null; // İETT's number of a stop -> the stop
  const stopOf = (number) => (bySign ??= new Map(Array.from(net.code, (c, i) => [c, i]))).get(Number(number));
  return Object.assign(net, { atStart, atPattern, atPos, noon, prepare, offset, nextAt, laterAt, eachOnWay, tripTimes, eachNear, near, road, title, lineOf: (c) => byCode.get(c), stopOf });
}
