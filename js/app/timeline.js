import { createHistoryLayer } from '../render/historyLayer.js';
import { t as tr } from '../ui/i18n.js';
import { playIntro } from '../ui/intro.js';
import { createTimeline } from '../ui/timeline.js';
import { svg, wrap } from './page.js';
export function createTimelineView(hub) {
const {
bounds, draw, frame, inYear, map, network, pastYear, setSchematic, showToast, updateCrowding, writeLink, years,
} = hub;
const historyLayer = createHistoryLayer(svg, bounds.project);
const timelineEl = document.getElementById('timeline');
const timeline = createTimeline(timelineEl, {
years,
simulated: pastYear,
compute: inYear,
onPreview: (net) => {
historyLayer.show(net);
wrap.classList.toggle('history-preview', Boolean(net));
},
onOpen: (open) => {
wrap.classList.toggle('has-timeline', open);
document.getElementById('history-toggle').setAttribute('aria-pressed', String(open));
if (open && hub.schematicOn) setSchematic(false);
},
onCommit: (year) => {
writeLink();
const p = new URLSearchParams(location.hash.slice(1));
if (year) p.set('year', String(year));
else p.delete('year');
p.delete('open');
showToast(year ? tr('Building the network of {year}…', { year }) : tr('Back to today’s network…'));
location.hash = p.toString().replaceAll('%2F', '/').replaceAll('%2C', ',');
location.reload();
},
});
document.getElementById('history-toggle').addEventListener('click', () => timeline.toggle());
window.addEventListener('keydown', (e) => {
if ((e.key === 'y' || e.key === 'Y') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
e.preventDefault();
timeline.toggle();
}
});
if (pastYear) timeline.open();
const intro = () => playIntro({ svg, wrap, map, lines: network.lines });
window.addEventListener('keydown', (e) => {
if ((e.key === 'h' || e.key === 'H') && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) intro();
});
updateCrowding();
draw();
hub.panel.refresh();
requestAnimationFrame(frame);
performance.mark('mi:ready');
}
