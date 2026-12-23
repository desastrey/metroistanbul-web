// Minimal binary heap of [key, item].
export function createHeap() {
  const a = [];
  return {
    get size() {
      return a.length;
    },
    clear() {
      a.length = 0;
    },
    forEach(fn) {
      for (const entry of a) fn(entry[1]);
    },
    push(key, item) {
      const entry = [key, item];
      let i = a.length;
      a.push(entry);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (a[p][0] <= key) break;
        a[i] = a[p];
        i = p;
      }
      a[i] = entry;
    },
    peek: () => a[0][0],
    pop() {
      const top = a[0];
      const last = a.pop();
      const n = a.length;
      if (n) {
        const key = last[0];
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          if (l >= n) break;
          const m = l + 1 < n && a[l + 1][0] < a[l][0] ? l + 1 : l;
          if (a[m][0] >= key) break;
          a[i] = a[m];
          i = m;
        }
        a[i] = last;
      }
      return top[1];
    },
  };
}
