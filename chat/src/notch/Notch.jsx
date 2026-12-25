import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { tidy } from './logic.js';
import { runWave, ACCENT } from './wave.js';

const LABEL = { listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };
const GAP = 8;                       // space between the notch and the floating island
const CARD_W = 372, WIDGET = { width: 432, height: 500 };

const Icon = ({ d }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
const MIC = 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3';
const EYE = 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z';
const SEND = 'M12 19V5M5 12l7-7 7 7', STOP = 'M7 7h10v10H7z', OPEN = 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7', CLOSE = 'M6 15l6-6 6 6';

function Wave({ engine, view }) {
  const ref = useRef(null), latest = useRef(view);
  useEffect(() => { latest.current = view; });
  useEffect(() => runWave(ref.current, () => ({
    ...latest.current, level: latest.current.mirrored ? engine.live.mirror : engine.live.level,
  })), [engine]);
  return <canvas ref={ref} className="wave" aria-hidden="true" />;
}

const Confirm = ({ engine }) => (
  <div className="confirm" onClick={e => e.stopPropagation()}>
    <button className="pill go" onClick={() => engine.answerConfirm(true)}>Yes, go ahead</button>
    <button className="pill" onClick={() => engine.answerConfirm(false)}>Cancel</button>
  </div>
);

const Lesson = ({ engine, topic }) => (
  <div className="confirm" onClick={e => e.stopPropagation()}>
    <button className="pill" onClick={() => engine.openTutor(topic)}>Open in tutor</button>
  </div>
);

function Card({ engine, s, view }) {
  const text = view.mirrored ? s.mirror.response || s.mirror.transcript : s.answer || (s.notice ? '' : s.caption);
  const busy = view.state !== 'idle';
  return (
    <div className="card">
      {busy && (
        <div className="row">
          <span className="label">{LABEL[view.state]}</span>
          <Wave engine={engine} view={view} />
          {view.state === 'speaking' && !view.mirrored &&
            <button className="icon" title="Stop" onClick={e => { e.stopPropagation(); engine.interrupt(); }}><Icon d={STOP} /></button>}
        </div>
      )}
      {text && <div className="say">{tidy(text)}</div>}
      {s.notice && <div className="say notice">{s.notice}</div>}
      {s.confirm && !busy && <Confirm engine={engine} />}
      {s.lesson && text && <Lesson engine={engine} topic={s.lesson} />}
    </div>
  );
}

function Widget({ engine, bridge, s, view }) {
  const [draft, setDraft] = useState('');
  const list = useRef(null), input = useRef(null);
  const busy = view.state !== 'idle';

  useEffect(() => {
    const focus = () => input.current?.focus();
    focus();
    addEventListener('focus', focus);
    const off = bridge.onSummon(focus);
    return () => { removeEventListener('focus', focus); off?.(); };
  }, [bridge]);
  const toEnd = () => { list.current.scrollTop = list.current.scrollHeight; };
  useLayoutEffect(toEnd, [s.turns, s.answer, s.confirm, s.notice, s.lesson]);
  useEffect(() => {                  // the list shrinks when the wave strip opens: stay at the end
    const ro = new ResizeObserver(toEnd);
    ro.observe(list.current);
    return () => ro.disconnect();
  }, []);

  const submit = () => { if (draft.trim()) { engine.send(draft); setDraft(''); } };
  return (
    <div className="widget">
      <header>
        <i className="dot" /><b>NEXT</b>
        <span className="label">{LABEL[view.state]}</span>
        <button className="icon" title="Open the full NEXT window" onClick={() => { bridge.openHud(); engine.collapse(); }}><Icon d={OPEN} /></button>
        <button className="icon" title="Collapse (Esc)" onClick={engine.collapse}><Icon d={CLOSE} /></button>
      </header>
      {s.due.length > 0 && (
        <p className="due">Due for review:{s.due.map(c => <button key={c.id} onClick={() => engine.openTutor(`Review: ${c.name}`)}>{c.name}</button>)}</p>
      )}
      <div className="turns" ref={list} role="log" aria-live="polite">
        {!s.turns.length && !s.notice && <p className="empty">Ask me anything. Your conversations show up here.</p>}
        {s.turns.map((t, i) => <div key={t.id ?? `h${i}`} className={`turn ${t.role}`}>{t.role === 'user' ? t.content : tidy(t.content)}</div>)}
        {s.state === 'thinking' && s.answer && <div className="turn assistant">{tidy(s.answer)}</div>}
        {s.confirm && !busy && <Confirm engine={engine} />}
        {s.lesson && <Lesson engine={engine} topic={s.lesson} />}
        {s.notice && <div className="turn notice">{s.notice}</div>}
      </div>
      <div className={`strip ${busy ? 'on' : ''}`}>{busy && <Wave engine={engine} view={view} />}</div>
      <div className="entry">
        <textarea
          ref={input} rows={1} value={draft} placeholder="Message NEXT" aria-label="Message NEXT"
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        />
        <button className={`icon mic ${s.state === 'listening' ? 'on' : ''}`} title={s.state === 'listening' ? 'Stop listening' : 'Speak'} onClick={engine.listen}><Icon d={MIC} /></button>
        {s.state === 'speaking'
          ? <button className="icon send" title="Stop speaking" onClick={engine.interrupt}><Icon d={STOP} /></button>
          : <button className="icon send" title="Send" disabled={!draft.trim()} onClick={submit}><Icon d={SEND} /></button>}
      </div>
    </div>
  );
}

export default function Notch({ engine, bridge }) {
  const s = useSyncExternalStore(engine.subscribe, engine.getSnapshot);
  const [geo, setGeo] = useState(null);
  const [cardH, setCardH] = useState(56);
  const card = useRef(null);

  useEffect(() => {
    const off = bridge.onGeometry(setGeo);
    bridge.getGeometry().then(setGeo);
    return off;
  }, [bridge]);

  // What the island shows: our own exchange first, otherwise the HUD's.
  const mirrored = s.state === 'idle' && !!s.mirror && s.mirror.state !== 'idle';
  const view = { state: mirrored ? s.mirror.state : s.state, mirrored, muted: s.stealth, error: s.beat === 'error' };
  const hasCard = view.state !== 'idle' || s.answer || s.notice || s.confirm;
  const shape = s.expanded ? 'expanded' : !s.stealth && hasCard ? 'active' : 'collapsed';

  // Click-through everywhere except the island itself.
  useEffect(() => {
    let over = false;
    const report = v => { if (v !== over) { over = v; bridge.setInteractive(v); engine.hover(v); } };
    const move = e => report(!!document.elementFromPoint(e.clientX, e.clientY)?.closest('.island'));
    const leave = () => report(false);
    addEventListener('mousemove', move);
    document.documentElement.addEventListener('mouseleave', leave);
    return () => { removeEventListener('mousemove', move); document.documentElement.removeEventListener('mouseleave', leave); };
  }, [bridge, engine]);

  // Escape or clicking another app folds the widget away.
  useEffect(() => {
    if (!s.expanded) return;
    const openedAt = performance.now();
    // A key nothing handles makes macOS beep, or flash the screen when that is switched on.
    const key = e => {
      if (e.key === 'Escape') { e.preventDefault(); engine.collapse(); }
      else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) document.querySelector('.entry textarea')?.focus();
    };
    const blur = () => { if (performance.now() - openedAt > 400) engine.collapse(); };
    addEventListener('keydown', key);
    addEventListener('blur', blur);
    return () => { removeEventListener('keydown', key); removeEventListener('blur', blur); };
  }, [s.expanded, engine]);

  useLayoutEffect(() => {
    if (shape !== 'active' || !card.current) return;
    const ro = new ResizeObserver(() => setCardH(card.current?.offsetHeight || 56));
    ro.observe(card.current);
    return () => ro.disconnect();
  }, [shape, !geo]);

  if (!geo) return null;
  const { notch, hasNotch } = geo, centre = notch.x + notch.width / 2, below = notch.height + GAP;
  const box =
    shape === 'expanded' ? { top: below, width: WIDGET.width, height: Math.min(WIDGET.height, geo.window.height - below - 24), borderRadius: 28 }
    : shape === 'active' ? { top: below, width: CARD_W, height: cardH, borderRadius: 24 }
    : hasNotch ? { top: 0, width: notch.width, height: notch.height + (s.stealth ? 0 : 7), borderRadius: '0 0 12px 12px' }   // the notch grows a lip
    : { top: notch.height + 4, width: 64, height: 8, borderRadius: 4 };

  return (
    <div className={`stage ${s.stealth ? 'stealth' : ''} ${s.handsFree ? 'ears' : ''} ${hasNotch ? '' : 'no-notch'}`}
         style={{ '--accent': s.stealth ? '#8b909a' : ACCENT[view.error ? 'error' : view.state] }}>
      {s.stealth && shape === 'collapsed' && (
        <i className="cue" style={{ left: hasNotch ? notch.x + notch.width + 6 : centre - 1.5, top: notch.height / 2 - 1.5 }} />
      )}
      {s.looking && (
        <span className="eye" role="img" aria-label="NEXT is sending a picture of the screen to the model"
              title="NEXT is looking at a picture of the screen"
              style={{ left: hasNotch ? notch.x + notch.width + 14 : centre + 40, top: notch.height / 2 - 8 }}><Icon d={EYE} /></span>
      )}
      <div className={`island ${shape} ${s.beat || ''}`} style={{ left: centre, ...box }}
           onClick={shape === 'expanded' ? undefined : engine.expand}>
        {shape === 'active' && <div ref={card}><Card engine={engine} s={s} view={view} /></div>}
        {shape === 'expanded' && <Widget engine={engine} bridge={bridge} s={s} view={view} />}
        {shape === 'collapsed' && !s.stealth && <i className="lip" />}
      </div>
    </div>
  );
}
