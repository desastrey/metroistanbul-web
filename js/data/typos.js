export function wordsOf(keys) {
const words = new Map();
for (const key of keys) for (const w of key.split(' ')) if (w) words.set(w, (words.get(w) ?? 0) + 1);
return words;
}
const rows = [new Uint8Array(40), new Uint8Array(40), new Uint8Array(40)];
export function wrongLetters(typed, w, most, open = false) {
const n = typed.length;
const m = Math.min(w.length, open ? n + most : w.length);
if (Math.abs(n - m) > most && !(open && m > n)) return Infinity;
if (n > 38 || m > 38) return Infinity;
let [before, last, row] = rows;
for (let j = 0; j <= m; j++) last[j] = j;
for (let i = 1; i <= n; i++) {
row[0] = i;
let least = i;
for (let j = 1; j <= m; j++) {
let d = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (typed[i - 1] === w[j - 1] ? 0 : 1));
if (i > 1 && j > 1 && typed[i - 1] === w[j - 2] && typed[i - 2] === w[j - 1]) d = Math.min(d, before[j - 2] + 1);
row[j] = d;
if (d < least) least = d;
}
if (least > most) return Infinity;
[before, last, row] = [last, row, before];
}
let d = last[m];
if (open) for (let j = 0; j < m; j++) d = Math.min(d, last[j]);
return d > most ? Infinity : d;
}
const CHOICES = 3;
const TRIES = 8;
export function meant(q, lists) {
const has = (w) => lists.some((words) => words.has(w));
let typed = q.split(' ');
for (let i = 0; i < typed.length - 1; i++) {
const both = typed[i] + typed[i + 1];
if (has(both)) typed.splice(i, 2, both);
}
typed = typed.flatMap((w) => {
if (w.length < 7 || has(w)) return [w];
for (let cut = 3; cut <= w.length - 3; cut++) if (has(w.slice(0, cut)) && has(w.slice(cut))) return [w.slice(0, cut), w.slice(cut)];
return [w];
});
const choices = [];
for (const [i, w] of typed.entries()) {
const near = has(w) || w.length < 4 || /\d/.test(w) ? [w] : nearest(w, lists, i === typed.length - 1);
if (!near.length) return [];
choices.push(near);
}
let out = [[]];
for (const near of choices) out = near.flatMap((w) => out.map((o) => [...o, w])).slice(0, TRIES);
return out.map((o) => o.join(' ')).filter((x) => x !== q);
}
function nearest(typed, lists, open) {
const most = typed.length >= 7 ? 2 : 1;
const found = new Map();
lists.forEach((words, k) => {
for (const [w, count] of words) {
if (w.length < 3 || w.length < typed.length - most || (!open && w.length > typed.length + most) || found.has(w)) continue;
let d = wrongLetters(typed, w, most);
if (d === Infinity && open && w.length > typed.length) d = wrongLetters(typed, w, most, true) + 0.7;
if (d === Infinity) continue;
found.set(w, [d + (k ? 0.5 : 0) + (w[0] === typed[0] ? 0 : 0.3), count]);
}
});
return [...found].sort((a, b) => a[1][0] - b[1][0] || b[1][1] - a[1][1]).slice(0, CHOICES).map(([w]) => w);
}
