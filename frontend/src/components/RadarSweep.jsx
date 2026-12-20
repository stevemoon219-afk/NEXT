import { useEffect, useRef } from "react";

export default function RadarSweep({ blips = [] }) {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      canvas.width = r.width * dpr;
      canvas.height = r.height * dpr;
    };
    resize();
    window.addEventListener("resize", resize);

    // Randomly placed blips that persist briefly
    const dots = Array.from({ length: 12 }, () => ({
      a: Math.random() * Math.PI * 2,
      r: 0.2 + Math.random() * 0.72,
      life: Math.random(),
      speed: 0.003 + Math.random() * 0.004,
    }));

    let angle = 0, raf;

    const tick = () => {
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      angle += 0.025;

      const cx = W / 2, cy = H / 2;
      const R = Math.min(W, H) * 0.46;

      // Range rings
      [0.33, 0.66, 1].forEach(s => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * s, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(14,165,233,0.12)";
        ctx.lineWidth = dpr;
        ctx.stroke();
      });

      // Crosshairs
      ctx.strokeStyle = "rgba(14,165,233,0.08)";
      ctx.lineWidth = dpr;
      [[cx, cy - R, cx, cy + R], [cx - R, cy, cx + R, cy]].forEach(([x1, y1, x2, y2]) => {
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      });

      // Sweep trail gradient
      const sweep = ctx.createConicalGradient
        ? null // not standard, use manual arc fill
        : null;

      // Draw sweep using arc segments
      const TRAIL = Math.PI * 0.55;
      for (let i = 0; i < 40; i++) {
        const a0 = angle - (TRAIL * i) / 40;
        const a1 = angle - (TRAIL * (i + 1)) / 40;
        const alpha = (1 - i / 40) * 0.22;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, R, a0, a1, true);
        ctx.closePath();
        ctx.fillStyle = `rgba(14,165,233,${alpha.toFixed(3)})`;
        ctx.fill();
      }

      // Sweep tip line
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R * Math.cos(angle), cy + R * Math.sin(angle));
      ctx.strokeStyle = "rgba(56,189,248,0.9)";
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();

      // Blip dots
      dots.forEach(d => {
        d.life -= d.speed;
        if (d.life <= 0) {
          d.a = Math.random() * Math.PI * 2;
          d.r = 0.2 + Math.random() * 0.72;
          d.life = 0.6 + Math.random() * 0.4;
          d.speed = 0.003 + Math.random() * 0.004;
        }
        const bx = cx + d.r * R * Math.cos(d.a);
        const by = cy + d.r * R * Math.sin(d.a);
        const alpha = Math.min(d.life * 2, 1) * 0.85;
        ctx.beginPath();
        ctx.arc(bx, by, 2.5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(0,255,153,${alpha.toFixed(2)})`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(bx, by, 5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(0,255,153,${(alpha * 0.25).toFixed(2)})`;
        ctx.fill();
      });

      // Center dot
      ctx.beginPath();
      ctx.arc(cx, cy, 3 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(56,189,248,0.9)";
      ctx.fill();

      raf = requestAnimationFrame(tick);
    };
    tick();

    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); };
  }, []);

  return <canvas ref={ref} style={{ width: "100%", height: "100%", display: "block" }} />;
}
