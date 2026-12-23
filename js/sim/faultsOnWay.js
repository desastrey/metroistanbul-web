// A journey against what Metro İstanbul announces of its lines (data/live.js): which of its rides go
// where no train runs, and a way round (the live journey, ui/guide.js).
//
// readFaults(said, network, label) -> [{ line: 'M2', text (its sentence), sig, kind (faults.js
//   readFault), closed (no trains, rather than late ones or nobody says what), a, b (station ids),
//   minutes (how late, or null), codes (Set: the lines here it is about), pairs (Set of 'a|b': the
//   stretches between two stops, both ways) }]
//   said: live.js now().lines; label(code): a line's name in the service (ui/labels.js lineLabel)
// hitAt(leg, fault, from) -> the ride's first stop (its place in leg.stops, `from` or later) after which
//   it goes through the fault, or -1; a station shut: the last stop before it when that is where one
//   gets off, 0 where one gets on
// shutOf(faults) -> { stretch(svc, i), station(id, code) }: true where no train is to be counted on
//   (planner.js plan's `shut`)

import { sameLifts } from '../data/facilities.js';
import { readDelay, readFault } from '../data/faults.js';

const pairOf = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function readFaults(said, network, label = (code) => code) {
  const out = [];
  for (const { line, text } of said ?? []) {
    // (the M2 and its Seyrantepe shuttle have one name: the longer one's stations are named)
    const own = network.lines.filter((l) => label(l.code) === line).sort((a, b) => b.stationIds.length - a.stationIds.length);
    if (!own.length) continue;
    const ids = own[0].stationIds;
    const { kind, a, b } = readFault(text, ids.map((id) => network.stations.get(id)));
    const closed = kind === 'stretch' || kind === 'station' || kind === 'line';
    // A track shut is shut for the line it is shared with too (M1A, M1B); trains running late, no.
    const on = closed ? network.lines.filter((l) => sameLifts(label(l.code), line)) : own;
    const pairs = new Set();
    for (let i = ids.indexOf(a); i < ids.indexOf(b); i++) pairs.add(pairOf(ids[i], ids[i + 1]));
    if (kind === 'line') for (const l of own) l.stationIds.slice(1).forEach((id, i) => pairs.add(pairOf(l.stationIds[i], id)));
    out.push({ line, text, kind, closed, a, b, minutes: readDelay(text), codes: new Set(on.map((l) => l.code)), pairs, sig: `${line}|${kind}|${a}|${b}` });
  }
  return out;
}

export function hitAt(leg, fault, from = 0) {
  if (leg.kind !== 'ride' || !fault.codes.has(leg.line.code)) return -1;
  if (fault.kind === 'station') return leg.from === fault.a && from === 0 ? 0 : leg.to === fault.a ? leg.stops.length - 2 : -1;
  for (let i = from; i + 1 < leg.stops.length; i++) if (fault.pairs.has(pairOf(leg.stops[i], leg.stops[i + 1]))) return i;
  return -1;
}

export function shutOf(faults) {
  const stretches = faults.filter((f) => f.kind !== 'station');
  const stations = faults.filter((f) => f.kind === 'station');
  return {
    stretch(svc, i) {
      const { stops } = svc.profile;
      return stretches.some((f) => f.codes.has(svc.line.code) && f.pairs.has(pairOf(stops[i].station.id, stops[i + 1].station.id)));
    },
    station: (id, code) => stations.some((f) => f.a === id && f.codes.has(code)),
  };
}
