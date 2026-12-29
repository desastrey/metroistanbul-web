import { wordsOf } from './typos.js';
const TR_FOLD = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c', â: 'a' };
const plain = (s) => s.replace(/[ıİşŞğĞüÜöÖçÇâ]/g, (c) => TR_FOLD[c]).toLowerCase();
export const fold = (s) => plain(s).replace(/[^a-z0-9]+/g, ' ').trim();
export const NO_MATCH = Infinity;
export const matchScore = (key, words, q) => (key === q ? -0.5 : key.startsWith(q) ? 0 : (words ?? key.split(' ')).some((w) => w.startsWith(q)) ? 1 : key.includes(q) ? 2 : NO_MATCH);
const KIND_RANK = { mall: 0, university: 1, hospital: 2, museum: 3, sight: 4, venue: 5, park: 6, square: 7, pier: 8, area: 9, street: 10 };
export function readPlaces(buffer) {
const [names, count, headBytes, nameBytes] = new Uint32Array(buffer, 0, 4);
let at = 16;
const list = (Kind, n) => {
const a = new Kind(buffer, at, n);
at += a.byteLength;
return a;
};
const lat = list(Uint16Array, count);
const low = list(Uint16Array, count);
const high = list(Uint8Array, count);
const kind = list(Uint8Array, count);
const district = list(Uint8Array, count);
const each = list(Uint8Array, names);
const utf8 = new TextDecoder();
const head = JSON.parse(utf8.decode(list(Uint8Array, headBytes)));
const text = utf8.decode(list(Uint8Array, nameBytes));
const rank = head.kinds.map((k) => KIND_RANK[k]);
const keys = `\n${plain(text).replace(/[^a-z0-9\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()}\n`;
const starts = (s, from) => {
const out = new Uint32Array(names + 1);
let p = from;
for (let i = 0; i < names; i++) {
out[i] = p;
p = s.indexOf('\n', p) + 1;
if (!p) p = s.length + 1;
}
out[names] = p;
return out;
};
const keyAt = starts(keys, 1);
const nameAt = starts(text, 0);
const first = new Uint32Array(names + 1);
for (let i = 0; i < names; i++) first[i + 1] = first[i] + each[i];
const lineOf = (p) => {
let [lo, hi] = [0, names - 1];
while (lo < hi) {
const mid = (lo + hi + 1) >> 1;
if (keyAt[mid] <= p) lo = mid;
else hi = mid - 1;
}
return lo;
};
const latOf = (i) => (head.lat + lat[i]) / 1e5;
const lngOf = (i) => (head.lng + low[i] + high[i] * 65536) / 1e5;
const placeOf = (i, line) => ({
name: text.slice(nameAt[line], nameAt[line + 1] - 1),
kind: head.kinds[kind[i]],
lat: latOf(i),
lng: lngOf(i),
district: head.districts[district[i]],
key: keys.slice(keyAt[line], keyAt[line + 1] - 1),
});
let words = null;
return {
count,
words: () => (words ??= wordsOf(keys.trim().split('\n'))),
find(q, most) {
if (!q) return [];
const oneWord = !q.includes(' ');
const best = [];
const before = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
let p = keys.indexOf(q);
while (p >= 0) {
const line = lineOf(p);
const end = keyAt[line + 1] - 1;
let score = 2;
for (; p >= 0 && p < end; p = keys.indexOf(q, p + 1)) {
if (p === keyAt[line]) score = p + q.length === end ? -0.5 : 0;
else if (oneWord && keys[p - 1] === ' ') score = Math.min(score, 1);
if (score < 1) break;
}
const long = nameAt[line + 1] - 1 - nameAt[line];
for (let i = first[line]; i < first[line + 1]; i++) {
const one = [score, rank[kind[i]], long, i, line];
if (best.length === most && before(one, best[most - 1]) >= 0) continue;
let k = best.length;
while (k > 0 && before(one, best[k - 1]) < 0) k--;
best.splice(k, 0, one);
if (best.length > most) best.pop();
}
p = keys.indexOf(q, end);
}
return best.map(([score, , , i, line]) => ({ place: placeOf(i, line), score }));
},
districtAt(point) {
let best = 0.0004;
let found = -1;
for (let i = 0; i < count; i++) {
const dx = (lngOf(i) - point.lng) * 0.755;
const dy = latOf(i) - point.lat;
const d = dx * dx + dy * dy;
if (d < best) [best, found] = [d, i];
}
return found < 0 ? null : head.districts[district[found]];
},
};
}
