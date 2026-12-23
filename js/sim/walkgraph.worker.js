import { readWalkGraph } from './walkgraph.js';
self.addEventListener('message', ({ data }) => {
const g = readWalkGraph(data);
self.postMessage(g, g ? Object.values(g).filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer) : []);
});
