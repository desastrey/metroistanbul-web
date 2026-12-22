// What a fault announced by Metro İstanbul (data/live.js) closes, read from its sentence in
// Turkish ("Yenikapı – Taksim arasında seferler yapılamamaktadır"): a guess for trying it in the
// simulation, where the stretch can be changed before it is closed (ui/sidePanel.js).
//
// readFault(text, stations) -> { kind, a, b }
//   stations: the line's, in order ([{ id, name }]); a, b: the stations the closure runs between
//   (its first and last for the whole line), or the same one twice for a closed station
//   kind: 'stretch' (no trains between a and b: said so, or trains said to run only on the rest),
//         'station' (one station closed or passed), 'line' (the whole line shut),
//         'late' (running, but late or with gaps), 'unknown' (nothing about where)

const LETTERS = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
// Lower case without Turkish letters, one space between words: "4.Levent’te" -> " 4 levent te ".
const plain = (s) => ` ${String(s ?? '').toLocaleLowerCase('tr').normalize('NFC').replace(/[çğıöşüâîû]/g, (c) => LETTERS[c]).replace(/[^a-z0-9]+/g, ' ').trim()} `;

const STOPPED = /yapila?mama|yapilami?yor|yapilmiyor|durdur|durmus|kapali|kapatil|kapanm|iptal|veril(e)?mem|verilmiyor|veremi|veremem|vermem|calismam|calismiyor|isletil(e)?mem|isletilmiyor/;
const PASSED = /durmadan|durmamakta|durmuyor|durmayacak/;
const RUNS = /yapilmakta|yapiliyor|yapilacak|duzenlen|devam e|surdurul|saglan|isletilmekte|isletiliyor|calismakta|calisiyor|hizmet veri/;
const LATE = /gecik|aksama|aksiyor|seyrek|yavas|aralikl/;

// The line's stations named in the text, in the order they are named: [{ i (on the line), at, end }].
function named(text, stations) {
  const found = [];
  const taken = [];
  const names = stations.map((s, i) => ({ i, name: plain(s.name).trim() })).filter((x) => x.name).sort((x, y) => y.name.length - x.name.length);
  for (const { i, name } of names) {
    for (let at = text.indexOf(` ${name} `); at >= 0; at = text.indexOf(` ${name} `, at + 1)) {
      const end = at + name.length + 1;
      if (taken.some(([a, b]) => at < b && end > a)) continue; // ("Levent" in "4.Levent")
      taken.push([at, end]);
      found.push({ i, at, end });
    }
  }
  return found.sort((x, y) => x.at - y.at);
}
// Which of two things a piece of text says first: true, false, or null for neither.
function first(text, yes, no) {
  const a = text.search(yes);
  const b = text.search(no);
  if (a < 0 && b < 0) return null;
  return b < 0 || (a >= 0 && a < b);
}

// How many minutes late the trains are said to be ("10 dakika gecikme"), or null. (Not "10 dakika
// arayla": that is how often they run.)
export function readDelay(text) {
  const m = plain(text).match(/ (\d{1,2}) (?:dk|dakika)(?:lik|ya varan|ya kadar)?(?: [a-z]+)? (?:gecik|rotar)/);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

export function readFault(text, stations) {
  const s = plain(text);
  const last = stations.length - 1;
  const out = (kind, i = 0, j = last) => ({ kind, a: stations[Math.min(i, j)].id, b: stations[Math.max(i, j)].id });
  const all = named(s, stations);

  // "A – B arası(nda)": what is said of it comes after, before the next one.
  const pairs = [];
  const between = [...s.matchAll(/ aras/g)].map((m) => m.index);
  between.forEach((at, n) => {
    const two = all.filter((x) => x.at < at && x.at >= (between[n - 1] ?? 0)).slice(-2);
    if (two.length < 2 || two[0].i === two[1].i) return;
    const said = s.slice(at, between[n + 1] ?? s.length);
    const [i, j] = [two[0].i, two[1].i].sort((x, y) => x - y);
    pairs.push({ i, j, shut: first(said, STOPPED, RUNS), late: LATE.test(said) });
  });
  const shut = pairs.find((p) => p.shut);
  if (shut) return out('stretch', shut.i, shut.j);
  // Trains only there: shut is the longest stretch left over.
  const open = pairs.filter((p) => p.shut === false && !p.late).sort((x, y) => x.i - y.i);
  if (open.length) {
    const gaps = [];
    let from = 0;
    for (const p of open) {
      if (p.i > from) gaps.push([from, p.i]);
      from = Math.max(from, p.j);
    }
    if (from < last) gaps.push([from, last]);
    if (gaps.length) return out('stretch', ...gaps.sort((x, y) => y[1] - y[0] - (x[1] - x[0]))[0]);
  }
  if (pairs.length) return out(pairs[0].late ? 'late' : 'stretch', pairs[0].i, pairs[0].j);
  const stations1 = new Set(all.map((x) => x.i));
  if (stations1.size === 1 && (PASSED.test(s) || first(s.slice(all[0].end), STOPPED, RUNS))) return out('station', all[0].i, all[0].i);
  if (LATE.test(s) && !STOPPED.test(s)) return out('late');
  if (!stations1.size && STOPPED.test(s)) return out('line');
  return out(LATE.test(s) ? 'late' : 'unknown');
}
