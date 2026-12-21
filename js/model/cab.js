// A separate practice run on a service profile. SI units throughout.
// A fixed brake setting allows the stopping distance to be shown in advance.
const BRAKE = 1.05;
const TOLERANCE = 5;
export function createCab(service, index) {
  const stops = service.profile.stops;
  const limit = (service.line.type === 'tram' ? 50 : 80) / 3.6;
  const run = { index, limit, points: 0, completed: 0 };
  function reset() {
    const here = stops[run.index];
    Object.assign(run, {
      distance: here.meters, position: 0, speed: 0, elapsed: 0,
      target: stops[run.index + 1].arrive - here.depart,
      setting: 'coast', phase: 'run', dwell: 0,
    });
  }
  reset();
  function command(action) {
    if (action === 'retry') return reset();
    if (action === 'doors') {
      if (run.phase === 'run' && !run.speed && Math.abs(remaining()) <= TOLERANCE) {
        run.phase = 'boarding';
        run.dwell = 4;
      } else if (run.phase === 'boarding' && !run.dwell) {
        run.points += Math.max(0, Math.round(100 - 10 * Math.abs(remaining()) - Math.abs(run.elapsed - run.target)));
        run.completed++;
        if (run.index + 2 >= stops.length) run.phase = 'finished';
        else {
          run.index++;
          reset();
        }
      }
    } else if (run.phase === 'run' && ['power', 'brake', 'coast'].includes(action)) run.setting = action;
  }
  function remaining() { return run.distance - run.position; }
  function braking() { return run.speed ** 2 / (2 * BRAKE); }
  function step(dt) {
    if (run.phase === 'boarding') {
      run.dwell = Math.max(0, run.dwell - dt);
      return;
    }
    if (run.phase !== 'run') return;
    const a = run.setting === 'power' ? 1.05 : run.setting === 'brake' ? -BRAKE : -0.025;
    const speed = Math.max(0, Math.min(limit, run.speed + a * dt));
    const changing = (speed - run.speed) / a;
    run.position += changing * (run.speed + speed) / 2 + (dt - changing) * speed;
    run.speed = speed;
    run.elapsed += dt;
    if (remaining() < -TOLERANCE) {
      run.phase = 'missed';
      run.speed = 0;
    }
  }
  return { run, step, command, remaining, braking };
}
