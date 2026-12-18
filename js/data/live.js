// Metro İstanbul's lines right now: what it says is wrong on which line, and its announcements.
// Real, unlike the simulation, which doesn't follow the day's faults.
//
// From the open service behind Metro İstanbul's mobile app (no key; any page may ask). Two
// short questions, with nothing about the visitor in them: GetServiceStatuses (only the lines
// with something wrong, a sentence each) and GetAnnouncements. Both are in Turkish only.
// Asked when the page opens and every REFRESH while it is in view; an answer is kept for the
// browser session, so the page loading again doesn't ask again. The service isn't documented
// and may change or go: without an answer the app goes on without it, and one older than KEEP
// isn't shown any more.
//
// createLive(onChange) -> {
//   state(): 'asking' (no answer yet) | 'ok' | 'none' (couldn't be reached)
//   now(): { at (ms), lines: [{ line: 'M7', text, since: Date | null }], the latest first,
//            news: [{ id, title, text: [paragraphs], date: Date | null, lines: ['M2'] }] } | null
// }
// onChange() is called when either changes.

const API = 'https://api.ibb.gov.tr/MetroIstanbul/api/MetroMobile/V2/';
const REFRESH = 5 * 60 * 1000;
const KEEP = 30 * 60 * 1000;
const TIMEOUT = 15 * 1000;
const STORE = 'metroistanbul.live';
const MAX_NEWS = 12;

async function get(path) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT);
  try {
    const res = await fetch(API + path, { signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const answer = await res.json();
    if (!answer?.Success || !Array.isArray(answer.Data)) throw new Error('not the answer expected');
    return answer.Data;
  } finally {
    clearTimeout(timer);
  }
}

// "2026-12-18T10:28:39.893", Istanbul's time, as ms; null if it isn't one.
const timeOf = (s) => {
  const ms = Date.parse(`${String(s ?? '').slice(0, 19)}+03:00`);
  return Number.isNaN(ms) ? null : ms;
};
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// The service's HTML as plain paragraphs: its markup never reaches the page.
export function paragraphs(html) {
  const { body } = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  for (const el of body.querySelectorAll('script, style')) el.remove();
  // (Line breaks in the source only wrap its text: the ones put in here are the real ones.)
  const texts = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) texts.currentNode.data = texts.currentNode.data.replace(/\s+/g, ' ');
  for (const el of body.querySelectorAll('br')) el.replaceWith('\n');
  for (const el of body.querySelectorAll('li')) el.prepend('• ');
  for (const el of body.querySelectorAll('p, li, div, tr, h1, h2, h3, h4, h5')) el.append('\n');
  return body.textContent.split('\n').map(tidy).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

// The lines an announcement is about: those named in its title, else in its text.
const CODE = /(?<![\p{L}\p{N}])(M1A|M1B|M\d{1,2}|TF\d|T\d|F\d)(?![\p{L}\p{N}])/gu;
const linesIn = (s) => [...new Set([...s.matchAll(CODE)].map((m) => m[1]))];

export function readStatuses(data) {
  return data
    .filter((x) => x?.IsActive !== false && tidy(x?.LineName) && tidy(x?.Description))
    .map((x) => ({ line: tidy(x.LineName).toUpperCase(), text: paragraphs(x.Description).join(' '), since: timeOf(x.UpdateDate) }))
    .sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
}

export function readNews(data) {
  return data
    .filter((x) => tidy(x?.Title))
    .map((x) => {
      const title = tidy(x.Title);
      const text = paragraphs(x.Content);
      const named = linesIn(title);
      return { id: x.Id, title, text, date: timeOf(x.StartDate), lines: named.length ? named : linesIn(text.join(' ')) };
    })
    .sort((a, b) => (b.date ?? 0) - (a.date ?? 0))
    .slice(0, MAX_NEWS);
}

export function createLive(onChange = () => {}) {
  let last = null; // { at, lines, news }: the last answer
  let asked = -Infinity; // when the service was last asked (ms)
  let asking = false;
  let shown = ''; // what onChange was last called for
  try {
    last = JSON.parse(sessionStorage.getItem(STORE));
    if (last) asked = last.at;
  } catch {
    // No session storage: ask.
  }

  const now = () => (last && Date.now() - last.at < KEEP ? last : null);
  const state = () => (now() ? 'ok' : asked === -Infinity || asking ? 'asking' : 'none');
  const changed = () => {
    const is = state() + JSON.stringify(now());
    if (is === shown) return;
    shown = is;
    onChange();
  };

  async function ask() {
    if (asking || document.hidden || Date.now() - asked < REFRESH) return changed();
    asking = true;
    asked = Date.now();
    try {
      // (No announcements is no reason not to show the lines: the last ones stay.)
      const [statuses, news] = await Promise.all([get('GetServiceStatuses'), get('GetAnnouncements/tr').catch(() => null)]);
      last = { at: Date.now(), lines: readStatuses(statuses), news: news ? readNews(news) : (last?.news ?? []) };
      try {
        sessionStorage.setItem(STORE, JSON.stringify(last));
      } catch {
        // Not kept: asked again the next time the page loads.
      }
    } catch (err) {
      console.info('Metro İstanbul’s live line status is not available:', err.message);
    }
    asking = false;
    changed();
  }
  setInterval(ask, 60 * 1000);
  document.addEventListener('visibilitychange', ask);
  window.addEventListener('online', () => {
    if (!now()) asked = 0;
    ask();
  });
  ask();

  return { now, state };
}
