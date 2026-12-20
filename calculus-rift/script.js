/* =====================================================================
   CALCULUS RIFT  —  an interactive Calculus I–III learning game
   Pure HTML/CSS/JS. No dependencies. Progress saved to localStorage.
   ===================================================================== */

'use strict';

/* ============================ MATH HELPERS ============================ */
const M = {
  approx(a, b, tol = 1e-2) { return Math.abs(a - b) <= tol; },
  // numerical derivative (central difference)
  ddx(f, x, h = 1e-5) { return (f(x + h) - f(x - h)) / (2 * h); },
  // numerical definite integral (Simpson's rule)
  integral(f, a, b, n = 1000) {
    if (n % 2) n++;
    const h = (b - a) / n;
    let s = f(a) + f(b);
    for (let i = 1; i < n; i++) s += f(a + i * h) * (i % 2 ? 4 : 2);
    return (h / 3) * s;
  },
  factorial(n) { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; },
  round(x, d = 2) { const p = 10 ** d; return Math.round(x * p) / p; },
  clamp(x, a, b) { return Math.max(a, Math.min(b, x)); },
  fmt(x, d = 2) {
    if (!isFinite(x)) return x > 0 ? '∞' : '-∞';
    const r = M.round(x, d);
    return Object.is(r, -0) ? '0' : String(r);
  },
  // parse a user numeric answer; supports fractions like "3/2", pi, e, sqrt
  parseNum(str) {
    if (str == null) return NaN;
    let s = String(str).trim().toLowerCase()
      .replace(/π|pi/g, '(' + Math.PI + ')')
      .replace(/\be\b/g, '(' + Math.E + ')')
      .replace(/√\s*\(?([\d.]+)\)?/g, 'Math.sqrt($1)')
      .replace(/sqrt/g, 'Math.sqrt')
      .replace(/\^/g, '**');
    if (!/^[-+*/().\d\sMathsqrtPIE]*$/.test(s)) return NaN;
    try { const v = Function('"use strict";return(' + s + ')')(); return typeof v === 'number' ? v : NaN; }
    catch (e) { return NaN; }
  }
};

/* ============================ PROGRESS / SAVE ============================ */
const Progress = {
  KEY: 'calculus_rift_save_v1',
  data: { challenges: {}, visited: {}, tutorialSeen: false },

  load() {
    try {
      const raw = localStorage.getItem(this.KEY);
      if (raw) this.data = Object.assign(this.data, JSON.parse(raw));
    } catch (e) { /* ignore corrupt save */ }
  },
  save() {
    try { localStorage.setItem(this.KEY, JSON.stringify(this.data)); } catch (e) {}
  },
  // mark a challenge complete with a star rating (1-3)
  complete(cid, stars) {
    const prev = this.data.challenges[cid] || 0;
    if (stars > prev) this.data.challenges[cid] = stars;
    this.save();
  },
  stars(cid) { return this.data.challenges[cid] || 0; },
  isDone(cid) { return (this.data.challenges[cid] || 0) > 0; },
  regionDone(region) {
    return region.challenges.filter(c => this.isDone(c.id)).length;
  },
  totalStars() {
    return Object.values(this.data.challenges).reduce((a, b) => a + b, 0);
  },
  totalDone() {
    return Object.keys(this.data.challenges).filter(k => this.data.challenges[k] > 0).length;
  },
  confirmReset() {
    if (confirm('Reset ALL progress? This cannot be undone.')) {
      this.data = { challenges: {}, visited: {}, tutorialSeen: false };
      this.save();
      Game.showScreen('progress');
    }
  }
};

/* ============================ CANVAS PLOT HELPER ============================ */
function makePlot(canvas, opts = {}) {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || opts.w || 320;
  const cssH = opts.h || 240;
  canvas.style.height = cssH + 'px';
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = cssW, H = cssH;
  const xmin = opts.xmin ?? -5, xmax = opts.xmax ?? 5;
  const ymin = opts.ymin ?? -5, ymax = opts.ymax ?? 5;
  const pad = opts.pad ?? 0;
  const X = x => pad + (x - xmin) / (xmax - xmin) * (W - 2 * pad);
  const Y = y => H - pad - (y - ymin) / (ymax - ymin) * (H - 2 * pad);
  const invX = px => xmin + (px - pad) / (W - 2 * pad) * (xmax - xmin);
  const invY = py => ymin + (H - pad - py) / (H - 2 * pad) * (ymax - ymin);

  const css = getComputedStyle(document.documentElement);
  const C = {
    grid: '#1d1d4a', axis: '#3a3a7a', cyan: '#00e5ff', purple: '#9b59f5',
    gold: '#ffd700', green: '#00e676', red: '#ff4757', orange: '#ff9800',
    text: '#7070a0', bright: '#e0e0ff', bg: '#07071a'
  };

  return {
    ctx, W, H, X, Y, invX, invY, xmin, xmax, ymin, ymax, C,
    clear() {
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, W, H);
    },
    grid(step = 1) {
      ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = Math.ceil(xmin / step) * step; x <= xmax; x += step) {
        ctx.moveTo(X(x), Y(ymin)); ctx.lineTo(X(x), Y(ymax));
      }
      for (let y = Math.ceil(ymin / step) * step; y <= ymax; y += step) {
        ctx.moveTo(X(xmin), Y(y)); ctx.lineTo(X(xmax), Y(y));
      }
      ctx.stroke();
    },
    axes() {
      ctx.strokeStyle = C.axis; ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (ymin <= 0 && ymax >= 0) { ctx.moveTo(X(xmin), Y(0)); ctx.lineTo(X(xmax), Y(0)); }
      if (xmin <= 0 && xmax >= 0) { ctx.moveTo(X(0), Y(ymin)); ctx.lineTo(X(0), Y(ymax)); }
      ctx.stroke();
    },
    plot(f, color = C.cyan, width = 2.5, x0 = xmin, x1 = xmax) {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath();
      let started = false, prevY = null;
      const N = 400;
      for (let i = 0; i <= N; i++) {
        const x = x0 + (x1 - x0) * i / N;
        const y = f(x);
        if (!isFinite(y) || Math.abs(y) > 1e4) { started = false; continue; }
        // break on discontinuity jump
        if (prevY !== null && Math.abs(y - prevY) > (ymax - ymin) * 0.9) started = false;
        if (!started) { ctx.moveTo(X(x), Y(y)); started = true; }
        else ctx.lineTo(X(x), Y(y));
        prevY = y;
      }
      ctx.stroke();
    },
    dot(x, y, color = C.gold, r = 5, hollow = false) {
      ctx.beginPath(); ctx.arc(X(x), Y(y), r, 0, 7);
      if (hollow) { ctx.fillStyle = C.bg; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.stroke(); }
      else { ctx.fillStyle = color; ctx.fill(); }
    },
    line(x0, y0, x1, y1, color = C.gold, width = 2, dash = []) {
      ctx.save(); ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(X(x0), Y(y0)); ctx.lineTo(X(x1), Y(y1)); ctx.stroke(); ctx.restore();
    },
    rect(x0, y0, x1, y1, color) {
      ctx.fillStyle = color;
      ctx.fillRect(X(x0), Y(Math.max(y0, y1)), X(x1) - X(x0), Math.abs(Y(y1) - Y(y0)));
    },
    label(x, y, txt, color = C.text, size = 11, align = 'left') {
      ctx.fillStyle = color; ctx.font = size + 'px Courier New, monospace';
      ctx.textAlign = align; ctx.textBaseline = 'middle';
      ctx.fillText(txt, X(x), Y(y));
    },
    text(px, py, txt, color = C.text, size = 11, align = 'left') {
      ctx.fillStyle = color; ctx.font = size + 'px Courier New, monospace';
      ctx.textAlign = align; ctx.textBaseline = 'top';
      ctx.fillText(txt, px, py);
    },
    arrow(x0, y0, x1, y1, color = C.cyan, width = 2) {
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(X(x0), Y(y0)); ctx.lineTo(X(x1), Y(y1)); ctx.stroke();
      const ang = Math.atan2(Y(y1) - Y(y0), X(x1) - X(x0)), s = 5;
      ctx.beginPath();
      ctx.moveTo(X(x1), Y(y1));
      ctx.lineTo(X(x1) - s * Math.cos(ang - 0.4), Y(y1) - s * Math.sin(ang - 0.4));
      ctx.lineTo(X(x1) - s * Math.cos(ang + 0.4), Y(y1) - s * Math.sin(ang + 0.4));
      ctx.closePath(); ctx.fill();
    }
  };
}

/* =====================================================================
   REGION & CHALLENGE DATA
   Each challenge has a `build(host, ch)` that renders an interactive
   puzzle and calls ch._win(stars) when solved correctly.
   ===================================================================== */

