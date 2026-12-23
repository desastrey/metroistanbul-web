import { dayKey } from '../sim/calendar.js';
import { t as tr } from '../ui/i18n.js';
import { formatCount } from '../ui/labels.js';
import { DAY } from './page.js';
import { expose } from '../share.js';
export function createCritical(hub) {
expose(hub, {
get critShown() { return critShown; },
get critical() { return critical; },
get crossings() { return crossings; },
});
const {
bounds, clock, closedNowAll, estimate, frameBox, geometry, LINE_MIN_SPAN, map, network, setClosures,
} = hub;
const CRIT_LIMITS = [5000, 15000, 40000, 80000];
const critLegend = document.getElementById('critical-legend');
const critRuns = new Map();
let critShown = null;
const dayKind = () => dayKey(Math.floor(clock.time / DAY));
const critKey = (s) => `${s.code}|${s.k}`;
function critPoints(s) {
const line = network.lines.find((l) => l.code === s.code);
const track = line && geometry.geo.track.get(line)?.[s.k];
if (track) return track;
return [s.a, s.b].map((id) => geometry.geo.pos.get(id)).filter(Boolean).map((p) => [p.x, p.y]);
}
const critical = {
limits: CRIT_LIMITS,
state: () => critRuns.get(dayKind()) ?? { status: 'idle', progress: 0, result: null },
run(onChange) {
const key = dayKind();
let run = critRuns.get(key);
if (!run) {
run = { status: 'running', progress: 0, result: null, onChange: null };
critRuns.set(key, run);
const dayStart = Math.floor(clock.time / DAY) * DAY;
estimate('critical', { dayStart }, (p) => {
run.progress = p;
run.onChange?.(run);
}).then((r) => {
run.status = r ? 'done' : 'failed';
run.result = r;
if (r) critical.show(r);
run.onChange?.(run);
});
}
run.onChange = onChange ?? run.onChange;
return run;
},
shown: () => critShown,
show(result, focus = null) {
critShown = result ? { result, focus } : null;
if (result && crossings.shown) {
crossings.show(null);
hub.panel?.crossMapOff();
}
if (result && hub.accessShown) hub.accessMapCtl.show(null);
map.showCritical(
result ? result.stretches.map((s) => ({ key: critKey(s), pts: critPoints(s), level: CRIT_LIMITS.filter((x) => s.hours >= x).length })).filter((it) => it.pts.length > 1) : null,
focus,
);
critLegend.hidden = !result;
},
focus(result, s) {
critical.show(result, critKey(s));
const pts = critPoints(s);
const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
for (const [x, y] of pts) {
b.minX = Math.min(b.minX, x);
b.maxX = Math.max(b.maxX, x);
b.minY = Math.min(b.minY, y);
b.maxY = Math.max(b.maxY, y);
}
for (const [lo, hi] of [['minX', 'maxX'], ['minY', 'maxY']]) {
const grow = Math.max(0, LINE_MIN_SPAN - (b[hi] - b[lo])) / 2;
b[lo] -= grow;
b[hi] += grow;
}
frameBox(b);
},
close: (s) => setClosures([...closedNowAll, { line: s.code.replace(/P\d+$/, ''), a: s.a, b: s.b }]),
};
{
const ticks = critLegend.querySelector('.crit-ticks');
ticks.replaceChildren(...CRIT_LIMITS.map((x, i) => Object.assign(document.createElement('span'), { textContent: String(x / 1000), style: `left: ${(i + 1) * 20}%` })));
critLegend.querySelector('.crit-off').addEventListener('click', () => {
critical.show(null);
if (hub.panel.view().kind === 'overview') hub.panel.show({ kind: 'overview' });
});
}
const flowLegend = document.getElementById('flow-legend');
const crossings = {
shown: false,
show(items, perHour = true) {
crossings.shown = Boolean(items);
if (items && critShown) critical.show(null);
if (items && hub.accessShown) hub.accessMapCtl.show(null);
const most = Math.max(1, ...(items ?? []).map((f) => f.n));
map.showFlows(
items?.map((f) => ({ a: bounds.project(f.from.lng, f.from.lat), b: bounds.project(f.to.lng, f.to.lat), share: f.n / most, dir: f.dir, title: f.title })) ?? null,
);
flowLegend.hidden = !items;
if (items) {
const n = formatCount(Math.round(most / 100) * 100);
flowLegend.querySelector('.flow-scale').textContent = tr(perHour ? 'Widest: {n} an hour' : 'Widest: {n} people', { n });
}
},
};
flowLegend.querySelector('.crit-off').addEventListener('click', () => {
crossings.show(null);
hub.panel.crossMapOff();
});
}
