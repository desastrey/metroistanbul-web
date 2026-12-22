// Web Worker for the estimates in estimates.js: gets the page's data once ("setup"), then
// runs each estimate asked for and posts back its result (and progress, for suggestions).

import { setCalendar, setCalendarMonth } from './calendar.js';
import { createEstimateState, runEstimate, SAMPLES } from './estimates.js';

let state = null;
const STEP = 0.02; // progress is posted in steps this big

self.addEventListener('message', async ({ data: m }) => {
  if (m.type === 'setup') {
    state = createEstimateState(m.setup);
    return;
  }
  if (m.type !== 'run') return;
  setCalendar(m.calendar.monday, m.calendar.list); // (which days are holidays, and the month)
  setCalendarMonth(m.calendar.month);
  try {
    let posted = 0;
    const result = await runEstimate(state, m.kind, m.args, {
      samples: SAMPLES.worker,
      onProgress: (p) => {
        if (p - posted < STEP && p < 1) return;
        posted = p;
        self.postMessage({ id: m.id, type: 'progress', p });
      },
    });
    self.postMessage({ id: m.id, type: 'done', result });
  } catch (err) {
    self.postMessage({ id: m.id, type: 'error', message: String(err?.message ?? err) });
  }
});
