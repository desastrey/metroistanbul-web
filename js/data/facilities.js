// What Metro İstanbul's stations have (data/facilities.json, tools/build_facilities.py): lifts,
// escalators, toilets, a prayer room, a baby room; and which lifts and escalators are out of
// order right now (data/live.js equipment(), by the service's own number for a station).
//
// readFacilities(doc) -> {
//   of(stationId): [{ line, lifts, escalators, rooms: 'wmb' }] for each of its lines in the
//     service, or [] (a line of another operator, or a station with nothing filled in yet);
//   faults(equipment, stationId?): [{ id, line, kind, since, state }]: the equipment out of order
//     (all of it, or one station's) at the app's stations (id: the station's here);
// }
// The service names a lift out of order only by a code, so what is known is how many of a
// station's lifts stand still, not which.

// M1A and M1B share their stations (and lifts) from Yenikapı to Otogar; the service lists a
// shared one under either.
const SHARED = [['M1A', 'M1B']];
export const sameLifts = (a, b) => a === b || SHARED.some((s) => s.includes(a) && s.includes(b));

export async function loadFacilities(url = 'data/facilities.json') {
  try {
    const res = await fetch(url);
    return res.ok ? readFacilities(await res.json()) : null;
  } catch {
    return null;
  }
}

export function readFacilities(doc) {
  const byStation = new Map();
  const byNumber = new Map(); // the service's station number -> ours
  for (const [id, entries] of Object.entries(doc?.stations ?? {})) {
    for (const [number] of entries) byNumber.set(number, id);
    byStation.set(id, entries.map(([, line, lifts, escalators, rooms]) => ({ line, lifts, escalators, rooms })).filter((x) => x.lifts || x.escalators || x.rooms));
  }
  return {
    of: (id) => byStation.get(id) ?? [],
    faults(equipment, id = null) {
      const out = [];
      for (const x of equipment?.list ?? []) {
        const at = byNumber.get(x.station);
        if (at && (id === null || at === id)) out.push({ id: at, line: x.line, kind: x.kind, since: x.since, state: x.state });
      }
      return out;
    },
  };
}

// The stations of a step-free journey (planner.js plan) where a lift of a line it boards, leaves
// or changes between there is out of order: [{ id, lines: [codes], out, lifts (the number those
// lines have there, 0: not known), since (the latest) }], in the journey's order.
// label(code): the line's name in the service (ui/labels.js lineLabel).
export function liftsOnTheWay(plan, facilities, equipment, label = (code) => code) {
  if (!plan || !facilities || !equipment) return [];
  const used = new Map(); // station -> the lines boarded or left there
  const use = (id, code) => (used.get(id) ?? used.set(id, new Set()).get(id)).add(label(code));
  for (const leg of plan.legs) {
    if (leg.kind !== 'ride') continue;
    use(leg.from, leg.line.code);
    use(leg.to, leg.line.code);
  }
  const out = [];
  for (const [id, lines] of used) {
    const on = (code) => [...lines].some((l) => sameLifts(l, code));
    const broken = facilities.faults(equipment, id).filter((x) => x.kind === 'lift' && on(x.line));
    if (!broken.length) continue;
    const lifts = facilities.of(id).filter((x) => on(x.line)).reduce((n, x) => n + x.lifts, 0);
    out.push({ id, lines: [...new Set(broken.map((x) => x.line))], out: broken.length, lifts, since: Math.max(...broken.map((x) => x.since ?? 0)) || null });
  }
  return out;
}

// Where a step-free journey shouldn't board or leave a line for now: a test (station id, line
// code) -> true where that line has a lift out of order there (planner.js `avoid`); null: nowhere.
export function liftsToAvoid(facilities, equipment, label = (code) => code) {
  const at = new Map(); // station -> the service's line names
  for (const x of facilities?.faults(equipment) ?? []) if (x.kind === 'lift') (at.get(x.id) ?? at.set(x.id, new Set()).get(x.id)).add(x.line);
  if (!at.size) return null;
  return (id, code) => [...(at.get(id) ?? [])].some((l) => sameLifts(l, label(code)));
}
