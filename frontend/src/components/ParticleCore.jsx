import { useEffect, useRef } from "react";
import { STATUS_ACCENT, hexRgb } from "../theme";

const rgbArr = hex => hexRgb(hex).split(",").map(Number);

export default function ParticleCore({ status, paused = false }) {
  const pausedRef = useRef(paused);
  useEffect(() => { pausedRef.current = paused; }, [paused]);
  const ref = useRef(null);
  const stateRef = useRef(status);
  useEffect(() => { stateRef.current = status; }, [status]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");

    const resize = () => {
      canvas.width  = Math.max(1, canvas.offsetWidth)  * dpr;
      canvas.height = Math.max(1, canvas.offsetHeight) * dpr;
    };
    resize();
    window.addEventListener("resize", resize);
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    // Fibonacci sphere — uniform distribution over the full surface
    const N = 720;
    const pts = Array.from({ length: N }, (_, i) => {
      const y = 1 - (i / (N - 1)) * 2;
      const rad = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = Math.PI * (3 - Math.sqrt(5)) * i;
      return {
        x0: Math.cos(theta) * rad,
        y0: y,
        z0: Math.sin(theta) * rad,
        tw: Math.random() * Math.PI * 2,
        sz: 0.65 + Math.random() * 1.25,
      };
    });

    // Evenly distributed 3D chord-distance neighbors across the entire sphere (no pole clustering)
    const PAIRS = [];
    const seen = new Set();
    const MAX_DIST_SQ = 0.21 * 0.21;
    const MAX_PER_NODE = 2;
    const deg = new Uint8Array(N);
    for (let i = 0; i < N; i += 2) {
      if (deg[i] >= MAX_PER_NODE) continue;
      const a = pts[i];
      for (let j = i + 1; j < N; j++) {
        if (deg[j] >= MAX_PER_NODE) continue;
        const b = pts[j];
        const dx = a.x0 - b.x0, dy = a.y0 - b.y0, dz = a.z0 - b.z0;
        if (dx * dx + dy * dy + dz * dz < MAX_DIST_SQ) {
          const key = i * N + j;
          if (!seen.has(key)) {
            seen.add(key);
            PAIRS.push([i, j]);
            deg[i]++; deg[j]++;
            if (deg[i] >= MAX_PER_NODE) break;
          }
        }
      }
    }

    const COLOR = Object.fromEntries(
      Object.entries(STATUS_ACCENT).map(([k, hex]) => [k, rgbArr(hex)])
    );

    let rot = 0;
    let colorCur = [...(COLOR[stateRef.current] || COLOR.STANDBY)];
    let scaleCur = 1;
    let last = performance.now();
    let raf, idle;

    const tick = (now = performance.now()) => {
      if (pausedRef.current) {
        last = now;
        idle = setTimeout(() => { raf = requestAnimationFrame(tick); }, 250);
        return;
      }

      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const still = !!reducedMotion?.matches;
      const st = stateRef.current;
      const targetColor = COLOR[st] || COLOR.STANDBY;
      const lerp = 1 - Math.exp(-dt * 5);
      for (let c = 0; c < 3; c++) colorCur[c] += (targetColor[c] - colorCur[c]) * lerp;
      const r = Math.round(colorCur[0]), g = Math.round(colorCur[1]), b = Math.round(colorCur[2]);

      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);

      const t = now / 1000;
      const speed = still ? 0 : st === "SPEAKING" ? 0.36 : st === "LISTENING" ? 0.3 : st === "PROCESSING" ? 0.42 : 0.16;
      rot += speed * dt;

      const cx = W / 2, cy = H / 2;
      const baseR = Math.min(W, H) * 0.34;
      let targetScale = 1;
      if (!still) {
        if (st === "STANDBY")    targetScale = 1 + 0.02 * Math.sin(t * 1.1);
        else if (st === "LISTENING")  targetScale = 1.04 + 0.03 * Math.sin(t * 2.5);
        else if (st === "PROCESSING") targetScale = 0.97 + 0.022 * Math.sin(t * 2.0);
        else if (st === "SPEAKING") {
          targetScale = 1 + 0.07 * Math.sin(t * 4.0) + 0.04 * Math.sin(t * 7.3) + 0.02 * Math.sin(t * 13.1);
          targetScale = Math.max(0.88, Math.min(1.16, targetScale));
        }
      }
      scaleCur += (targetScale - scaleCur) * (1 - Math.exp(-dt * 8));
      const R = baseR * scaleCur;

      // Soft ambient halo
      const grad = ctx.createRadialGradient(cx, cy, R * 0.05, cx, cy, R * 1.25);
      grad.addColorStop(0, `rgba(${r},${g},${b},0.13)`);
      grad.addColorStop(0.55, `rgba(${r},${g},${b},0.035)`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.25, 0, Math.PI * 2);
      ctx.fill();

      // Subtle guide rings
      [1.08, 1.18].forEach((scale, idx) => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * scale, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${r},${g},${b},${idx === 0 ? 0.1 : 0.045})`;
        ctx.lineWidth = dpr;
        ctx.stroke();
      });

      // Listening: concentric ripple rings
      if (st === "LISTENING" && !still) {
        for (let i = 0; i < 3; i++) {
          const age = (t * 0.72 + i / 3) % 1;
          ctx.beginPath();
          ctx.arc(cx, cy, R * (1.06 + age * 0.36), 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${r},${g},${b},${(0.42 * (1 - age)).toFixed(3)})`;
          ctx.lineWidth = 1.4 * dpr;
          ctx.stroke();
        }
      }

      // Processing: dual smooth orbital arcs
      if (st === "PROCESSING" && !still) {
        const a0 = t * 2.8;
        ctx.lineCap = "round";
        ctx.lineWidth = 2 * dpr;
        ctx.strokeStyle = `rgba(${r},${g},${b},0.65)`;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 1.16, a0, a0 + 1.8);
        ctx.stroke();
        ctx.strokeStyle = `rgba(${r},${g},${b},0.28)`;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 1.24, -a0 * 0.7, -a0 * 0.7 + 1.1);
        ctx.stroke();
        ctx.lineCap = "butt";
      }

      // Rotate slightly on X for pleasing 3D tilt + Y spin
      const cosY = Math.cos(rot), sinY = Math.sin(rot);
      const tilt = 0.22;
      const cosX = Math.cos(tilt), sinX = Math.sin(tilt);

      const proj = pts.map(p => {
        const xr = p.x0 * cosY - p.z0 * sinY;
        const zr = p.x0 * sinY + p.z0 * cosY;
        const yr = p.y0 * cosX - zr * sinX;
        const zf = p.y0 * sinX + zr * cosX;
        const persp = 1 / (1 - zf * 0.16);
        const tw = still ? 1 : 0.78 + 0.22 * Math.sin(t * 1.8 + p.tw);
        return { x: xr * R * persp, y: yr * R * persp, z: zf, sz: p.sz * dpr * persp, tw };
      });

      // Draw front-facing mesh lines in a single batched path
      ctx.beginPath();
      for (let k = 0; k < PAIRS.length; k++) {
        const a = proj[PAIRS[k][0]], b2 = proj[PAIRS[k][1]];
        if (a.z < -0.1 || b2.z < -0.1) continue;
        ctx.moveTo(cx + a.x, cy + a.y);
        ctx.lineTo(cx + b2.x, cy + b2.y);
      }
      ctx.strokeStyle = `rgba(${r},${g},${b},0.11)`;
      ctx.lineWidth = 0.65 * dpr;
      ctx.stroke();

      // Depth-sorted particles
      proj.sort((a, b2) => a.z - b2.z);
      for (let i = 0; i < proj.length; i++) {
        const p = proj[i];
        const d = (p.z + 1) * 0.5;
        const alpha = (0.08 + d * 0.88) * p.tw;
        const rad = p.sz * (0.4 + d * 0.72);
        ctx.beginPath();
        ctx.arc(cx + p.x, cy + p.y, rad, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
        ctx.fill();
      }

      if (!still) raf = requestAnimationFrame(tick);
      else idle = setTimeout(() => { raf = requestAnimationFrame(tick); }, 350);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(idle);
      window.removeEventListener("resize", resize);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} style={{ width: "100%", height: "100%", display: "block" }} />;
}
