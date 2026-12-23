import { readRoadGraph } from './roadgraph.js';
self.addEventListener('message', ({ data }) => {
const g = readRoadGraph(data);
self.postMessage(g, g ? Object.values(g).filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer) : []);
});
