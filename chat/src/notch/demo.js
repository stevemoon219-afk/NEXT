/** ?demo=1: walk through the states with a made-up voice. Display only, no backend. */
const SAMPLE = 'Two things, sir. A design review at two, then you are free until dinner at seven.';
const TOUR = [
  ['idle', {}, 1800],
  ['listening', {}, 2800],
  ['thinking', { caption: "What's on my calendar this afternoon?" }, 2600],
  ['speaking', { answer: SAMPLE }, 4200],
  ['idle', { answer: SAMPLE }, 2000],
];
export function run(engine) {
  const t0 = performance.now();
  setInterval(() => {
    const t = (performance.now() - t0) / 1000, s = engine.getSnapshot().state;
    engine.live.level = s === 'listening' || s === 'speaking' ? Math.abs(Math.sin(t * 9)) * (0.45 + 0.4 * Math.sin(t * 2.3)) : 0;
  }, 33);
  let i = 0;
  (function step() {
    const [state, patch, ms] = TOUR[i++ % TOUR.length];
    engine.set({ caption: '', answer: '', ...patch, state });
    setTimeout(step, ms);
  })();
}
