// Separate practice run, SI units. These are training limits, not railway data.
import { pointAlong } from './path.js';

const BRAKE = 1.05;
const TOLERANCE = 5;

// Smooth the heading over a window to suppress individual survey vertices.
// Estimate signed curvature, then work backwards from each restriction to
// allow time to brake before the curve or station.
function trackProfile(stop, limit) {
  const count = Math.max(2, Math.ceil(stop.meters / 10));
  const dx = stop.meters / count;
  const profile = [];
  const path = stop.path;
  const sample = (m) => pointAlong(path, m / stop.meters);
  for (let i = 0; i <= count; i++) {
    const at = i * dx;
    let bend = 0;
    if (path?.length && stop.meters > 40) {
      const d = Math.min(45, stop.meters / 2);
      const mid = Math.max(d, Math.min(stop.meters - d, at));
      const a = sample(mid - d), b = sample(mid), c = sample(mid + d);
      const turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
      bend = Math.atan2(Math.sin(turn), Math.cos(turn)) / d;
    }
    const curve = Math.sqrt(0.95 / Math.max(0.0001, Math.abs(bend)));
    const cap = Math.min(limit, Math.max(20, Math.floor(curve * 3.6 / 5) * 5) / 3.6);
    profile.push({ at, bend, cap, guide: i === count ? 0 : cap });
  }
  for (let i = count - 1; i >= 0; i--) {
    profile[i].guide = Math.min(profile[i].cap, Math.sqrt(profile[i + 1].guide ** 2 + 2 * 0.83 * dx));
  }
  return { profile, dx };
}

export function createCab(service, index) {
  const stops = service.profile.stops;
  const limit = (service.line.type === 'tram' ? 50 : 80) / 3.6;
  const run = { index, limit, points: 0, completed: 0, history: [], assist: false };
  let profile, dx;
  function reset() {
    const here = stops[run.index];
    ({ profile, dx } = trackProfile(here, limit));
    Object.assign(run, {
      distance: here.meters, position: 0, speed: 0, elapsed: 0,
      target: stops[run.index + 1].arrive - here.depart,
      setting: 'coast', notch: 0, phase: 'run', dwell: 0, overspeed: 0,
      emergency: false, assisted: false, intervention: false,
    });
  }
  reset();
  function track(ahead = 0) {
    const pos = Math.min(run.distance, run.position + ahead);
    const i = Math.min(profile.length - 2, Math.floor(pos / dx));
    const f = Math.min(1, Math.max(0, pos / dx - i));
    const a = profile[i], b = profile[i + 1];
    return {
      bend: a.bend + (b.bend - a.bend) * f,
      cap: a.cap,
      guide: Math.sqrt((1 - f) * a.guide ** 2 + f * b.guide ** 2),
    };
  }
  function notch(n) {
    if (run.phase !== 'run' || run.emergency || !Number.isFinite(n)) return;
    run.notch = Math.max(-4, Math.min(4, Math.round(n)));
    run.setting = run.notch < 0 ? 'brake' : run.notch > 0 ? 'power' : 'coast';
  }
  function command(action) {
    if (run.phase === 'finished') return;
    if (action === 'retry') return reset();
    if (action === 'assist') { run.assist = !run.assist; return; }
    if (action === 'emergency' && run.phase === 'run' && run.speed > 0) {
      notch(-4);
      run.emergency = true;
      return;
    }
    if (action === 'doors') {
      if (run.phase === 'run' && !run.speed && Math.abs(remaining()) <= TOLERANCE) {
        notch(0);
        run.phase = 'boarding';
        run.dwell = 4;
      } else if (run.phase === 'boarding' && !run.dwell) {
        const error = remaining();
        const delay = run.elapsed - run.target;
        const points = Math.max(0, Math.round(100 - 10 * Math.abs(error) - Math.abs(delay) - 2 * run.overspeed));
        run.history.push({ station: stops[run.index + 1].station.name, error, delay, points, assisted: run.assisted });
        run.points += points;
        run.completed++;
        if (run.index + 2 >= stops.length) run.phase = 'finished';
        else {
          run.index++;
          reset();
        }
      }
    } else if (action === 'power') notch(4);
    else if (action === 'brake') notch(-4);
    else if (action === 'coast') notch(0);
    else if (action === 'up') notch(run.notch + 1);
    else if (action === 'down') notch(run.notch - 1);
  }
  function remaining() { return run.distance - run.position; }
  function braking() {
    const decel = run.emergency ? 1.6 : BRAKE * (run.notch < 0 ? -run.notch / 4 : 1);
    return run.speed ** 2 / (2 * decel);
  }
  function advance(dt) {
    const { guide, cap } = track();
    let a = run.emergency ? -1.6 : run.notch ? BRAKE * run.notch / 4 : -0.025;
    run.intervention = false;
    if (run.assist && !run.emergency) {
      const safe = Math.min(guide, track(run.speed * dt).guide);
      const correction = Math.max(-BRAKE, (safe - run.speed) / dt);
      if (correction < a) {
        a = correction;
        run.intervention = run.assisted = true;
      }
    }
    if (run.speed > cap + 0.3) run.overspeed += dt;
    const speed = Math.max(0, Math.min(limit, run.speed + a * dt));
    const changing = a ? (speed - run.speed) / a : 0;
    run.position += changing * (run.speed + speed) / 2 + (dt - changing) * speed;
    run.speed = speed;
    run.elapsed += dt;
    if (run.emergency && !speed) run.emergency = false;
    if (run.assist && remaining() <= 0.1 && speed < 0.5 && run.intervention) {
      run.speed = 0;
      notch(0);
    }
    if (remaining() < -TOLERANCE) {
      run.phase = 'missed';
      run.speed = 0;
    }
  }
  function step(dt) {
    if (run.phase === 'boarding') {
      run.dwell = Math.max(0, run.dwell - dt);
      return;
    }
    if (run.phase !== 'run' || dt <= 0) return;
    // Bound integration steps even at fast playback.
    const n = Math.ceil(dt / 0.05);
    for (let i = 0; i < n && run.phase === 'run'; i++) advance(dt / n);
    if (run.speed < 1e-9) run.speed = 0;
  }
  return { run, step, command, notch, remaining, braking, track };
}
