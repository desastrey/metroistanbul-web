// Web Worker for the streets to walk along (walkgraph.js): reads data/walkgraph.bin (sent
// as an ArrayBuffer) away from the page and sends the graph back, its typed arrays moved,
// not copied; null if the file isn't one.

import { readWalkGraph } from './walkgraph.js';

self.addEventListener('message', ({ data }) => {
  const g = readWalkGraph(data);
  self.postMessage(g, g ? Object.values(g).filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer) : []);
});
