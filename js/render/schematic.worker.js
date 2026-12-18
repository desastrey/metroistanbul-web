// Web Worker for the schematic map (schematic.js): lays the diagram out away from the page,
// so the map keeps moving meanwhile. Gets what schematicLayout reads of the network
// (schematicInput), posts back the station positions as [id, { x, y }] pairs.

import { schematicLayout } from './schematic.js';

self.addEventListener('message', ({ data }) => {
  try {
    self.postMessage({ pos: [...schematicLayout(data)] });
  } catch (err) {
    self.postMessage({ error: String(err?.message ?? err) });
  }
});
