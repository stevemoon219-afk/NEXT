import { useEffect, useRef } from "react";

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

    const resize = () => {
      // Use offsetWidth/Height so we catch container-driven size changes,
      // not just window resize events
      canvas.width  = canvas.offsetWidth  * dpr;
      canvas.height = canvas.offsetHeight * dpr;
    };
    resize();
    window.addEventListener("resize", resize);
    // Also watch the canvas element itself so sidebar toggles trigger a resize
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const N = 900;
    const pts = Array.from({ length: N }, (_, i) => {
      const phi = Math.acos(1 - 2 * (i + 0.5) / N);
      const theta = Math.PI * (1 + Math.sqrt(5)) * i;
      return {
        phi, theta,
        tw: Math.random() * Math.PI * 2,
        sz: 0.5 + Math.random() * 1.4,
        nIdx: [],
      };
    });

    // Pre-compute neighbor pairs for connection lines
    const PAIRS = [];
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        const dPhi = pts[i].phi - pts[j].phi;
        const dTheta = pts[i].theta - pts[j].theta;
        if (Math.abs(dPhi) < 0.18 && Math.abs(dTheta % (Math.PI * 2)) < 0.18) {
          PAIRS.push([i, j]);
          if (PAIRS.length > 600) break;
        }
      }
      if (PAIRS.length > 600) break;
    }

    let rot = 0, frame = 0, raf;

    const COLOR = { STANDBY: [14, 165, 233], LISTENING: [0, 255, 153], PROCESSING: [255, 170, 0], SPEAKING: [170, 68, 255], ERROR: [255, 68, 68] };

    let idle;
    const tick = () => {
      // Paused (e.g. map takeover covers the canvas): idle cheaply instead of drawing
      if (pausedRef.current) { idle = setTimeout(tick, 250); return; }
      const st = stateRef.current;
      const [r, g, b] = COLOR[st] || COLOR.STANDBY;
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);

      const t = performance.now() / 1000;
      const speed = st === "SPEAKING" ? 0.007 : st === "LISTENING" ? 0.006 : st === "PROCESSING" ? 0.0055 : 0.004;
      rot += speed; frame++;

      const cx = W / 2, cy = H / 2;
      const baseR = Math.min(W, H) * 0.36;
      let radiusScale = 1;
      if (st === "STANDBY") {
        radiusScale = 1 + 0.025 * Math.sin(t * 1.1);
      } else if (st === "LISTENING") {
        radiusScale = 1.04 + 0.03 * Math.sin(t * 2.4);
      } else if (st === "PROCESSING") {
        radiusScale = 0.98 + 0.02 * Math.sin(t * 1.7);
      } else if (st === "SPEAKING") {
        // Multi-frequency organic breathing (from Nexus OrbWindow)
        radiusScale = 1
          + 0.085 * Math.sin(t * 3.9)
          + 0.052 * Math.sin(t * 7.1)
          + 0.030 * Math.sin(t * 13.5)
          + 0.016 * Math.sin(t * 2.4);
        radiusScale = Math.max(0.84, Math.min(1.22, radiusScale));
      }
      const R = baseR * radiusScale;

      // Outer rings
      const pulse = st !== "STANDBY" ? 0.04 + 0.02 * Math.sin(frame * 0.08) : 0;
      [1.05, 1.15].forEach((scale, idx) => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * (scale + pulse), 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${r},${g},${b},${idx === 0 ? 0.08 : 0.04})`;
        ctx.lineWidth = dpr;
        ctx.stroke();
      });

      // Listening: concentric expanding ripple rings
      if (st === "LISTENING") {
        for (let i = 0; i < 3; i++) {
          const age = (t * 0.75 + i / 3) % 1;
          const rr = R * (1.06 + age * 0.42);
          const alpha = 0.45 * (1 - age);
          ctx.beginPath();
          ctx.arc(cx, cy, rr, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.5 * dpr;
          ctx.stroke();
        }
      }

      // Processing: rotating orbital arc
      if (st === "PROCESSING") {
        const startAng = t * 3.6;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 1.14, startAng, startAng + (115 * Math.PI) / 180);
        ctx.strokeStyle = `rgba(${r},${g},${b},0.65)`;
        ctx.lineWidth = 2.5 * dpr;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.lineCap = "butt";
      }

      // Project all particles
      const proj = pts.map(p => {
        const th = p.theta + rot;
        const x = R * Math.sin(p.phi) * Math.cos(th);
        const y = R * Math.cos(p.phi);
        const z = R * Math.sin(p.phi) * Math.sin(th);
        const tw = 0.7 + 0.3 * Math.sin(frame * 0.025 + p.tw);
        return { x, y, z, sz: p.sz * dpr, tw };
      });

      // Draw connection lines (front-facing pairs only)
      PAIRS.forEach(([i, j]) => {
        const a = proj[i], b2 = proj[j];
        if (a.z < 0 || b2.z < 0) return;
        const da = (a.z / R + 1) / 2;
        const db2 = (b2.z / R + 1) / 2;
        const alpha = Math.min(da, db2) * 0.12;
        ctx.beginPath();
        ctx.moveTo(cx + a.x, cy + a.y);
        ctx.lineTo(cx + b2.x, cy + b2.y);
        ctx.strokeStyle = `rgba(${r},${g},${b},${alpha})`;
        ctx.lineWidth = 0.5 * dpr;
        ctx.stroke();
      });

      // Sort and draw particles
      proj.sort((a, b2) => a.z - b2.z);
      proj.forEach(({ x, y, z, sz, tw }) => {
        const d = (z / R + 1) / 2;
        const alpha = (0.05 + d * 0.95) * tw;
        const s = sz * (0.2 + d * 0.9);
        ctx.beginPath();
        ctx.arc(cx + x, cy + y, s, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
        ctx.fill();
      });

      // Core glow
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.35);
      grad.addColorStop(0, `rgba(${r},${g},${b},0.12)`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      raf = requestAnimationFrame(tick);
    };
    tick();

    return () => { cancelAnimationFrame(raf); clearTimeout(idle); window.removeEventListener("resize", resize); ro.disconnect(); };
  }, []);

  return <canvas ref={ref} style={{ width: "100%", height: "100%", display: "block" }} />;
}
