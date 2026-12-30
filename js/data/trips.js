const STORE = 'metroistanbul.trips';
const KEPT = 3000;
const [SHORTEST, LONGEST] = [60, 6 * 3600];
const tidy = (x) =>
Array.isArray(x) && /^\d{4}-\d{2}-\d{2}$/.test(x[0]) && x[1] >= SHORTEST && x[1] <= LONGEST && Number.isFinite(x[2]) && x[2] >= 0
? [x[0], Math.round(x[1]), Number(x[2].toFixed(2))] : null;
export function createTrips(onChange = () => {}, storage = null) {
try {
storage ??= window.localStorage;
} catch {
}
const load = () => {
try {
const x = JSON.parse(storage.getItem(STORE));
return Array.isArray(x) ? x.map(tidy).filter(Boolean) : [];
} catch {
return [];
}
};
let all = load();
function changed() {
try {
storage.setItem(STORE, JSON.stringify(all));
} catch {
}
onChange();
}
window.addEventListener('storage', (e) => {
if (e.key !== STORE && e.key !== null) return;
all = load();
onChange();
});
return {
add({ date, seconds, fare }) {
const x = tidy([date, seconds, fare]);
if (!x) return false;
all = [...all, x].slice(-KEPT);
changed();
return true;
},
months() {
const by = new Map();
for (const [date, seconds, fare] of all) {
const month = date.slice(0, 7);
const m = by.get(month) ?? { month, count: 0, seconds: 0, fare: 0 };
by.set(month, { month, count: m.count + 1, seconds: m.seconds + seconds, fare: m.fare + fare });
}
return [...by.values()].sort((a, b) => (a.month < b.month ? 1 : -1));
},
clear() {
const was = all;
all = [];
changed();
return () => {
all = [...was, ...all].slice(-KEPT);
changed();
};
},
};
}
