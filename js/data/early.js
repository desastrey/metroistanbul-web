// The files the app starts with, which index.html preloads: how they are to be asked for, and those the
// first map (js/first.js) has asked for already, ahead of the loaders (loader.js, timetables.js).

// A browser hands over what it has preloaded only to a request just like that, and Safari compares the
// headers too: with the usual `crossorigin` on the preload and a plain fetch() here it asked for all the
// data again, behind every module.
export const AS_PRELOADED = { mode: 'no-cors', credentials: 'include' };

const asked = new Map(); // url -> its JSON, or null (promised)
export function ask(url) {
  const got = fetch(url, AS_PRELOADED)
    .then((res) => (res.ok ? res.json() : null))
    .catch(() => null);
  asked.set(url, got);
  return got;
}
// What was asked for, handed over once.
export function given(url) {
  const got = asked.get(url) ?? null;
  asked.delete(url);
  return got;
}
