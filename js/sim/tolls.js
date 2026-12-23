export const TOLL_ROADS = ['bridge', 'tunnel', 'kco', 'kmo-europe', 'kmo-asia', 'o3', 'o4'];
export const TOLLS = { bridge: 59, yss: 110, tunnel: 330, tunnelNight: 165 };
export const ROUTE_TL_PER_KM = { kco: 4, 'kmo-europe': 2.5, 'kmo-asia': 4.5, o3: 1.3, o4: 1.3 };
export const CROSSING_NAMES = ['', '15 Temmuz Şehitler Köprüsü', 'Fatih Sultan Mehmet Köprüsü', 'Yavuz Sultan Selim Köprüsü', 'Avrasya Tüneli'];
const GATES = {
kco: [
['Fenertepe', 41.138, 28.8057],
['Işıklar', 41.2117, 28.828],
['Ağaçlı', 41.2118, 28.8399],
['Odayeri', 41.2336, 28.8442],
['Uskumruköy', 41.231, 29.0274],
['Riva', 41.1918, 29.1966],
['Hüseyinli', 41.1148, 29.2975],
['Reşadiye', 41.0504, 29.2757],
['Alemdağ', 41.0312, 29.2651],
['Paşaköy', 41.0088, 29.2747],
['Mecidiye', 40.9678, 29.3245],
['Kurnaköy', 40.948, 29.3406],
],
'kmo-europe': [
['Kınalı', 41.1269, 28.2106],
['Silivri', 41.1399, 28.2936],
['Çatalca', 41.1687, 28.4758],
['Nakkaş', 41.164, 28.5614],
['Yassıören', 41.2188, 28.5999],
['Tayakadın', 41.2477, 28.6782],
['Fatih', 41.2435, 28.7144],
],
'kmo-asia': [
['Kurnaköy 2', 40.9379, 29.3651],
['İstanbulpark', 40.942, 29.4044],
['Balçık', 40.9126, 29.47],
['Mermerciler', 40.8815, 29.5493],
],
};
const FARES = {
kco: [
[600, 105, 105, 120, 225, 405, 480, 540, 540, 540, 600, 600],
[105, 540, 65, 65, 165, 370, 420, 520, 480, 520, 540, 540],
[105, 65, 540, 45, 120, 335, 405, 480, 455, 480, 540, 520],
[120, 65, 45, 540, 165, 335, 405, 480, 455, 480, 540, 520],
[225, 165, 120, 165, 455, 230, 305, 405, 370, 405, 455, 420],
[405, 370, 335, 335, 230, 405, 120, 195, 195, 195, 260, 260],
[480, 420, 405, 405, 305, 120, 480, 120, 105, 120, 165, 165],
[540, 520, 480, 480, 405, 195, 120, 540, 105, 105, 165, 165],
[540, 480, 455, 455, 370, 195, 105, 105, 540, 45, 105, 105],
[540, 520, 480, 480, 405, 195, 120, 105, 45, 540, 105, 105],
[600, 540, 540, 540, 455, 260, 165, 165, 105, 105, 600, 45],
[600, 540, 520, 520, 420, 260, 165, 165, 105, 105, 45, 600],
],
'kmo-europe': [
[260, 65, 165, 195, 225, 260, 260],
[105, 225, 105, 120, 165, 195, 225],
[165, 120, 165, 65, 105, 120, 165],
[195, 120, 65, 195, 65, 105, 120],
[225, 165, 105, 65, 225, 65, 105],
[260, 195, 120, 105, 65, 260, 65],
[260, 225, 165, 120, 105, 65, 260],
],
'kmo-asia': [
[600, 65, 105, 120],
[65, 560, 65, 105],
[105, 65, 530, 105],
[120, 105, 105, 490],
],
};
const ROAD_NAMES = { kco: 'Kuzey Çevre Otoyolu', 'kmo-europe': 'Kuzey Marmara Otoyolu', 'kmo-asia': 'Kuzey Marmara Otoyolu', o3: 'Avrupa Otoyolu (O-3)', o4: 'Anadolu Otoyolu (O-4)' };
export function kgmFare(road, km) {
if (road === 'o3') return km < 10 ? 40 : km < 30 ? 49 : km < 40 ? 59 : 73;
return km < 10 ? 40 : km < 60 ? 49 : 73;
}
const MIN_KGM_M = 2000;
const DAY = 86400;
const hourOf = (t) => Math.floor((((t % DAY) + DAY) % DAY) / 3600);
const metres = ([la1, lo1], [la2, lo2]) => Math.hypot((lo2 - lo1) * Math.cos((la1 * Math.PI) / 180) * 111320, (la2 - la1) * 110574);
const nearestGate = (road, p) => {
let best = -1;
let bd = Infinity;
GATES[road].forEach(([, lat, lng], i) => {
const d = metres(p, [lat, lng]);
if (d < bd) {
bd = d;
best = i;
}
});
return best;
};
export function pieceFares(pieces) {
const out = [];
let sgs = 0;
for (const p of pieces) {
if (p.sgs) {
sgs += p.sgs;
continue;
}
if (p.road === 'bridge') out.push({ name: CROSSING_NAMES[p.crossing], fare: TOLLS.bridge });
else if (p.road === 'tunnel') out.push({ name: CROSSING_NAMES[4], fare: hourOf(p.at) < 5 ? TOLLS.tunnelNight : TOLLS.tunnel });
else if (p.road === 'o3' || p.road === 'o4') {
if (p.metres >= MIN_KGM_M) out.push({ name: ROAD_NAMES[p.road], fare: kgmFare(p.road, p.metres / 1000) });
}
else if (GATES[p.road]) {
const on = nearestGate(p.road, p.from);
const off = nearestGate(p.road, p.to);
const fare = on === off ? (p.crossing === 3 ? TOLLS.yss : 0) : FARES[p.road][on][off];
if (fare) out.push({ name: p.crossing === 3 ? `${CROSSING_NAMES[3]} – ${ROAD_NAMES.kco}` : ROAD_NAMES[p.road], fare, gates: on === off ? null : [GATES[p.road][on][0], GATES[p.road][off][0]] });
}
}
if (sgs > 0) out.push({ name: 'SGS', fare: sgs, sgs: true });
return out;
}
