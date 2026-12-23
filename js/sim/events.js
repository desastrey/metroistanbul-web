const ARRIVE_PEAK = 45 * 60;
const LEAVE_TAU = 15 * 60;
const hm = (s) => {
const [h, m] = s.split(':').map(Number);
return h * 3600 + m * 60;
};
export const EVENTS = [
{
id: 'derby-rams',
name: 'Derby at RAMS Park',
place: 'Seyrantepe',
venue: { lat: 41.1033, lng: 28.9908 },
people: 52000,
railShare: 0.55,
arriveFrom: '16:30',
start: '20:00',
end: '22:00',
leave: 75,
stations: [['seyrantepe', 0.65], ['seyrantepe-f3', 0.1], ['sanayi-mahallesi', 0.25]],
},
{
id: 'match-kadikoy',
name: 'Match at Ülker Stadium',
place: 'Kadıköy',
venue: { lat: 40.9876, lng: 29.0369 },
people: 47000,
railShare: 0.5,
arriveFrom: '16:00',
start: '19:00',
end: '21:00',
leave: 75,
stations: [['sogutlucesme', 0.35], ['mb-sogutlucesme', 0.25], ['kadikoy', 0.25], ['ayrilikcesmesi', 0.15]],
},
{
id: 'match-besiktas',
name: 'Match at Tüpraş Stadium',
place: 'Beşiktaş',
venue: { lat: 41.0393, lng: 29.0027 },
people: 42000,
railShare: 0.45,
arriveFrom: '16:30',
start: '19:00',
end: '21:00',
leave: 75,
stations: [['taksim', 0.35], ['kabatas', 0.3], ['kabatas-f1', 0.1], ['besiktas-iskele', 0.15], ['osmanbey', 0.1]],
},
{
id: 'concert-olimpiyat',
name: 'Concert at the Olympic Stadium',
place: 'Başakşehir',
venue: { lat: 41.0745, lng: 28.7656 },
people: 70000,
railShare: 0.6,
arriveFrom: '16:00',
start: '20:30',
end: '23:00',
leave: 60,
stations: [['olimpiyat', 0.7], ['olimpiyatkoy', 0.3]],
},
{
id: 'rally-yenikapi',
name: 'Rally at Yenikapı',
place: 'Fatih',
venue: { lat: 41.0005, lng: 28.954 },
people: 150000,
railShare: 0.6,
arriveFrom: '10:00',
start: '13:00',
end: '16:00',
leave: 90,
stations: [['yenikapi', 0.75], ['yenikapi-t6', 0.1], ['kazlicesme', 0.15]],
},
];
function arrivedBy(x, a, m, s) {
if (x <= a) return 0;
if (x >= s) return 1;
if (x <= m) return (x - a) ** 2 / ((s - a) * (m - a));
return 1 - (s - x) ** 2 / ((s - a) * (s - m));
}
function leftBy(x, e, len) {
if (x <= e) return 0;
if (x >= e + len) return 1;
return (1 - Math.exp(-(x - e) / LEAVE_TAU)) / (1 - Math.exp(-len / LEAVE_TAU));
}
export function audience(event, percent = 100, stagger = false) {
return { ...event, people: Math.round(event.people * percent / 100), percent, stagger };
}
export function eventTrips(event, { homeOf, has, scale = 1 }) {
const stations = event.stations.filter(([id]) => has(id));
const total = stations.reduce((s, [, w]) => s + w, 0);
if (!total) return null;
const a = hm(event.arriveFrom);
const s = hm(event.start);
const m = Math.max(a + 60, s - ARRIVE_PEAK);
const e = hm(event.end);
const len = event.leave * 60;
const left = (x) => event.stagger
? [0, 900, 1800, 2700].reduce((sum, delay) => sum + leftBy(x, e + delay, len), 0) / 4
: leftBy(x, e, len);
const riders = event.people * event.railShare;
const n = riders / scale;
const pickStation = () => {
let r = Math.random() * total;
for (const [id, w] of stations) if ((r -= w) <= 0) return id;
return stations.at(-1)[0];
};
const draw = (expected) => Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0);
return {
riders,
stations,
times: { arriveFrom: a, start: s, end: e, leaveUntil: e + len + (event.stagger ? 2700 : 0) },
leavingIn(t, seconds = 900) {
const x = ((t % 86400) + 86400) % 86400;
return Math.round(riders * (left(x + seconds) - left(x) + left(x + 86400 + seconds) - left(x + 86400)));
},
trips(t0, t1) {
const out = [];
if (!(t1 > t0)) return out;
for (let day = Math.floor(t0 / 86400); day <= Math.floor(t1 / 86400); day++) {
const d0 = day * 86400;
const x0 = Math.max(t0, d0) - d0;
const x1 = Math.min(t1, d0 + 86400) - d0;
const phases = [
[arrivedBy(x1, a, m, s) - arrivedBy(x0, a, m, s), 'in', d0],
[left(x1) - left(x0), 'out', d0],
[left(x1 + 86400) - left(x0 + 86400), 'out', d0 - 86400],
];
for (const [share, dir, dayStart] of phases) {
for (let k = draw(share * n); k > 0; k--) {
const home = homeOf(dayStart);
const venue = pickStation();
if (!home || home === venue) continue;
const born = d0 + x0 + Math.random() * (x1 - x0);
out.push(dir === 'in' ? { origin: home, dest: venue, born, event: true } : { origin: venue, dest: home, born, event: true });
}
}
}
return out;
},
};
}