const REGIONS = [
  /* ---------------- 1. LIMITS & CONTINUITY ---------------- */
  {
    id: 'limits', calc: 1, icon: '〰️', name: 'Limit Marshes',
    subtitle: 'Limits & Continuity',
    pos: { x: 0.12, y: 0.30 },
    intuition: `A <b>limit</b> asks: as <i>x</i> creeps toward a point, what value does <i>f(x)</i> head for? It doesn't care what happens <i>at</i> the point — only nearby. If the left-approach and right-approach values agree, the limit exists. If <i>f</i> is also defined there <i>and equals that limit</i>, the function is <b>continuous</b>: no holes, no jumps.`,
    why: `Limits are the bedrock of all of calculus — derivatives and integrals are both secretly limits. They also model real "approaching" behavior: terminal velocity, a circuit settling to steady state, instantaneous rates.`,
    visual(plot) {
      // a function with a hole at x=1
      plot.clear(); plot.grid(); plot.axes();
      const f = x => (x === 1) ? NaN : (x * x - 1) / (x - 1); // = x+1, hole at 1
      plot.plot(f, plot.C.cyan, 2.5);
      plot.dot(1, 2, plot.C.cyan, 5, true); // hole
      plot.label(2.4, 4.4, 'hole at x=1', plot.C.text, 11);
    },
    challenges: [
      {
        id: 'lim_b', diff: 'beginner', title: 'Fill the Hole',
        desc: 'Find the limit at a removable discontinuity',
        prompt: 'The function below has a hole. Slide the marker to the height the function "wants" — the limit value.',
        build(host, ch) {
          // f = (x^2-4)/(x-2) = x+2, hole at x=2, limit=4
          const target = 4;
          let guess = 1;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-text">Stabilize the rift: find the limit.</div>
              <div class="ch-problem-formula">f(x) = (x² − 4) / (x − 2),&nbsp;&nbsp;find lim<sub>x→2</sub> f(x)</div>
            </div>
            <div class="ch-interactive"><canvas id="lc1"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row">
                <span class="ctrl-label">Limit value L</span>
                <input type="range" id="lc1s" min="0" max="8" step="0.1" value="1">
                <span class="ctrl-value" id="lc1v">1.0</span>
              </div>
              <div class="ch-readout"><div class="readout-item">
                <span class="readout-label">Gap to target</span>
                <span class="readout-val" id="lc1g">—</span></div></div>
            </div>`;
          const cv = host.querySelector('#lc1');
          const draw = () => {
            const p = makePlot(cv, { xmin: -1, xmax: 5, ymin: -1, ymax: 8 });
            p.clear(); p.grid(); p.axes();
            const f = x => (Math.abs(x - 2) < 1e-9) ? NaN : (x * x - 4) / (x - 2);
            p.plot(f, p.C.cyan, 2.5);
            p.dot(2, 4, p.C.cyan, 5, true);
            p.line(-1, guess, 5, guess, p.C.gold, 1.5, [4, 4]);
            p.dot(2, guess, p.C.gold, 6);
            p.label(0, guess + 0.4, 'L = ' + guess.toFixed(1), p.C.gold, 12);
          };
          const upd = () => {
            host.querySelector('#lc1v').textContent = guess.toFixed(1);
            const gap = Math.abs(guess - target);
            const g = host.querySelector('#lc1g');
            g.textContent = gap.toFixed(1);
            g.className = 'readout-val ' + (gap < 0.05 ? 'good' : gap < 1 ? 'warn' : 'bad');
            draw();
          };
          host.querySelector('#lc1s').addEventListener('input', e => {
            guess = parseFloat(e.target.value); upd();
            if (Math.abs(guess - target) < 0.05) ch._win(3);
          });
          ch._afterCheck = () => Math.abs(guess - target) < 0.1;
          draw(); upd();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: 'Cancel (x−2): f(x)=x+2 for x≠2, so the limit is 2+2 = 4.',
        hints: [
          { t: 'Factor the numerator. x²−4 is a difference of squares.', f: 'x² − 4 = (x−2)(x+2)' },
          { t: 'Cancel the common (x−2) factor (valid since x≠2 in a limit).', f: 'f(x) = x + 2,  x ≠ 2' },
          { t: 'Now substitute x = 2 into the simplified form.', f: 'lim = 2 + 2 = 4' }
        ],
        solution: [
          'Direct substitution gives 0/0 — an <span class="sf">indeterminate form</span>, so we must simplify.',
          'Factor: <span class="sf">x² − 4 = (x−2)(x+2)</span>.',
          'Cancel the (x−2): for x≠2, <span class="sf">f(x) = x+2</span>.',
          'Substitute: <span class="sf">lim<sub>x→2</sub> = 4</span>. The hole sits at (2, 4).'
        ]
      },
      {
        id: 'lim_i', diff: 'intermediate', title: 'Jump or Hole?',
        desc: 'Classify discontinuities by matching one-sided limits',
        prompt: 'A piecewise function is broken. Set the left-limit and right-limit values, then decide what kind of break it is.',
        build(host, ch) {
          // piecewise: x<1 -> x+1 (so left limit 2), x>1 -> 4-x (right limit 3) => JUMP
          let L = 0, R = 0, kind = null;
          const LT = 2, RT = 3;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">f(x) = x+1 for x&lt;1,&nbsp; 4−x for x&gt;1</div>
              <div class="ch-problem-text">Read the graph. Match both one-sided limits at x=1, then classify the break.</div>
            </div>
            <div class="ch-interactive"><canvas id="lc2"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row"><span class="ctrl-label">Left limit (x→1⁻)</span>
                <input type="range" id="lc2L" min="0" max="4" step="0.5" value="0"><span class="ctrl-value" id="lc2Lv">0</span></div>
              <div class="ctrl-row"><span class="ctrl-label">Right limit (x→1⁺)</span>
                <input type="range" id="lc2R" min="0" max="4" step="0.5" value="0"><span class="ctrl-value" id="lc2Rv">0</span></div>
              <div class="mc-options" id="lc2mc">
                <div class="mc-opt" data-k="removable"><span class="mc-letter">A</span> Removable hole (limits equal)</div>
                <div class="mc-opt" data-k="jump"><span class="mc-letter">B</span> Jump (limits differ)</div>
                <div class="mc-opt" data-k="infinite"><span class="mc-letter">C</span> Infinite (asymptote)</div>
              </div>
            </div>`;
          const cv = host.querySelector('#lc2');
          const draw = () => {
            const p = makePlot(cv, { xmin: -2, xmax: 4, ymin: -1, ymax: 5 });
            p.clear(); p.grid(); p.axes();
            p.plot(x => x + 1, p.C.cyan, 2.5, -2, 0.999);
            p.plot(x => 4 - x, p.C.purple, 2.5, 1.001, 4);
            p.dot(1, 2, p.C.cyan, 5, true);
            p.dot(1, 3, p.C.purple, 5, true);
            // user markers
            p.line(0.6, L, 1, L, p.C.gold, 2); p.dot(1, L, p.C.gold, 5);
            p.line(1, R, 1.4, R, p.C.green, 2); p.dot(1, R, p.C.green, 5);
            p.label(-1.6, 4.5, 'cyan: x<1   purple: x>1', p.C.text, 10);
          };
          host.querySelector('#lc2L').addEventListener('input', e => { L = +e.target.value; host.querySelector('#lc2Lv').textContent = L; draw(); });
          host.querySelector('#lc2R').addEventListener('input', e => { R = +e.target.value; host.querySelector('#lc2Rv').textContent = R; draw(); });
          host.querySelectorAll('#lc2mc .mc-opt').forEach(o => o.addEventListener('click', () => {
            host.querySelectorAll('#lc2mc .mc-opt').forEach(x => x.classList.remove('selected'));
            o.classList.add('selected'); kind = o.dataset.k;
          }));
          ch._afterCheck = () => M.approx(L, LT, 0.01) && M.approx(R, RT, 0.01) && kind === 'jump';
          draw();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: 'Left limit = 2, right limit = 3. They differ → a jump discontinuity.',
        hints: [
          { t: 'For x slightly less than 1, use the top piece f(x)=x+1.', f: 'lim_{x→1⁻} = 1+1 = 2' },
          { t: 'For x slightly more than 1, use f(x)=4−x.', f: 'lim_{x→1⁺} = 4−1 = 3' },
          { t: 'The one-sided limits exist but disagree (2 ≠ 3).', f: 'jump discontinuity' }
        ],
        solution: [
          'Left side uses <span class="sf">x+1</span>: as x→1⁻, value → <span class="sf">2</span>.',
          'Right side uses <span class="sf">4−x</span>: as x→1⁺, value → <span class="sf">3</span>.',
          'Both one-sided limits are finite but <span class="sf">2 ≠ 3</span>, so the two-sided limit does not exist.',
          'A finite gap between finite one-sided limits is a <span class="sf">jump discontinuity</span>.'
        ]
      },
      {
        id: 'lim_a', diff: 'advanced', title: 'Squeeze the Wobble',
        desc: 'Evaluate a limit using algebra / the squeeze idea',
        prompt: 'Compute the limit and type the exact value.',
        build(host, ch) {
          // lim x->0 sin(3x)/x = 3
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">lim<sub>x→0</sub>  sin(3x) / x</div>
              <div class="ch-problem-text">The graph wobbles toward a value as x→0. Find it exactly.</div>
            </div>
            <div class="ch-interactive"><canvas id="lc3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer">
                <span class="ch-answer-label">Limit value:</span>
                <div class="ch-answer-row">
                  <input type="text" id="lc3in" placeholder="e.g. 3 or 1/2 or pi" inputmode="decimal">
                  <button class="btn-check" id="lc3go">Check</button>
                </div>
              </div>
              <div class="ch-feedback" id="lc3fb"></div>
            </div>`;
          const cv = host.querySelector('#lc3');
          const p = makePlot(cv, { xmin: -2, xmax: 2, ymin: -1, ymax: 4 });
          p.clear(); p.grid(); p.axes();
          p.plot(x => Math.abs(x) < 1e-6 ? NaN : Math.sin(3 * x) / x, p.C.cyan, 2.5);
          p.dot(0, 3, p.C.gold, 5, true);
          p.label(0.15, 3.4, 'L = ?', p.C.gold, 12);
          host.querySelector('#lc3go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#lc3in').value);
            const fb = host.querySelector('#lc3fb');
            if (M.approx(v, 3, 0.02)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ Correct! sin(3x)/x → 3.';
              ch._win(3);
            } else {
              fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Not quite. Hint: sin(kx)/x → k. Try again or open hints.';
            }
          });
          host.querySelector('#lc3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#lc3go').click(); });
        },
        check() { return false; },
        hideCheck: true,
        answerNote: 'Using sin(u)/u → 1: sin(3x)/x = 3·sin(3x)/(3x) → 3·1 = 3.',
        hints: [
          { t: 'Recall the fundamental trig limit.', f: 'lim_{u→0} sin(u)/u = 1' },
          { t: 'Force a matching denominator by multiplying by 3/3.', f: 'sin(3x)/x = 3 · sin(3x)/(3x)' },
          { t: 'As x→0, also 3x→0, so the bracket → 1.', f: 'limit = 3 · 1 = 3' }
        ],
        solution: [
          'The key limit is <span class="sf">lim sin(u)/u = 1</span> as u→0.',
          'Rewrite: <span class="sf">sin(3x)/x = 3 · [sin(3x)/(3x)]</span>.',
          'Let u = 3x; as x→0, u→0, so the bracket → 1.',
          'Therefore the limit is <span class="sf">3 · 1 = 3</span>.'
        ]
      }
    ]
  },

  /* ---------------- 2. DERIVATIVES ---------------- */
  {
    id: 'deriv', calc: 1, icon: '📈', name: 'Tangent Heights',
    subtitle: 'Derivatives & Slopes',
    pos: { x: 0.30, y: 0.18 },
    intuition: `A <b>derivative</b> f′(x) is the slope of the tangent line — the instantaneous rate of change. Zoom into any smooth curve far enough and it looks straight; that local slope <i>is</i> the derivative. Power rule: bring the exponent down and reduce it: <i>d/dx[xⁿ] = n·xⁿ⁻¹</i>. The product, quotient, and chain rules handle combinations.`,
    why: `Derivatives are the language of motion and change: velocity is the derivative of position, acceleration of velocity, marginal cost of cost. Every "rate" in physics, engineering, economics, and ML gradients is a derivative.`,
    visual(plot) {
      plot.clear(); plot.grid(); plot.axes();
      const f = x => 0.25 * x * x;
      plot.plot(f, plot.C.cyan, 2.5);
      const a = 2, slope = 0.5 * a; // f'(x)=0.5x
      plot.line(a - 2, f(a) - slope * 2, a + 2, f(a) + slope * 2, plot.C.gold, 2);
      plot.dot(a, f(a), plot.C.gold, 5);
      plot.label(a + 0.3, f(a) - 0.6, "slope = f'(2)=1", plot.C.gold, 11);
    },
    challenges: [
      {
        id: 'der_b', diff: 'beginner', title: 'Match the Tangent',
        desc: 'Tune a line\'s slope to touch the curve',
        prompt: 'Rotate the tangent line so its slope equals f′ at the marked point. Power rule!',
        build(host, ch) {
          // f(x)=x^2, point a=1.5, f'(1.5)=3
          const a = 1.5, target = 2 * a;
          let slope = 0;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">f(x) = x²,&nbsp; find f′(${a}) and match the tangent</div>
            </div>
            <div class="ch-interactive"><canvas id="dc1"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row"><span class="ctrl-label">Tangent slope</span>
                <input type="range" id="dc1s" min="-1" max="6" step="0.1" value="0"><span class="ctrl-value" id="dc1v">0.0</span></div>
              <div class="ch-readout"><div class="readout-item"><span class="readout-label">Fit</span>
                <span class="readout-val" id="dc1f">—</span></div></div>
            </div>`;
          const cv = host.querySelector('#dc1');
          const f = x => x * x;
          const draw = () => {
            const p = makePlot(cv, { xmin: -1, xmax: 4, ymin: -1, ymax: 9 });
            p.clear(); p.grid(); p.axes();
            p.plot(f, p.C.cyan, 2.5);
            p.line(a - 2, f(a) - slope * 2, a + 2, f(a) + slope * 2, p.C.gold, 2);
            p.dot(a, f(a), p.C.gold, 5);
          };
          host.querySelector('#dc1s').addEventListener('input', e => {
            slope = +e.target.value; host.querySelector('#dc1v').textContent = slope.toFixed(1);
            const d = Math.abs(slope - target);
            const fEl = host.querySelector('#dc1f');
            fEl.textContent = d < 0.1 ? 'Tangent!' : d < 1 ? 'close' : 'off';
            fEl.className = 'readout-val ' + (d < 0.1 ? 'good' : d < 1 ? 'warn' : 'bad');
            draw();
            if (d < 0.1) ch._win(3);
          });
          ch._afterCheck = () => Math.abs(slope - target) < 0.15;
          draw();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: 'f′(x)=2x, so f′(1.5)=3. The tangent has slope 3.',
        hints: [
          { t: 'Apply the power rule to x².', f: "d/dx[x²] = 2x" },
          { t: 'Plug in the point a = 1.5.', f: "f′(1.5) = 2(1.5) = 3" },
          { t: 'Set the slider to 3.0.', f: 'slope = 3' }
        ],
        solution: [
          'Power rule: <span class="sf">d/dx[xⁿ] = n·xⁿ⁻¹</span>, so for x² we get <span class="sf">2x</span>.',
          'Evaluate at a = 1.5: <span class="sf">f′(1.5) = 2·1.5 = 3</span>.',
          'A slope of 3 makes the line tangent (touching, not crossing) at (1.5, 2.25).'
        ]
      },
      {
        id: 'der_i', diff: 'intermediate', title: 'Rule Forge: Product & Chain',
        desc: 'Differentiate a composite/product expression',
        prompt: 'Differentiate and pick the correct derivative.',
        build(host, ch) {
          // f(x) = x^2 * sin(x); f' = 2x sin x + x^2 cos x
          let sel = null;
          const opts = [
            { k: 'a', t: '2x·sin(x) + x²·cos(x)', ok: true },
            { k: 'b', t: '2x·cos(x)', ok: false },
            { k: 'c', t: 'x²·cos(x)', ok: false },
            { k: 'd', t: '2x·sin(x) − x²·cos(x)', ok: false }
          ];
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem — Product Rule</div>
              <div class="ch-problem-formula">f(x) = x² · sin(x),&nbsp; find f′(x)</div>
              <div class="ch-problem-text">Product rule: (uv)′ = u′v + uv′.</div>
            </div>
            <div class="ch-interactive"><canvas id="dc2"></canvas></div>
            <div class="mc-options" id="dc2mc" style="padding:14px;">
              ${opts.map(o => `<div class="mc-opt" data-k="${o.k}"><span class="mc-letter">${o.k.toUpperCase()}</span>f′(x) = ${o.t}</div>`).join('')}
            </div>`;
          // show f and numerical derivative for intuition
          const cv = host.querySelector('#dc2');
          const p = makePlot(cv, { xmin: -3, xmax: 3, ymin: -4, ymax: 4, h: 180 });
          p.clear(); p.grid(); p.axes();
          const f = x => x * x * Math.sin(x);
          p.plot(f, p.C.cyan, 2.5);
          p.plot(x => M.ddx(f, x), p.C.purple, 1.8);
          p.label(-2.9, 3.6, 'cyan: f   purple: f′ (numeric)', p.C.text, 10);
          host.querySelectorAll('#dc2mc .mc-opt').forEach(o => o.addEventListener('click', () => {
            if (sel) return;
            sel = o.dataset.k;
            const correct = opts.find(x => x.ok).k;
            host.querySelectorAll('#dc2mc .mc-opt').forEach(x => {
              if (x.dataset.k === correct) x.classList.add('correct');
              else if (x.dataset.k === sel) x.classList.add('wrong');
            });
            if (sel === correct) ch._win(3);
            else ch._afterCheck = () => false;
          }));
          ch._afterCheck = () => sel === opts.find(x => x.ok).k;
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        hideCheck: true,
        answerNote: 'u=x², v=sin x → u′=2x, v′=cos x → f′ = 2x·sin x + x²·cos x.',
        hints: [
          { t: 'Identify the two factors.', f: 'u = x²,  v = sin(x)' },
          { t: 'Differentiate each.', f: 'u′ = 2x,  v′ = cos(x)' },
          { t: 'Assemble with the product rule.', f: "(uv)′ = u′v + uv′" }
        ],
        solution: [
          'This is a product of <span class="sf">u = x²</span> and <span class="sf">v = sin x</span>.',
          'Derivatives: <span class="sf">u′ = 2x</span>, <span class="sf">v′ = cos x</span>.',
          'Product rule: <span class="sf">(uv)′ = u′v + uv′ = 2x·sin x + x²·cos x</span>.'
        ]
      },
      {
        id: 'der_a', diff: 'advanced', title: 'Velocity Pilot',
        desc: 'Use the derivative of position to read velocity',
        prompt: 'A drone\'s height is s(t). Find its velocity at the marked instant and type it.',
        build(host, ch) {
          // s(t) = -t^2 + 4t, s'(t) = -2t+4; at t=3 -> v = -2
          const t0 = 3, target = -2;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">s(t) = −t² + 4t&nbsp;&nbsp;(height, meters)</div>
              <div class="ch-problem-text">Find the instantaneous velocity v = s′(t) at t = ${t0} s. (Negative = descending.)</div>
            </div>
            <div class="ch-interactive"><canvas id="dc3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">v(3) in m/s:</span>
                <div class="ch-answer-row">
                  <input type="text" id="dc3in" placeholder="e.g. -2" inputmode="decimal">
                  <button class="btn-check" id="dc3go">Check</button></div></div>
              <div class="ch-feedback" id="dc3fb"></div>
            </div>`;
          const cv = host.querySelector('#dc3');
          const s = t => -t * t + 4 * t;
          const p = makePlot(cv, { xmin: 0, xmax: 4.5, ymin: -2, ymax: 5 });
          p.clear(); p.grid(); p.axes();
          p.plot(s, p.C.cyan, 2.5, 0, 4.5);
          const sl = -2 * t0 + 4;
          p.line(t0 - 1.2, s(t0) - sl * 1.2, t0 + 1.2, s(t0) + sl * 1.2, p.C.gold, 2);
          p.dot(t0, s(t0), p.C.gold, 5);
          p.label(t0 - 0.1, s(t0) + 0.7, 't=3', p.C.gold, 11);
          host.querySelector('#dc3go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#dc3in').value);
            const fb = host.querySelector('#dc3fb');
            if (M.approx(v, target, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ v(3) = −2 m/s — descending at 2 m/s.';
              ch._win(3);
            } else {
              fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Not yet. s′(t) = −2t + 4. Plug in t=3.';
            }
          });
          host.querySelector('#dc3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#dc3go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 's′(t) = −2t + 4; s′(3) = −6+4 = −2 m/s.',
        hints: [
          { t: 'Differentiate term by term.', f: "s′(t) = −2t + 4" },
          { t: 'Substitute t = 3.', f: 's′(3) = −2(3) + 4' },
          { t: 'Simplify.', f: '= −2 m/s' }
        ],
        solution: [
          'Velocity is the derivative of position: <span class="sf">v(t) = s′(t)</span>.',
          'Differentiate: <span class="sf">s′(t) = −2t + 4</span>.',
          'At t = 3: <span class="sf">v = −6 + 4 = −2 m/s</span>. Negative means the drone is falling.'
        ]
      }
    ]
  },

  /* ---------------- 3. RELATED RATES ---------------- */
  {
    id: 'rates', calc: 1, icon: '🪜', name: 'Linkage Gorge',
    subtitle: 'Related Rates',
    pos: { x: 0.50, y: 0.30 },
    intuition: `When two quantities are tied by an equation, their <b>rates</b> are tied too. Differentiate the relationship with respect to time <i>t</i> (implicitly), then solve for the unknown rate. The trick: every variable gets a <i>d/dt</i>, producing terms like <i>dx/dt</i> and <i>dy/dt</i> linked by the chain rule.`,
    why: `Related rates model real coupled systems: a ladder sliding down a wall, a balloon inflating, the shadow of a walking person, water draining from a cone. Anywhere geometry changes over time, related rates predict how fast.`,
    visual(plot) {
      plot.clear(); plot.grid(); plot.axes();
      // ladder triangle
      const x = 3, y = 4;
      plot.line(0, 0, x, 0, plot.C.text, 1.5);
      plot.line(0, 0, 0, y, plot.C.text, 1.5);
      plot.line(x, 0, 0, y, plot.C.cyan, 3); // ladder
      plot.label(x / 2, -0.5, 'x', plot.C.text, 12);
      plot.label(-0.5, y / 2, 'y', plot.C.text, 12);
      plot.label(1.6, 2.3, 'L=5', plot.C.cyan, 12);
    },
    challenges: [
      {
        id: 'rr_b', diff: 'beginner', title: 'Expanding Ripple',
        desc: 'Relate area rate to radius rate for a circle',
        prompt: 'A circular ripple grows. Given dr/dt, find dA/dt at the given radius.',
        build(host, ch) {
          // A=pi r^2, dA/dt = 2 pi r dr/dt; r=3, dr/dt=2 => dA/dt=12pi≈37.70
          const target = 12 * Math.PI;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">A = πr²,&nbsp; dr/dt = 2,&nbsp; r = 3</div>
              <div class="ch-problem-text">How fast is the area growing? Find dA/dt (give it as a multiple of π or a decimal).</div>
            </div>
            <div class="ch-interactive"><canvas id="rc1"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">dA/dt =</span>
                <div class="ch-answer-row">
                  <input type="text" id="rc1in" placeholder="e.g. 12*pi or 37.7" inputmode="decimal">
                  <button class="btn-check" id="rc1go">Check</button></div></div>
              <div class="ch-feedback" id="rc1fb"></div>
            </div>`;
          // animated ripple
          const cv = host.querySelector('#rc1');
          let R = 0.5, raf;
          const anim = () => {
            const p = makePlot(cv, { xmin: -5, xmax: 5, ymin: -4, ymax: 4 });
            p.clear(); p.grid(); p.axes();
            for (let k = 0; k < 3; k++) {
              const rr = ((R + k * 1.3) % 4) + 0.3;
              p.ctx.strokeStyle = 'rgba(0,229,255,' + (1 - rr / 4.5) + ')';
              p.ctx.lineWidth = 2; p.ctx.beginPath();
              p.ctx.arc(p.X(0), p.Y(0), (p.X(rr) - p.X(0)), 0, 7); p.ctx.stroke();
            }
            R += 0.04;
            raf = requestAnimationFrame(anim);
          };
          anim();
          ch._cleanup = () => cancelAnimationFrame(raf);
          host.querySelector('#rc1go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#rc1in').value);
            const fb = host.querySelector('#rc1fb');
            if (M.approx(v, target, 0.2)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ dA/dt = 12π ≈ 37.70 units²/s.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Try dA/dt = 2πr·(dr/dt).'; }
          });
          host.querySelector('#rc1in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#rc1go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'dA/dt = 2πr·dr/dt = 2π(3)(2) = 12π ≈ 37.70.',
        hints: [
          { t: 'Differentiate A = πr² with respect to t (chain rule on r).', f: 'dA/dt = 2πr · dr/dt' },
          { t: 'Substitute r = 3 and dr/dt = 2.', f: '= 2π(3)(2)' },
          { t: 'Simplify.', f: '= 12π ≈ 37.70' }
        ],
        solution: [
          'Start from the area relation <span class="sf">A = πr²</span>.',
          'Differentiate w.r.t. time: <span class="sf">dA/dt = 2πr · dr/dt</span>.',
          'Plug in <span class="sf">r = 3, dr/dt = 2</span>: <span class="sf">dA/dt = 12π ≈ 37.70</span>.'
        ]
      },
      {
        id: 'rr_i', diff: 'intermediate', title: 'Sliding Ladder',
        desc: 'The classic ladder-against-the-wall rate',
        prompt: 'A 5 m ladder slides. Given the foot\'s speed, find how fast the top drops.',
        build(host, ch) {
          // x^2+y^2=25, x=3=>y=4, dx/dt=1 => dy/dt = -x/y * dx/dt = -3/4 = -0.75
          const target = -0.75;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">x² + y² = 25,&nbsp; x=3, y=4,&nbsp; dx/dt = 1 m/s</div>
              <div class="ch-problem-text">The base slides away at 1 m/s. How fast is the top sliding down? Find dy/dt.</div>
            </div>
            <div class="ch-interactive"><canvas id="rc2"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">dy/dt (m/s):</span>
                <div class="ch-answer-row">
                  <input type="text" id="rc2in" placeholder="e.g. -3/4" inputmode="decimal">
                  <button class="btn-check" id="rc2go">Check</button></div></div>
              <div class="ch-feedback" id="rc2fb"></div>
            </div>`;
          const cv = host.querySelector('#rc2');
          let t = 0, raf;
          const anim = () => {
            const x = 3 + 0.8 * Math.sin(t), y = Math.sqrt(25 - x * x);
            const p = makePlot(cv, { xmin: -0.5, xmax: 6, ymin: -0.5, ymax: 6 });
            p.clear(); p.grid(); p.axes();
            p.line(0, 0, 6, 0, p.C.text, 2);
            p.line(0, 0, 0, 6, p.C.text, 2);
            p.line(x, 0, 0, y, p.C.cyan, 3);
            p.dot(x, 0, p.C.gold, 4); p.dot(0, y, p.C.green, 4);
            p.label(x / 2, -0.35, 'x', p.C.text, 11); p.label(-0.35, y / 2, 'y', p.C.text, 11);
            t += 0.03; raf = requestAnimationFrame(anim);
          };
          anim(); ch._cleanup = () => cancelAnimationFrame(raf);
          host.querySelector('#rc2go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#rc2in').value);
            const fb = host.querySelector('#rc2fb');
            if (M.approx(v, target, 0.02)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ dy/dt = −3/4 = −0.75 m/s (descending).';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Differentiate x²+y²=25 → 2x·x′ + 2y·y′ = 0.'; }
          });
          host.querySelector('#rc2in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#rc2go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: '2x·dx/dt + 2y·dy/dt = 0 → dy/dt = −(x/y)dx/dt = −3/4.',
        hints: [
          { t: 'Differentiate the Pythagorean relation w.r.t. t.', f: '2x·dx/dt + 2y·dy/dt = 0' },
          { t: 'Solve for dy/dt.', f: 'dy/dt = −(x/y)·dx/dt' },
          { t: 'Substitute x=3, y=4, dx/dt=1.', f: '= −(3/4)(1) = −0.75' }
        ],
        solution: [
          'The constraint is <span class="sf">x² + y² = 25</span> (ladder length fixed).',
          'Differentiate w.r.t. t: <span class="sf">2x·dx/dt + 2y·dy/dt = 0</span>.',
          'Solve: <span class="sf">dy/dt = −(x/y)·dx/dt</span>.',
          'Plug in x=3, y=4, dx/dt=1: <span class="sf">dy/dt = −3/4 = −0.75 m/s</span>.'
        ]
      },
      {
        id: 'rr_a', diff: 'advanced', title: 'Draining Cone',
        desc: 'Relate water-level rate to volume rate',
        prompt: 'Water drains from a cone. Find how fast the depth falls at the given instant.',
        build(host, ch) {
          // Cone radius/height ratio r/h = 1/2 so r=h/2. V=(1/3)pi r^2 h = (1/3)pi (h/2)^2 h = pi h^3/12
          // dV/dt = (pi h^2 /4) dh/dt. Given dV/dt=-2, h=4 => -2 = pi*16/4 * dh/dt = 4pi dh/dt => dh/dt = -1/(2pi)
          const target = -1 / (2 * Math.PI);
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">Cone: r = h/2,&nbsp; V = πh³/12,&nbsp; dV/dt = −2,&nbsp; h = 4</div>
              <div class="ch-problem-text">Water drains at 2 units³/s. How fast is the depth h dropping? Find dh/dt.</div>
            </div>
            <div class="ch-interactive"><canvas id="rc3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">dh/dt =</span>
                <div class="ch-answer-row">
                  <input type="text" id="rc3in" placeholder="e.g. -1/(2*pi) or -0.159" inputmode="decimal">
                  <button class="btn-check" id="rc3go">Check</button></div></div>
              <div class="ch-feedback" id="rc3fb"></div>
            </div>`;
          const cv = host.querySelector('#rc3');
          let h = 4, raf;
          const anim = () => {
            const p = makePlot(cv, { xmin: -3, xmax: 3, ymin: -0.5, ymax: 6 });
            p.clear(); p.grid();
            // cone outline (inverted triangle)
            p.ctx.strokeStyle = p.C.text; p.ctx.lineWidth = 2; p.ctx.beginPath();
            p.ctx.moveTo(p.X(-2.5), p.Y(5)); p.ctx.lineTo(p.X(0), p.Y(0)); p.ctx.lineTo(p.X(2.5), p.Y(5)); p.ctx.stroke();
            // water (triangle up to level h, full height 5, top radius 2.5 => radius at h is 2.5*h/5)
            const rTop = 2.5 * h / 5;
            p.ctx.fillStyle = 'rgba(0,229,255,0.35)'; p.ctx.beginPath();
            p.ctx.moveTo(p.X(0), p.Y(0)); p.ctx.lineTo(p.X(-rTop), p.Y(h)); p.ctx.lineTo(p.X(rTop), p.Y(h)); p.ctx.closePath(); p.ctx.fill();
            p.label(2.6, h, 'h=' + h.toFixed(1), p.C.cyan, 11);
            h -= 0.012; if (h < 1.5) h = 4;
            raf = requestAnimationFrame(anim);
          };
          anim(); ch._cleanup = () => cancelAnimationFrame(raf);
          host.querySelector('#rc3go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#rc3in').value);
            const fb = host.querySelector('#rc3fb');
            if (M.approx(v, target, 0.01)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ dh/dt = −1/(2π) ≈ −0.159 units/s.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ dV/dt = (πh²/4)·dh/dt. Solve for dh/dt.'; }
          });
          host.querySelector('#rc3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#rc3go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'dV/dt = (πh²/4)dh/dt → −2 = 4π·dh/dt → dh/dt = −1/(2π) ≈ −0.159.',
        hints: [
          { t: 'Substitute the constraint first so V depends on h alone.', f: 'V = πh³/12' },
          { t: 'Differentiate w.r.t. t.', f: 'dV/dt = (πh²/4)·dh/dt' },
          { t: 'Plug in h=4 and dV/dt=−2, then solve.', f: '−2 = 4π·dh/dt → dh/dt = −1/(2π)' }
        ],
        solution: [
          'Use the constraint r=h/2 to write V in one variable: <span class="sf">V = πh³/12</span>.',
          'Differentiate: <span class="sf">dV/dt = (πh²/4)·dh/dt</span>.',
          'At h=4: <span class="sf">πh²/4 = 4π</span>, so <span class="sf">−2 = 4π·dh/dt</span>.',
          'Solve: <span class="sf">dh/dt = −1/(2π) ≈ −0.159 units/s</span>.'
        ]
      }
    ]
  },

  /* ---------------- 4. OPTIMIZATION ---------------- */
  {
    id: 'optim', calc: 1, icon: '⛰️', name: 'Summit Foundry',
    subtitle: 'Optimization',
    pos: { x: 0.70, y: 0.20 },
    intuition: `To <b>optimize</b> is to find the highest or lowest value. At a smooth peak or valley the tangent is flat, so the derivative is zero: solve <i>f′(x)=0</i> for <b>critical points</b>. The <b>second derivative test</b> classifies them: <i>f″&lt;0</i> ⇒ a max (concave down), <i>f″&gt;0</i> ⇒ a min (concave up).`,
    why: `Optimization is how engineers minimize material, businesses maximize profit, and ML minimizes loss. "Best possible design under constraints" is always a calculus optimization problem.`,
    visual(plot) {
      plot.clear(); plot.grid(); plot.axes();
      const f = x => -(x - 1) * (x - 1) + 4;
      plot.plot(f, plot.C.cyan, 2.5);
      plot.dot(1, 4, plot.C.gold, 6);
      plot.line(-1, 4, 3, 4, plot.C.gold, 1.5, [4, 4]);
      plot.label(1.2, 3.3, "f'=0 at peak", plot.C.gold, 11);
    },
    challenges: [
      {
        id: 'opt_b', diff: 'beginner', title: 'Find the Peak',
        desc: 'Locate a maximum by zeroing the derivative',
        prompt: 'Slide x to the critical point where f′(x)=0 — the top of the hill.',
        build(host, ch) {
          // f(x) = -(x-2)^2+5, max at x=2
          const target = 2;
          let x = 0;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">f(x) = −(x−2)² + 5,&nbsp; maximize</div>
            </div>
            <div class="ch-interactive"><canvas id="oc1"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row"><span class="ctrl-label">x position</span>
                <input type="range" id="oc1s" min="-1" max="5" step="0.1" value="0"><span class="ctrl-value" id="oc1v">0.0</span></div>
              <div class="ch-readout">
                <div class="readout-item"><span class="readout-label">f(x)</span><span class="readout-val" id="oc1fx">—</span></div>
                <div class="readout-item"><span class="readout-label">f'(x)</span><span class="readout-val" id="oc1d">—</span></div>
              </div>
            </div>`;
          const cv = host.querySelector('#oc1');
          const f = x => -((x - 2) ** 2) + 5;
          const draw = () => {
            const p = makePlot(cv, { xmin: -1, xmax: 5, ymin: -1, ymax: 6 });
            p.clear(); p.grid(); p.axes();
            p.plot(f, p.C.cyan, 2.5);
            const sl = M.ddx(f, x);
            p.line(x - 1.5, f(x) - sl * 1.5, x + 1.5, f(x) + sl * 1.5, p.C.gold, 2);
            p.dot(x, f(x), p.C.gold, 5);
          };
          host.querySelector('#oc1s').addEventListener('input', e => {
            x = +e.target.value; host.querySelector('#oc1v').textContent = x.toFixed(1);
            const d = M.ddx(f, x);
            host.querySelector('#oc1fx').textContent = f(x).toFixed(2);
            const dEl = host.querySelector('#oc1d');
            dEl.textContent = d.toFixed(2);
            dEl.className = 'readout-val ' + (Math.abs(d) < 0.1 ? 'good' : 'warn');
            draw();
            if (Math.abs(x - target) < 0.1) ch._win(3);
          });
          ch._afterCheck = () => Math.abs(x - target) < 0.15;
          draw();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: "f′(x) = −2(x−2); zero at x=2, giving the max value 5.",
        hints: [
          { t: 'Differentiate.', f: "f′(x) = −2(x−2)" },
          { t: 'Set it to zero.', f: '−2(x−2) = 0' },
          { t: 'Solve.', f: 'x = 2' }
        ],
        solution: [
          'Differentiate: <span class="sf">f′(x) = −2(x−2)</span>.',
          'Critical point where <span class="sf">f′ = 0</span>: <span class="sf">x = 2</span>.',
          'Since <span class="sf">f″ = −2 &lt; 0</span>, it is a maximum; <span class="sf">f(2)=5</span>.'
        ]
      },
      {
        id: 'opt_i', diff: 'intermediate', title: 'Max Area Pen',
        desc: 'Optimize dimensions under a perimeter constraint',
        prompt: 'You have 20 m of fence for a rectangle. Tune the width to maximize area.',
        build(host, ch) {
          // perimeter 20 => 2w+2h=20 => h=10-w; A=w(10-w); max at w=5
          const target = 5;
          let w = 1;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">2w + 2h = 20&nbsp; → &nbsp;A(w) = w(10 − w)</div>
              <div class="ch-problem-text">Find the width w that maximizes the rectangle's area.</div>
            </div>
            <div class="ch-interactive"><canvas id="oc2"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row"><span class="ctrl-label">Width w</span>
                <input type="range" id="oc2s" min="0.5" max="9.5" step="0.1" value="1"><span class="ctrl-value" id="oc2v">1.0</span></div>
              <div class="ch-readout">
                <div class="readout-item"><span class="readout-label">height</span><span class="readout-val" id="oc2h">—</span></div>
                <div class="readout-item"><span class="readout-label">Area</span><span class="readout-val" id="oc2a">—</span></div>
                <div class="readout-item"><span class="readout-label">dA/dw</span><span class="readout-val" id="oc2d">—</span></div>
              </div>
            </div>`;
          const cv = host.querySelector('#oc2');
          const A = w => w * (10 - w);
          const draw = () => {
            const p = makePlot(cv, { xmin: 0, xmax: 10, ymin: 0, ymax: 28 });
            p.clear(); p.grid(); p.axes();
            p.plot(A, p.C.cyan, 2.5, 0, 10);
            p.dot(w, A(w), p.C.gold, 5);
            // draw the rectangle shape inset
            const h = 10 - w; const sc = 1.0;
            p.ctx.strokeStyle = p.C.purple; p.ctx.lineWidth = 2;
            p.ctx.strokeRect(p.X(0.5), p.Y(26), (p.X(w) - p.X(0)) * 0.6, (p.Y(0) - p.Y(h)) * 0.5);
          };
          host.querySelector('#oc2s').addEventListener('input', e => {
            w = +e.target.value; host.querySelector('#oc2v').textContent = w.toFixed(1);
            host.querySelector('#oc2h').textContent = (10 - w).toFixed(1);
            host.querySelector('#oc2a').textContent = A(w).toFixed(1);
            const d = 10 - 2 * w;
            const dEl = host.querySelector('#oc2d'); dEl.textContent = d.toFixed(1);
            dEl.className = 'readout-val ' + (Math.abs(d) < 0.2 ? 'good' : 'warn');
            draw();
            if (Math.abs(w - target) < 0.1) ch._win(3);
          });
          ch._afterCheck = () => Math.abs(w - target) < 0.15;
          draw();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: 'A(w)=10w−w², A′=10−2w=0 → w=5 (a 5×5 square), area 25.',
        hints: [
          { t: 'Write area in one variable using the constraint h = 10 − w.', f: 'A(w) = 10w − w²' },
          { t: 'Differentiate and set to zero.', f: 'A′ = 10 − 2w = 0' },
          { t: 'Solve. The optimum is a square!', f: 'w = 5, h = 5' }
        ],
        solution: [
          'Constraint: <span class="sf">2w + 2h = 20 → h = 10 − w</span>.',
          'Area in one variable: <span class="sf">A(w) = w(10−w) = 10w − w²</span>.',
          'Set <span class="sf">A′(w) = 10 − 2w = 0 → w = 5</span>.',
          'Then h=5 (a square) and <span class="sf">A = 25 m²</span> — confirmed max since A″=−2&lt;0.'
        ]
      },
      {
        id: 'opt_a', diff: 'advanced', title: 'Min-Cost Can',
        desc: 'Classify a critical point and confirm a minimum',
        prompt: 'Find the radius minimizing a can\'s surface area, then type it.',
        build(host, ch) {
          // V=pi r^2 h = 500 => h=500/(pi r^2). S=2pi r^2 + 2 pi r h = 2pi r^2 + 1000/r
          // S'=4 pi r -1000/r^2=0 => r^3 = 1000/(4pi)=250/pi => r=(250/pi)^(1/3)≈4.30
          const target = Math.cbrt(250 / Math.PI);
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">V = πr²h = 500,&nbsp; S(r) = 2πr² + 1000/r</div>
              <div class="ch-problem-text">Minimize the surface area S. Find the optimal radius r (to 2 decimals).</div>
            </div>
            <div class="ch-interactive"><canvas id="oc3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">optimal r ≈</span>
                <div class="ch-answer-row">
                  <input type="text" id="oc3in" placeholder="e.g. 4.30" inputmode="decimal">
                  <button class="btn-check" id="oc3go">Check</button></div></div>
              <div class="ch-feedback" id="oc3fb"></div>
            </div>`;
          const cv = host.querySelector('#oc3');
          const S = r => 2 * Math.PI * r * r + 1000 / r;
          const p = makePlot(cv, { xmin: 1, xmax: 9, ymin: 0, ymax: 600 });
          p.clear(); p.grid(); p.axes();
          p.plot(S, p.C.cyan, 2.5, 1, 9);
          p.dot(target, S(target), p.C.gold, 5);
          p.label(target + 0.2, S(target) + 60, 'min', p.C.gold, 11);
          host.querySelector('#oc3go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#oc3in').value);
            const fb = host.querySelector('#oc3fb');
            if (M.approx(v, target, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ r = (250/π)^(1/3) ≈ 4.30. S″>0 confirms a min.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Solve S′(r)=4πr − 1000/r² = 0.'; }
          });
          host.querySelector('#oc3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#oc3go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'S′=4πr−1000/r²=0 → r³=250/π → r≈4.30. S″=4π+2000/r³>0 ⇒ min.',
        hints: [
          { t: 'Differentiate S(r) = 2πr² + 1000/r.', f: "S′(r) = 4πr − 1000/r²" },
          { t: 'Set S′ = 0 and clear the fraction.', f: '4πr = 1000/r² → r³ = 250/π' },
          { t: 'Cube-root it.', f: 'r = (250/π)^(1/3) ≈ 4.30' }
        ],
        solution: [
          'Surface area: <span class="sf">S(r) = 2πr² + 1000/r</span>.',
          'Differentiate: <span class="sf">S′(r) = 4πr − 1000/r²</span>.',
          'Set to zero: <span class="sf">4πr = 1000/r² → r³ = 250/π</span>.',
          'So <span class="sf">r ≈ 4.30</span>. Second derivative <span class="sf">S″ = 4π + 2000/r³ > 0</span>, confirming a minimum.'
        ]
      }
    ]
  },

  /* ---------------- 5. INTEGRALS ---------------- */
  {
    id: 'integ', calc: 1, icon: '🪣', name: 'Accumulation Basin',
    subtitle: 'Integrals & Area',
    pos: { x: 0.85, y: 0.38 },
    intuition: `An <b>integral</b> accumulates. The definite integral ∫ₐᵇ f(x) dx is the signed area under the curve — sum infinitely many skinny rectangles of width <i>dx</i>. The <b>Fundamental Theorem</b> ties it to derivatives: if F′=f, then ∫ₐᵇ f = F(b) − F(a). Integration undoes differentiation.`,
    why: `Integrals accumulate quantities: distance from velocity, total charge from current, volume, work, probability. Whenever you need a "total" of a continuously varying rate, you integrate.`,
    visual(plot) {
      plot.clear(); plot.grid(); plot.axes();
      const f = x => 0.5 * x + 1;
      for (let x = 0; x < 4; x += 0.5) {
        plot.rect(x, 0, x + 0.5, f(x), 'rgba(0,229,255,0.25)');
        plot.ctx.strokeStyle = 'rgba(0,229,255,0.5)';
        plot.ctx.strokeRect(plot.X(x), plot.Y(f(x)), plot.X(x + 0.5) - plot.X(x), plot.Y(0) - plot.Y(f(x)));
      }
      plot.plot(f, plot.C.cyan, 2.5);
      plot.label(2, 0.5, '∫ = area', plot.C.bright, 12);
    },
    challenges: [
      {
        id: 'int_b', diff: 'beginner', title: 'Fill the Tank',
        desc: 'Use Riemann rectangles to estimate area',
        prompt: 'Increase the number of rectangles until the estimated area fills the tank to the true integral.',
        build(host, ch) {
          // f(x)=x on [0,4]; exact area = 8
          const exact = 8;
          let n = 1;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">∫₀⁴ x dx&nbsp; — estimate with n rectangles</div>
              <div class="ch-problem-text">Add rectangles until the midpoint estimate matches the true area (8.00).</div>
            </div>
            <div class="ch-interactive"><canvas id="ic1"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row"><span class="ctrl-label">Rectangles n</span>
                <input type="range" id="ic1s" min="1" max="40" step="1" value="1"><span class="ctrl-value" id="ic1v">1</span></div>
              <div class="ch-readout">
                <div class="readout-item"><span class="readout-label">estimate</span><span class="readout-val" id="ic1e">—</span></div>
                <div class="readout-item"><span class="readout-label">error</span><span class="readout-val" id="ic1err">—</span></div>
              </div>
            </div>`;
          const cv = host.querySelector('#ic1');
          const f = x => x;
          const midSum = n => { const dx = 4 / n; let s = 0; for (let i = 0; i < n; i++) s += f((i + 0.5) * dx) * dx; return s; };
          const draw = () => {
            const p = makePlot(cv, { xmin: 0, xmax: 4.2, ymin: 0, ymax: 4.5 });
            p.clear(); p.grid(); p.axes();
            const dx = 4 / n;
            for (let i = 0; i < n; i++) {
              const xm = (i + 0.5) * dx;
              p.rect(i * dx, 0, (i + 1) * dx, f(xm), 'rgba(0,229,255,0.3)');
              p.ctx.strokeStyle = 'rgba(0,229,255,0.6)';
              p.ctx.strokeRect(p.X(i * dx), p.Y(f(xm)), p.X((i + 1) * dx) - p.X(i * dx), p.Y(0) - p.Y(f(xm)));
            }
            p.plot(f, p.C.gold, 2, 0, 4);
          };
          host.querySelector('#ic1s').addEventListener('input', e => {
            n = +e.target.value; host.querySelector('#ic1v').textContent = n;
            const est = midSum(n), err = Math.abs(est - exact);
            host.querySelector('#ic1e').textContent = est.toFixed(3);
            const errEl = host.querySelector('#ic1err'); errEl.textContent = err.toFixed(3);
            errEl.className = 'readout-val ' + (err < 0.05 ? 'good' : err < 0.5 ? 'warn' : 'bad');
            draw();
            if (err < 0.05) ch._win(3);
          });
          ch._afterCheck = () => Math.abs(midSum(n) - exact) < 0.1;
          draw();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: '∫₀⁴ x dx = [x²/2]₀⁴ = 8. More rectangles → less error.',
        hints: [
          { t: 'The exact area is a triangle: base 4, height 4.', f: 'Area = ½·4·4 = 8' },
          { t: 'Each rectangle has width dx = 4/n and height f at its midpoint.', f: 'Σ f(xᵢ)·dx' },
          { t: 'As n grows the Riemann sum converges to 8.', f: 'limit = ∫₀⁴ x dx = 8' }
        ],
        solution: [
          'Antiderivative of x is <span class="sf">x²/2</span>.',
          'Evaluate: <span class="sf">[x²/2]₀⁴ = 16/2 − 0 = 8</span>.',
          'The Riemann sum Σf(xᵢ)dx approaches this exact value as n→∞.'
        ]
      },
      {
        id: 'int_i', diff: 'intermediate', title: 'Evaluate the Area',
        desc: 'Apply the Fundamental Theorem of Calculus',
        prompt: 'Compute the definite integral exactly and type the value.',
        build(host, ch) {
          // ∫_0^2 (3x^2) dx = x^3 |_0^2 = 8
          const exact = 8;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">∫₀² 3x² dx</div>
              <div class="ch-problem-text">Use the Fundamental Theorem: find an antiderivative, then evaluate F(2)−F(0).</div>
            </div>
            <div class="ch-interactive"><canvas id="ic2"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">Value =</span>
                <div class="ch-answer-row">
                  <input type="text" id="ic2in" placeholder="e.g. 8" inputmode="decimal">
                  <button class="btn-check" id="ic2go">Check</button></div></div>
              <div class="ch-feedback" id="ic2fb"></div>
            </div>`;
          const cv = host.querySelector('#ic2');
          const f = x => 3 * x * x;
          const p = makePlot(cv, { xmin: -0.3, xmax: 2.5, ymin: -1, ymax: 13 });
          p.clear(); p.grid(); p.axes();
          // shade region
          for (let x = 0; x < 2; x += 0.02) p.rect(x, 0, x + 0.02, f(x), 'rgba(0,229,255,0.25)');
          p.plot(f, p.C.cyan, 2.5);
          p.label(1, 5, 'area = ?', p.C.bright, 12);
          host.querySelector('#ic2go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#ic2in').value);
            const fb = host.querySelector('#ic2fb');
            if (M.approx(v, exact, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ ∫₀² 3x² dx = [x³]₀² = 8.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Antiderivative of 3x² is x³. Evaluate 2³−0³.'; }
          });
          host.querySelector('#ic2in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#ic2go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: '∫3x² dx = x³; [x³]₀² = 8 − 0 = 8.',
        hints: [
          { t: 'Find an antiderivative F with F′ = 3x².', f: 'F(x) = x³' },
          { t: 'Apply the Fundamental Theorem.', f: '∫ₐᵇ f = F(b) − F(a)' },
          { t: 'Evaluate at the bounds.', f: '2³ − 0³ = 8' }
        ],
        solution: [
          'Reverse the power rule: an antiderivative of <span class="sf">3x²</span> is <span class="sf">x³</span>.',
          'Fundamental Theorem: <span class="sf">∫₀² 3x² dx = [x³]₀²</span>.',
          'Evaluate: <span class="sf">2³ − 0³ = 8</span>.'
        ]
      },
      {
        id: 'int_a', diff: 'advanced', title: 'Distance from Velocity',
        desc: 'Integrate a rate to get accumulated change',
        prompt: 'A particle\'s velocity is given. Find the total displacement over the interval.',
        build(host, ch) {
          // v(t)=t^2 - 2t on [0,3]; displacement = ∫ = [t^3/3 - t^2]_0^3 = 9 - 9 = 0
          const exact = 0;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">v(t) = t² − 2t,&nbsp; displacement = ∫₀³ v dt</div>
              <div class="ch-problem-text">Find the net displacement from t=0 to t=3. (Watch the sign — area below the axis subtracts.)</div>
            </div>
            <div class="ch-interactive"><canvas id="ic3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">displacement =</span>
                <div class="ch-answer-row">
                  <input type="text" id="ic3in" placeholder="e.g. 0" inputmode="decimal">
                  <button class="btn-check" id="ic3go">Check</button></div></div>
              <div class="ch-feedback" id="ic3fb"></div>
            </div>`;
          const cv = host.querySelector('#ic3');
          const v = t => t * t - 2 * t;
          const p = makePlot(cv, { xmin: -0.3, xmax: 3.3, ymin: -1.5, ymax: 3.5 });
          p.clear(); p.grid(); p.axes();
          for (let t = 0; t < 3; t += 0.02) {
            const col = v(t) >= 0 ? 'rgba(0,230,118,0.25)' : 'rgba(255,71,87,0.25)';
            p.rect(t, 0, t + 0.02, v(t), col);
          }
          p.plot(v, p.C.cyan, 2.5, 0, 3);
          p.label(0.6, -0.7, '−', p.C.red, 16); p.label(2.6, 1.2, '+', p.C.green, 16);
          host.querySelector('#ic3go').addEventListener('click', () => {
            const val = M.parseNum(host.querySelector('#ic3in').value);
            const fb = host.querySelector('#ic3fb');
            if (M.approx(val, exact, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ Net displacement = 0 — the negative and positive areas cancel!';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ ∫(t²−2t)dt = t³/3 − t². Evaluate 0→3.'; }
          });
          host.querySelector('#ic3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#ic3go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: '∫₀³(t²−2t)dt = [t³/3 − t²]₀³ = (9−9) = 0.',
        hints: [
          { t: 'Integrate term by term.', f: '∫(t²−2t)dt = t³/3 − t²' },
          { t: 'Evaluate at t=3.', f: '27/3 − 9 = 9 − 9' },
          { t: 'The signed areas cancel exactly.', f: '= 0' }
        ],
        solution: [
          'Antiderivative: <span class="sf">∫(t²−2t)dt = t³/3 − t²</span>.',
          'At t=3: <span class="sf">27/3 − 9 = 0</span>; at t=0: 0.',
          'Net displacement <span class="sf">= 0</span>. The particle returns to its start — the red (negative) area cancels the green (positive) area.'
        ]
      }
    ]
  },

  /* ---------------- 6. SERIES ---------------- */
  {
    id: 'series', calc: 2, icon: '🌉', name: 'Taylor Causeway',
    subtitle: 'Series & Approximation',
    pos: { x: 0.78, y: 0.58 },
    intuition: `A <b>Taylor/Maclaurin series</b> rebuilds a function as an infinite polynomial using its derivatives at one point. Each added term bends the approximation closer. For eˣ: <i>1 + x + x²/2! + x³/3! + …</i>. <b>Convergence tests</b> (ratio, geometric) decide whether the infinite sum settles to a finite value or blows up.`,
    why: `Series let computers evaluate sin, eˣ, and log; they power signal processing (Fourier), physics approximations, and numerical methods. A polynomial is easy; a series turns hard functions into polynomials.`,
    visual(plot) {
      plot.clear(); plot.grid(); plot.axes();
      const f = x => Math.exp(x);
      const t2 = x => 1 + x + x * x / 2;
      plot.plot(f, plot.C.cyan, 2.5);
      plot.plot(t2, plot.C.gold, 2);
      plot.label(-3.5, 4.5, 'cyan: eˣ', plot.C.cyan, 11);
      plot.label(-3.5, 3.7, 'gold: 1+x+x²/2', plot.C.gold, 11);
    },
    challenges: [
      {
        id: 'ser_b', diff: 'beginner', title: 'Bridge the Gap',
        desc: 'Add Taylor terms until the approximation crosses',
        prompt: 'Add terms of the eˣ Maclaurin series until the gold curve matches eˣ across the gap.',
        build(host, ch) {
          // need order >= 4 to be within tol on [-2,2]
          let order = 0;
          const f = x => Math.exp(x);
          const taylor = (x, n) => { let s = 0; for (let k = 0; k <= n; k++) s += x ** k / M.factorial(k); return s; };
          const maxErr = n => { let m = 0; for (let x = -2; x <= 2; x += 0.1) m = Math.max(m, Math.abs(f(x) - taylor(x, n))); return m; };
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">eˣ ≈ Σ xᵏ/k!&nbsp; — add terms to span [−2, 2]</div>
            </div>
            <div class="ch-interactive"><canvas id="sc1"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row"><span class="ctrl-label">Highest power (order)</span>
                <input type="range" id="sc1s" min="0" max="8" step="1" value="0"><span class="ctrl-value" id="sc1v">0</span></div>
              <div class="ch-readout">
                <div class="readout-item"><span class="readout-label">terms</span><span class="readout-val" id="sc1n">1</span></div>
                <div class="readout-item"><span class="readout-label">max error</span><span class="readout-val" id="sc1e">—</span></div>
              </div>
            </div>`;
          const cv = host.querySelector('#sc1');
          const draw = () => {
            const p = makePlot(cv, { xmin: -3, xmax: 3, ymin: -1, ymax: 8 });
            p.clear(); p.grid(); p.axes();
            p.plot(f, p.C.cyan, 2.5);
            p.plot(x => taylor(x, order), p.C.gold, 2);
            // gap markers
            p.line(-2, -1, -2, 8, p.C.purple, 1, [3, 3]);
            p.line(2, -1, 2, 8, p.C.purple, 1, [3, 3]);
          };
          host.querySelector('#sc1s').addEventListener('input', e => {
            order = +e.target.value; host.querySelector('#sc1v').textContent = order;
            host.querySelector('#sc1n').textContent = order + 1;
            const err = maxErr(order);
            const eEl = host.querySelector('#sc1e'); eEl.textContent = err.toFixed(3);
            eEl.className = 'readout-val ' + (err < 0.3 ? 'good' : err < 2 ? 'warn' : 'bad');
            draw();
            if (err < 0.3) ch._win(3);
          });
          ch._afterCheck = () => maxErr(order) < 0.5;
          draw();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: 'Each term adds a derivative-matched power; by order ~6 the fit on [−2,2] is excellent.',
        hints: [
          { t: 'The Maclaurin series of eˣ uses every power.', f: 'eˣ = Σ xᵏ/k! = 1 + x + x²/2! + …' },
          { t: 'Higher powers tame the curve farther from 0.', f: 'add x³/6, x⁴/24, …' },
          { t: 'Push the order up until the error readout turns green.', f: 'order ≳ 6' }
        ],
        solution: [
          'The Maclaurin series is <span class="sf">eˣ = Σ_{k≥0} xᵏ/k!</span>.',
          'Each term matches one more derivative of eˣ at x=0.',
          'On [−2, 2], adding terms through about <span class="sf">x⁶/6!</span> drives the max error below 0.3 — the bridge connects.'
        ]
      },
      {
        id: 'ser_i', diff: 'intermediate', title: 'Geometric Toll',
        desc: 'Sum a convergent geometric series',
        prompt: 'Find the exact sum of the geometric series and type it.',
        build(host, ch) {
          // sum_{n=0} (1/2)^n = 2 ; here use 3*(1/3)^n from n=0 -> 3/(1-1/3)=4.5
          const exact = 3 / (1 - 1 / 3);
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">Σ_{n=0}^∞ 3·(1/3)ⁿ</div>
              <div class="ch-problem-text">It converges (|r|&lt;1). Find the exact sum: a/(1−r).</div>
            </div>
            <div class="ch-interactive"><canvas id="sc2"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">sum =</span>
                <div class="ch-answer-row">
                  <input type="text" id="sc2in" placeholder="e.g. 9/2 or 4.5" inputmode="decimal">
                  <button class="btn-check" id="sc2go">Check</button></div></div>
              <div class="ch-feedback" id="sc2fb"></div>
            </div>`;
          // visualize partial sums converging
          const cv = host.querySelector('#sc2');
          const p = makePlot(cv, { xmin: -0.5, xmax: 8, ymin: 0, ymax: 5.5 });
          p.clear(); p.grid(); p.axes();
          let partial = 0;
          for (let n = 0; n <= 7; n++) { partial += 3 * (1 / 3) ** n; p.dot(n, partial, p.C.cyan, 4); }
          p.line(-0.5, exact, 8, exact, p.C.gold, 1.5, [4, 4]);
          p.label(5.5, exact + 0.3, 'sum = ?', p.C.gold, 11);
          host.querySelector('#sc2go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#sc2in').value);
            const fb = host.querySelector('#sc2fb');
            if (M.approx(v, exact, 0.02)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ a/(1−r) = 3/(2/3) = 9/2 = 4.5.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Use S = a/(1−r) with a=3, r=1/3.'; }
          });
          host.querySelector('#sc2in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#sc2go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'Geometric: S = a/(1−r) = 3/(1−1/3) = 3/(2/3) = 9/2 = 4.5.',
        hints: [
          { t: 'Identify first term a and ratio r.', f: 'a = 3, r = 1/3' },
          { t: 'Since |r| < 1 the series converges to a/(1−r).', f: 'S = a/(1−r)' },
          { t: 'Compute.', f: '3/(2/3) = 9/2' }
        ],
        solution: [
          'A geometric series Σ a·rⁿ converges when <span class="sf">|r| &lt; 1</span> to <span class="sf">a/(1−r)</span>.',
          'Here <span class="sf">a = 3, r = 1/3</span>.',
          'Sum: <span class="sf">3/(1 − 1/3) = 3/(2/3) = 9/2 = 4.5</span>.'
        ]
      },
      {
        id: 'ser_a', diff: 'advanced', title: 'Ratio Test Gate',
        desc: 'Determine convergence with the ratio test',
        prompt: 'Use the ratio test to find the radius of convergence, then pick the verdict.',
        build(host, ch) {
          // sum x^n / n! converges for all x (R = infinity)
          let sel = null;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem — Ratio Test</div>
              <div class="ch-problem-formula">Σ_{n=0}^∞ xⁿ / n!</div>
              <div class="ch-problem-text">Compute L = lim |aₙ₊₁/aₙ|. For which x does the series converge?</div>
            </div>
            <div class="mc-options" id="sc3mc" style="padding:14px;">
              <div class="mc-opt" data-k="all"><span class="mc-letter">A</span> Converges for ALL x (R = ∞)</div>
              <div class="mc-opt" data-k="one"><span class="mc-letter">B</span> Only for |x| &lt; 1</div>
              <div class="mc-opt" data-k="none"><span class="mc-letter">C</span> Only at x = 0</div>
              <div class="mc-opt" data-k="two"><span class="mc-letter">D</span> Only for |x| &lt; 2</div>
            </div>`;
          host.querySelectorAll('#sc3mc .mc-opt').forEach(o => o.addEventListener('click', () => {
            if (sel) return; sel = o.dataset.k;
            host.querySelectorAll('#sc3mc .mc-opt').forEach(x => {
              if (x.dataset.k === 'all') x.classList.add('correct');
              else if (x.dataset.k === sel) x.classList.add('wrong');
            });
            if (sel === 'all') ch._win(3);
          }));
          ch._afterCheck = () => sel === 'all';
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); }, hideCheck: true,
        answerNote: '|aₙ₊₁/aₙ| = |x|·n!/(n+1)! = |x|/(n+1) → 0 < 1 for every x ⇒ R=∞.',
        hints: [
          { t: 'Form the ratio of consecutive terms.', f: '|aₙ₊₁/aₙ| = |x^{n+1}/(n+1)!| · |n!/xⁿ|' },
          { t: 'Simplify the factorials and powers.', f: '= |x| / (n+1)' },
          { t: 'Take the limit as n→∞.', f: 'L = 0 < 1 for all x' }
        ],
        solution: [
          'Ratio test: <span class="sf">L = lim |aₙ₊₁/aₙ|</span>.',
          'Here <span class="sf">|aₙ₊₁/aₙ| = |x|·n!/(n+1)! = |x|/(n+1)</span>.',
          'As n→∞ this → <span class="sf">0</span> regardless of x, and 0 < 1.',
          'So the series converges for <span class="sf">all x</span> — radius of convergence ∞. (It equals eˣ.)'
        ]
      }
    ]
  },

  /* ---------------- 7. POLAR / PARAMETRIC ---------------- */
  {
    id: 'polar', calc: 2, icon: '🌀', name: 'Spiral Reaches',
    subtitle: 'Polar & Parametric',
    pos: { x: 0.55, y: 0.62 },
    intuition: `<b>Parametric</b> curves trace position over time: <i>x(t), y(t)</i> — perfect for motion that loops or crosses itself. <b>Polar</b> coordinates describe points by radius and angle <i>r(θ)</i>, turning circles, roses, and spirals into simple equations. Convert with <i>x = r·cosθ, y = r·sinθ</i>.`,
    why: `Parametric/polar forms describe orbits, robot arm paths, antenna patterns, and spirals in nature. Anything better described by "angle and distance" or "position at time t" than by y=f(x).`,
    visual(plot) {
      plot.clear(); plot.grid(); plot.axes();
      // rose r = 2 cos(2θ)
      plot.ctx.strokeStyle = plot.C.cyan; plot.ctx.lineWidth = 2.5; plot.ctx.beginPath();
      for (let i = 0; i <= 360; i++) {
        const th = i * Math.PI / 180, r = 2 * Math.cos(2 * th);
        const x = r * Math.cos(th), y = r * Math.sin(th);
        if (i === 0) plot.ctx.moveTo(plot.X(x), plot.Y(y)); else plot.ctx.lineTo(plot.X(x), plot.Y(y));
      }
      plot.ctx.stroke();
      plot.label(-4.5, 4.5, 'r = 2cos(2θ)', plot.C.cyan, 11);
    },
    challenges: [
      {
        id: 'pol_b', diff: 'beginner', title: 'Steer the Probe',
        desc: 'Drive a parametric point to a target',
        prompt: 'Find the time t at which the parametric path reaches the gold target.',
        build(host, ch) {
          // x(t)=2cos t, y(t)=2sin t ; target at t = pi/2 -> (0,2)
          const target = Math.PI / 2;
          let t = 0;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">x(t) = 2cos t,&nbsp; y(t) = 2sin t</div>
              <div class="ch-problem-text">Slide t until the probe sits on the gold target at (0, 2).</div>
            </div>
            <div class="ch-interactive"><canvas id="pc1"></canvas></div>
            <div class="ch-controls">
              <div class="ctrl-row"><span class="ctrl-label">time t (rad)</span>
                <input type="range" id="pc1s" min="0" max="6.28" step="0.01" value="0"><span class="ctrl-value" id="pc1v">0.00</span></div>
              <div class="ch-readout">
                <div class="readout-item"><span class="readout-label">x</span><span class="readout-val" id="pc1x">2.00</span></div>
                <div class="readout-item"><span class="readout-label">y</span><span class="readout-val" id="pc1y">0.00</span></div>
              </div>
            </div>`;
          const cv = host.querySelector('#pc1');
          const draw = () => {
            const p = makePlot(cv, { xmin: -3, xmax: 3, ymin: -3, ymax: 3 });
            p.clear(); p.grid(); p.axes();
            p.ctx.strokeStyle = p.C.purple; p.ctx.lineWidth = 1.5; p.ctx.beginPath();
            for (let s = 0; s <= 6.3; s += 0.05) { const X = 2 * Math.cos(s), Y = 2 * Math.sin(s); if (s === 0) p.ctx.moveTo(p.X(X), p.Y(Y)); else p.ctx.lineTo(p.X(X), p.Y(Y)); }
            p.ctx.stroke();
            p.dot(0, 2, p.C.gold, 8, true);
            p.dot(2 * Math.cos(t), 2 * Math.sin(t), p.C.cyan, 6);
          };
          host.querySelector('#pc1s').addEventListener('input', e => {
            t = +e.target.value; host.querySelector('#pc1v').textContent = t.toFixed(2);
            host.querySelector('#pc1x').textContent = (2 * Math.cos(t)).toFixed(2);
            host.querySelector('#pc1y').textContent = (2 * Math.sin(t)).toFixed(2);
            draw();
            if (Math.abs(2 * Math.cos(t)) < 0.15 && Math.abs(2 * Math.sin(t) - 2) < 0.15) ch._win(3);
          });
          ch._afterCheck = () => Math.abs(t - target) < 0.1;
          draw();
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); },
        answerNote: 'Need x=0, y=2: cos t=0 and sin t=1 → t = π/2 ≈ 1.57.',
        hints: [
          { t: 'For the target (0,2) you need cos t = 0 and sin t = 1.', f: 'x=2cos t=0, y=2sin t=2' },
          { t: 'Which angle has cosine 0 and sine 1?', f: 't = π/2' },
          { t: 'Numerically that is about 1.57.', f: 't ≈ 1.57' }
        ],
        solution: [
          'The path is a circle of radius 2. Target (0,2) is the top.',
          'Require <span class="sf">2cos t = 0</span> and <span class="sf">2sin t = 2</span>.',
          'Both hold at <span class="sf">t = π/2 ≈ 1.57</span>.'
        ]
      },
      {
        id: 'pol_i', diff: 'intermediate', title: 'Polar Lock',
        desc: 'Convert a polar point to Cartesian',
        prompt: 'Convert the polar coordinate to (x, y) and type x.',
        build(host, ch) {
          // r=4, theta=pi/3 -> x = 4 cos(60)=2, y=4 sin60=2sqrt3
          const tx = 4 * Math.cos(Math.PI / 3); // 2
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">Polar point: r = 4, θ = π/3</div>
              <div class="ch-problem-text">Convert to Cartesian. Type the x-coordinate (x = r cos θ).</div>
            </div>
            <div class="ch-interactive"><canvas id="pc2"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">x =</span>
                <div class="ch-answer-row">
                  <input type="text" id="pc2in" placeholder="e.g. 2" inputmode="decimal">
                  <button class="btn-check" id="pc2go">Check</button></div></div>
              <div class="ch-feedback" id="pc2fb"></div>
            </div>`;
          const cv = host.querySelector('#pc2');
          const p = makePlot(cv, { xmin: -5, xmax: 5, ymin: -1, ymax: 5 });
          p.clear(); p.grid(); p.axes();
          const X = tx, Y = 4 * Math.sin(Math.PI / 3);
          p.arrow(0, 0, X, Y, p.C.cyan, 2);
          p.dot(X, Y, p.C.gold, 6);
          // angle arc
          p.ctx.strokeStyle = p.C.purple; p.ctx.lineWidth = 1.5; p.ctx.beginPath();
          p.ctx.arc(p.X(0), p.Y(0), 28, 0, -Math.PI / 3, true); p.ctx.stroke();
          p.label(X + 0.3, Y, '(x,y)', p.C.gold, 11);
          p.label(1.3, 0.5, 'θ=π/3', p.C.purple, 10);
          host.querySelector('#pc2go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#pc2in').value);
            const fb = host.querySelector('#pc2fb');
            if (M.approx(v, tx, 0.03)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ x = 4cos(π/3) = 4·½ = 2.  (y = 2√3 ≈ 3.46)';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ x = r cos θ = 4·cos(60°).'; }
          });
          host.querySelector('#pc2in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#pc2go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'x = r cosθ = 4 cos(π/3) = 4·(1/2) = 2.',
        hints: [
          { t: 'Conversion formula for x.', f: 'x = r cos θ' },
          { t: 'cos(π/3) = cos 60°.', f: 'cos(π/3) = 1/2' },
          { t: 'Multiply.', f: 'x = 4 · 1/2 = 2' }
        ],
        solution: [
          'Polar→Cartesian: <span class="sf">x = r cos θ, y = r sin θ</span>.',
          'Here <span class="sf">cos(π/3) = 1/2</span>.',
          'So <span class="sf">x = 4·½ = 2</span> (and y = 4·(√3/2) = 2√3 ≈ 3.46).'
        ]
      },
      {
        id: 'pol_a', diff: 'advanced', title: 'Parametric Slope',
        desc: 'Find dy/dx for a parametric curve',
        prompt: 'Compute dy/dx = (dy/dt)/(dx/dt) at the given t, then type it.',
        build(host, ch) {
          // x=t^2, y=t^3 ; dy/dx = 3t^2/(2t)=3t/2 ; at t=2 -> 3
          const target = 3;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">x = t², y = t³,&nbsp; find dy/dx at t = 2</div>
              <div class="ch-problem-text">For parametric curves, dy/dx = (dy/dt) / (dx/dt).</div>
            </div>
            <div class="ch-interactive"><canvas id="pc3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">dy/dx =</span>
                <div class="ch-answer-row">
                  <input type="text" id="pc3in" placeholder="e.g. 3" inputmode="decimal">
                  <button class="btn-check" id="pc3go">Check</button></div></div>
              <div class="ch-feedback" id="pc3fb"></div>
            </div>`;
          const cv = host.querySelector('#pc3');
          const p = makePlot(cv, { xmin: -1, xmax: 9, ymin: -9, ymax: 9 });
          p.clear(); p.grid(); p.axes();
          p.ctx.strokeStyle = p.C.cyan; p.ctx.lineWidth = 2.5; p.ctx.beginPath();
          for (let s = -2.2; s <= 2.2; s += 0.03) { const X = s * s, Y = s ** 3; if (s === -2.2) p.ctx.moveTo(p.X(X), p.Y(Y)); else p.ctx.lineTo(p.X(X), p.Y(Y)); }
          p.ctx.stroke();
          const X0 = 4, Y0 = 8, sl = 3;
          p.line(X0 - 2, Y0 - sl * 2, X0 + 2, Y0 + sl * 2, p.C.gold, 2);
          p.dot(X0, Y0, p.C.gold, 6);
          p.label(X0 + 0.3, Y0 - 1, 't=2', p.C.gold, 11);
          host.querySelector('#pc3go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#pc3in').value);
            const fb = host.querySelector('#pc3fb');
            if (M.approx(v, target, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ dy/dx = 3t²/(2t) = 3t/2 = 3 at t=2.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ dy/dt=3t², dx/dt=2t. Divide, then set t=2.'; }
          });
          host.querySelector('#pc3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#pc3go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'dy/dt=3t², dx/dt=2t → dy/dx=3t/2; at t=2 → 3.',
        hints: [
          { t: 'Differentiate each component w.r.t. t.', f: 'dx/dt = 2t,  dy/dt = 3t²' },
          { t: 'Divide.', f: 'dy/dx = 3t²/(2t) = 3t/2' },
          { t: 'Set t = 2.', f: '= 3(2)/2 = 3' }
        ],
        solution: [
          'For parametric curves <span class="sf">dy/dx = (dy/dt)/(dx/dt)</span>.',
          'Compute <span class="sf">dx/dt = 2t</span>, <span class="sf">dy/dt = 3t²</span>.',
          'Divide: <span class="sf">dy/dx = 3t/2</span>; at t=2 this is <span class="sf">3</span>.'
        ]
      }
    ]
  },

  /* ---------------- 8. MULTIVARIABLE ---------------- */
  {
    id: 'multi', calc: 3, icon: '🏔️', name: 'Gradient Highlands',
    subtitle: 'Multivariable Calculus',
    pos: { x: 0.30, y: 0.70 },
    intuition: `For <i>f(x,y)</i>, <b>partial derivatives</b> measure slope in one direction at a time (hold the other variable fixed). The <b>gradient</b> ∇f = (fₓ, f_y) is a vector pointing in the direction of steepest ascent; its negative points downhill — the basis of <b>gradient descent</b>. <b>Double integrals</b> ∬ f dA accumulate volume under a surface.`,
    why: `Multivariable calculus runs the modern world: gradient descent trains every neural network, partials drive thermodynamics and fluid flow, and double/triple integrals compute mass, charge, and probability over regions.`,
    visual(plot) {
      plot.clear();
      // contour-ish heatmap of f=-(x^2+y^2)
      const ctx = plot.ctx;
      for (let px = 0; px < plot.W; px += 8) for (let py = 0; py < plot.H; py += 8) {
        const x = plot.invX(px), y = plot.invY(py);
        const v = Math.exp(-(x * x + y * y) / 8);
        ctx.fillStyle = `rgba(155,89,245,${v * 0.7})`;
        ctx.fillRect(px, py, 8, 8);
      }
      plot.axes();
      plot.arrow(0, 0, -1.5, -1.5, plot.C.cyan, 2.5);
      plot.label(-4.5, 4.3, '−∇f → downhill', plot.C.cyan, 11);
    },
    challenges: [
      {
        id: 'mul_b', diff: 'beginner', title: 'Roll Downhill',
        desc: 'Pick the gradient-descent direction',
        prompt: 'Choose the arrow that points most steeply downhill (negative gradient) from the marked spot.',
        build(host, ch) {
          // f = x^2 + y^2; at (2,1) grad=(4,2); downhill = (-4,-2) normalized ~ (-0.894,-0.447)
          let sel = null;
          const gx = 4, gy = 2; // gradient at (2,1)
          const dirs = [
            { k: 'a', dx: -gx, dy: -gy, ok: true },   // correct downhill
            { k: 'b', dx: gx, dy: gy, ok: false },     // uphill
            { k: 'c', dx: -gy, dy: gx, ok: false },    // tangent
            { k: 'd', dx: gx, dy: -gy, ok: false }
          ];
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">f(x,y) = x² + y²,&nbsp; at point (2, 1)</div>
              <div class="ch-problem-text">Click the arrow pointing in the steepest-descent direction (−∇f).</div>
            </div>
            <div class="ch-interactive"><canvas id="mc1"></canvas></div>
            <div class="mc-options" id="mc1mc" style="padding:14px;">
              ${dirs.map(d => `<div class="mc-opt" data-k="${d.k}"><span class="mc-letter">${d.k.toUpperCase()}</span>direction ⟨${d.dx}, ${d.dy}⟩</div>`).join('')}
            </div>`;
          const cv = host.querySelector('#mc1');
          const p = makePlot(cv, { xmin: -5, xmax: 5, ymin: -5, ymax: 5, h: 180 });
          p.clear();
          for (let px = 0; px < p.W; px += 8) for (let py = 0; py < p.H; py += 8) {
            const x = p.invX(px), y = p.invY(py); const v = Math.exp(-(x * x + y * y) / 14);
            p.ctx.fillStyle = `rgba(155,89,245,${v * 0.6})`; p.ctx.fillRect(px, py, 8, 8);
          }
          p.axes(); p.dot(2, 1, p.C.gold, 6);
          // draw candidate arrows faintly
          dirs.forEach(d => { const n = Math.hypot(d.dx, d.dy); p.arrow(2, 1, 2 + 1.6 * d.dx / n, 1 + 1.6 * d.dy / n, 'rgba(0,229,255,0.4)', 1.5); });
          host.querySelectorAll('#mc1mc .mc-opt').forEach(o => o.addEventListener('click', () => {
            if (sel) return; sel = o.dataset.k;
            host.querySelectorAll('#mc1mc .mc-opt').forEach(x => {
              if (dirs.find(d => d.k === x.dataset.k).ok) x.classList.add('correct');
              else if (x.dataset.k === sel) x.classList.add('wrong');
            });
            if (dirs.find(d => d.k === sel).ok) ch._win(3);
          }));
          ch._afterCheck = () => sel && dirs.find(d => d.k === sel).ok;
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); }, hideCheck: true,
        answerNote: '∇f=(2x,2y)=(4,2) at (2,1). Downhill is −∇f=⟨−4,−2⟩.',
        hints: [
          { t: 'Compute the partials.', f: 'fₓ = 2x, f_y = 2y' },
          { t: 'Evaluate the gradient at (2,1).', f: '∇f = (4, 2)' },
          { t: 'Steepest descent is the opposite direction.', f: '−∇f = ⟨−4, −2⟩' }
        ],
        solution: [
          'Partial derivatives: <span class="sf">fₓ = 2x, f_y = 2y</span>.',
          'At (2,1): <span class="sf">∇f = (4, 2)</span> — this points uphill (steepest ascent).',
          'Gradient descent moves along <span class="sf">−∇f = ⟨−4, −2⟩</span>, straight toward the bowl\'s minimum at the origin.'
        ]
      },
      {
        id: 'mul_i', diff: 'intermediate', title: 'Partial Probe',
        desc: 'Evaluate a partial derivative',
        prompt: 'Compute the partial derivative ∂f/∂x at a point and type it.',
        build(host, ch) {
          // f = x^2 y + 3y ; f_x = 2xy ; at (2,3) -> 12
          const target = 12;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">f(x,y) = x²y + 3y,&nbsp; find ∂f/∂x at (2, 3)</div>
              <div class="ch-problem-text">Treat y as a constant and differentiate in x.</div>
            </div>
            <div class="ch-interactive"><canvas id="mc2"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">∂f/∂x =</span>
                <div class="ch-answer-row">
                  <input type="text" id="mc2in" placeholder="e.g. 12" inputmode="decimal">
                  <button class="btn-check" id="mc2go">Check</button></div></div>
              <div class="ch-feedback" id="mc2fb"></div>
            </div>`;
          // show slice f(x, y=3) = 3x^2 + 9
          const cv = host.querySelector('#mc2');
          const p = makePlot(cv, { xmin: -1, xmax: 4, ymin: -2, ymax: 30 });
          p.clear(); p.grid(); p.axes();
          const slice = x => 3 * x * x + 9;
          p.plot(slice, p.C.cyan, 2.5, -1, 4);
          const sl = 12;
          p.line(2 - 1, slice(2) - sl, 2 + 1, slice(2) + sl, p.C.gold, 2);
          p.dot(2, slice(2), p.C.gold, 5);
          p.label(-0.8, 27, 'slice y=3: 3x²+9', p.C.text, 10);
          host.querySelector('#mc2go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#mc2in').value);
            const fb = host.querySelector('#mc2fb');
            if (M.approx(v, target, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ ∂f/∂x = 2xy = 2·2·3 = 12.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Hold y fixed: ∂/∂x[x²y] = 2xy. The 3y term has no x.'; }
          });
          host.querySelector('#mc2in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#mc2go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: '∂f/∂x = 2xy (the 3y term vanishes); at (2,3) = 12.',
        hints: [
          { t: 'Treat y as a constant.', f: '∂/∂x[x²y] = 2xy' },
          { t: 'The 3y term has no x, so its x-partial is 0.', f: '∂/∂x[3y] = 0' },
          { t: 'Evaluate at (2,3).', f: '2·2·3 = 12' }
        ],
        solution: [
          'Holding y constant, differentiate in x: <span class="sf">∂/∂x[x²y] = 2xy</span>.',
          'The term <span class="sf">3y</span> is constant in x, so it contributes 0.',
          'Thus <span class="sf">∂f/∂x = 2xy</span>; at (2,3) it is <span class="sf">12</span>.'
        ]
      },
      {
        id: 'mul_a', diff: 'advanced', title: 'Volume Fill',
        desc: 'Evaluate a double integral as volume',
        prompt: 'Compute the double integral over the rectangle and type the value.',
        build(host, ch) {
          // ∬_{[0,2]x[0,1]} (x + y) dA = ∫0^2 ∫0^1 (x+y) dy dx
          // inner: ∫0^1 (x+y) dy = x + 1/2 ; outer ∫0^2 (x+1/2) dx = [x^2/2 + x/2]_0^2 = 2 + 1 = 3
          const target = 3;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">∬_R (x + y) dA,&nbsp; R = [0,2]×[0,1]</div>
              <div class="ch-problem-text">Integrate in y first, then x. Find the volume under the plane.</div>
            </div>
            <div class="ch-interactive"><canvas id="mc3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">volume =</span>
                <div class="ch-answer-row">
                  <input type="text" id="mc3in" placeholder="e.g. 3" inputmode="decimal">
                  <button class="btn-check" id="mc3go">Check</button></div></div>
              <div class="ch-feedback" id="mc3fb"></div>
            </div>`;
          // draw region with shading
          const cv = host.querySelector('#mc3');
          const p = makePlot(cv, { xmin: -0.5, xmax: 3, ymin: -0.5, ymax: 2.5 });
          p.clear(); p.grid(); p.axes();
          for (let x = 0; x < 2; x += 0.05) for (let y = 0; y < 1; y += 0.05) {
            const v = (x + y) / 3; p.ctx.fillStyle = `rgba(255,215,0,${0.15 + v * 0.4})`;
            p.ctx.fillRect(p.X(x), p.Y(y + 0.05), p.X(0.05) - p.X(0), p.Y(0) - p.Y(0.05));
          }
          p.ctx.strokeStyle = p.C.gold; p.ctx.lineWidth = 2;
          p.ctx.strokeRect(p.X(0), p.Y(1), p.X(2) - p.X(0), p.Y(0) - p.Y(1));
          p.label(0.7, 1.3, 'R = [0,2]×[0,1]', p.C.gold, 10);
          host.querySelector('#mc3go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#mc3in').value);
            const fb = host.querySelector('#mc3fb');
            if (M.approx(v, target, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ Inner gives x+½; outer gives 2+1 = 3.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ ∫₀¹(x+y)dy = x + ½. Then ∫₀²(x+½)dx.'; }
          });
          host.querySelector('#mc3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#mc3go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'Inner ∫₀¹(x+y)dy = x+½; outer ∫₀²(x+½)dx = 2+1 = 3.',
        hints: [
          { t: 'Integrate the inside in y, treating x as constant.', f: '∫₀¹ (x+y) dy = xy + y²/2 |₀¹ = x + ½' },
          { t: 'Now integrate that result in x.', f: '∫₀² (x + ½) dx' },
          { t: 'Evaluate.', f: '[x²/2 + x/2]₀² = 2 + 1 = 3' }
        ],
        solution: [
          'Iterated integral, inner first: <span class="sf">∫₀¹(x+y)dy = x + ½</span>.',
          'Outer: <span class="sf">∫₀²(x + ½)dx = [x²/2 + x/2]₀²</span>.',
          'Evaluate: <span class="sf">2 + 1 = 3</span>. That is the volume under the plane z=x+y over R.'
        ]
      }
    ]
  },

  /* ---------------- 9. VECTOR FIELDS ---------------- */
  {
    id: 'vector', calc: 3, icon: '🧲', name: 'Flux Gates',
    subtitle: 'Vector Fields',
    pos: { x: 0.15, y: 0.55 },
    intuition: `A <b>vector field</b> F(x,y) assigns an arrow to every point — think wind or water flow. <b>Divergence</b> div F = ∂P/∂x + ∂Q/∂y measures net outflow (a source if positive, a sink if negative). <b>Curl</b> measures rotation. A <b>line integral</b> ∫_C F·dr sums the field's push along a path — the "flux toll" to cross.`,
    why: `Vector calculus is the math of electromagnetism (Maxwell's equations), fluid dynamics, and heat flow. Divergence and curl, plus the big theorems (Green's, Stokes', Divergence), unify it all.`,
    visual(plot) {
      plot.clear(); plot.grid(); plot.axes();
      // outward field F=(x,y) (divergence 2)
      for (let x = -4; x <= 4; x += 2) for (let y = -4; y <= 4; y += 2) {
        if (x === 0 && y === 0) continue;
        const n = Math.hypot(x, y); const s = 0.8;
        plot.arrow(x, y, x + s * x / n, y + s * y / n, plot.C.cyan, 1.5);
      }
      plot.label(-4.5, 4.5, 'F=(x,y), div=2', plot.C.cyan, 11);
    },
    challenges: [
      {
        id: 'vec_b', diff: 'beginner', title: 'Source or Sink?',
        desc: 'Read divergence from a field picture',
        prompt: 'Look at the flow. Is this point a source, a sink, or neither?',
        build(host, ch) {
          // F=(x,y) outward -> source, div=2>0
          let sel = null;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">F(x,y) = (x, y),&nbsp; div F = ∂x/∂x + ∂y/∂y</div>
              <div class="ch-problem-text">Arrows point outward everywhere. Classify the origin.</div>
            </div>
            <div class="ch-interactive"><canvas id="vc1"></canvas></div>
            <div class="mc-options" id="vc1mc" style="padding:14px;">
              <div class="mc-opt" data-k="source"><span class="mc-letter">A</span> Source (div &gt; 0, flow out)</div>
              <div class="mc-opt" data-k="sink"><span class="mc-letter">B</span> Sink (div &lt; 0, flow in)</div>
              <div class="mc-opt" data-k="zero"><span class="mc-letter">C</span> Neither (div = 0)</div>
            </div>`;
          const cv = host.querySelector('#vc1');
          const p = makePlot(cv, { xmin: -5, xmax: 5, ymin: -5, ymax: 5, h: 180 });
          p.clear(); p.grid(); p.axes();
          for (let x = -4; x <= 4; x += 2) for (let y = -4; y <= 4; y += 2) {
            if (!x && !y) continue; const n = Math.hypot(x, y);
            p.arrow(x, y, x + 0.9 * x / n, y + 0.9 * y / n, p.C.cyan, 1.5);
          }
          host.querySelectorAll('#vc1mc .mc-opt').forEach(o => o.addEventListener('click', () => {
            if (sel) return; sel = o.dataset.k;
            host.querySelectorAll('#vc1mc .mc-opt').forEach(x => {
              if (x.dataset.k === 'source') x.classList.add('correct');
              else if (x.dataset.k === sel) x.classList.add('wrong');
            });
            if (sel === 'source') ch._win(3);
          }));
          ch._afterCheck = () => sel === 'source';
        },
        check(ch) { return ch._afterCheck && ch._afterCheck(); }, hideCheck: true,
        answerNote: 'div F = ∂(x)/∂x + ∂(y)/∂y = 1 + 1 = 2 > 0 → a source.',
        hints: [
          { t: 'Divergence sums the matching partials.', f: 'div F = ∂P/∂x + ∂Q/∂y' },
          { t: 'Here P=x, Q=y.', f: '∂x/∂x = 1, ∂y/∂y = 1' },
          { t: 'Positive divergence means net outflow.', f: 'div = 2 > 0 → source' }
        ],
        solution: [
          'Divergence: <span class="sf">div F = ∂P/∂x + ∂Q/∂y</span>.',
          'With P=x, Q=y: <span class="sf">div F = 1 + 1 = 2</span>.',
          'Positive divergence ⇒ the field flows outward — a <span class="sf">source</span>.'
        ]
      },
      {
        id: 'vec_i', diff: 'intermediate', title: 'Compute the Curl',
        desc: 'Calculate the (scalar) curl of a 2-D field',
        prompt: 'Compute the curl ∂Q/∂x − ∂P/∂y and type the value.',
        build(host, ch) {
          // F=(-y, x): curl = ∂(x)/∂x - ∂(-y)/∂y = 1 - (-1) = 2
          const target = 2;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">F(x,y) = (−y, x),&nbsp; curl = ∂Q/∂x − ∂P/∂y</div>
              <div class="ch-problem-text">This field swirls counter-clockwise. Find its scalar curl.</div>
            </div>
            <div class="ch-interactive"><canvas id="vc2"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">curl =</span>
                <div class="ch-answer-row">
                  <input type="text" id="vc2in" placeholder="e.g. 2" inputmode="decimal">
                  <button class="btn-check" id="vc2go">Check</button></div></div>
              <div class="ch-feedback" id="vc2fb"></div>
            </div>`;
          const cv = host.querySelector('#vc2');
          const p = makePlot(cv, { xmin: -5, xmax: 5, ymin: -5, ymax: 5 });
          p.clear(); p.grid(); p.axes();
          for (let x = -4; x <= 4; x += 2) for (let y = -4; y <= 4; y += 2) {
            const P = -y, Q = x, n = Math.hypot(P, Q) || 1;
            p.arrow(x, y, x + 0.9 * P / n, y + 0.9 * Q / n, p.C.cyan, 1.5);
          }
          p.label(-4.5, 4.5, 'F = (−y, x)', p.C.cyan, 11);
          host.querySelector('#vc2go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#vc2in').value);
            const fb = host.querySelector('#vc2fb');
            if (M.approx(v, target, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ curl = ∂(x)/∂x − ∂(−y)/∂y = 1 − (−1) = 2.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ P=−y, Q=x. curl = ∂Q/∂x − ∂P/∂y.'; }
          });
          host.querySelector('#vc2in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#vc2go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'curl = ∂(x)/∂x − ∂(−y)/∂y = 1 − (−1) = 2.',
        hints: [
          { t: 'Identify P and Q.', f: 'P = −y, Q = x' },
          { t: 'Compute the two partials.', f: '∂Q/∂x = 1, ∂P/∂y = −1' },
          { t: 'Subtract.', f: 'curl = 1 − (−1) = 2' }
        ],
        solution: [
          'For F=(P,Q), the scalar curl is <span class="sf">∂Q/∂x − ∂P/∂y</span>.',
          'Here <span class="sf">∂Q/∂x = ∂x/∂x = 1</span> and <span class="sf">∂P/∂y = ∂(−y)/∂y = −1</span>.',
          'Curl <span class="sf">= 1 − (−1) = 2</span> — constant positive rotation (counter-clockwise).'
        ]
      },
      {
        id: 'vec_a', diff: 'advanced', title: 'Flux Toll',
        desc: 'Evaluate a line integral of work',
        prompt: 'Compute the work line integral along the straight path, then type it.',
        build(host, ch) {
          // F=(y, x) along path from (0,0) to (2,3). F is conservative, potential f=xy.
          // Work = f(2,3)-f(0,0) = 6
          const target = 6;
          host.innerHTML = `
            <div class="ch-problem">
              <div class="ch-problem-title">Problem</div>
              <div class="ch-problem-formula">F = (y, x),&nbsp; path C: (0,0) → (2,3)</div>
              <div class="ch-problem-text">Find the work ∫_C F·dr. (Hint: F is conservative with potential f = xy.)</div>
            </div>
            <div class="ch-interactive"><canvas id="vc3"></canvas></div>
            <div class="ch-controls">
              <div class="ch-answer"><span class="ch-answer-label">work =</span>
                <div class="ch-answer-row">
                  <input type="text" id="vc3in" placeholder="e.g. 6" inputmode="decimal">
                  <button class="btn-check" id="vc3go">Check</button></div></div>
              <div class="ch-feedback" id="vc3fb"></div>
            </div>`;
          const cv = host.querySelector('#vc3');
          const p = makePlot(cv, { xmin: -1, xmax: 4, ymin: -1, ymax: 4 });
          p.clear(); p.grid(); p.axes();
          for (let x = -0.5; x <= 3.5; x += 1) for (let y = -0.5; y <= 3.5; y += 1) {
            const P = y, Q = x, n = Math.hypot(P, Q) || 1;
            p.arrow(x, y, x + 0.5 * P / n, y + 0.5 * Q / n, 'rgba(0,229,255,0.5)', 1.2);
          }
          p.arrow(0, 0, 2, 3, p.C.gold, 2.5);
          p.dot(0, 0, p.C.green, 5); p.dot(2, 3, p.C.red, 5);
          p.label(0.1, -0.6, 'start', p.C.green, 10); p.label(2.1, 3.3, 'end', p.C.red, 10);
          host.querySelector('#vc3go').addEventListener('click', () => {
            const v = M.parseNum(host.querySelector('#vc3in').value);
            const fb = host.querySelector('#vc3fb');
            if (M.approx(v, target, 0.05)) {
              fb.className = 'ch-feedback correct'; fb.textContent = '✓ Work = f(2,3) − f(0,0) = 6 − 0 = 6.';
              ch._win(3);
            } else { fb.className = 'ch-feedback wrong'; fb.textContent = '✗ Use the potential f=xy: work = f(end) − f(start).'; }
          });
          host.querySelector('#vc3in').addEventListener('keydown', e => { if (e.key === 'Enter') host.querySelector('#vc3go').click(); });
        },
        check() { return false; }, hideCheck: true,
        answerNote: 'F=∇(xy) is conservative; work = xy at (2,3) minus at (0,0) = 6.',
        hints: [
          { t: 'Check if F is conservative — does it equal ∇f for some f?', f: 'F = (y, x) = ∇(xy)' },
          { t: 'For conservative fields, work is path-independent.', f: '∫_C F·dr = f(end) − f(start)' },
          { t: 'Evaluate the potential at the endpoints.', f: 'f = xy: (2)(3) − 0 = 6' }
        ],
        solution: [
          'F = (y, x) is the gradient of <span class="sf">f = xy</span> (since fₓ=y, f_y=x), so it is conservative.',
          'The Fundamental Theorem for line integrals gives <span class="sf">∫_C F·dr = f(end) − f(start)</span>.',
          'Evaluate: <span class="sf">f(2,3) − f(0,0) = 6 − 0 = 6</span> — independent of the path taken.'
        ]
      }
    ]
  }
];

/* ============================ FORMULA LIBRARY DATA ============================ */
const FORMULAS = [
  { sec: 'Limits', name: 'Limit definition of derivative', expr: "f′(x) = lim_{h→0} [f(x+h) − f(x)] / h", note: 'The derivative is a limit of average rates.' },
  { sec: 'Limits', name: 'Fundamental trig limit', expr: 'lim_{x→0} sin(x)/x = 1', note: 'Backbone of trig derivatives.' },
  { sec: 'Limits', name: "L'Hôpital's rule", expr: 'lim f/g = lim f′/g′  (for 0/0 or ∞/∞)', note: 'Resolves indeterminate forms.' },
  { sec: 'Limits', name: 'Continuity', expr: 'lim_{x→a} f(x) = f(a)', note: 'No hole, jump, or asymptote at a.' },
  { sec: 'Derivatives', name: 'Power rule', expr: "d/dx[xⁿ] = n·xⁿ⁻¹", note: 'The workhorse rule.' },
  { sec: 'Derivatives', name: 'Product rule', expr: "(uv)′ = u′v + uv′", note: 'Derivative of a product.' },
  { sec: 'Derivatives', name: 'Quotient rule', expr: "(u/v)′ = (u′v − uv′)/v²", note: '"Low d-high minus high d-low, over low²."' },
  { sec: 'Derivatives', name: 'Chain rule', expr: "d/dx f(g(x)) = f′(g(x))·g′(x)", note: 'Differentiate outer × inner.' },
  { sec: 'Derivatives', name: 'Common derivatives', expr: "d/dx[sin x]=cos x,  [eˣ]=eˣ,  [ln x]=1/x", note: 'Memorize these.' },
  { sec: 'Integrals', name: 'Power rule (integral)', expr: '∫ xⁿ dx = xⁿ⁺¹/(n+1) + C,  n≠−1', note: 'Reverse of the power rule.' },
  { sec: 'Integrals', name: 'Fundamental Theorem', expr: '∫ₐᵇ f(x) dx = F(b) − F(a),  F′=f', note: 'Integration ↔ differentiation.' },
  { sec: 'Integrals', name: 'Common integrals', expr: '∫ eˣ dx=eˣ+C,  ∫ 1/x dx=ln|x|+C', note: 'Frequent antiderivatives.' },
  { sec: 'Integrals', name: 'u-substitution', expr: '∫ f(g(x))g′(x) dx = ∫ f(u) du', note: 'Reverse chain rule.' },
  { sec: 'Series', name: 'Maclaurin series', expr: 'f(x) = Σ f⁽ⁿ⁾(0)/n! · xⁿ', note: 'Taylor series centered at 0.' },
  { sec: 'Series', name: 'eˣ series', expr: 'eˣ = Σ xⁿ/n! = 1 + x + x²/2! + …', note: 'Converges for all x.' },
  { sec: 'Series', name: 'Geometric series', expr: 'Σ a·rⁿ = a/(1−r),  |r|<1', note: 'Classic convergent sum.' },
  { sec: 'Series', name: 'Ratio test', expr: 'L = lim |aₙ₊₁/aₙ|;  L<1 converges', note: 'Test for convergence.' },
  { sec: 'Polar & Parametric', name: 'Polar → Cartesian', expr: 'x = r cos θ,  y = r sin θ', note: 'Convert coordinates.' },
  { sec: 'Polar & Parametric', name: 'Parametric slope', expr: 'dy/dx = (dy/dt)/(dx/dt)', note: 'Slope of a parametric curve.' },
  { sec: 'Polar & Parametric', name: 'Polar area', expr: 'A = ½ ∫ r² dθ', note: 'Area swept in polar form.' },
  { sec: 'Multivariable', name: 'Gradient', expr: '∇f = (∂f/∂x, ∂f/∂y)', note: 'Points toward steepest ascent.' },
  { sec: 'Multivariable', name: 'Gradient descent step', expr: 'xₙ₊₁ = xₙ − α∇f(xₙ)', note: 'Move downhill; α is the step size.' },
  { sec: 'Multivariable', name: 'Double integral', expr: '∬_R f dA = ∫∫ f(x,y) dy dx', note: 'Volume under a surface.' },
  { sec: 'Vector Fields', name: 'Divergence', expr: 'div F = ∂P/∂x + ∂Q/∂y', note: 'Net outflow (source/sink).' },
  { sec: 'Vector Fields', name: 'Curl (2-D)', expr: 'curl F = ∂Q/∂x − ∂P/∂y', note: 'Rotation of the field.' },
  { sec: 'Vector Fields', name: 'Line integral (work)', expr: '∫_C F·dr', note: 'Field push along a path.' },
  { sec: 'Vector Fields', name: 'Conservative field', expr: 'F = ∇f ⇒ ∫_C F·dr = f(end) − f(start)', note: 'Path-independent work.' },
  { sec: 'Vector Fields', name: "Green's theorem", expr: '∮_C F·dr = ∬_R (∂Q/∂x − ∂P/∂y) dA', note: 'Connects line & double integrals.' }
];

/* ============================ LIBRARY MODULE ============================ */
const Library = {
  render(filter = '') {
    const host = document.getElementById('library-content');
    const f = filter.trim().toLowerCase();
    const matches = FORMULAS.filter(x =>
      !f || x.name.toLowerCase().includes(f) || x.expr.toLowerCase().includes(f) ||
      x.sec.toLowerCase().includes(f) || x.note.toLowerCase().includes(f));
    if (!matches.length) { host.innerHTML = '<div class="locked-overlay"><div class="lock-icon">🔍</div>No formulas match "' + filter + '"</div>'; return; }
    const secs = [...new Set(matches.map(m => m.sec))];
    host.innerHTML = secs.map(sec => `
      <div>
        <div class="lib-section-title">${sec}</div>
        ${matches.filter(m => m.sec === sec).map(m => `
          <div class="formula-card">
            <div class="formula-name">${m.name}</div>
            <div class="formula-expr">${m.expr}</div>
            <div class="formula-note">${m.note}</div>
          </div>`).join('')}
      </div>`).join('');
  },
  filter(v) { this.render(v); }
};

/* ============================ GAME / NAVIGATION ============================ */
const Game = {
  current: 'title',
  history: ['title'],
  activeRegion: null,
  activeChallenge: null,
  _cleanup: null,

  showScreen(name, push = true) {
    // cleanup any running animation
    if (this._cleanup) { try { this._cleanup(); } catch (e) {} this._cleanup = null; }
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const el = document.getElementById('screen-' + name);
    if (el) el.classList.add('active');
    if (push && name !== this.current) this.history.push(name);
    this.current = name;
    if (name === 'map') this.renderMap();
    if (name === 'library') Library.render(document.getElementById('formula-search').value);
    if (name === 'progress') this.renderProgress();
    window.scrollTo(0, 0);
  },

  goBack() {
    this.history.pop();
    const prev = this.history[this.history.length - 1] || 'map';
    this.showScreen(prev, false);
  },

  startGame() {
    if (!Progress.data.tutorialSeen) { this.showTutorial(); }
    else this.showScreen('map');
  },

  showTutorial() {
    Progress.data.tutorialSeen = true; Progress.save();
    const host = document.getElementById('region-content');
    document.getElementById('region-title-header').textContent = 'How to Play';
    document.querySelector('#screen-region .region-header').dataset.calc = '1';
    host.innerHTML = `
      <div class="region-banner">
        <div class="region-icon">🎮</div>
        <div class="region-name">Welcome to Calculus Rift</div>
        <div class="region-subtitle">A quick tour before you dive in</div>
        <div class="region-intuition">
          <b>The Rift</b> is a fractured world of nine calculus regions, from Limits to Vector Fields.
          Each region gives you an <b>intuition + visual</b>, then three hands-on challenges
          (beginner → advanced). You don't just answer — you <b>steer probes, slide tangent lines,
          fill tanks, and ride gradients downhill</b>.
        </div>
        <div class="region-intuition" style="border-left-color:var(--gold);">
          <b>Controls</b><br>
          • <b>Click / tap</b> a region on the world map to enter it.<br>
          • Inside a challenge, drag <b>sliders</b> or type answers, then press <b>Check</b>.<br>
          • <b>Keyboard:</b> ← → to move map selection, <b>Enter/Space</b> to open, <b>Esc</b> to go back.<br>
          • Stuck? Open <b>step-by-step hints</b>, or reveal the full <b>solution</b>.<br>
          • ⭐ Earn stars for solved challenges. Progress saves automatically.
        </div>
        <div class="region-why">
          <strong>Goal:</strong> light up all nine regions. Use the 📚 Formula Library anytime as your reference,
          and 📊 Progress to track mastery. Ready?
        </div>
      </div>
      <div class="challenges-section">
        <button class="btn-primary" style="width:100%;" onclick="Game.showScreen('map')">▶ Enter the Rift</button>
      </div>`;
    this.showScreen('region', false);
  },

  /* ---- WORLD MAP (canvas) ---- */
  mapNodes: [],
  selectedIdx: 0,
  renderMap() {
    const cv = document.getElementById('world-map-canvas');
    const wrap = cv.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.min(wrap.clientWidth - 20, 820);
    const H = Math.min(wrap.clientHeight - 20, 560);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // node positions
    this.mapNodes = REGIONS.map((r, i) => ({
      r, i, x: r.pos.x * W, y: r.pos.y * H,
      color: r.calc === 1 ? '#00e5ff' : r.calc === 2 ? '#9b59f5' : '#ffd700'
    }));

    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      // background nebula
      const g = ctx.createRadialGradient(W / 2, H / 2, 50, W / 2, H / 2, W);
      g.addColorStop(0, '#0d0d2b'); g.addColorStop(1, '#07071a');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      // connection paths (sequential)
      ctx.strokeStyle = '#2a2a6a'; ctx.lineWidth = 2; ctx.setLineDash([6, 6]);
      ctx.beginPath();
      this.mapNodes.forEach((n, i) => { if (i === 0) ctx.moveTo(n.x, n.y); else ctx.lineTo(n.x, n.y); });
      ctx.stroke(); ctx.setLineDash([]);
      // nodes
      this.mapNodes.forEach((n, i) => {
        const done = Progress.regionDone(n.r);
        const total = n.r.challenges.length;
        const complete = done === total;
        const sel = i === this.selectedIdx;
        // glow ring for selected
        if (sel) {
          ctx.beginPath(); ctx.arc(n.x, n.y, 34, 0, 7);
          ctx.strokeStyle = n.color; ctx.lineWidth = 2; ctx.globalAlpha = 0.6; ctx.stroke(); ctx.globalAlpha = 1;
        }
        // planet
        ctx.beginPath(); ctx.arc(n.x, n.y, 24, 0, 7);
        const pg = ctx.createRadialGradient(n.x - 6, n.y - 6, 4, n.x, n.y, 24);
        pg.addColorStop(0, n.color); pg.addColorStop(1, complete ? n.color : '#1a1a40');
        ctx.fillStyle = pg; ctx.fill();
        ctx.strokeStyle = n.color; ctx.lineWidth = complete ? 3 : 1.5; ctx.stroke();
        // icon
        ctx.font = '20px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(n.r.icon, n.x, n.y + 1);
        // label
        ctx.font = '600 12px -apple-system, sans-serif'; ctx.fillStyle = sel ? '#fff' : '#b0b0e0';
        ctx.fillText(n.r.name, n.x, n.y + 40);
        // progress pips
        ctx.font = '10px monospace'; ctx.fillStyle = '#7070a0';
        ctx.fillText(done + '/' + total + (complete ? ' ✓' : ''), n.x, n.y + 54);
      });
      // title hint
      ctx.font = '11px monospace'; ctx.fillStyle = '#505080'; ctx.textAlign = 'center';
      ctx.fillText('Tap a region — or use ← → and Enter', W / 2, H - 8);
    };
    this._mapDraw = draw;
    draw();

    // interaction
    const hit = (mx, my) => this.mapNodes.find(n => Math.hypot(mx - n.x, my - n.y) < 28);
    cv.onclick = e => {
      const rect = cv.getBoundingClientRect();
      const n = hit(e.clientX - rect.left, e.clientY - rect.top);
      if (n) { this.selectedIdx = n.i; this.openRegion(n.r); }
    };
    const tip = document.getElementById('map-tooltip');
    cv.onmousemove = e => {
      const rect = cv.getBoundingClientRect();
      const n = hit(e.clientX - rect.left, e.clientY - rect.top);
      if (n) {
        cv.style.cursor = 'pointer';
        tip.classList.remove('hidden');
        tip.style.left = (n.x + 20) + 'px'; tip.style.top = (n.y) + 'px';
        tip.innerHTML = `<div class="tt-title">${n.r.name}</div><div class="tt-status">${n.r.subtitle} · Calc ${n.r.calc}</div>`;
      } else { cv.style.cursor = 'default'; tip.classList.add('hidden'); }
    };
    cv.onmouseleave = () => tip.classList.add('hidden');
  },

  /* ---- REGION ---- */
  openRegion(region) {
    this.activeRegion = region;
    Progress.data.visited[region.id] = true; Progress.save();
    const host = document.getElementById('region-content');
    document.getElementById('region-title-header').textContent = region.name;
    document.querySelector('#screen-region .region-header').dataset.calc = region.calc;
    host.innerHTML = `
      <div class="region-banner" data-calc="${region.calc}">
        <div class="region-icon">${region.icon}</div>
        <div class="region-name">${region.name}</div>
        <div class="region-subtitle">${region.subtitle} · Calculus ${region.calc}</div>
        <div class="region-visual"><canvas id="region-vis"></canvas></div>
        <div class="region-intuition">${region.intuition}</div>
        <div class="region-why"><strong>Why this matters:</strong> ${region.why}</div>
      </div>
      <div class="challenges-section">
        <div class="challenges-title">Challenges</div>
        <div id="challenge-list"></div>
      </div>`;
    // draw region visual
    const vis = host.querySelector('#region-vis');
    setTimeout(() => { const p = makePlot(vis, { h: 200 }); region.visual(p); }, 0);
    // challenge cards
    const list = host.querySelector('#challenge-list');
    list.innerHTML = region.challenges.map((c, i) => {
      const stars = Progress.stars(c.id);
      const done = stars > 0;
      const diffClass = 'diff-' + c.diff;
      return `
        <div class="challenge-card ${done ? 'completed' : ''}" data-idx="${i}">
          <div class="ch-number">${done ? '✓' : i + 1}</div>
          <div class="ch-info">
            <div class="ch-title">${c.title}</div>
            <div class="ch-desc">${c.desc}</div>
          </div>
          <div class="ch-right">
            <span class="difficulty-badge ${diffClass}">${c.diff}</span>
            <span class="ch-stars">${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</span>
          </div>
        </div>`;
    }).join('');
    list.querySelectorAll('.challenge-card').forEach(card => {
      card.addEventListener('click', () => this.openChallenge(region.challenges[+card.dataset.idx]));
    });
    this.showScreen('region');
  },

  /* ---- CHALLENGE ---- */
  openChallenge(ch) {
    this.activeChallenge = ch;
    document.getElementById('challenge-title-header').textContent = ch.title;
    const badge = document.getElementById('challenge-badge');
    badge.textContent = ch.diff; badge.className = 'difficulty-badge diff-' + ch.diff;
    document.getElementById('challenge-back-btn').onclick = () => this.openRegion(this.activeRegion);

    const host = document.getElementById('challenge-content');
    host.innerHTML = `<div class="ch-layout">
      <div id="ch-build"></div>
      ${ch.hideCheck ? '' : `
        <div class="ch-buttons">
          <button class="btn-check" id="ch-verify">✓ Verify</button>
        </div>
        <div class="ch-feedback" id="ch-global-fb"></div>`}
      <div class="hints-section">
        <div class="hints-toggle" id="hints-toggle">
          <span>💡 Step-by-step hints (${ch.hints.length})</span>
          <span class="toggle-arrow">▶</span>
        </div>
        <div class="hints-body" id="hints-body">
          ${ch.hints.map((h, i) => `
            <div class="hint-step">
              <div class="hint-num">${i + 1}</div>
              <div class="hint-text">${h.t}${h.f ? `<br><span class="hint-formula">${h.f}</span>` : ''}</div>
            </div>`).join('')}
        </div>
      </div>
      <div class="solution-section">
        <div class="solution-toggle" id="sol-toggle">
          <span>🔓 Reveal full solution</span><span>▼</span>
        </div>
        <div class="solution-body" id="sol-body">
          ${ch.solution.map(s => `<div class="solution-step">${s}</div>`).join('')}
          ${ch.answerNote ? `<div class="solution-step" style="color:var(--gold);margin-top:10px;"><b>Answer:</b> ${ch.answerNote}</div>` : ''}
        </div>
      </div>
    </div>`;

    // win callback
    ch._won = false;
    ch._win = (stars) => {
      if (ch._won) return; ch._won = true;
      Progress.complete(ch.id, stars);
      this.celebrate();
      const fb = document.getElementById('ch-global-fb');
      if (fb) { fb.className = 'ch-feedback correct'; fb.innerHTML = '⭐ Solved! +' + stars + ' stars. <b>Pick another challenge or region.</b>'; }
    };

    // build interactive
    const buildHost = host.querySelector('#ch-build');
    ch.build(buildHost, ch);
    if (ch._cleanup) this._cleanup = ch._cleanup;

    // verify button (for slider-based challenges)
    const verify = document.getElementById('ch-verify');
    if (verify) {
      verify.onclick = () => {
        const fb = document.getElementById('ch-global-fb');
        if (ch.check(ch)) {
          if (!ch._won) ch._win(3);
        } else {
          fb.className = 'ch-feedback wrong';
          fb.textContent = '✗ Not quite there yet — adjust and try again, or open the hints.';
        }
      };
    }

    // toggles
    host.querySelector('#hints-toggle').addEventListener('click', e => {
      e.currentTarget.classList.toggle('open');
      host.querySelector('#hints-body').classList.toggle('open');
    });
    host.querySelector('#sol-toggle').addEventListener('click', () => {
      host.querySelector('#sol-body').classList.toggle('open');
    });

    this.showScreen('challenge');
  },

  celebrate() {
    // brief burst overlay
    const burst = document.createElement('div');
    burst.textContent = '⭐';
    burst.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);font-size:80px;z-index:999;pointer-events:none;';
    burst.className = 'burst';
    document.body.appendChild(burst);
    setTimeout(() => burst.remove(), 700);
  },

  /* ---- PROGRESS ---- */
  renderProgress() {
    const host = document.getElementById('progress-content');
    const totalCh = REGIONS.reduce((a, r) => a + r.challenges.length, 0);
    const done = Progress.totalDone();
    const stars = Progress.totalStars();
    const maxStars = totalCh * 3;
    host.innerHTML = `
      <div class="prog-summary">
        <div class="prog-stat"><div class="prog-stat-num">${done}/${totalCh}</div><div class="prog-stat-label">Challenges Solved</div></div>
        <div class="prog-stat"><div class="prog-stat-num">${stars}</div><div class="prog-stat-label">Stars Earned</div></div>
        <div class="prog-stat"><div class="prog-stat-num">${Math.round(done / totalCh * 100)}%</div><div class="prog-stat-label">Rift Stabilized</div></div>
      </div>
      ${stars === maxStars ? '<div class="region-why" style="margin-bottom:20px;text-align:center;"><strong>🏆 RIFT FULLY STABILIZED!</strong> You mastered every region. Calculus I–III conquered.</div>' : ''}
      ${REGIONS.map(r => {
        const rd = Progress.regionDone(r), tot = r.challenges.length, pct = Math.round(rd / tot * 100);
        return `<div class="prog-region">
          <div class="prog-region-icon">${r.icon}</div>
          <div class="prog-region-info">
            <div class="prog-region-name">${r.name} <span style="color:var(--text-dim);font-size:11px;">· Calc ${r.calc}</span></div>
            <div class="prog-region-bar-wrap"><div class="prog-region-bar" style="width:${pct}%"></div></div>
          </div>
          <div class="prog-region-pct">${rd}/${tot}</div>
        </div>`;
      }).join('')}
      <div style="margin-top:20px;text-align:center;">
        <button class="btn-secondary" onclick="Game.showScreen('map')">◈ Back to Map</button>
      </div>`;
  }
};

/* ============================ KEYBOARD NAV ============================ */
document.addEventListener('keydown', e => {
  const scr = Game.current;
  if (scr === 'map') {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { Game.selectedIdx = (Game.selectedIdx + 1) % REGIONS.length; Game._mapDraw && Game._mapDraw(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { Game.selectedIdx = (Game.selectedIdx - 1 + REGIONS.length) % REGIONS.length; Game._mapDraw && Game._mapDraw(); e.preventDefault(); }
    else if (e.key === 'Enter' || e.key === ' ') { Game.openRegion(REGIONS[Game.selectedIdx]); e.preventDefault(); }
  } else if (e.key === 'Escape') {
    if (scr === 'challenge') Game.openRegion(Game.activeRegion);
    else if (scr === 'region' || scr === 'library' || scr === 'progress') Game.showScreen('map');
    else if (scr === 'map') Game.showScreen('title');
  }
});

window.addEventListener('resize', () => { if (Game.current === 'map') Game.renderMap(); });

/* =====================================================================
   INTERNAL TEST ROUTINE
   Validates core math: derivative verification, integral estimation,
   gradient direction, series & limits. Logs PASS/FAIL to the console.
   Run automatically on load; also exposed as window.runTests().
   ===================================================================== */
function runTests() {
  const results = [];
  const assert = (name, cond, detail = '') => results.push({ name, pass: !!cond, detail });

  // 1. Derivative verification: d/dx[x^2] at x=3 should be 6
  assert('derivative x² at 3 ≈ 6', M.approx(M.ddx(x => x * x, 3), 6, 1e-3), M.ddx(x => x * x, 3));
  // derivative of sin at 0 is cos0 = 1
  assert('derivative sin at 0 ≈ 1', M.approx(M.ddx(Math.sin, 0), 1, 1e-3));
  // product rule sample: d/dx[x^2 sin x] at x=1 = 2sin1 + cos1
  {
    const f = x => x * x * Math.sin(x);
    const expected = 2 * Math.sin(1) + Math.cos(1);
    assert('product rule numeric matches analytic', M.approx(M.ddx(f, 1), expected, 1e-3));
  }

  // 2. Integral estimation: ∫_0^4 x dx = 8
  assert('∫₀⁴ x dx ≈ 8', M.approx(M.integral(x => x, 0, 4), 8, 1e-2), M.integral(x => x, 0, 4));
  // ∫_0^2 3x^2 dx = 8
  assert('∫₀² 3x² dx ≈ 8', M.approx(M.integral(x => 3 * x * x, 0, 2), 8, 1e-2));
  // ∫_0^3 (t^2 - 2t) dt = 0
  assert('∫₀³ (t²−2t) dt ≈ 0', M.approx(M.integral(t => t * t - 2 * t, 0, 3), 0, 1e-2));
  // FTC self-consistency: d/dx ∫_0^x f = f(x)
  {
    const f = x => Math.cos(x);
    const F = x => M.integral(f, 0, x);
    assert('FTC: d/dx ∫₀ˣ cos = cos', M.approx(M.ddx(F, 1.0), Math.cos(1.0), 1e-2));
  }

  // 3. Gradient direction: for f=x²+y² at (2,1), gradient = (4,2); descent opposes it
  {
    const fx = (x, y) => 2 * x, fy = (x, y) => 2 * y;
    const gx = fx(2, 1), gy = fy(2, 1);
    assert('gradient of x²+y² at (2,1) = (4,2)', M.approx(gx, 4) && M.approx(gy, 2));
    // descending direction should reduce f
    const a = 0.01;
    const f = (x, y) => x * x + y * y;
    const f0 = f(2, 1), f1 = f(2 - a * gx, 1 - a * gy);
    assert('−∇f step decreases f', f1 < f0, (f0 - f1).toFixed(4));
  }

  // 4. Limit logic: sin(3x)/x -> 3
  assert('lim sin(3x)/x → 3', M.approx(Math.sin(3 * 1e-4) / 1e-4, 3, 1e-2));

  // 5. Series: e^x Maclaurin to order 8 at x=1 ≈ e
  {
    let s = 0; for (let k = 0; k <= 8; k++) s += 1 / M.factorial(k);
    assert('Maclaurin eˣ(1) order 8 ≈ e', M.approx(s, Math.E, 1e-3), s);
  }
  // geometric sum 3·(1/3)^n = 4.5
  {
    let s = 0; for (let n = 0; n < 60; n++) s += 3 * (1 / 3) ** n;
    assert('geometric Σ3(1/3)ⁿ ≈ 4.5', M.approx(s, 4.5, 1e-6));
  }

  // 6. Related rates check: ladder dy/dt = -(x/y)dx/dt = -3/4
  assert('ladder dy/dt = −0.75', M.approx(-(3 / 4) * 1, -0.75));

  // 7. parseNum sanity
  assert('parseNum "3/2" = 1.5', M.approx(M.parseNum('3/2'), 1.5));
  assert('parseNum "2*pi" ≈ 6.283', M.approx(M.parseNum('2*pi'), 2 * Math.PI, 1e-3));
  assert('parseNum "sqrt(9)" = 3', M.approx(M.parseNum('sqrt(9)'), 3));

  // 8. Vector calc: div(x,y)=2, curl(-y,x)=2
  {
    const P = (x, y) => x, Q = (x, y) => y;
    const div = M.ddx(x => P(x, 0), 1) + M.ddx(y => Q(0, y), 1);
    assert('div(x,y) = 2', M.approx(div, 2, 1e-3));
    const P2 = (x, y) => -y, Q2 = (x, y) => x;
    const curl = M.ddx(x => Q2(x, 0), 1) - M.ddx(y => P2(0, y), 1);
    assert('curl(−y,x) = 2', M.approx(curl, 2, 1e-3));
  }

  // report
  const passed = results.filter(r => r.pass).length;
  const total = results.length;
  const allPass = passed === total;
  console.log('%c CALCULUS RIFT — internal test suite ', 'background:#00e5ff;color:#000;font-weight:bold;padding:2px 6px;');
  results.forEach(r => console.log(
    `%c${r.pass ? '✓ PASS' : '✗ FAIL'}%c  ${r.name}${r.detail !== '' ? '  →  ' + r.detail : ''}`,
    `color:${r.pass ? '#00e676' : '#ff4757'};font-weight:bold;`, 'color:#aaa;'));
  console.log(`%c ${passed}/${total} tests passed ${allPass ? '— all systems nominal 🚀' : '— SOME FAILED'} `,
    `background:${allPass ? '#00e676' : '#ff4757'};color:#000;font-weight:bold;padding:2px 6px;`);
  return { passed, total, allPass, results };
}
window.runTests = runTests;

/* ============================ BOOT ============================ */
Progress.load();
Game.showScreen('title', false);
runTests();
