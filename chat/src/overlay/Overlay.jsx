import { useEffect, useRef, useState } from 'react';
import { ARM_MS, reveal, timeLeft } from './logic.js';
import { Disagree, Lock, Warn } from './Guard.jsx';
import Task from './Task.jsx';
import Teach, { Region, Tail } from './Teach.jsx';

const SHIELD = 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z';
const ALERT  = 'M12 4l9 16H3L12 4zM12 10v4M12 17v.5';

function Approval({ item, bridge, error }) {
  const { body } = item;
  const [now, setNow] = useState(Date.now());
  const [armed, setArmed] = useState(false);
  const [sent, setSent] = useState(false);
  const [more, setMore] = useState(false);
  const text = useRef(null);
  const high = body.tier >= 3;

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 500), arm = setTimeout(() => setArmed(true), ARM_MS);
    return () => { clearInterval(tick); clearTimeout(arm); };
  }, []);
  useEffect(() => { if (error) setSent(false); }, [error]);
  const measure = () => { const t = text.current; if (t) setMore(t.scrollHeight - t.scrollTop - t.clientHeight > 4); };
  useEffect(measure, [body.text]);

  const answer = action => { setSent(true); bridge.act({ id: item.id, action }); };
  return (
    <section className={`bubble${high ? ' high' : ''}`} style={{ '--agent': body.color }}
      role="alertdialog" aria-label={`Approval needed: ${body.title}`}>
      <header>
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d={high ? ALERT : SHIELD} /></svg>
        <span className="word">{high ? 'High risk' : 'Approval'}</span>
        <span className="agent">Agent {body.agent}</span>
        <span className="time">{timeLeft(body.expires, now)}</span>
      </header>
      <h1>{body.title}</h1>
      <pre ref={text} onScroll={measure} tabIndex={0} aria-label="Exactly what will happen">{reveal(body.text)}</pre>
      {more && <p className="more">Scroll to see all of it</p>}
      {body.reason && <p className="why">{body.reason}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <footer>
        <button className="no" disabled={sent} onClick={() => answer('dont')}>Don’t</button>
        <button className="yes" disabled={!armed || sent} onClick={() => answer('allow_once')}>Allow once</button>
      </footer>
    </section>
  );
}

// Drawn next to their target, or at the bottom of the screen without one.
const POINTING = { teach: Teach, tour: Teach, disagree: Disagree, warn: Warn, lock: Lock };
const START = { items: [], inset: { top: 0, right: 0 }, origin: { x: 0, y: 0 }, area: [0, 0, innerWidth, innerHeight] };

export default function Overlay({ bridge }) {
  const [view, setView] = useState(START);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    const off = [
      bridge.onItems(v => setView({ ...START, ...v })),
      bridge.onFailed(({ id, error }) => setErrors(e => ({ ...e, [id]: error }))),
    ];
    bridge.ready();
    return () => off.forEach(f => f?.());
  }, [bridge]);

  // Clicks pass through the window except while the pointer is over a bubble.
  useEffect(() => {
    let over = false;
    const set = v => { if (v !== over) { over = v; bridge.setInteractive(v); } };
    const move = e => set(!!document.elementFromPoint(e.clientX, e.clientY)?.closest('.bubble'));
    const leave = () => set(false);
    window.addEventListener('mousemove', move);
    document.addEventListener('mouseleave', leave);
    return () => { set(false); window.removeEventListener('mousemove', move); document.removeEventListener('mouseleave', leave); };
  }, [bridge, view]);

  const approvals = view.items.filter(i => i.kind === 'approve');
  const tasks = view.items.filter(i => i.kind === 'task');
  // An approval or a question must never be covered by an explanation.
  const taken = approvals.length + tasks.length ? [[innerWidth - view.inset.right - 16 - 372, 0, 388, view.inset.top + 28 + approvals.length * 330 + tasks.length * 210]] : [];
  return (
    <>
      {view.tail && <Tail tail={view.tail} origin={view.origin} />}
      {view.items.filter(i => POINTING[i.kind]).map(item => {
        const Bubble = POINTING[item.kind];
        return <Bubble key={item.id} item={item} view={view} bridge={bridge} taken={taken} />;
      })}
      <main style={{ top: view.inset.top + 16, right: view.inset.right + 16 }}>
        {approvals.map(item => <Approval key={item.id} item={item} bridge={bridge} error={errors[item.id]} />)}
        {tasks.map(item => <Task key={item.id} item={item} bridge={bridge} />)}
      </main>
      {view.region && <Region bridge={bridge} />}
    </>
  );
}
