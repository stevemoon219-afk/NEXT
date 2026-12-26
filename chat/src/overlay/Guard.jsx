import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { splitSite, place, tailAt, lineFor } from './logic.js';
import { local } from './Teach.jsx';

const SPEECH = 'M4 5h16v11H11l-4 4v-4H4zM9 9l6 4M15 9l-6 4';
const ALERT  = 'M12 4l9 16H3L12 4zM12 10v4M12 17v.5';
const LOCK   = 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z';
const SURE   = { low: 'Low confidence', medium: 'Medium confidence', high: 'High confidence' };

/** A bubble with a colour, an icon and a word, placed like an explanation. */
function Shell({ item, view, bridge, taken, look, icon, word, right, label, role = 'dialog', children }) {
  const box = useRef(null), side = useRef(look === 'warn' ? 'below' : null);     // beside a page's top edge it would cover the tabs
  const [size, setSize] = useState([380, 200]);
  const target = local(item.target?.frame, view.origin);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => { const b = box.current; if (b) setSize([b.offsetWidth, b.offsetHeight]); });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { bridge.painted?.({ id: item.id }); }, [bridge, item.id]);
  const inside = item.kind === 'lock' && target;            // in the middle of the page it covers
  const [w, h] = size, [ax, ay, aw, ah] = view.area;
  const at = inside
    ? { x: Math.max(ax + 16, Math.min(ax + aw - w - 16, target[0] + (target[2] - w) / 2)), y: Math.max(ay + 16, Math.min(ay + ah - h - 16, target[1] + (target[3] - h) / 2)), side: 'none' }
    : place({ target, size, area: view.area, avoid: taken, prefer: side.current });
  side.current = at.side;
  const line = at.side === 'line' && target ? lineFor(at, size, target) : null;
  return (
    <>
      {line && <svg className={`layer ${look}`} aria-hidden="true"><line className="link" x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} /></svg>}
      <section ref={box} className={`bubble teach guard ${look} ${at.side}`} role={role} aria-label={label}
        style={{ left: at.x, top: at.y, '--tail': target && !inside ? `${tailAt(at, size, target)}px` : 0 }}>
        {target && !inside && at.side !== 'line' && <i className="tail" aria-hidden="true" />}
        <header>
          <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d={icon} /></svg>
          <span className="word">{word}</span>
          {right && <span className="time">{right}</span>}
        </header>
        {children}
      </section>
    </>
  );
}

export function Disagree(props) {
  const { item, bridge } = props, b = item.body, act = action => bridge.act({ id: item.id, action });
  return (
    <Shell {...props} look="disagree" icon={SPEECH} word="Disagree" right={SURE[b.confidence]} label="NEXT disagrees">
      <div className="text" role="status">
        <p><b>I disagree with this:</b> {b.claim}</p>
        <p className="fair">Your best case: {b.his_case}</p>
        <p>{b.problem}</p>
        <p><b>Instead:</b> {b.alternative}</p>
        <p className="fair">What would change my mind: {b.would_change_my_mind}</p>
        {b.step === 'hold' && <p className="note">OK. Tell NEXT your reason and it will answer that reason.</p>}
      </div>
      <footer>
        {item.actions.includes('source') && <button className="quiet" onClick={() => act('source')}>Source</button>}
        {item.actions.includes('discuss') && <button onClick={() => act('discuss')}>Discuss</button>}
        {item.actions.includes('hold') && <button onClick={() => act('hold')}>I still disagree</button>}
        {item.actions.includes('agree') && <button className="yes" onClick={() => act('agree')}>Fair point</button>}
        {item.actions.includes('close') && <button onClick={() => act('close')}>Close</button>}
      </footer>
    </Shell>
  );
}

function Address({ host, site }) {
  const [before, name] = splitSite(host, site);
  return <p className="address">{before}<b>{name}</b></p>;
}

function Content({ body }) {
  return (
    <>
      <h1>{body.title}</h1>
      <Address host={body.host} site={body.site} />
      <ul>{body.evidence.map((e, i) => <li key={i}>{e.text}</li>)}</ul>
      <p>{body.risk}</p>
      {body.advisory && <p className="fair">Advisory provided by Google. Its list can miss risky sites and can include safe ones by mistake.</p>}
    </>
  );
}

export function Warn(props) {
  const { item, bridge } = props;
  return (
    <Shell {...props} look="warn" icon={ALERT} word="Careful" label="Warning" role="alertdialog">
      <div className="text"><Content body={item.body} /></div>
      <footer><button onClick={() => bridge.act({ id: item.id, action: 'close' })}>OK</button></footer>
    </Shell>
  );
}

/** Shown over a page in a browser that doesn't have the extension. */
export function Lock(props) {
  const { item, bridge, view } = props, body = item.body;
  const [step, setStep] = useState('stop'), [left, setLeft] = useState(0), [why, setWhy] = useState(false);
  const [typed, setTyped] = useState(''), [error, setError] = useState(''), token = useRef('');
  useEffect(() => {
    if (step !== 'mistake' || left <= 0) return;
    const t = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(t);
  }, [step, left]);

  const mistake = async () => {
    const r = await bridge.override({ id: item.id, step: 'start' });
    if (r.error) { setError(r.error); return; }
    token.current = r.token; setError(''); setLeft(r.wait); setStep('mistake');
    bridge.act({ id: item.id, action: 'mistake' });          // the window may take the keyboard now
  };
  const open = async always => {
    const r = await bridge.override({ id: item.id, step: 'finish', token: token.current, typed });
    if (r.error) { setError(r.error); return; }
    if (always) await bridge.override({ id: item.id, step: 'trust', token: token.current });
    bridge.act({ id: item.id, action: 'cancel' });
  };
  const marks = why ? (body.marks || []).map(m => local(m, view.origin)) : [];
  return (
    <>
      {marks.length > 0 && <svg className="layer locked" aria-hidden="true">
        {marks.map((m, i) => <rect key={i} className="ring pulse" x={m[0] - 3} y={m[1] - 3} width={m[2] + 6} height={m[3] + 6} rx="7" />)}</svg>}
      <Shell {...props} look="locked" icon={LOCK} word="Locked" label="Page locked" role="alertdialog">
        <div className="text">
          <Content body={body} />
          {why && <p className="note">The underlined part of the address says who owns this page{marks.length ? '. The red outline marks where it asks for your password' : ''}.</p>}
          {step === 'mistake' && (
            <form onSubmit={e => { e.preventDefault(); if (!left) open(false); }}>
              <label htmlFor="site">Type the name of the site this page is really on{left ? ` (in ${left} s)` : ''}:</label>
              <input id="site" key={left ? 'wait' : 'go'} autoFocus={!left} disabled={!!left} value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" spellCheck="false" />
              <p className="fair">In this browser NEXT can’t turn off forms or downloads. Don’t type a password here.</p>
            </form>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </div>
        <footer>
          {step === 'stop' && <button className="quiet" onClick={mistake}>This is a mistake</button>}
          {step === 'stop' && <button onClick={() => setWhy(true)} disabled={why}>Show me why</button>}
          {step === 'mistake' && <button className="quiet" disabled={!!left} onClick={() => open(true)}>Always allow</button>}
          {step === 'mistake' && <button disabled={!!left} onClick={() => open(false)}>Open for 10 min</button>}
          <button className="yes" onClick={() => bridge.act({ id: item.id, action: 'back' })}>Go back safely</button>
        </footer>
      </Shell>
    </>
  );
}
