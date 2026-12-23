// Reminders at a moment of the simulation clock: "time to leave", "get off at the next stop".
//
// Each one fires once, when the clock reaches it: a notification from the browser if it may
// show them (asked the first time a reminder is set), a vibration on a phone, and always a
// banner over the map that stays until closed or a minute has passed. A reminder the clock
// jumps well past (more than LATE_DROP) is dropped without a word.
//
// The clock is simulated, so a reminder means real time only when the clock runs at the real
// time in Istanbul (Near me, or "Use the real time"). Then a timer is set for it too: the page
// draws nothing in a background tab, so the clock would not reach it there.
//
// createReminders({ clock, t, wrap }) -> { add({ key, at, title, body, fired() }), remove(key),
//   removeWhere(prefix), get(key), notify(title, body), tick(), ask() }

const LATE_DROP = 10 * 60; // s of simulated time
const BANNER_MS = 60_000;

export function createReminders({ clock, t: tr, wrap }) {
  const list = new Map(); // key -> { key, at, title, body }
  let timer = null;

  // ---- Banner over the map ----
  const banner = document.createElement('div');
  banner.className = 'reminder-pop';
  banner.hidden = true;
  banner.setAttribute('role', 'alert');
  wrap.append(banner);
  let bannerTimer = null;
  banner.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="close"]')) banner.hidden = true;
  });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function notify(title, body = '') {
    banner.innerHTML = `<span class="rp-icon" aria-hidden="true">🔔</span><div class="rp-text"><strong>${esc(title)}</strong>${body ? `<span>${esc(body)}</span>` : ''}</div><button type="button" data-act="close" aria-label="${esc(tr('Close'))}">✕</button>`;
    banner.hidden = false;
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => (banner.hidden = true), BANNER_MS);
    navigator.vibrate?.([200, 100, 200]);
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, { body, tag: title, icon: 'icons/icon-192.png' });
      } catch {
        // (some browsers only show them from a service worker: the banner is there anyway)
      }
    }
  }

  // Asked once, from the click that set a reminder (browsers want a click first).
  function ask() {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }

  function fire(r) {
    list.delete(r.key);
    notify(r.title, r.body);
    r.fired?.();
  }

  function tick() {
    const now = clock.time;
    for (const r of [...list.values()]) {
      if (now < r.at) continue;
      if (now - r.at > LATE_DROP) list.delete(r.key);
      else fire(r);
    }
    arm();
  }

  // A timer for the next one, while the clock runs at real speed (see above).
  let armedFor = null;
  function arm() {
    const next = [...list.values()].sort((a, b) => a.at - b.at)[0];
    const live = clock.playing && clock.speed === 1;
    const want = next && live ? `${next.key}@${Math.round(next.at - clock.time)}` : null;
    // (re-armed only when the wait changes by more than a few seconds)
    if (want && armedFor && armedFor.key === next.key && Math.abs(armedFor.due - (performance.now() + (next.at - clock.time) * 1000)) < 5000) return;
    clearTimeout(timer);
    timer = null;
    armedFor = null;
    if (!want) return;
    const ms = Math.max(0, (next.at - clock.time) * 1000);
    armedFor = { key: next.key, due: performance.now() + ms };
    timer = setTimeout(() => {
      armedFor = null;
      if (list.get(next.key) === next) fire(next);
      arm();
    }, ms);
  }

  return {
    add(r) {
      list.set(r.key, r);
      arm();
    },
    remove(key) {
      list.delete(key);
      arm();
    },
    removeWhere(prefix) {
      for (const key of [...list.keys()]) if (key.startsWith(prefix)) list.delete(key);
      arm();
    },
    get: (key) => list.get(key) ?? null,
    notify,
    tick,
    ask,
  };
}
