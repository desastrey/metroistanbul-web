import { schematicLayout } from './schematic.js';
self.addEventListener('message', ({ data }) => {
try {
self.postMessage({ laid: schematicLayout(data) });
} catch (err) {
self.postMessage({ error: String(err?.message ?? err) });
}
});
