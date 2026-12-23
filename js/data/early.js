export const AS_PRELOADED = { mode: 'no-cors', credentials: 'include' };
const asked = new Map();
export function ask(url) {
const got = fetch(url, AS_PRELOADED)
.then((res) => (res.ok ? res.json() : null))
.catch(() => null);
asked.set(url, got);
return got;
}
export function given(url) {
const got = asked.get(url) ?? null;
asked.delete(url);
return got;
}
