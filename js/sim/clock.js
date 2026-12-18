// Simulation clock: seconds since midnight, advanced by real time × speed.

const MAX_FRAME = 0.5; // real seconds; avoids a jump after the tab was in the background

export function createClock({ start = 0, speed = 1, playing = true } = {}) {
  let time = start;
  return {
    speed,
    playing,
    get time() {
      return time;
    },
    tick(realDt) {
      if (this.playing) time += Math.min(realDt, MAX_FRAME) * this.speed;
    },
    // Jump to another time (the time slider).
    jump(t) {
      time = t;
    },
  };
}

export function formatClock(t) {
  const s = ((Math.floor(t) % 86400) + 86400) % 86400;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
