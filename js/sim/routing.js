// Fastest route between two stations, with transfers.
//
// Graph nodes are (station, line) pairs. Riding between adjacent stations costs
// the timetable's run + dwell time (on a ferry FERRY.ride of it, config.js); changing lines at a shared station costs
// TRANSFER_PENALTY (walk + average wait); getting on a ferry costs a wait of its own on top
// (FERRY.waitFree, config.js). Routes are cached per origin/destination.
//
// A route is a list of legs. Ride legs: { line, svcId, from, to }, where svcId
// identifies the direction of travel ("M2-0" / "M2-1"). Walk legs (between two
// nearby stations, see walkingTransfers in lines.json): { walk: true, from, to, seconds }.
// An İETT bus between two stations is a walk leg with { bus: line code, link (network.buses),
// at: index of `from` on it, ride: seconds on board }.
//
// options.skipBuses: Set of busKey()s (buses.js) to leave out, e.g. buses already full.
//
// A trip from a pier starts on a ferry: İstanbulkart counts people at a pier's gates as they
// board one (ridership.json), so from a station served only by ferries the search doesn't
// walk (or take a bus) off to another station first.
//
// router.without(stops, buses): the same router with no trains leaving some stops in some
// directions (stops: [[dirKey, stationId]], e.g. "M2-0" at Taksim: passengers.js, after the
// last train or long before the first; ['', stationId]: no way into a station nothing stops
// at, timedClosures.js) and without some İETT buses (busKeys: full ones),
// and with crowding: crowd = { key, factor(svc, i) } multiplies the time of the ride from
// stop i of svc (1: as timetabled). { route, cost } that go round them; kept for the last
// few sets.
//
// router.fan(origin, groupOf, each): the fastest routes to every station at once, for the trip model
// (tripPairs.js): each(j, seconds, changes, gates, count), j the station's place in network.stations.
// gates (one array, filled again for the next station) holds in its first `count` places the gates
// the way goes through, there (where a line is boarded) and back (where it was left): group × number
// of stations + the station's place, groupOf: Map(line code -> group). Rides one after another in one group
// count as one: İstanbulkart isn't tapped between the M1A and the M1B.
//
// router.closing(code, a, b): the same router with the trains between neighbouring
// stations a and b of line `code` taken away, both ways (a closed stretch, critical.js),
// sharing the graph: { seconds(origin, dest) }. As in closures.js, where the line splits
// there and one side gets a code of its own, a walk or a bus between its two sides can be
// taken then, as between two lines.

import { BUS, CHANGE_TIME, FERRY, TRANSFER_PENALTY } from './config.js';
import { busKey } from './buses.js';
import { changeSeconds } from '../data/loader.js';

