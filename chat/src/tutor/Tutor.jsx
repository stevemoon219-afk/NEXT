import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from './api.js';
import Diagram from './Diagram.jsx';
import Pad, { toJpeg } from './Pad.jsx';
import Rich from './Rich.jsx';
import { record } from '../notch/audio.js';
import { can, current, forBoard, GRADES, KINDS, MODES, STEPS } from './logic.js';

const Icon = ({ d, size = 17 }) => <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const CAP = 'M2 9l10-5 10 5-10 5L2 9zM6 11.5V16c3 2.7 9 2.7 12 0v-4.5M22 9v6', X = 'M6 6l12 12M18 6L6 18';
const PIN = 'M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v7', BOARD = 'M4 5h16v11H4zM9 20l3-4 3 4', LOG = 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01';
const MIC = 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3', CAM = 'M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z';
const PEN = 'M4 20l1-4L16 5l3 3L8 19l-4 1zM14 7l3 3', HOME = 'M4 11l8-7 8 7M6 10v10h12V10';
const SPARK = 'M8 3l1.4 3.6L13 8l-3.6 1.4L8 13l-1.4-3.6L3 8l3.6-1.4zM17 12l1.1 2.9L21 16l-2.9 1.1L17 20l-1.1-2.9L13 16l2.9-1.1z', BOLT = 'M13 3L5 13.5h6L10 21l8-10.5h-6z', PLAY = 'M7 4.5v15L19 12z';
const LIMIT = 2000;                       // the longest topic the backend takes
const WORKING = { plan: 'Planning the lesson…', calculate: 'Checking the numbers…', web_search: 'Looking for current sources…', code_execution: 'Running code…', bash_code_execution: 'Running code…', text_editor_code_execution: 'Writing code…' };
const LAST = 'next-tutor-lesson', keep = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* private window */ } };
const kept = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const day = d => d && new Date(`${d.slice(0, 10)}T12:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const offline = e => (e instanceof TypeError ? 'NEXT’s backend isn’t running. Your lesson is saved.' : e.message);

// The blue waves behind everything. Drawn with gradients only: no shadows or blur.
const Waves = () => (
  <svg className="waves" viewBox="0 0 640 720" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="wave-top" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#2f6bff" stopOpacity=".03" /><stop offset="1" stopColor="#2f6bff" stopOpacity=".38" /></linearGradient>
      <radialGradient id="wave-air" gradientUnits="userSpaceOnUse" cx="680" cy="560" r="300"><stop offset="0" stopColor="#2456e8" stopOpacity=".26" /><stop offset="1" stopColor="#2456e8" stopOpacity="0" /></radialGradient>
      <linearGradient id="wave-low" gradientUnits="userSpaceOnUse" x1="620" y1="540" x2="570" y2="690"><stop offset="0" stopColor="#2f6bff" stopOpacity=".38" /><stop offset="1" stopColor="#0a1a4a" stopOpacity=".1" /></linearGradient>
      <linearGradient id="wave-edge" x1="0" x2="1"><stop offset="0" stopColor="#4f8cff" stopOpacity="0" /><stop offset="1" stopColor="#4f8cff" stopOpacity=".8" /></linearGradient>
    </defs>
    <path d="M0 0H182C150 50 95 82 0 88Z" fill="url(#wave-top)" />
    <rect width="640" height="720" fill="url(#wave-air)" />
    <path d="M210 720C420 680 480 580 640 540V720Z" fill="url(#wave-low)" />
    <path d="M210 720C420 680 480 580 640 540" fill="none" stroke="url(#wave-edge)" vectorEffect="non-scaling-stroke" />
  </svg>);

function Claims({ claims = [] }) {
  const doubt = claims.filter(c => c.status === 'uncertain'), found = [...new Map(claims.filter(c => c.url).map(c => [c.url, c])).values()];
  return (
    <>
      {doubt.length > 0 && <div className="doubt"><b>Not certain</b>{doubt.map((c, i) => <Rich key={i} text={c.text} />)}</div>}
      {found.length > 0 && <p className="sources">Sources: {found.map((c, i) => <span key={c.url}>{i > 0 && ', '}<a href={c.url} target="_blank" rel="noreferrer">{c.title || c.url}</a>{c.date && ` (${c.date})`}</span>)}</p>}
    </>
  );
}
const Runs = ({ runs = [] }) => runs.map((r, i) => (
  <div className="run" key={i}><pre><code>{r.code}</code></pre><b>{r.failed ? 'Output (it failed)' : 'Output'}</b><pre>{r.output || '(nothing printed)'}</pre></div>));

function Turn({ t }) {
  return (
    <>
      {(t.grade || t.kind) && <p className={`tag ${t.grade || ''}`}>{t.grade ? GRADES[t.grade] : KINDS[t.kind]}{t.misconception && <span>: <Rich text={t.misconception} /></span>}</p>}
      <Rich text={t.say} />
      <Diagram d={t.diagram} />
      <Runs runs={t.runs || []} />
      <Claims claims={t.claims} />
    </>
  );
}

const History = ({ lesson }) => (
  <div className="history">{lesson.turns.map((t, i) => t.who === 'steve'
    ? <blockquote key={i}>{t.text || 'A photo'}{t.photo && t.text && ' (with a photo)'}</blockquote>
    : <section key={i}><h3>{STEPS[t.step]}</h3><Turn t={t} />{t.question && <div className="ask"><Rich text={t.question.text} /></div>}</section>)}</div>
);

function Home({ onStart, onOpen, topic: first }) {
  const [topic, setTopic] = useState(first || ''), [mode, setMode] = useState(''), [list, setList] = useState([]), [known, setKnown] = useState({ concepts: [], due: [] });
  const [sure, setSure] = useState(null), [note, setNote] = useState('');
  const load = useCallback(() => Promise.all([api.lessons().then(setList), api.learner().then(setKnown)]).then(() => setNote(''), e => setNote(offline(e))), []);
  useEffect(() => { load(); }, [load]);
  const size = [...topic.trim()].length, ready = size > 0 && size <= LIMIT;
  const go = () => ready && onStart(topic.trim(), mode);
  const open = list.filter(l => !l.ended), fresh = !open.length && !known.due.length && !known.concepts.length;
  return (
    <main className="home">
      <h1>What do you want to <em>learn?</em></h1>
      <div className="topic">
        <Icon d={SPARK} size={22} />
        <textarea rows="2" autoFocus value={topic} aria-label="Topic" placeholder="The chain rule, or paste a problem" onChange={e => setTopic(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); } }} />
        <small className={size > LIMIT ? 'over' : ''}>{size} / {LIMIT}</small>
      </div>
      <div className="row">
        <label className="mode"><Icon d={BOLT} size={18} /><select value={mode} aria-label="Teaching mode" onChange={e => setMode(e.target.value)}><option value="">NEXT picks the mode</option>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button className="yes start" disabled={!ready} onClick={go}><Icon d={PLAY} />Start</button>
      </div>
      {note && <p className="error" role="alert">{note}</p>}
      {known.due.length > 0 && <section><h2>Due for review</h2>{known.due.map(c => <button key={c.id} className="line" onClick={() => onStart(`Review: ${c.name}`, 'practice')}>{c.name}</button>)}</section>}
      {open.length > 0 && <section><h2>Unfinished</h2>{open.map(l => <button key={l.id} className="line" onClick={() => onOpen(l.id)}>{l.topic}<span>{STEPS[l.step]}, {day(l.started)}</span></button>)}</section>}
      {known.concepts.length > 0 && (
        <section><h2>What you’ve shown</h2>{known.concepts.map(c => (
          <div key={c.id} className="line"><span className="grow">{c.name}</span><span>{c.next_review ? `review ${day(c.next_review)}` : 'not finished yet'}</span>
            {sure === c.id ? <button className="danger" onClick={() => api.forget(c.id).then(() => { setSure(null); load(); }, e => setNote(offline(e)))}>Delete for good</button>
              : <button className="quiet" onClick={() => setSure(c.id)} aria-label={`Delete the record of ${c.name}`}>Delete</button>}
          </div>))}</section>)}
      {fresh && (
        <div className="hello">
          <svg viewBox="0 0 76 70" width="76" height="70" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M38 32C30 25 16 22 3 24V58C16 56 30 59 38 67C46 59 60 56 73 58V24C60 22 46 25 38 32V67M3 51C16 49 30 52 38 60C46 52 60 49 73 51M38 3V16M17 9l8 7M59 9l-8 7" /></svg>
          <b>Ask anything, big or small.</b><p>Your personal tutor is here to help.</p>
        </div>)}
    </main>
  );
}

function Work({ lesson, busy, send, act, bridge, setNote }) {
  const key = `next-tutor-draft-${lesson.id}`;
  const [text, setText] = useState(() => kept(key)), [photos, setPhotos] = useState([]), [pad, setPad] = useState(false), [hearing, setHearing] = useState(null);
  const box = useRef(null), file = useRef(null), mic = useRef(null);
  const q = lesson.question, answering = lesson.waiting === 'answer';
  useEffect(() => keep(key, text), [key, text]);
  useEffect(() => { if (answering && !busy) box.current?.focus(); }, [answering, busy, q?.text]);
  useEffect(() => () => mic.current?.abort(), []);
  useEffect(() => {                          // quick hide, or another window took the microphone
    const off = [bridge.onQuiet(() => mic.current?.abort()), bridge.onVoiceOwner(({ owner }) => { if (owner !== 'tutor') mic.current?.abort(); })];
    return () => off.forEach(f => f?.());
  }, [bridge]);

  const submit = async (value = text) => {
    if (busy || !(value.trim() || photos.length)) return;
    if (await send(value.trim(), photos)) { setText(''); setPhotos([]); }
  };
  const add = async files => {
    try { const more = await Promise.all([...files].filter(f => f.type.startsWith('image/')).map(toJpeg)); setPhotos(p => [...p, ...more].slice(0, 3)); }
    catch { setNote('That picture couldn’t be read. Try a JPEG or PNG.'); }
  };
  const listen = async () => {
    if (mic.current) { mic.current.abort(); return; }
    const run = mic.current = new AbortController();
    setHearing('Listening…');
    try {
      const { owner } = await bridge.mic(true);
      if (owner !== 'tutor') throw new Error('NEXT is using the microphone right now.');
      const blob = await record({ signal: run.signal, silenceMs: 2200, waitMs: 9000 });
      bridge.mic(false);
      if (blob) { setHearing('Writing it down…'); const said = await api.transcribe(blob); if (said) setText(t => (t.trim() ? `${t.trim()} ${said}` : said)); }
      else if (!run.signal.aborted) setNote('I didn’t hear anything.');
    } catch (e) { setNote(e.name === 'NotAllowedError' ? 'The tutor needs microphone access.' : offline(e)); }
    finally { bridge.mic(false); mic.current = null; setHearing(null); box.current?.focus(); }
  };

  if (lesson.waiting === 'paused') return <div className="work"><div className="row end"><button className="yes" disabled={busy} onClick={() => act('resume')}>I’ve handed it in, or it’s practice</button></div></div>;
  return (
    <div className="work" onPaste={e => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); add(f); } }}
      onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); add(e.dataTransfer.files); }}>
      {q && <div className="ask"><Rich text={q.text} /></div>}
      {q?.kind === 'choice' && <div className="choices">{q.choices.map((c, i) => <button key={i} disabled={busy} onClick={() => submit(c)}><Rich text={c} /></button>)}</div>}
      {photos.length > 0 && <div className="photos">{photos.map((p, i) => <button key={i} title="Remove" aria-label={`Remove picture ${i + 1}`} onClick={() => setPhotos(photos.filter((_, j) => j !== i))}><img src={`data:image/jpeg;base64,${p}`} alt="" /></button>)}</div>}
      <textarea ref={box} rows={q?.kind === 'proof' ? 5 : 2} value={text} disabled={busy} aria-label={answering ? 'Your answer' : 'Ask about this step'}
        placeholder={hearing || (answering ? 'Your answer. Show your steps.' : 'Ask about this, or continue')} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && (q?.kind === 'proof' ? e.metaKey : !e.shiftKey)) { e.preventDefault(); submit(); } }} />
      <div className="row">
        <button className={`icon${hearing ? ' on' : ''}`} title={hearing ? 'Stop' : 'Speak'} aria-label={hearing ? 'Stop listening' : 'Speak your answer'} disabled={busy} onClick={listen}><Icon d={MIC} /></button>
        <button className="icon" title="Add a photo" aria-label="Add a photo" disabled={busy} onClick={() => file.current.click()}><Icon d={CAM} /></button>
        <button className="icon" title="Draw" aria-label="Draw your answer" disabled={busy} onClick={() => setPad(true)}><Icon d={PEN} /></button>
        <input ref={file} type="file" accept="image/*" multiple hidden onChange={e => { add(e.target.files); e.target.value = ''; }} />
        <i />
        {answering && <button className="quiet" disabled={busy} onClick={() => act('skip')}>Skip</button>}
        {(answering || text.trim() || photos.length > 0) && <button className={answering ? 'yes' : ''} disabled={busy || !(text.trim() || photos.length)} title={q?.kind === 'proof' ? '⌘Return' : 'Return'} onClick={() => submit()}>{answering ? 'Check it' : 'Ask'}</button>}
        {lesson.waiting === 'continue' && <button className="yes" disabled={busy} onClick={() => act('next')}>{lesson.then === 'try' ? 'Give me a problem' : lesson.then === 'close' ? 'Finish' : 'Continue'}</button>}
      </div>
      {pad && <Pad onCancel={() => setPad(false)} onDone={p => { setPhotos(a => [...a, p].slice(0, 3)); setPad(false); }} />}
    </div>
  );
}

export default function Tutor({ bridge, app }) {
  const [lesson, setLesson] = useState(null), [topic, setTopic] = useState(''), [busy, setBusy] = useState(false), [stream, setStream] = useState(null);
  const [doing, setDoing] = useState(''), [note, setNote] = useState(''), [log, setLog] = useState(false), [pinned, setPinned] = useState(true), [objecting, setObjecting] = useState(null);
  const run = useRef(null), main = useRef(null);

  const step = useCallback(async (id, what, body) => {
    run.current?.abort();
    const mine = run.current = new AbortController();
    setBusy(true); setNote(''); setStream(null); setDoing('Thinking…'); setLog(false);
    let said = '';
    try {
      const done = await api.run(id, what, body, ev => {
        if (run.current !== mine) return;
        if (ev.type === 'text') { said += ev.text; setStream(said); }
        if (ev.type === 'restart') { said = ''; setStream(null); }
        if (ev.type === 'tool') setDoing(WORKING[ev.tool] || 'Working…');
        if (ev.type === 'lesson') setLesson(ev.lesson);
      }, mine.signal);
      if (run.current === mine) setLesson(done);
      return true;
    } catch (e) {
      if (run.current === mine && !mine.signal.aborted) {
        setNote(offline(e));
        api.lesson(id).then(l => run.current === mine && setLesson(l), () => {});     // whatever was finished is saved
      }
      return false;
    } finally { if (run.current === mine) { setBusy(false); setStream(null); } }
  }, []);
  const open = useCallback(async id => {
    run.current?.abort(); run.current = null;
    setBusy(false); setStream(null); setNote('');
    try {
      const l = await api.lesson(id);
      setLesson(l); keep(LAST, l.ended ? '' : id);
      if (l.waiting === 'continue' && l.then === 'goal') step(id, 'action', { action: 'next' });
    } catch (e) { keep(LAST, ''); setLesson(null); setNote(offline(e)); }
  }, [step]);
  const begin = useCallback(async (t, mode) => {
    try { await open(await api.start(t, mode)); } catch (e) { setTopic(t); setNote(offline(e)); }
  }, [open]);
  const act = (action, more) => step(lesson.id, 'action', { action, ...more });

  useEffect(() => {
    const show = o => {
      if (o.pinned !== undefined) setPinned(o.pinned);
      if (o.lesson) open(o.lesson);
      else if (o.topic) begin(o.topic);
      else if (o.first && kept(LAST)) open(kept(LAST));
    };
    const off = [bridge.onOpen(show), bridge.onQuiet(() => { run.current?.abort(); run.current = null; setBusy(false); setStream(null); })];
    const asked = new URLSearchParams(location.search).get('topic');
    if (asked) history.replaceState(null, '', location.pathname);      // a reload must not start it again
    bridge.ready().then(o => show({ first: true, ...o, ...(asked && { topic: asked }) }));
    return () => off.forEach(f => f?.());
  }, [bridge, open, begin]);
  useEffect(() => { if (lesson?.ended) keep(LAST, ''); }, [lesson]);
  useLayoutEffect(() => { if (main.current) main.current.scrollTop = 0; }, [lesson?.turns.length, log]);
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') { if (log) setLog(false); else if (objecting !== null) setObjecting(null); else bridge.hide?.(); } };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [bridge, log, objecting]);

  const board = () => {
    const data = forBoard(lesson);
    localStorage.setItem('next-board', JSON.stringify(data));
    const ch = new BroadcastChannel('next-board'); ch.postMessage(data); ch.close();
    window.open('/hud/board', 'next-board');
  };
  const { turn, answer } = lesson ? current(lesson) : {}, ok = lesson ? can(lesson) : {}, names = Object.keys(STEPS), at = names.indexOf(lesson?.step);
  return (
    <div className={`tutor${app ? ' app' : ''}${lesson ? ' in-lesson' : ''}`}>
      <Waves />
      <header>
        <div className="row">
          <Icon d={CAP} size={lesson ? 17 : 26} /><b className="title">{lesson?.title || 'Tutor'}</b>
          {lesson && !lesson.ended && <select value={lesson.mode} disabled={busy} aria-label="Teaching mode" onChange={e => act('mode', { mode: e.target.value })}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
          {lesson && <button className={`icon${log ? ' on' : ''}`} title="Full history" aria-label="Full history" aria-pressed={log} onClick={() => setLog(!log)}><Icon d={LOG} /></button>}
          {lesson && <button className="icon" title="Send to the whiteboard" aria-label="Send to the whiteboard" onClick={board}><Icon d={BOARD} /></button>}
          {lesson && <button className="icon" title="All lessons" aria-label="All lessons" onClick={() => { run.current?.abort(); run.current = null; setBusy(false); setLesson(null); setTopic(''); setNote(''); }}><Icon d={HOME} /></button>}
          {app && <button className={`icon${pinned ? ' on' : ''}`} title={pinned ? 'Stays on top' : 'Keep on top'} aria-label="Keep on top" aria-pressed={pinned} onClick={() => bridge.pin().then(setPinned)}><Icon d={PIN} /></button>}
          {app && !lesson && <span className="split" />}
          {app ? <button className="icon" title="Close (Esc)" aria-label="Close" onClick={bridge.hide}><Icon d={X} /></button> : <a className="icon" href="/" title="Close" aria-label="Close"><Icon d={X} /></a>}
        </div>
        {lesson?.goal && <p className="goal"><Rich text={lesson.goal} /></p>}
        {lesson && <div className="progress" role="progressbar" aria-label="Lesson progress" aria-valuemin={1} aria-valuemax={8} aria-valuenow={at + 1} aria-valuetext={STEPS[lesson.step]}>{names.map((n, i) => <i key={n} className={i < at ? 'past' : i === at ? 'now' : ''} />)}<span>{STEPS[lesson.step]}</span></div>}
      </header>

      {!lesson ? <Home key={topic} topic={topic} onStart={begin} onOpen={open} /> : (
        <main ref={main} aria-live="polite" aria-busy={busy}>
          {log ? <History lesson={lesson} /> : busy
            ? (stream ? <Rich text={stream} streaming /> : <p className="wait">{doing}</p>)
            : <>{answer && <blockquote>{answer.text || 'A photo'}</blockquote>}{turn && turn.step !== 'goal' && <Turn t={turn} />}
              {lesson.waiting === 'done' && <div className="end-note">
                <p>{lesson.learned ? 'You solved a new problem without help, so this counts as learned.' : 'Not marked as learned yet: that takes one new problem solved without hints.'}</p>
                {lesson.review && <p>Next review: {day(lesson.review)}.</p>}{lesson.note && <p>Saved to {lesson.note}</p>}</div>}</>}
        </main>)}
      {note && <p className="error bar" role="alert">{note}</p>}
      {lesson && !log && lesson.waiting !== 'done' && <Work key={lesson.id} lesson={lesson} busy={busy} bridge={bridge} act={act} setNote={setNote} send={(text, images) => step(lesson.id, 'answer', { text, images })} />}
      {lesson && !log && lesson.waiting !== 'done' && (objecting === null ? (
        <footer>
          <button disabled={busy || !ok.hint} onClick={() => act('hint')}>Hint</button>
          <button disabled={busy || !ok.another_way} onClick={() => act('another_way')}>Show another way</button>
          <button disabled={busy || !ok.why} onClick={() => act('why')}>Why?</button>
          <button disabled={busy || !ok.disagree} onClick={() => setObjecting('')}>I disagree</button>
          <button disabled={busy || !ok.quiz} onClick={() => act('quiz')}>Quiz me</button>
          <i /><button className="quiet" disabled={busy} onClick={() => act('end')}>End lesson</button>
        </footer>
      ) : (
        <footer>
          <input autoFocus value={objecting} aria-label="What do you think is wrong?" placeholder="What do you think is wrong? (optional)" onChange={e => setObjecting(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { act('disagree', { text: objecting }); setObjecting(null); } }} />
          <button onClick={() => setObjecting(null)}>Cancel</button>
          <button className="yes" onClick={() => { act('disagree', { text: objecting }); setObjecting(null); }}>Check again</button>
        </footer>))}
      {lesson?.waiting === 'done' && <footer><i /><button className="yes" onClick={() => { setLesson(null); setTopic(''); }}>New lesson</button></footer>}
    </div>
  );
}
