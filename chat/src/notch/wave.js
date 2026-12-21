/**
 * The island's live graphic. Each state is a row of parameters and the drawn row eases
 * toward it, so states melt into each other instead of cutting.
 */
const ROWS = {
  //          bars  dots  ribbon speed  rest
  idle:      [0,    0,    0,     0.4,   0.05],
  listening: [1,    0,    0,     1.2,   0.10],
  thinking:  [0,    1,    0,     1.6,   0.20],
  speaking:  [0,    0,    1,     2.2,   0.12],
};
// Same colours as the big window (frontend/src/theme.js), so both read as one app.
export const ACCENT = { idle: '#4f8cff', listening: '#22e39a', thinking: '#ffb547', speaking: '#a86bff', error: '#ff5d6c' };

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** Draws until the returned stop function is called. read() → {state, level, muted, error}. */
export function runWave(canvas, read) {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const row = [...ROWS.idle], color = rgb(ACCENT.idle);
  let level = 0, phase = 0, last = performance.now(), raf;

  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const { state, level: target, muted, error } = read();
    const k = 1 - Math.exp(-dt / 0.14);
    (ROWS[state] || ROWS.idle).forEach((v, i) => { row[i] += (v - row[i]) * k; });
    rgb(muted ? '#8b909a' : ACCENT[error ? 'error' : state] || ACCENT.idle).forEach((v, i) => { color[i] += (v - color[i]) * k; });
    level += (target - level) * (1 - Math.exp(-dt / (target > level ? 0.04 : 0.14)));   // quick up, slow down
    if (!still.matches) phase += dt * row[3] * 2;

    const dpr = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const ink = a => `rgba(${color.map(Math.round).join(',')},${a})`;
    const mid = h / 2, energy = row[4] + level * (1 - row[4]);

    if (row[0] > 0.02) {                                    // listening: level bars
      const n = Math.max(1, Math.floor(w / 6));
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n, env = Math.sin(Math.PI * u);
        const wob = 0.55 + 0.45 * Math.sin(i * 1.7 + phase * 3.1) * Math.sin(i * 0.6 - phase * 1.9);
        const bh = Math.max(2, h * 0.92 * energy * env * wob);
        g.fillStyle = ink(row[0] * (0.45 + 0.55 * env));
        g.beginPath(); g.roundRect(u * w - 1.5, mid - bh / 2, 3, bh, 1.5); g.fill();
      }
    }
    if (row[1] > 0.02) {                                    // thinking: a pulse travelling along dots
      const n = 9, step = Math.min(13, w / n);
      for (let i = 0; i < n; i++) {
        const p = (0.5 + 0.5 * Math.sin(phase * 2 - i * 0.7)) ** 2;
        g.fillStyle = ink(row[1] * (0.2 + 0.8 * p));
        g.beginPath(); g.arc(w / 2 + (i - (n - 1) / 2) * step, mid, 1.6 + 2 * p, 0, Math.PI * 2); g.fill();
      }
    }
    if (row[2] > 0.02) {                                    // speaking: layered ribbons that swell with the voice
      g.globalCompositeOperation = 'lighter';
      for (let r = 0; r < 4; r++) {
        const amp = (h / 2 - 1.5) * Math.min(1, energy * 1.5) * (1 - r * 0.2), f = 1.5 + r * 0.6, dir = r % 2 ? -1 : 1;
        g.beginPath();
        for (let x = 0; x <= w; x += 3) {
          const u = x / w, env = Math.sin(Math.PI * u) ** 2;
          g.lineTo(x, mid + amp * env * Math.sin(u * Math.PI * 2 * f + dir * phase * (1.6 + r * 0.35) + r * 1.3));
        }
        g.lineWidth = r ? 1.3 : 2.2;
        g.strokeStyle = ink(row[2] * [0.95, 0.6, 0.4, 0.28][r]);
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