export function createRouter(network, services, { skipBuses = null } = {}) {
  // Nodes are numbered (nodeOf: "stationId|code" -> n; nodeStation, nodeCode: back again) and
  // the searches keep their distances in typed arrays: much quicker than Maps keyed by strings.
  const nodeOf = new Map();
  const nodeStation = [];
  const nodeCode = [];
  const key = (stationId, code) => {
    const k = `${stationId}|${code}`;
    let n = nodeOf.get(k);
    if (n === undefined) {
      n = nodeStation.length;
      nodeOf.set(k, n);
      nodeStation.push(stationId);
      nodeCode.push(code);
    }
    return n;
  };
  const adj = []; // node -> [edge]
  const edges = []; // edge id -> { id, from, to, w, hop, ride }
  const addEdge = (a, b, w, hop = null) => {
    const e = { id: edges.length, from: a, to: b, w, hop, ride: -1 }; // ride: index among the ride edges (crowding)
    edges.push(e);
    (adj[a] ??= []).push(e);
    return e;
  };

  const indexOnLine = new Map(); // line code -> Map(stationId -> index)
  for (const line of network.lines) {
    indexOnLine.set(line.code, new Map(line.stationIds.map((id, i) => [id, i])));
  }
  // Edges follow each service's direction (a loop line only goes one way round).
  const rideOut = new Map(); // "dirKey|stationId" -> the ride edges leaving there that way
  const rides = []; // [svc, i, edge]: every ride edge, for crowding (router.without)
  for (const svc of services) {
    const stops = svc.profile.stops;
    const k = svc.line.type === 'ferry' ? FERRY.ride : 1; // (a minute on a ferry counts for less)
    for (let i = 0; i < stops.length - 1; i++) {
      const w = (stops[i + 1].arrive - stops[i].arrive) * k; // run + dwell
      const from = key(stops[i].station.id, svc.line.code);
      const e = addEdge(from, key(stops[i + 1].station.id, svc.line.code), w);
      e.ride = rides.length;
      rides.push([svc, i, e]);
      const at = `${svc.dirKey}|${stops[i].station.id}`;
      if (!rideOut.has(at)) rideOut.set(at, []);
      rideOut.get(at).push(e);
    }
  }

  // Between two stations without a train: a walk, or an İETT bus (network.buses). Every way
  // per ordered pair (the quickest walk, and each bus line's), so that a full bus can be left
  // out (router.without) and the next way taken: "a>b" -> [{ seconds (taken), weight (route
  // cost), bus: { code, link, i, ride } or null }]; `hops` keeps the cheapest of them.
  const ways = new Map();
  const hops = new Map();
  const offer = (a, b, seconds, weight, bus = null) => {
    const k = `${a}>${b}`;
    const hop = { seconds, weight, bus };
    if (!ways.has(k)) ways.set(k, []);
    const list = ways.get(k);
    const same = list.findIndex((h) => (h.bus ? h.bus.link === bus?.link : !bus));
    if (same < 0) list.push(hop);
    else if (list[same].weight > weight) list[same] = hop;
    if (!hops.has(k) || hops.get(k).weight > weight) hops.set(k, hop);
  };
  for (const { between: [a, b], seconds } of network.walks ?? []) {
    offer(a, b, seconds, seconds + TRANSFER_PENALTY);
    offer(b, a, seconds, seconds + TRANSFER_PENALTY);
  }
  for (const link of network.buses ?? []) {
    if (skipBuses?.has(busKey(link))) continue;
    const wait = link.headway / 2 + BUS.access;
    for (let i = 0; i < link.stops.length; i++) {
      for (let j = i + 1; j < link.stops.length; j++) {
        const [a, ta] = link.stops[i];
        const [b, tb] = link.stops[j];
        if (a === b) continue;
        const seconds = Math.round(tb - ta + wait);
        offer(a, b, seconds, seconds + BUS.penalty, { code: link.code, link, i, ride: tb - ta });
      }
    }
  }
  // Boarding a ferry: half the time between its boats (at its peak headway) less what a train
  // every 5 minutes makes one wait, which no route counts (FERRY.waitFree): the simulated
  // passengers come to the pier when their trip starts, not for a boat in the timetable.
  const lineByCode = new Map(network.lines.map((l) => [l.code, l]));
  const boardWait = new Map(
    network.lines.map((l) => [l.code, l.type === 'ferry' ? Math.max(0, (l.headway ?? 0) / 2 - FERRY.waitFree) : 0]),
  );
  const hopEdges = new Set(); // edges that leave the station on foot or by bus
  const busEdges = new Map(); // busKey -> its edges
  for (const [k, list] of ways) {
    const [a, b] = k.split('>');
    for (const hop of list) {
      for (const la of network.stations.get(a).lines) {
        // (Not from a line to itself: between two of its stations the train goes, and a leg
        // that stays on one line couldn't be told from a ride.)
        for (const lb of network.stations.get(b).lines) {
          if (la === lb) continue;
          const e = addEdge(key(a, la), key(b, lb), hop.weight + boardWait.get(lb), hop);
          hopEdges.add(e);
          if (hop.bus) {
            const bk = busKey(hop.bus.link);
            if (!busEdges.has(bk)) busEdges.set(bk, []);
            busEdges.get(bk).push(e);
          }
        }
      }
    }
  }
  const pier = (id) => network.stations.get(id).lines.every((code) => lineByCode.get(code).type === 'ferry');

  for (const st of network.stations.values()) {
    for (const l1 of st.lines) {
      for (const l2 of st.lines) {
        if (l1 !== l2) addEdge(key(st.id, l1), key(st.id, l2), TRANSFER_PENALTY + changeSeconds(st, l1, l2) - CHANGE_TIME + boardWait.get(l2));
      }
    }
  }

  // Every station's node on each of its lines exists before the searches (they only look nodes up),
  // and a station's nodes are kept in a list: looking them up by "stationId|code" for each of
  // the thousands of trips a simulated minute asks about took a sixth of the start-up.
  const nodesAt = new Map(); // station id -> its nodes, in the order of st.lines
  for (const st of network.stations.values()) nodesAt.set(st.id, st.lines.map((code) => key(st.id, code)));

  // Walks and buses between two stations of one line (not in the graph: the train goes
  // there), per line: [{ from, to (nodes), ia, ib (indexes on the line), w }].
  const sameLine = new Map();
  function sameLineHops(code) {
    if (!sameLine.has(code)) {
      const idx = indexOnLine.get(code);
      const list = [];
      for (const [k, hop] of hops) {
        const [a, b] = k.split('>');
        if (idx.has(a) && idx.has(b)) list.push({ from: key(a, code), to: key(b, code), ia: idx.get(a), ib: idx.get(b), w: hop.weight + boardWait.get(code) });
      }
      sameLine.set(code, list);
    }
    return sameLine.get(code);
  }

  // The graph as flat arrays (built once, after the last edge): the edges leaving node n are
  // first[n] … first[n + 1] - 1 in edgeTo, edgeW, edgeRide (-1: not a ride) and edgeHop
  // (1: leaves the station on foot or by bus), in the order they were added.
  // Two buses between the same two stations are two edges: with no bus left out only the quicker one
  // is ever taken, so the others are only in it (all) for the searches that leave some buses out.
  const csrs = [null, null];
  function graph(all) {
    return (csrs[all ? 1 : 0] ??= flatGraph(all));
  }
  function flatGraph(all) {
    const N = nodeStation.length;
    const leaving = Array.from({ length: N }, (_, n) => adj[n] ?? []);
    if (!all) {
      leaving.forEach((list, n) => {
        const best = new Map(); // node -> the edge there that isn't a ride (a ride's weight changes with the crowd)
        for (const e of list) if (e.ride < 0 && !(best.get(e.to)?.w <= e.w)) best.set(e.to, e);
        leaving[n] = list.filter((e) => e.ride >= 0 || best.get(e.to) === e);
      });
    }
    const M = leaving.reduce((sum, list) => sum + list.length, 0);
    const first = new Int32Array(N + 1);
    const edgeId = new Int32Array(M);
    const edgeTo = new Int32Array(M);
    const edgeW = new Float64Array(M);
    const edgeRide = new Int32Array(M);
    const edgeHop = new Uint8Array(M);
    let m = 0;
    for (let n = 0; n < N; n++) {
      first[n] = m;
      for (const e of leaving[n]) {
        edgeId[m] = e.id;
        edgeTo[m] = e.to;
        edgeW[m] = e.w;
        edgeRide[m] = e.ride;
        edgeHop[m] = hopEdges.has(e) ? 1 : 0;
        m++;
      }
    }
    first[N] = m;
    return { N, first, edgeId, edgeTo, edgeW, edgeRide, edgeHop };
  }

  let heapD = new Float64Array(0); // (shortestPaths' heap)
  let heapN = new Int32Array(0);

  // Dijkstra from origin over every edge but those in `blocked` (Uint8Array by edge id, 1:
  // left out; or null), and those in `extra` too (node -> [{ to, w }], or null).
  // (weight: Float64Array by ride edge (edge.ride) of their weights instead of edge.w, or null.)
  // Returns { dist: Float64Array (Infinity: not reached), prev: Int32Array (node, -1), via:
  // Int32Array (edge id it was reached by; -1 for none or an extra edge) }.
  // everyBus: one may be left out (graph()).
  function shortestPaths(origin, blocked = null, extra = null, weight = null, everyBus = false) {
    const { N, first, edgeId, edgeTo, edgeW, edgeRide, edgeHop } = graph(everyBus);
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const via = new Int32Array(N).fill(-1);
    // Min-heap on distance: hd[i] distance, hn[i] node, in typed arrays kept between searches
    // and made bigger when full (same order of pushes and pops as before).
    let hd = heapD;
    let hn = heapN;
    let len = 0;
    const push = (d, n) => {
      if (len === hd.length) {
        heapD = new Float64Array(2 * len + 1024);
        heapN = new Int32Array(2 * len + 1024);
        heapD.set(hd);
        heapN.set(hn);
        hd = heapD;
        hn = heapN;
      }
      let i = len++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (hd[p] <= d) break;
        hd[i] = hd[p];
        hn[i] = hn[p];
        i = p;
      }
      hd[i] = d;
      hn[i] = n;
    };
    let popD = 0;
    const pop = () => {
      popD = hd[0];
      const top = hn[0];
      len--;
      const lastD = hd[len];
      const lastN = hn[len];
      if (len) {
        let i = 0;
        for (;;) {
          let m = 2 * i + 1;
          if (m >= len) break;
          if (m + 1 < len && hd[m + 1] < hd[m]) m++;
          if (hd[m] >= lastD) break;
          hd[i] = hd[m];
          hn[i] = hn[m];
          i = m;
        }
        hd[i] = lastD;
        hn[i] = lastN;
      }
      return top;
    };
    const startNodes = new Set();
    for (const n of nodesAt.get(origin)) {
      const code = nodeCode[n];
      startNodes.add(n);
      dist[n] = boardWait.get(code);
      push(boardWait.get(code), n);
    }
    const fromPier = pier(origin); // (then the first move is a ferry)
    while (len) {
      const u = pop();
      const d = popD;
      if (d > dist[u]) continue; // stale entry
      const atStart = fromPier && startNodes.has(u);
      for (let k = first[u], end = first[u + 1]; k < end; k++) {
        if (blocked !== null && blocked[edgeId[k]] === 1) continue;
        if (atStart && edgeHop[k] === 1) continue;
        const to = edgeTo[k];
        const nd = d + (weight !== null && edgeRide[k] >= 0 ? weight[edgeRide[k]] : edgeW[k]);
        if (nd < dist[to]) {
          dist[to] = nd;
          prev[to] = u;
          via[to] = edgeId[k];
          push(nd, to);
        }
      }
      const more = atStart ? null : extra?.get(u);
      if (more) {
        for (const e of more) {
          const nd = d + e.w;
          if (nd < dist[e.to]) {
            dist[e.to] = nd;
            prev[e.to] = u;
            via[e.to] = -1;
            push(nd, e.to);
          }
        }
      }
    }
    return { dist, prev, via };
  }

  // Seconds from a tree's origin to dest (any line serving it), or null.
  function secondsIn({ dist }, dest) {
    let best = Infinity;
    for (const n of nodesAt.get(dest) ?? []) best = Math.min(best, dist[n]);
    return best === Infinity ? null : best;
  }

  // Nearest node at the destination station (any line serving it) in a tree, or -1.
  function search({ dist }, dest) {
    let end = -1;
    let best = Infinity;
    const nodes = nodesAt.get(dest);
    for (let k = 0; k < nodes.length; k++) {
      const n = nodes[k];
      if (dist[n] < best) {
        best = dist[n];
        end = n;
      }
    }
    return end;
  }

  function toLegs(end, prev, via) {
    const keys = [];
    for (let n = end; n >= 0; n = prev[n]) keys.push(n);
    keys.reverse();
    const nodes = keys.map((n) => [nodeStation[n], nodeCode[n]]);
    const legs = [];
    let start = nodes[0];
    for (let i = 1; i <= nodes.length; i++) {
      const cur = nodes[i];
      const prevNode = nodes[i - 1];
      // A leg ends where the line changes (or at the destination).
      if (!cur || cur[1] !== prevNode[1]) {
        if (prevNode[0] !== start[0]) {
          const line = lineByCode.get(start[1]);
          const idx = indexOnLine.get(start[1]);
          const dir = line.loop || idx.get(prevNode[0]) > idx.get(start[0]) ? 0 : 1;
          legs.push({ line: start[1], svcId: `${start[1]}-${dir}`, from: start[0], to: prevNode[0] });
        }
        // Changing station as well as line = walking to a nearby station, or a bus.
        if (cur && cur[0] !== prevNode[0]) {
          const hop = (via[keys[i]] >= 0 ? edges[via[keys[i]]].hop : null) ?? hops.get(`${prevNode[0]}>${cur[0]}`);
          const bus = hop.bus ? { bus: hop.bus.code, link: hop.bus.link, at: hop.bus.i, ride: hop.bus.ride } : {};
          legs.push({ walk: true, from: prevNode[0], to: cur[0], seconds: hop.seconds, ...bus });
        }
        start = cur;
      }
    }
    return legs;
  }

  // Shortest-path trees, one per origin: Dijkstra (binary heap) run once from an origin
  // answers every destination from it. Passengers ask for thousands of origin/destination
  // pairs, so this beats one search per pair by a wide margin. A view keeps the trees (and
  // routes) of the graph without the edges in `blocked` (a Set, or null: all of it).
  //
  // A view with edges blocked has a parent: the view with the same weights and nothing
  // blocked. Blocking only takes edges away, so where the parent's fastest way from origin to
  // dest uses none of them it is still the fastest, and the parent's tree answers; only when
  // it runs over a blocked edge does the view search on its own. The stops left out change
  // every few simulated minutes (a sparse ferry's next boat comes within the hour or not) and
  // full buses come and go, and each new set made a fresh view that searched again from every
  // origin; now most answers come from the parent's trees, which stay.
  function view(blocked, weight = null, parent = null, everyBus = false) {
    const trees = new Map(); // origin -> { dist, prev, via }
    const cache = new Map(); // origin -> Map(dest -> legs)
    function own(origin) {
      let t = trees.get(origin);
      if (!t) {
        t = shortestPaths(origin, blocked, null, weight, everyBus);
        trees.set(origin, t);
      }
      return t;
    }
    // Does the way to node `end` in tree t take a blocked edge?
    // (Worked out once for each node on the way: 1 it doesn't, 2 it does. The parent's trees stay.)
    const crossed = new Map(); // tree -> Uint8Array by node
    function crosses(t, end) {
      let known = crossed.get(t);
      if (!known) crossed.set(t, (known = new Uint8Array(t.prev.length)));
      let n = end;
      while (known[n] === 0 && t.prev[n] >= 0 && blocked[t.via[n]] !== 1) n = t.prev[n];
      const is = known[n] || (t.prev[n] >= 0 ? 2 : 1);
      for (let m = end; m !== n; m = t.prev[m]) known[m] = is;
      known[n] = is;
      return is === 2;
    }
    // A tree from origin that answers for dest: the parent's when its way there is clear. (endAt:
    // the node at dest it ends at, search().)
    let endAt = -1;
    function tree(origin, dest) {
      if (parent) {
        const t = parent.tree(origin);
        endAt = search(t, dest);
        if (endAt < 0 || !crosses(t, endAt)) return t;
      }
      const t = own(origin);
      endAt = search(t, dest);
      return t;
    }
    return {
      weight,
      tree: (origin) => own(origin),
      // Seconds and number of changes (to another line, or a walk to another station) on the
      // fastest route, or null: like seconds(), without building (and caching) the legs.
      cost(origin, dest) {
        if (origin === dest) return { seconds: 0, changes: 0 };
        const t = tree(origin, dest);
        const end = endAt;
        if (end < 0) return null;
        const { prev } = t;
        // (Changes up to a node, plus one; 0: not worked out yet. Kept with the tree.)
        const known = (t.changes ??= new Uint8Array(prev.length));
        if (known[end] === 0) {
          const way = [];
          let n = end;
          for (; known[n] === 0 && prev[n] >= 0; n = prev[n]) way.push(n);
          if (known[n] === 0) known[n] = 1;
          for (let i = way.length - 1; i >= 0; i--) known[way[i]] = known[prev[way[i]]] + (nodeCode[way[i]] !== nodeCode[prev[way[i]]] ? 1 : 0);
        }
        return { seconds: t.dist[end], changes: known[end] - 1 };
      },
      // Seconds of the fastest route from origin to dest (riding, changes, walks; not the
      // first wait), or null if there is none.
      seconds(origin, dest) {
        if (origin === dest) return 0;
        return secondsIn(tree(origin, dest), dest);
      },
      route(origin, dest) {
        if (origin === dest) return null;
        let known = cache.get(origin);
        if (!known) cache.set(origin, (known = new Map()));
        let legs = known.get(dest);
        if (legs === undefined) {
          const t = tree(origin, dest);
          // (The parent's way is the parent's legs: what is kept with them stays.)
          legs = endAt < 0 ? null : t !== trees.get(origin) ? parent.route(origin, dest) : toLegs(endAt, t.prev, t.via);
          known.set(dest, legs);
        }
        return legs;
      },
    };
  }
  let fanned = null; // fan's groupOf, and by node its group and its gate
  function fan(origin, groupOf, each) {
    if (fanned?.groupOf !== groupOf) {
      const place = new Map([...network.stations.keys()].map((id, i) => [id, i]));
      const group = Int32Array.from(nodeCode, (code) => groupOf.get(code));
      fanned = { groupOf, group, gate: Int32Array.from(nodeStation, (id, n) => group[n] * place.size + place.get(id)) };
    }
    const { group, gate } = fanned;
    const t = all.tree(origin);
    const { prev } = t;
    const gates = [];
    let j = -1;
    for (const id of network.stations.keys()) {
      j++;
      const end = id === origin ? -1 : search(t, id);
      if (end < 0) continue;
      // Backwards along the way: each ride's last station first, then its first.
      let count = 0;
      let changes = 0;
      let riding = -1;
      let boarded = -1;
      for (let n = end, u = prev[n]; u >= 0; n = u, u = prev[n]) {
        if (nodeCode[u] !== nodeCode[n]) {
          changes++;
          continue;
        }
        if (group[n] !== riding) {
          if (riding >= 0) gates[count++] = boarded;
          gates[count++] = gate[n];
          riding = group[n];
        }
        boarded = gate[u];
      }
      if (riding >= 0) gates[count++] = boarded;
      each(j, t.dist[end], changes, gates, count);
    }
  }
  let into = null; // station id -> the edges arriving at it (from another one or between its lines)
  function edgesInto(id) {
    if (!into) {
      into = new Map();
      for (const e of edges) {
        const st = nodeStation[e.to];
        if (!into.has(st)) into.set(st, []);
        into.get(st).push(e);
      }
    }
    return into.get(id) ?? [];
  }
  const all = view(null);
  const views = new Map(); // "dirKey|stationId,…" -> view, the most recently used last
  const VIEWS = 12;
  // Unblocked views with crowding (crowd.key -> view): the parents of the views with the same
  // crowding; the last two kept.
  const crowded = new Map();
  function unblocked(crowd) {
    if (!crowd) return all;
    let v = crowded.get(crowd.key);
    if (!v) {
      const weight = new Float64Array(rides.length);
      for (const [svc, i, e] of rides) weight[e.ride] = e.w * crowd.factor(svc, i);
      v = view(null, weight);
      if (crowded.size >= 2) crowded.delete(crowded.keys().next().value);
      crowded.set(crowd.key, v);
    }
    return v;
  }

  return {
    has: (id) => network.stations.has(id),
    lineOf: (code) => lineByCode.get(code), // the network's line with that code
    cost: all.cost,
    seconds: all.seconds,
    route: all.route,
    fan,
    without(stops, buses = [], crowd = null) {
      if (!stops.length && !buses.length && !crowd) return all;
      const k = stops.map(([dirKey, id]) => `${dirKey}|${id}`).join(',') + ';' + buses.join(',') + ';' + (crowd?.key ?? '');
      let v = views.get(k);
      if (v) views.delete(k);
      else {
        let blocked = null;
        const block = (e) => ((blocked ??= new Uint8Array(edges.length))[e.id] = 1);
        for (const [dirKey, id] of stops) for (const e of dirKey === '' ? edgesInto(id) : (rideOut.get(`${dirKey}|${id}`) ?? [])) block(e);
        for (const bk of buses) for (const e of busEdges.get(bk) ?? []) block(e);
        const parent = unblocked(crowd);
        v = blocked ? view(blocked, parent.weight, parent, buses.length > 0) : parent;
        if (views.size >= VIEWS) views.delete(views.keys().next().value);
      }
      views.set(k, v);
      return v;
    },
    closing(code, a, b) {
      const blocked = new Uint8Array(edges.length);
      for (const [u, v] of [[key(a, code), key(b, code)], [key(b, code), key(a, code)]]) {
        for (const e of adj[u] ?? []) if (e.to === v) blocked[e.id] = 1;
      }
      // Walks and buses from one side of the cut to the other (a loop opened there stays one piece).
      const extra = new Map();
      if (!lineByCode.get(code)?.loop) {
        const cut = Math.min(indexOnLine.get(code).get(a), indexOnLine.get(code).get(b));
        for (const hop of sameLineHops(code)) {
          if ((hop.ia <= cut) === (hop.ib <= cut)) continue; // both on one side
          if (!extra.has(hop.from)) extra.set(hop.from, []);
          extra.get(hop.from).push({ to: hop.to, w: hop.w });
        }
      }
      const own = new Map(); // origin -> tree with the stretch closed
      return {
        seconds(origin, dest) {
          if (origin === dest) return 0;
          if (!own.has(origin)) own.set(origin, shortestPaths(origin, blocked, extra));
          return secondsIn(own.get(origin), dest);
        },
      };
    },
  };
}
