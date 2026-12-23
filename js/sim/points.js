import { sideOf } from './crossings.js';
import { joinsStreets, streetBetween, streetsFrom } from './walkgraph.js';
export const WALK_M_PER_MIN = 75;
const WALK_REACH = 1500;
export const WALK_FAR = 4000;
const WALK_MORE = 3;
export const metresBetween = (a, b) => Math.hypot((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180) * 111320, (b.lat - a.lat) * 110574);
export const walkSeconds = (metres) => (metres / WALK_M_PER_MIN) * 60;
export const isPoint = (end) => end !== null && typeof end === 'object';
export const onOwn = (leg) => leg.kind !== 'ride' && leg.kind !== 'bus';
export const sameSide = (a, b) => sideOf(a.lat, a.lng) === sideOf(b.lat, b.lng);
export const ROAD_FACTOR = 1.35;
export const BIKE_KMH = 14;
export const BIKE_LOCK = 120;
const BIKE_REACH = 4000;
export const bikeSeconds = (metres) => (metres * ROAD_FACTOR) / ((BIKE_KMH * 1000) / 3600);
export const STREET_M_PER_MIN = 84;
const STREET_REACH = 2000;
const STREET_FAR = 5500;
const BIKE_STREET_REACH = 5500;
export const BIKE_ALL_FAR = 15000;
const DETOUR = (straight) => straight * 2.5 + 300;
const FREE_DETOUR = (straight) => straight * 4 + 500;
const CORRIDOR_M = 300;
export const streetSeconds = (metres) => (metres / STREET_M_PER_MIN) * 60;
const bikeStreetSeconds = (metres) => metres / ((BIKE_KMH * 1000) / 3600);
function alongStreets(stations, point, reach, free = false) {
const from = streetsFrom(point, reach, free);
if (!from) return null;
const out = [];
for (const s of stations.values()) {
const straight = metresBetween(point, s);
if (straight > reach || !sameSide(point, s)) continue;
const r = from.to(s);
if (!r || r.metres > reach) continue;
out.push(free || r.metres <= DETOUR(straight) ? { id: s.id, metres: r.metres, street: true } : { id: s.id, metres: straight * 1.25, straight });
}
return out.sort((a, b) => a.metres - b.metres);
}
const walkOf = (x) => ({ ...x, seconds: x.street ? streetSeconds(x.metres) : walkSeconds(x.straight) });
export function walkLinks(stations, point, free = false) {
const near = alongStreets(stations, point, STREET_REACH, free);
if (near?.length) return near.map(walkOf);
const far = near && alongStreets(stations, point, STREET_FAR, free);
if (far?.length) return far.slice(0, WALK_MORE).map(walkOf);
return free && near ? [] : straightWalkLinks(stations, point);
}
export function onFoot(stations, point) {
const near = alongStreets(stations, point, STREET_FAR);
if (near?.length) return near.map(walkOf);
return [...stations.values()].filter((s) => sameSide(point, s)).map((s) => {
const metres = metresBetween(point, s);
return { id: s.id, metres, seconds: walkSeconds(metres) };
}).sort((a, b) => a.metres - b.metres);
}
function straightWalkLinks(stations, point) {
const all = [];
for (const s of stations.values()) {
const metres = metresBetween(point, s);
if (metres <= WALK_FAR && sameSide(point, s)) all.push({ id: s.id, metres, seconds: walkSeconds(metres) });
}
all.sort((a, b) => a.metres - b.metres);
const close = all.filter((x) => x.metres <= WALK_REACH);
return close.length ? close : all.slice(0, WALK_MORE);
}
export function bikeLinks(stations, point) {
const streets = alongStreets(stations, point, BIKE_STREET_REACH);
if (streets) {
const out = [];
for (const x of streets) {
if (!x.street) continue;
const seconds = bikeStreetSeconds(x.metres) + BIKE_LOCK;
if (seconds < streetSeconds(x.metres)) out.push({ id: x.id, metres: x.metres, seconds, bike: true, street: true });
}
return out;
}
const all = [];
for (const s of stations.values()) {
const metres = metresBetween(point, s);
if (metres > BIKE_REACH || !sameSide(point, s)) continue;
const seconds = bikeSeconds(metres) + BIKE_LOCK;
if (seconds < walkSeconds(metres)) all.push({ id: s.id, metres, seconds, bike: true });
}
return all.sort((a, b) => a.metres - b.metres);
}
export function accessLinks(stations, point, bike = false, free = false) {
const walks = walkLinks(stations, point, free);
if (!bike || free) return walks;
const best = new Map(walks.map((w) => [w.id, w]));
for (const b of bikeLinks(stations, point)) if (!best.has(b.id) || b.seconds < best.get(b.id).seconds) best.set(b.id, b);
return [...best.values()].sort((a, b) => a.metres - b.metres);
}
export function allTheWay(a, b, kind = 'walk', far = kind === 'bike' ? BIKE_ALL_FAR : WALK_FAR, free = false) {
if (!a || !b || !sameSide(a, b)) return null;
const straight = metresBetween(a, b);
if (straight > far) return null;
const st = streetBetween(a, b, (free ? FREE_DETOUR : DETOUR)(straight), free);
if (!st && free && joinsStreets(a, true) && joinsStreets(b, true)) return null;
const street = Boolean(st);
const metres = st ? st.metres : straight * (kind === 'bike' ? ROAD_FACTOR : 1.25);
const seconds = kind === 'bike' ? (st ? bikeStreetSeconds(metres) : bikeSeconds(straight)) + BIKE_LOCK : st ? streetSeconds(metres) : walkSeconds(straight);
return { metres, seconds, street };
}
export function legStreetPath(leg, plan, stations) {
if (leg.kind !== 'walk' && leg.kind !== 'bike') return null;
const pointA = plan.points?.[leg.from];
const pointB = plan.points?.[leg.to];
const a = pointA ?? stations.get(leg.from);
const b = pointB ?? stations.get(leg.to);
if (!a || !b) return null;
const straight = metresBetween(a, b);
const free = Boolean(plan.stepFree);
const one = leg.all ? null : pointA && !pointB ? [a, b, false] : pointB && !pointA ? [b, a, true] : null;
if (one) {
const [root, other, back] = one;
const reaches = leg.kind === 'bike' ? [BIKE_STREET_REACH] : [STREET_REACH, STREET_FAR];
for (const reach of reaches) {
const r = straight <= reach ? streetsFrom(root, reach, free)?.to(other) : null;
if (r && r.metres <= reach) return free || r.metres <= DETOUR(straight) ? (back ? r.path().reverse() : r.path()) : null;
}
return null;
}
if (!pointA && !pointB && straight < CORRIDOR_M) return null;
const st = streetBetween(a, b, (free && leg.all ? FREE_DETOUR : DETOUR)(straight), free && leg.all);
return st ? st.path : null;
}
export function onWater(rings, lat, lng) {
let inside = false;
for (const ring of rings ?? []) {
for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
const [xi, yi] = ring[i];
const [xj, yj] = ring[j];
if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
}
}
return inside;
}
export const formatPoint = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}${p.named && p.label ? `~${p.label.replace(/[,:~]/g, ' ').trim()}` : ''}`;
export function parsePoint(text) {
const m = /^(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)(?:~(.+))?$/.exec(text ?? '');
return m ? { lat: Number(m[1]), lng: Number(m[2]), label: m[3] ?? null } : null;
}
