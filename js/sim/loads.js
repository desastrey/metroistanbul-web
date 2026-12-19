// A line's load profile: how many passengers are on board between each pair of
// neighbouring stations, in each direction.
//
// Whenever a vehicle leaves a station, passengers.js records how many people it carries to
// the next station and how many it has room for. Both go into 5-minute slots over the last
// 24 simulated hours: a ring, so just after midnight the evening before is still there.
// sum() adds slots up over a stretch of time, for passengers per hour in the last hour or in
// a given hour, or the total over the day so far.
//
// Counting starts a quarter of an hour after the passenger model starts over (page load, a
// jump in time): it starts with empty vehicles and stations, and they need that long to fill up.
// The model warms up for half an hour before the time it starts at, so a quarter of an hour is
// already counted when the page shows.

export const SLOT = 300; // seconds
const SLOTS = 288; // 24 hours
const SETTLE = 15 * 60;

const ringOf = (s) => ((s % SLOTS) + SLOTS) % SLOTS;

export function createLoadRecorder(network) {
  // code -> { segs, width, index, vol, cap }: per slot, `width` numbers (segment × 2 + direction).
  // Segment j runs from station j to j + 1 of the line (a loop's last one back to station 0);
  // direction 0 runs down the line's station list, 1 back up it.
  const byLine = new Map();
  for (const line of network.lines) {
    const n = line.stationIds.length;
    const segs = line.loop ? n : n - 1;
    if (segs < 1) continue;
    byLine.set(line.code, { segs, width: segs * 2, index: new Map(line.stationIds.map((id, i) => [id, i])), vol: null, cap: null });
  }
  const stamp = new Float64Array(SLOTS).fill(NaN); // absolute slot number each ring slot holds
  let started = null; // time of the first departure after starting over
  let since = Infinity; // counted from this time on

  // Segments of the line that a service runs from stop i to i + 1: [first, how many] (first -1:
  // not on the line; several where it passes a station without stopping).
  const segsOf = new Map();
  function segOf(svc, i) {
    let segs = segsOf.get(svc);
    if (!segs) {
      const { index } = byLine.get(svc.line.code) ?? {};
      const stops = svc.profile.stops;
      segs = Array.from({ length: Math.max(0, stops.length - 1) }, () => [-1, 0]);
      if (index) {
        for (let k = 0; k < segs.length; k++) {
          const a = index.get(stops[k].station.id);
          const b = index.get(stops[k + 1].station.id);
          if (a === undefined || b === undefined) continue;
          segs[k] = [svc.line.loop ? a : Math.min(a, b), 1 + (stops[k].via?.length ?? 0)];
        }
      }
      segsOf.set(svc, segs);
    }
    return segs[i] ?? [-1, 0];
  }

  // The ring slot for absolute slot s, emptied first if it still holds an older one.
  function slot(s) {
    const r = ringOf(s);
    if (stamp[r] !== s) {
      for (const l of byLine.values()) {
        if (!l.vol) continue;
        l.vol.fill(0, r * l.width, (r + 1) * l.width);
        l.cap.fill(0, r * l.width, (r + 1) * l.width);
      }
      stamp[r] = s;
    }
    return r;
  }

  return {
    // A vehicle of service svc leaves its stop i at `time` with `load` on board and room for `capacity`.
    record(svc, i, load, capacity, time) {
      if (started === null) {
        started = time;
        since = time + SETTLE;
      }
      if (time < since) return;
      const l = byLine.get(svc.line.code);
      const [seg, count] = l ? segOf(svc, i) : [-1, 0];
      if (seg < 0) return;
      if (!l.vol) {
        l.vol = new Float32Array(SLOTS * l.width);
        l.cap = new Float32Array(SLOTS * l.width);
      }
      const base = slot(Math.floor(time / SLOT)) * l.width + (svc.dir === 1 ? 1 : 0);
      for (let n = 0; n < count; n++) {
        const k = base + ((seg + n) % l.segs) * 2;
        l.vol[k] += load;
        l.cap[k] += capacity;
      }
    },

    // Totals for the line over [a, b), as far as counted by time `now`:
    // { segs, vol, cap, seconds }. vol and cap are indexed segment × 2 + direction (simulated
    // passengers on board / room offered, summed over the vehicles that ran there); seconds is
    // how much of [a, b) was counted. a and b should fall on slot boundaries (SLOT).
    sum(code, a, b, now) {
      const l = byLine.get(code);
      if (!l) return null;
      const vol = new Float64Array(l.width);
      const cap = new Float64Array(l.width);
      const from = Math.max(a, since);
      const to = Math.min(b, now);
      const seconds = Math.max(0, to - from);
      if (seconds > 0 && l.vol) {
        for (let s = Math.floor(from / SLOT); s * SLOT < to; s++) {
          const r = ringOf(s);
          if (stamp[r] !== s) continue;
          const base = r * l.width;
          for (let k = 0; k < l.width; k++) {
            vol[k] += l.vol[base + k];
            cap[k] += l.cap[base + k];
          }
        }
      }
      return { segs: l.segs, vol, cap, seconds };
    },

    // When counting began (Infinity before it has).
    since: () => since,

    reset() {
      for (const l of byLine.values()) {
        l.vol?.fill(0);
        l.cap?.fill(0);
      }
      stamp.fill(NaN);
      started = null;
      since = Infinity;
    },
  };
}
