import { useEffect, useState } from 'react';
import { ARM_MS, reveal } from './logic.js';

const ICON = {
  ask:  'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 16.5v.5',
  plan: 'M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5',
  rec:  'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
  warn: 'M12 4l9 16H3L12 4zM12 10v4M12 17v.5',
  note: 'M5 12.5l4.5 4.5L19 7.5',
};

/** A note or question about work NEXT is doing. Text is always drawn as text: some of it comes from files and pages. */
export default function Task({ item, bridge }) {
  const { body, actions } = item;
  const [armed, setArmed] = useState(false), [sent, setSent] = useState(false);
  useEffect(() => { const t = setTimeout(() => setArmed(true), ARM_MS); return () => clearTimeout(t); }, []);
  const answer = action => { setSent(true); bridge.act({ id: item.id, action }); };
  const [main, ...rest] = body.options;
  return (
    <section className={`bubble task ${body.look}`} role={body.look === 'ask' ? 'alertdialog' : 'status'} aria-label={body.title}>
      <header>
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d={ICON[body.look] || ICON.note} /></svg>
        <span className="word">{body.word}</span>
        {body.agent > 0 && <span className="agent">Agent {body.agent}</span>}
        {actions.includes('close') && <button className="x" aria-label="Close" onClick={() => answer('close')}>✕</button>}
      </header>
      <h1>{reveal(body.title)}</h1>
      {body.text && <p>{reveal(body.text)}</p>}
      {body.lines.length > 0 && <ul>{body.lines.map((l, n) => <li key={n}>{reveal(l)}</li>)}</ul>}
      {main && (
        <footer>
          {rest.reverse().map(o => <button key={o.id} disabled={!armed || sent} onClick={() => answer(o.id)}>{reveal(o.label)}</button>)}
          <button className="yes" disabled={!armed || sent} onClick={() => answer(main.id)}>{reveal(main.label)}</button>
        </footer>
      )}
    </section>
  );
}
