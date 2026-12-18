// Weather over the map (View menu): rain and fog. Purely a look: the simulation runs the same.
//
// Rain: thin slanted streaks falling on a canvas over the map, a few hundred at a time
// (scaled to the window), each with its own speed and length so they don't move as one
// sheet. Drawn every frame while on; nothing is drawn while off.
// Fog: a pale haze (css .fog) over the map, thicker towards the top, which in the 3D view is
// the horizon: the far districts fade out as in a real mist.

const DROPS_PER_MPX = 260; // streaks per million screen pixels
const ANGLE = 0.22; // slant (dx per dy): wind from the left

export function createWeather(canvas, fogEl) {
  const ctx = canvas.getContext('2d');
  let rain = false;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let drops = [];
  let last = 0;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  function newDrop(anywhere) {
    const len = 10 + Math.random() * 18;
    return {
      x: Math.random() * (width + height * ANGLE) - height * ANGLE,
      y: anywhere ? Math.random() * height : -len - Math.random() * 40,
      len,
      speed: 650 + Math.random() * 500, // px per second
      alpha: 0.18 + Math.random() * 0.3,
    };
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    const n = Math.round((width * height * DROPS_PER_MPX) / 1e6);
    drops = Array.from({ length: n }, () => newDrop(true));
  }
  new ResizeObserver(resize).observe(canvas);

  // Streak colour from the theme: pale on the dark map, slate blue on the light one.
  let color = 'rgba(200, 215, 235, 1)';
  const readColor = () => {
    color = getComputedStyle(canvas).getPropertyValue('--rain').trim() || color;
  };

  let colorAt = 0;
  function draw(now) {
    if (!rain) return;
    if (now - colorAt > 1000) {
      colorAt = now;
      readColor();
    }
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    for (const d of drops) {
      if (!reducedMotion) {
        d.y += d.speed * dt;
        d.x += d.speed * dt * ANGLE;
      }
      if (d.y - d.len > height) Object.assign(d, newDrop(false));
      ctx.globalAlpha = d.alpha;
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - d.len * ANGLE, d.y - d.len);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  return {
    draw,
    setRain(on) {
      rain = on;
      canvas.classList.toggle('on', on);
      if (on) {
        readColor();
        last = performance.now();
      } else {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    },
    setFog(on) {
      fogEl.classList.toggle('on', on);
    },
  };
}
