/**
 * The conversation engine behind the island: one exchange at a time, no React.
 * Every exchange owns an AbortController; anything that comes back after it has been
 * aborted (quick hide, interrupt, a newer request) is dropped.
 */
import {
  transition, parseConfirm, yesNo, spokenText, refersToScreen, wakeRequest, isEcho, cardMs, unheard, stillHere, teachTopic,
} from './logic.js';

const NAME_HINT = 'I heard you. Start with “Next” so I know it’s for me.';
const TOUR_WORDS = /^\s*(next|(next[\s,.]+)?(next( one| stop)?|(go )?back|(stop|end|close) the tour))[\s.!]*$/i;
const OFFLINE = "NEXT's backend isn't running.";

export function createEngine({ bridge, api, audio, timing = {} }) {
  const { guardMs = 600, ownerWaitMs = 1000, retryMs = 3000, followMs = 20000, hintMs = 120000, reopenMs = 300 } = timing;

  let snap = {
    state: 'idle', expanded: false, stealth: false, handsFree: false, owner: 'notch',
    caption: '', answer: '', notice: '', beat: null, confirm: null, turns: [], mirror: null, looking: false,
    lesson: null, due: [],                 // lesson: topic of a “teach me …”; due: reviews, shown once a day
  };
  const live = { level: 0, mirror: 0 };   // read every frame by the canvas; never triggers a render
  const subs = new Set();
  const set = patch => { snap = { ...snap, ...patch }; subs.forEach(f => f()); };

  let run = null;                         // AbortController of the current exchange
  let handsRun = null;                    // ... of the hands-free loop
  let cardTimer, beatTimer, historyTimer, keepCard = false;
  let lastSaid = '', quietAt = 0;
  let handsTimer, handsFails = 0;         // reopening the mic after it was lost
  let touring = false;                    // a guided tour is open: "next" is an answer, not our name
  let dueDay = null;                      // the day due reviews were last shown
  try { dueDay = localStorage.getItem('next-due-day'); } catch { /* no storage */ }
  let hintUntil = 0;                      // always listening: until then, say once why speech was ignored
  let followUntil = 0;                    // always listening: until then, no need to say "Next" again

  // ── Small pieces ─────────────────────────────────────────────────────────
  function go(event) {
    const next = transition(snap.state, event, snap.stealth);
    if (next === snap.state) return;
    live.level = 0;
    set({ state: next });
    bridge.reportActivity({ state: next, active: next !== 'idle' });
    syncHandsFree();
  }
  function beat(kind) {
    clearTimeout(beatTimer);
    set({ beat: kind });
    beatTimer = setTimeout(() => set({ beat: null }), kind === 'error' ? 2400 : 1100);
  }
  function clearCard() { clearTimeout(cardTimer); set({ caption: '', answer: '', notice: '' }); }
  function scheduleClear(text) {
    clearTimeout(cardTimer);
    cardTimer = setTimeout(function tick() {
      if (keepCard || snap.confirm) cardTimer = setTimeout(tick, 1500); else clearCard();
    }, cardMs(text));
  }
  function fail(message) {
    go('reset');
    set({ notice: message });
    beat('error');
    scheduleClear(message);
  }
  function note(text) { set({ answer: text }); scheduleClear(text); }
  function stop() { run?.abort(); run = null; go('reset'); }
  function begin() { stop(); clearCard(); set({ lesson: null }); run = new AbortController(); return run.signal; }

  const friendly = e =>
    e?.name === 'NotAllowedError' ? 'NEXT needs microphone access (System Settings → Privacy & Security).'
    : e?.name === 'NotFoundError' ? 'No microphone found.'
    : e instanceof TypeError ? OFFLINE
    : e?.message || 'Something went wrong.';
  const sleep = (ms, signal) => new Promise(r => {
    if (ms <= 0 || signal?.aborted) return r();
    const t = setTimeout(r, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
  });

  /** The HUD can still be talking after its window has gone: never open the mic over it. */
  const hudBusy = () => !!snap.mirror && snap.mirror.state !== 'idle';
  const micFree = () => snap.owner === 'notch' && !hudBusy();
  /** Main hands us the mic once it sees we're active. */
  async function claimMic(signal) {
    for (let t = 0; !micFree() && t < ownerWaitMs && !signal.aborted; t += 40) await sleep(40, signal);
    await sleep(quietAt - Date.now(), signal);
    return micFree();
  }

  // ── Speaking ─────────────────────────────────────────────────────────────
  async function say(text, signal) {
    if (text && !snap.stealth) {
      try {
        const data = await api.tts(text, signal);
        if (signal.aborted) return;
        lastSaid = text;
        await audio.play(data, {
          signal,
          onStart: () => { if (!signal.aborted) go('speak'); },
          onLevel: l => { if (!signal.aborted) live.level = l; },
        });
        quietAt = Date.now() + guardMs;
      } catch { if (!signal.aborted) set({ notice: 'Voice is unavailable right now.' }); }
    }
    if (!signal.aborted) go('reset');
  }

  // ── One exchange ─────────────────────────────────────────────────────────
  async function exchange(text, signal, byVoice) {
    const turn = { role: 'user', content: text, id: Math.random() };
    const dropTurn = () => set({ turns: snap.turns.filter(t => t !== turn) });
    const reply = content => ({ role: 'assistant', content, id: Math.random() });
    set({ turns: [...snap.turns, turn], caption: text, answer: '' });

    // A pending question takes a clear yes or no; anything else is just a new message.
    if (snap.confirm) {
      const yn = yesNo(text);
      set({ confirm: null });
      if (yn === false) {
        set({ turns: [...snap.turns, reply('Cancelled.')], caption: '', answer: 'Cancelled.' });
        go('settle');
        scheduleClear('Cancelled.');
        return;
      }
      if (yn) text = 'Yes, please proceed.';
    }

    let streamed = '', done;
    try {
      const screens = refersToScreen(text) ? await api.screens(signal) : [];
      if (signal.aborted) return;
      done = await api.chat({ message: text, intent: 'normal', screens }, ev => {
        if (signal.aborted) return;
        if (ev.type === 'text') { streamed += ev.text; if (!/^\s*C(O(N(F|$)|$)|$)/.test(streamed)) set({ answer: streamed }); }
        if (ev.type === 'tool') set({ caption: `Using ${String(ev.tool).replace(/_/g, ' ')}…` });
        if (ev.type === 'command') dropTurn();
      }, signal);
    } catch (e) {
      if (!signal.aborted) fail(friendly(e));
      return;
    }
    if (signal.aborted) return;

    if (done.command) {
      const { command, value } = done.command;
      dropTurn();
      set({ caption: '', answer: done.reply || '' });
      // Tell main too: right after a backend restart its sync may still be backing off.
      if (command === 'stealth') { bridge.setStealth(value); setStealth(value); }
      if (command === 'hud') value ? bridge.openHud() : bridge.closeHud();
      if (signal.aborted) return;                       // turning stealth on ended this exchange
      await say(done.reply, signal);
      if (!signal.aborted) done.reply ? scheduleClear(done.reply) : clearCard();
      return;
    }

    const full = (done.reply || streamed).trim();
    if (!full) { fail('No reply came back.'); return; }

    const question = parseConfirm(full);
    const shown = question ? `${question.replace(/[.?!\s]+$/, '')}. Shall I go ahead?` : full;
    set({ turns: [...snap.turns, reply(shown)], caption: '', answer: shown, confirm: question, lesson: question ? null : teachTopic(text) });
    beat('success');
    await say(spokenText(shown), signal);
    if (signal.aborted) return;
    if (byVoice || snap.handsFree) followUntil = Date.now() + followMs;
    hintUntil = Date.now() + hintMs;
    if (question && byVoice && !snap.stealth) listen(); else scheduleClear(shown);
  }

  async function send(text) {
    text = text.trim();
    if (!text) return;
    const signal = begin();
    go('submit');
    await exchange(text, signal, false);
  }

  function nothingHeard(mic) {
    if (!snap.handsFree) { fail(unheard(mic)); return; }
    go('reset');
    note(stillHere(mic));
  }
  async function listen() {
    if (snap.state === 'listening') { stop(); return; }          // second press cancels
    const signal = begin();
    go('mic');
    const free = await claimMic(signal);
    if (signal.aborted) return;
    if (!free) { fail('NEXT is still busy in its window.'); return; }
    try {
      let mic = '';
      const blob = await audio.record({ signal, onMic: name => { mic = name; }, onLevel: l => { if (!signal.aborted) live.level = l; } });
      if (signal.aborted) return;
      if (!blob) { nothingHeard(mic); return; }         // too quiet to count as speech
      go('heard');
      const text = await api.transcribe(blob, signal);
      if (signal.aborted) return;
      if (!text) { nothingHeard(mic); return; }
      if (isEcho(text, lastSaid)) { go('settle'); return; }
      await exchange(text, signal, true);
    } catch (e) {
      if (!signal.aborted) fail(friendly(e));
    }
  }

  // ── Always listening (hands-free): transcribed locally; anything not addressed to NEXT is
  //    forgotten. Right after an answer, whatever is said next counts as addressed to it. ──
  function syncHandsFree() {
    clearTimeout(handsTimer);
    if (!snap.handsFree || !micFree() || snap.state !== 'idle') { handsRun?.abort(); handsRun = null; return; }
    if (handsRun) return;
    const { signal } = handsRun = new AbortController();
    (async () => {
      await sleep(quietAt - Date.now(), signal);
      if (signal.aborted) return;
      try {
        for await (const blob of audio.utterances(signal)) {
          const follow = Date.now() < followUntil;
          const text = await api.transcribe(blob, signal).catch(() => '');
          if (signal.aborted) return;
          handsFails = 0;
          const step = touring && TOUR_WORDS.test(text) ? text : null;
          const request = step ?? (text && !isEcho(text, lastSaid) ? wakeRequest(text) ?? (follow ? text : null) : null);
          if (request === null) {
            if (text && !isEcho(text, lastSaid) && Date.now() < hintUntil) { hintUntil = 0; note(NAME_HINT); }
            continue;
          }
          if (!request) { listen(); return; }
          const mine = begin();
          go('submit');                                  // also ends this loop; it restarts when idle
          exchange(request, mine, true);
          return;
        }
      } catch (e) {
        if (signal.aborted) return;
        if (!handsFails++) { const m = friendly(e); set({ notice: m }); beat('error'); scheduleClear(m); }
      }
      // The mic was lost (unplugged, replaced, sleep) or wouldn't open. Always means always: try again.
      if (signal.aborted) return;
      handsRun = null;
      handsTimer = setTimeout(syncHandsFree, handsFails ? Math.min(30000, retryMs * handsFails) : reopenMs);
    })();
  }

  /** Switched by the hotkey or the menu. Turning it on takes the first request straight away. */
  function setHandsFree(on) {
    if (on === snap.handsFree) return;
    set({ handsFree: on });
    followUntil = 0;
    if (!on) { if (snap.state === 'listening') stop(); syncHandsFree(); note('Always listening is off.'); return; }
    if (snap.state !== 'idle' || !micFree()) { syncHandsFree(); return; }
    listen();
    set({ answer: 'Always listening is on. Go ahead.' });
  }

  // ── Modes and visibility ─────────────────────────────────────────────────
  function setStealth(on) {
    if (on === snap.stealth) return;
    set({ stealth: on });
    if (on) { stop(); clearCard(); set({ confirm: null }); collapse(); }
  }
  /** Keeps trying while the widget is open, so it recovers when the backend comes back. */
  async function loadHistory() {
    clearTimeout(historyTimer);
    const before = run;
    const fresh = () => snap.expanded && run === before && snap.state === 'idle';
    try {
      const turns = await api.history();
      if (!fresh()) return;                              // a newer exchange owns the list
      set({
        turns: turns
          .filter(t => !(t.role === 'user' && /^(greet|wake)$/.test(t.content)))   // the HUD's own triggers
          .map(t => ({ ...t, content: parseConfirm(t.content) ?? t.content })),
        ...(snap.notice === OFFLINE && { notice: '' }),
      });
    } catch (e) {
      if (!snap.expanded) return;
      if (fresh()) set({ notice: friendly(e) });
      historyTimer = setTimeout(loadHistory, retryMs);
    }
  }
  /** At most three due reviews, on the first look at the widget each day. */
  async function loadDue() {
    const today = new Date().toDateString();
    if (dueDay === today || !api.due) return;
    try {
      const due = await api.due();
      if (!snap.expanded) return;
      dueDay = today;
      try { localStorage.setItem('next-due-day', today); } catch { /* no storage: once per start */ }
      set({ due });
    } catch { /* the backend is down: next time */ }
  }
  function openTutor(topic) { bridge.openTutor?.({ topic }); clearCard(); set({ lesson: null, due: [] }); collapse(); }
  function expand() {
    bridge.setFocus(true);
    if (snap.expanded) return;
    set({ expanded: true });
    loadHistory();
    loadDue();
  }
  function collapse() {
    clearTimeout(historyTimer);
    if (snap.expanded) set({ expanded: false, due: [], ...(snap.notice === OFFLINE && { notice: '' }) });
    bridge.setFocus(false);
  }
  function quickHide() {
    stop(); clearCard();
    set({ confirm: null, turns: [], beat: null, lesson: null });
    collapse();
  }
  function onMirror(m) {
    const wasSpeaking = snap.mirror?.state === 'speaking';
    live.mirror = m?.level ?? 0;
    if (m?.state === 'speaking' && m.response) lastSaid = m.response;
    if (wasSpeaking && m?.state !== 'speaking') quietAt = Date.now() + guardMs;
    const { state, transcript, response } = snap.mirror || {};
    // level arrives up to 20 times a second: only re-render when something visible changed
    if (!m !== !snap.mirror || (m && (m.state !== state || m.transcript !== transcript || m.response !== response))) {
      set({ mirror: m || null });
      syncHandsFree();
    }
  }

  const unsubscribe = [
    bridge.onMode(m => setStealth(!!m.stealth)),
    bridge.onSettings(s => setHandsFree(!!s.handsFree)),
    bridge.onSummon(expand),
    bridge.onQuickHide(quickHide),
    bridge.onHudMirror(onMirror),
    bridge.onNotice?.(n => { stop(); clearCard(); set({ confirm: null }); fail(String(n?.text || '')); }),
    bridge.onLooking?.(({ on }) => set({ looking: !!on })),
    bridge.onTour?.(({ on }) => { touring = !!on; }),
    bridge.onSay?.(({ text }) => { if (snap.state === 'idle' && !snap.stealth) { go('submit'); say(String(text), begin()); } }),
    bridge.onVoiceOwner(({ owner }) => {
      const lost = snap.owner === 'notch' && owner !== 'notch';
      set({ owner });
      if (lost && snap.state === 'listening') { stop(); clearCard(); }
      syncHandsFree();
    }),
  ];
  bridge.getMode().then(m => { setStealth(!!m.stealth); set({ handsFree: !!m.handsFree }); syncHandsFree(); }).catch(() => {});
  bridge.getVoiceOwner().then(({ owner }) => { set({ owner }); syncHandsFree(); }).catch(() => {});

  return {
    live, set,
    getSnapshot: () => snap,
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    send, listen, expand, collapse, quickHide, openTutor,
    hover(v) { keepCard = v; },
    answerConfirm: yes => send(yes ? 'Yes' : 'No'),
    interrupt() { if (snap.state === 'speaking') { stop(); clearCard(); } },
    destroy() {
      stop(); handsRun?.abort();
      [cardTimer, beatTimer, historyTimer, handsTimer].forEach(clearTimeout);
      unsubscribe.forEach(f => f?.());
    },
  };
}
