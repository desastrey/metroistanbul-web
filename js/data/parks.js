const API = 'https://api.ibb.gov.tr/ispark/Park';
const REFRESH = 5 * 60 * 1000;
const KEEP = 20 * 60 * 1000;
const TIMEOUT = 15 * 1000;
const DAY = 86400;
export async function loadParks(url = 'data/parks.json') {
try {
const res = await fetch(url);
return res.ok ? readParks(await res.json()) : [];
} catch {
return [];
}
}
const seconds = (hm) => {
const [h, m] = hm.split(':').map(Number);
return h * 3600 + m * 60;
};
export function readParks(doc) {
return (doc?.parks ?? []).map(([id, name, lat, lng, spaces, flags, hours, fees, month]) => {
let open = null;
if (hours) {
const [from, to] = hours.split('-').map(seconds);
open = { open: from, close: to > from ? to : to + DAY };
}
return { id, name, lat, lng, spaces, pd: flags.includes('p'), covered: flags.includes('c'), hours: open, fees, month };
});
}
export function openAt(park, t) {
if (!park.hours) return true;
const s = ((t % DAY) + DAY) % DAY;
return (s >= park.hours.open && s < park.hours.close) || s + DAY < park.hours.close;
}
export function readSpaces(data) {
const out = new Map();
for (const x of Array.isArray(data) ? data : []) {
const spaces = Number(x?.capacity);
const free = Number(x?.emptyCapacity);
if (x?.parkID && spaces > 0 && free >= 0) out.set(x.parkID, { free: Math.min(free, spaces), spaces, open: x.isOpen !== 0 });
}
return out;
}
export function createParkSpaces(onChange = () => {}) {
let known = null;
let asked = -Infinity;
let asking = false;
async function ask() {
if (asking || Date.now() - asked < REFRESH) return;
asking = true;
asked = Date.now();
const stop = new AbortController();
const timer = setTimeout(() => stop.abort(), TIMEOUT);
try {
const res = await fetch(API, { signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const spaces = readSpaces(await res.json());
if (!spaces.size) throw new Error('not the answer expected');
known = { at: Date.now(), spaces };
onChange();
} catch (err) {
console.info('İSPARK’s free spaces are not available:', err.message);
} finally {
clearTimeout(timer);
asking = false;
}
}
return {
ask,
of(id) {
if (!known || Date.now() - known.at > KEEP) return null;
const x = known.spaces.get(id);
return x ? { ...x, at: known.at } : null;
},
};
}
