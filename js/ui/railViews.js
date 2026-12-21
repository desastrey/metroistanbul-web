import { createCab } from '../model/cab.js';
import { nextArrivals } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { t } from './i18n.js';
import { formatEta } from './labels.js';

const el = (tag, cls, text = '') => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
};
function button(cls, title, click) {
  const node = el('button', cls, title);
  node.type = 'button';
  node.onclick = click;
  return node;
}
function view(title, subtitle) {
  const dialog = el('dialog', 'rail-view');
  dialog.setAttribute('aria-label', title);
  const header = el('header', 'rv-head');
  header.append(el('strong', '', title), button('rv-exit', t('Close'), () => dialog.close()));
  const canvas = el('canvas', 'rv-scene');
  canvas.width = 1600;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  dialog.append(header, el('div', 'rv-note', subtitle), canvas);
  document.body.append(dialog);
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  function start(draw) {
    dialog.showModal();
    let last = performance.now();
    function frame(now) {
      if (!dialog.open) return;
      draw(Math.min(0.15, Math.max(0, now - last) / 1000));
      last = now;
      requestAnimationFrame(frame);
    }
    frame(last);
  }
  return { dialog, ctx, canvas, start };
}

function rect(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function label(c, text, x, y, size = 18) {
  c.fillStyle = '#fff';
  c.font = 'bold ' + size + 'px system-ui';
  c.fillText(text, x, y, 740);
}
function person(c, x, y, i) {
  rect(c, '#223148', x - 3, y - 10, 2, 10);
  rect(c, '#223148', x + 1, y - 10, 2, 10);
  rect(c, ['#dc6043', '#245a97', '#9d5695', '#097f75', '#cc8c28'][i % 5], x - 4, y - 19, 8, 12);
  c.fillStyle = i % 2 ? '#975f47' : '#eab584';
  c.beginPath();
  c.arc(x, y - 22, 3.7, 0, Math.PI * 2);
  c.fill();
}

function cutaway(c, station, svc, time, count, arrival, sinceDeparture) {
  const color = svc.line.color;
  rect(c, '#acccd9', 0, 0, 800, 320);
  for (let i = 0; i < 28; i++) {
    const h = 14 + (i * 13 % 30);
    rect(c, '#829fb1', i * 30, 46 - h, 28, h);
    for (let j = 0; j < 3; j++) rect(c, '#c8dce2', i * 30 + 4 + 8 * j, 51 - h, 4, 5);
  }
  rect(c, '#29384d', 0, 46, 800, 274);
  rect(c, '#e4e6df', 0, 58, 800, 80);
  rect(c, '#ccd7da', 0, 151, 800, 135);
  for (let x = 12; x < 800; x += 96) {
    rect(c, '#aebfc6', x, 151, 12, 135);
    rect(c, '#fafbe8', x + 21, 151, 58, 4);
  }
  rect(c, color, 0, 167, 800, 8);
  rect(c, '#11263c', 0, 7, 420, 38);
  label(c, svc.line.code + '   ' + station.name, 16, 34, 23);
  rect(c, '#152e42', 254, 65, 196, 30);
  label(c, t('Turnstiles'), 268, 87);
  for (let x = 280; x < 440; x += 36) {
    rect(c, '#4a6373', x, 114, 11, 24);
    rect(c, '#0bbc80', x, 110, 11, 5);
    rect(c, '#647986', x + 11, 120, 18, 3);
  }
  for (let i = 0; i < 22; i++) rect(c, '#526576', 507 + i * 11, 138 + i * 6, 12, 16);
  rect(c, '#14283a', 18, 183, 440, 34);
  label(c, '→ ' + svc.terminus.name, 32, 207, 21);
  const n = Math.min(60, count);
  for (let i = 0; i < Math.min(10, n); i++) {
    const x = (time * 26 + i * 79) % 750;
    person(c, x, 138 + Math.max(0, x - 507) * 6 / 11, i);
  }
  for (let i = 0; i < n; i++) person(c, 25 + (i * 139 % 660), 249 + (i * 7 % 24), i);
  rect(c, '#ffbc39', 0, 278, 800, 6);
  for (let i = 0; i < 800; i += 26) rect(c, '#0e1623', i, 300, 18, 20);
  rect(c, '#93a2aa', 0, 304, 800, 5);
  const departing = sinceDeparture >= 0 && sinceDeparture < 8;
  if (!departing && (!arrival || arrival.arriveIn > 10)) return;
  const offset = departing ? 800 * (sinceDeparture / 8) ** 2 : -800 * (Math.max(0, arrival.arriveIn) / 10) ** 2;
  const door = departing ? 0 : Math.max(0, Math.min(1, -arrival.arriveIn / 1.5, (arrival.departIn - 1) / 1.5));
  for (let i = 0; i < 4; i++) {
    const x = offset + i * 200;
    rect(c, '#172331', x + 14, 289, 164, 14);
    rect(c, '#eef2f3', x, 224, 196, 70);
    rect(c, color, x, 264, 196, 9);
    for (let j = 0; j < 4; j++) rect(c, '#2e4b5e', x + 10 + j * 29 + (j > 1 ? 60 : 0), 233, 24, 23);
    rect(c, color, x + 75, 230, 46, 62);
    rect(c, '#162633', x + 97 - door * 19, 230, 2 + door * 38, 62);
  }
}

export function railWays(services, station) {
  return services.filter((svc) => {
    const i = svc.stopIndex.get(station.id);
    return i !== undefined && svc.profile.stops[i].meters > 0;
  });
}

export function insideStation(station, ways, ctx) {
  const v = view(station.name, t('Illustrative layout · counts and arrivals from the simulation'));
  const select = el('select', 'rv-select');
  select.setAttribute('aria-label', t('Direction'));
  const groups = new Map();
  for (const svc of ways) {
    if (!groups.has(svc.dirKey)) groups.set(svc.dirKey, []);
    groups.get(svc.dirKey).push(svc);
  }
  for (const [key, group] of groups) {
    const names = [...new Set(group.map((s) => s.terminus.name))];
    select.add(new Option(group[0].line.code + ' → ' + names.join(' / '), key));
  }
  const board = el('div', 'rv-board');
  const gates = el('div', 'rv-note');
  const drive = button('rv-drive', t('Driver mode'), () => {
    v.dialog.close();
    driveTrain(current, current.stopIndex.get(station.id));
  });
  let current;
  v.canvas.before(select);
  v.dialog.append(board, gates, drive);
  let last, departure, direction;
  v.start(() => {
    const now = ctx.now();
    if (last === now && current?.dirKey === select.value) return;
    last = now;
    const group = groups.get(select.value);
    const first = group.flatMap((svc) => nextArrivals(svc, svc.stopIndex.get(station.id), now, 1).map((a) => ({ ...a, svc })))
      .sort((a, b) => a.departIn - b.departIn)[0];
    current = first?.svc ?? group[0];
    const count = ctx.passengers.waitingByService(station.id).find((q) => q.svcId === select.value)?.count ?? 0;
    if (direction !== select.value) departure = undefined;
    direction = select.value;
    if (first?.arriveIn <= 0) departure = now + first.departIn;
    cutaway(v.ctx, station, current, now, count, first, now - departure);
    const status = !first ? t('No departures') : first.arriveIn > 0 ? t('Arrives in {eta}', { eta: formatEta(first.arriveIn) })
      : t('Departs in {eta}', { eta: formatEta(first.departIn) });
    board.textContent = formatClock(now) + '   ·   ' + t('{n} waiting', { n: count }) + '   ·   ' + status;
    const names = ctx.siteOf(station.id)?.entrances.map(([, , ref, name]) => name || ref).filter(Boolean);
    gates.textContent = names?.length ? t('Nearby entrances') + ' · ' + names.join(' · ') : '';
  });
}

// Project trackside points in metres onto a cab windscreen.
function windscreen(c, cab, color, destination) {
  const { run } = cab;
  const left = cab.remaining();
  const zScale = (z) => 420 / z;
  const point = (x, y, z) => [400 + x * zScale(z), 145 + (1.85 - y) * zScale(z)];
  function face(fill, ...points) {
    c.fillStyle = fill;
    c.beginPath();
    for (const p of points) c.lineTo(...point(...p));
    c.closePath();
    c.fill();
  }
  rect(c, '#0a111b', 0, 0, 800, 320);
  for (let z = 118 - run.position % 6; z > 1; z -= 6) {
    const far = z + 6;
    const platform = z > left - 100 && z < left + 12;
    const s = zScale(z);
    for (const side of [-1, 1]) {
      const x = side * 3.3;
      const wall = platform ? side * 5 : x;
      face(platform ? '#bccdd1' : '#263342', [wall, 0, z], [wall, 5, z], [wall, 5, far], [wall, 0, far]);
      face(platform ? color : '#405267', [wall, 2, z], [wall, 2.3, z], [wall, 2.3, far], [wall, 2, far]);
      face('#fef7ca', [x, 3.6, z], [x, 3.7, z], [x, 3.7, z + 3], [x, 3.6, z + 3]);
      if (platform) {
        face('#819298', [side * 1.55, 1, z], [wall, 1, z], [wall, 1, far], [side * 1.55, 1, far]);
        face('#ffd661', [side * 1.6, 1, z], [side * 1.75, 1, z], [side * 1.75, 1, far], [side * 1.6, 1, far]);
      }
    }
    rect(c, '#526072', 400 - 3.3 * s, 145 - 2.15 * s, 6.6 * s, 0.08 * s);
    for (let d = far; d > z; d--) {
      const k = zScale(d);
      rect(c, '#3c4855', 400 - 1.22 * k, 145 + 1.85 * k, 2.44 * k, 0.08 * k);
    }
  }
  for (const x of [-0.72, 0.72]) face('#abc0cd', [x, 0, 120], [x + 0.08, 0, 120], [x + 0.08, 0, 3], [x, 0, 3]);
  if (left < 160 && left > -5) {
    const z = left + 11;
    const [x, y] = point(1.95, 2.3, z);
    const k = zScale(z);
    rect(c, '#eef4f7', x, y, k * 0.08, 1.3 * k);
    rect(c, '#ffb33d', x - k * 0.4, y - k * 0.4, k * 0.8, k * 0.8);
  }
  rect(c, '#101d2b', 0, 0, 800, 44);
  rect(c, color, 0, 42, 800, 4);
  label(c, destination, 22, 31, 26);
  rect(c, '#101d2b', 0, 281, 800, 39);
  rect(c, '#44546a', 22, 297, 756, 7);
  rect(c, '#6ae5c0', 22, 297, Math.min(756, 756 * run.position / run.distance), 7);
}

export function driveTrain(svc, index) {
  const v = view(t('Driver mode') + ' · ' + svc.line.code, t('Practice run · independent of the network clock'));
  const cab = createCab(svc, index);
  const { run } = cab;
  const stops = svc.profile.stops;
  const meters = el('div', 'rv-meters');
  const readings = [t('Speed'), t('To marker'), t('Braking distance'), t('Target time')].map((name) => {
    const box = el('div', '');
    const value = el('b', '');
    box.append(el('small', '', name), value);
    meters.append(box);
    return value;
  });
  const message = el('div', 'rv-message');
  const controls = el('div', 'rv-controls');
  const keys = { ArrowUp: 'power', ArrowDown: 'brake', ArrowRight: 'coast', d: 'doors', D: 'doors' };
  let paused = false;
  let rate = 1;
  const set = (action) => {
    if (action === 'retry') {
      paused = false;
      cab.command(action);
    } else if (!paused) cab.command(action);
    paint();
  };
  const buttons = {};
  for (const [action, title] of [['power', t('Power ↑')], ['coast', t('Coast →')], ['brake', t('Brake ↓')], ['doors', t('Doors · D')]]) {
    buttons[action] = button('rv-' + action, title, () => set(action));
    controls.append(buttons[action]);
  }
  const footer = el('div', 'rv-foot');
  const score = el('span', '');
  const pause = button('', '', () => { paused = !paused; paint(); });
  const speed = button('', '1×', () => {
    rate = rate === 1 ? 3 : 1;
    speed.textContent = rate + '×';
  });
  const retry = button('', t('Retry segment'), () => set('retry'));
  footer.append(score, speed, pause, retry);
  v.dialog.append(meters, message, controls, footer);
  v.dialog.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || !Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    if (!event.repeat) set(keys[event.key]);
  });

  function paint() {
    const here = stops[run.index].station.name;
    const next = stops[run.index + 1].station.name;
    const left = cab.remaining();
    const brake = cab.braking();
    const running = run.phase === 'run';
    const stopped = !run.speed && Math.abs(left) <= 5;
    const boarding = run.phase === 'boarding';
    windscreen(v.ctx, cab, svc.line.color, here + '   →   ' + next);
    readings[0].textContent = (run.speed * 3.6).toFixed(1) + ' km/h';
    readings[1].textContent = left.toFixed(1) + ' m';
    readings[2].textContent = brake.toFixed(1) + ' m';
    readings[3].textContent = Math.floor(run.elapsed) + ' / ' + Math.round(run.target) + ' s';
    let hint = t('Stop within 5 m of the marker, then open the doors.');
    if (!run.speed && !stopped) hint = t('Select power to depart. Stop within 5 m of the marker.');
    // At constant speed the brake point advances by one metre per metre
    // travelled. Under power the stopping distance grows as well.
    const closing = run.speed * (run.setting === 'power' && run.speed < run.limit ? 2 : 1);
    if (closing && run.setting !== 'brake' && left - brake <= closing * 5) {
      hint = t('Prepare to brake · {n} m to braking point', { n: Math.ceil(left - brake) });
    }
    if (run.speed && left - brake <= 5) hint = run.setting === 'brake' ? t('Braking') : t('Brake now');
    if (stopped) hint = t('Open doors to board passengers');
    if (boarding) hint = run.dwell ? t('Boarding · {n} s', { n: Math.ceil(run.dwell) }) : t('Close doors to continue');
    if (run.phase === 'missed') hint = t('Past the marker · retry this segment');
    if (run.phase === 'finished') hint = t('Terminus reached');
    message.textContent = paused ? t('Paused') : hint;
    message.classList.toggle('warning', run.phase === 'missed' || (running && run.speed > 0 && left - brake <= 5 && run.setting !== 'brake'));
    for (const [action, btn] of Object.entries(buttons)) {
      btn.disabled = paused || (action === 'doors' ? !(running && stopped || boarding && !run.dwell) : !running);
      btn.setAttribute('aria-pressed', String(action === 'doors' ? boarding : running && run.setting === action));
    }
    score.textContent = t('{n} points', { n: run.points });
    pause.textContent = paused ? t('Resume') : t('Pause');
    retry.disabled = run.phase === 'finished';
  }
  v.start((dt) => {
    if (dt && (paused || ['missed', 'finished'].includes(run.phase))) return;
    // Keep the brake window controllable even during accelerated practice.
    const approach = run.speed > 0 && cab.remaining() - cab.braking() < 5 * run.speed;
    const actualRate = approach ? 1 : rate;
    speed.textContent = actualRate === rate ? rate + '×' : '3× → 1×';
    if (!paused) cab.step(dt * actualRate);
    paint();
  });
}
