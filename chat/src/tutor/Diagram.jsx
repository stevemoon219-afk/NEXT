import { Line } from './Rich.jsx';
import { arrows, num, ticks } from './logic.js';

const W = 560, H = 300, PAD = { l: 48, r: 18, t: 16, b: 30 };

function Plot({ d }) {
  const [x0, x1] = d.x, [y0, y1] = d.y;
  const X = x => PAD.l + (x - x0) / (x1 - x0) * (W - PAD.l - PAD.r), Y = y => H - PAD.b - (y - y0) / (y1 - y0) * (H - PAD.t - PAD.b);
  const clip = 'plot-area';
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Graph of ${d.fn} from ${num(x0)} to ${num(x1)}`}>
      <clipPath id={clip}><rect x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={H - PAD.t - PAD.b} /></clipPath>
      {ticks(x0, x1, 7).map(v => <g key={`x${v}`}><line className={v === 0 ? 'axis' : 'grid'} x1={X(v)} x2={X(v)} y1={PAD.t} y2={H - PAD.b} /><text x={X(v)} y={H - 10} textAnchor="middle">{num(v)}</text></g>)}
      {ticks(y0, y1, 5).map(v => <g key={`y${v}`}><line className={v === 0 ? 'axis' : 'grid'} x1={PAD.l} x2={W - PAD.r} y1={Y(v)} y2={Y(v)} /><text x={PAD.l - 8} y={Y(v) + 4} textAnchor="end">{num(v)}</text></g>)}
      <g clipPath={`url(#${clip})`}>{d.lines.map((l, i) => <polyline key={i} className="curve" points={l.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ')} />)}</g>
      {d.mark.map(([x, y], i) => (
        <g key={i}><circle className="mark" cx={X(x)} cy={Y(y)} r="5" />
          <text className="strong" x={X(x) + (X(x) > W - 120 ? -10 : 10)} y={Y(y) + (Y(y) < 40 ? 18 : -9)} textAnchor={X(x) > W - 120 ? 'end' : 'start'}>({num(x)}, {num(y)})</text></g>))}
    </svg>
  );
}

function FreeBody({ d }) {
  const S = 340, c = S / 2, all = arrows(d.forces, 100);
  return (
    <svg viewBox={`-60 0 ${S + 120} ${S}`} role="img" aria-label={`Forces on ${d.body || 'the body'}: ${d.forces.map(f => `${f.name} ${num(f.size)} newtons at ${num(f.angle)} degrees`).join(', ')}`}>
      <defs><marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path className="tip" d="M0 0 10 5 0 10z" /></marker></defs>
      {all.map((f, i) => f.size > 0 && (
        <g key={i}><line className="force" x1={c + f.ux * 22} y1={c + f.uy * 22} x2={c + f.ux * 22 + f.x} y2={c + f.uy * 22 + f.y} markerEnd="url(#tip)" />
          <text className="strong" x={c + f.ux * 34 + f.x} y={c + f.uy * 34 + f.y + (f.uy > 0.5 ? 12 : f.uy < -0.5 ? -4 : 4)} textAnchor={f.ux > 0.4 ? 'start' : f.ux < -0.4 ? 'end' : 'middle'}>{f.name} {num(f.size)} N</text></g>))}
      <rect className="body" x={c - 22} y={c - 22} width="44" height="44" rx="6" />
      <text x={c} y={c + 4} textAnchor="middle">{d.body.slice(0, 7)}</text>
    </svg>
  );
}

const Steps = ({ d }) => (
  <ol className="flow">{d.steps.map((s, i) => <li key={i}><b><Line text={s.title} /></b>{s.text && <div><Line text={s.text} /></div>}</li>)}</ol>
);

export default function Diagram({ d }) {
  const Kind = { plot: Plot, free_body: FreeBody, svg_steps: Steps }[d?.type];
  return Kind ? <figure>{<Kind d={d} />}{d.type === 'plot' && <figcaption>y = {d.fn.replaceAll('**', '^').replaceAll('*', '·')}</figcaption>}</figure> : null;
}
