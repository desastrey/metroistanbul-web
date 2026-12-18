// Web Worker for the roads a car drives on (roadgraph.js): reads data/roadgraph.bin (sent as
// an ArrayBuffer) away from the page and sends the graph back, its typed arrays moved, not
// copied; null if the file isn't one.

import { readRoadGraph } from './roadgraph.js';

self.addEventListener('message', ({ data }) => {
  const g = readRoadGraph(data);
  self.postMessage(g, g ? Object.values(g).filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer) : []);
});
