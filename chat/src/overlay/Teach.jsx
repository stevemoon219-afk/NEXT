import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lineFor, place, rectOf, tailAt, wedge } from './logic.js';

const LAMP = 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z';
const FLAG = 'M5 21V4M5 4h11l-2 4 2 4H5';
const LEVELS = { 1: 'What', 2: 'Why', 3: 'Derive' };
const LABELS = {
  simpler: 'Simpler', tutor: 'Full lesson', deeper: 'Deeper', show_me: 'Show me', close: 'Close', retry: 'Try again', next: 'Next', back: 'Back',
};
const HINTS = {
  teach: { deeper: '⌃⌥↑', simpler: '⌃⌥↓', close: '⌃⌥Esc' },
  tour:  { next: '→', back: '←', close: 'Esc' },
};

export const local = (f, o) => f && [f[0] - o.x, f[1] - o.y, f[2], f[3]];

/** Outline, tail or line, and the bubble itself. Used for both explanations and tours. */
export default function Teach({ item, view, bridge, taken }) {
  const { body, kind } = item, tour = kind === 'tour';
  const box = useRef(null), text = useRef(null);
  const [size, setSize] = useState([360, 130]);
  const [pointing, setPointing] = useState(false);
  const side = useRef(null);
  const target = local(item.target?.frame, view.origin);

  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => { const b = box.current; if (b) setSize([b.offsetWidth, b.offsetHeight]); });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {                        // tells the backend how long it took to appear
    const id = requestAnimationFrame(() => requestAnimationFrame(() => bridge.painted?.({ id: item.id })));
    return () => cancelAnimationFrame(id);
  }, [bridge, item.id, body.level, body.step]);
  useEffect(() => { if (text.current) text.current.scrollTop = 0; }, [body.level, body.step]);
  useEffect(() => {
    if (!pointing) return;
    const t = setTimeout(() => setPointing(false), 1800);
    return () => clearTimeout(t);
  }, [pointing]);

  const avoid = [...(item.avoid || []).map(f => local(f, view.origin)), ...taken];
  const at = place({ target, size, area: view.area, avoid, prefer: side.current });
  side.current = at.side;
  const line = at.side === 'line' && target ? lineFor(at, size, target) : null;
  const press = action => {
    if (action === 'show_me') { setPointing(true); return; }
    bridge.act({ id: item.id, action });
  };
  const ring = target && [target[0] - 3, target[1] - 3, target[2] + 6, target[3] + 6];
  const [w, h] = [view.area[0] + view.area[2] + 4000, view.area[1] + view.area[3] + 4000];

  return (
    <>
      {ring && (
        <svg className="layer" aria-hidden="true">
          {(pointing || (tour && !body.task)) &&
            <path className="dim" fillRule="evenodd" d={`M-10-10H${w}V${h}H-10ZM${ring[0]} ${ring[1]}v${ring[3]}h${ring[2]}v${-ring[3]}Z`} />}
          {line && <line className="link" x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} />}
          <rect className={`ring${pointing ? ' pulse' : ''}`} x={ring[0]} y={ring[1]} width={ring[2]} height={ring[3]} rx="7" />
        </svg>
      )}
      <section ref={box} className={`bubble teach ${at.side}`} role="dialog" aria-label={tour ? 'Guided tour' : 'Explanation'}
        style={{ left: at.x, top: at.y, '--tail': target ? `${tailAt(at, size, target)}px` : 0 }}>
        {target && at.side !== 'line' && <i className="tail" aria-hidden="true" />}
        <header>
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d={tour ? FLAG : LAMP} /></svg>
          <span className="word">{tour ? (body.task ? 'Your turn' : 'Tour') : 'Explain'}</span>
          {!tour && !body.message && <span>{LEVELS[body.level]}</span>}
          <span className="name">{tour ? body.label : item.target?.label}</span>
          {tour && body.total > 0 && <span className="time">{body.step} of {body.total}</span>}
        </header>
        <div className="text" ref={text} role="status" aria-live="polite" aria-busy={!!body.streaming}>
          {body.text ? <p>{body.text}</p> : <p className="wait">{body.picture ? 'Looking at a picture of this spot…' : 'Reading this…'}</p>}
          {body.check && <p className="check">{body.check}</p>}
          {body.hint && <p className="check">{body.result === 'shown' ? body.hint : `Not that one. ${body.hint}`}</p>}
          {body.offer && !body.streaming && <p className="note">This is the third time today. A full lesson might make it stick.</p>}
          {body.note && <p className="note">{body.note}</p>}
        </div>
        {body.choices?.length > 0 && (
          <div className="choices">
            {body.choices.map((c, i) => <button key={i} onClick={() => bridge.act({ id: item.id, action: 'choose', choice: i })}>{c}</button>)}
          </div>
        )}
        <footer>
          {item.actions.filter(a => LABELS[a]).map(a => (
            <button key={a} className={a === 'next' ? 'yes' : a === 'close' ? 'quiet' : ''} title={HINTS[kind]?.[a]} onClick={() => press(a)}>{LABELS[a]}</button>
          ))}
        </footer>
      </section>
    </>
  );
}

/** Joins the tutor window to what it was opened on. The window itself is drawn by electron/tutor. */
export function Tail({ tail, origin }) {
  const box = local(tail.box, origin), t = local(tail.target, origin), points = wedge(box, t);
  return points && (
    <svg className="layer" aria-hidden="true">
      <polygon className="wedge" points={points.map(p => p.join(',')).join(' ')} />
      <rect className="ring" x={t[0] - 3} y={t[1] - 3} width={t[2] + 6} height={t[3] + 6} rx="7" />
    </svg>
  );
}

/** Draw a box around part of the screen. Escape cancels it. */
export function Region({ bridge }) {
  const [from, setFrom] = useState(null), [to, setTo] = useState(null);
  const point = e => ({ x: e.clientX, y: e.clientY });
  const r = from && to ? rectOf(from, to) : null;
  return (
    <div className="region" role="application" aria-label="Draw a box around what you want explained"
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setFrom(point(e)); setTo(point(e)); }}
      onPointerMove={e => from && setTo(point(e))}
      onPointerUp={e => from && bridge.region({ rect: rectOf(from, point(e)) })}>
      {!from && <p>Draw a box around what you want explained. Esc cancels.</p>}
      {r && <i style={{ left: r[0], top: r[1], width: r[2], height: r[3] }} />}
    </div>
  );
}
