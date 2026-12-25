import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from './engine.js';

const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
const deferred = () => { let resolve; const promise = new Promise(a => { resolve = a; }); return { promise, resolve }; };

function setup(t, over = {}) {
  const on = {}, log = [];
  const sub = n => cb => { on[n] = cb; return () => {}; };
  const bridge = {
    onMode: sub('mode'), onSettings: sub('settings'), onSummon: sub('summon'), onQuickHide: sub('hide'),
    onHudMirror: sub('mirror'), onNotice: sub('notice'), onVoiceOwner: sub('owner'), onTour: sub('tour'), onSay: sub('say'), onLooking: sub('look'),
    getMode: async () => ({ stealth: !!over.stealth, handsFree: false }), getVoiceOwner: async () => ({ owner: over.owner || 'notch' }),
    setFocus: v => log.push(`focus:${v}`), setInteractive() {}, reportActivity: a => log.push(`act:${a.state}`),
    setStealth: async v => { log.push(`main:${v}`); },
    openTutor: p => log.push(`tutor:${p.topic}`), openHud: () => log.push('hud:open'), closeHud: () => log.push('hud:close'),
  };
  const api = {
    history: async () => [], screens: async () => { log.push('screens'); return ['img']; },
    transcribe: async () => 'hello there', tts: async x => { log.push(`tts:${x}`); return new ArrayBuffer(1); },
    chat: async (b, ev) => { log.push(`chat:${b.message}`); ev({ type: 'text', text: 'Hi.' }); return { type: 'done', reply: 'Hi.' }; },
    ...over.api,
  };
  const audio = { play: async (_d, { onStart }) => onStart(), record: async () => ({}), async *utterances() {}, ...over.audio };
  const e = createEngine({ bridge, api, audio, timing: { guardMs: 0, ownerWaitMs: 80, retryMs: 20, reopenMs: 5, ...over.timing } });
  t.after(() => e.destroy());
  return { e, on, log, s: () => e.getSnapshot(), spoke: () => log.filter(l => l.startsWith('tts')) };
}

test('typed message is answered and spoken', async t => {
  const x = setup(t);
  await x.e.send('hello');
  assert.deepEqual(x.s().turns.map(m => m.content), ['hello', 'Hi.']);
  assert.deepEqual(x.spoke(), ['tts:Hi.']);
  assert.deepEqual(x.log.filter(l => l.startsWith('act')), ['act:thinking', 'act:speaking', 'act:idle']);
  assert.ok(!x.log.includes('screens'));
});
test('quick hide drops a late reply', async t => {
  const d = deferred(), x = setup(t, { api: { chat: () => d.promise } });
  const p = x.e.send('hello'); await tick();
  x.on.hide();
  d.resolve({ type: 'done', reply: 'late' }); await p;
  assert.equal(x.s().answer, ''); assert.deepEqual(x.s().turns, []); assert.deepEqual(x.spoke(), []);
});
test('stealth on stops speech and later replies are silent', async t => {
  let aborted = false;
  const x = setup(t, { audio: { play: (_d, { signal, onStart }) => { onStart(); return new Promise(r => signal.addEventListener('abort', () => { aborted = true; r(); })); } } });
  const p = x.e.send('hello'); await tick();
  assert.equal(x.s().state, 'speaking');
  x.on.mode({ stealth: true }); await p;
  assert.ok(aborted); assert.equal(x.s().state, 'idle');
  x.log.length = 0; await x.e.send('again');
  assert.deepEqual(x.spoke(), []); assert.equal(x.s().answer, 'Hi.');
});
test('errors and empty replies are shown', async t => {
  const x = setup(t, { api: { chat: async () => { throw new Error('boom'); } } });
  await x.e.send('a'); assert.equal(x.s().notice, 'boom'); assert.equal(x.s().state, 'idle');
  const y = setup(t, { api: { chat: async () => ({ type: 'done', reply: '' }) } });
  await y.e.send('a'); assert.equal(y.s().notice, 'No reply came back.');
});
test('commands leave no trace; only stealth off speaks', async t => {
  let cmd = { command: 'stealth', value: false }, reply = 'Stealth off.';
  const x = setup(t, { stealth: true, api: { chat: async (_b, ev) => { ev({ type: 'command', ...cmd }); return { type: 'done', reply, command: cmd }; } } });
  await tick();
  await x.e.send('stealth off');
  assert.equal(x.s().stealth, false); assert.deepEqual(x.s().turns, []); assert.deepEqual(x.spoke(), ['tts:Stealth off.']);
  cmd = { command: 'hud', value: true }; reply = ''; x.log.length = 0;
  await x.e.send('open the menu');
  assert.ok(x.log.includes('hud:open')); assert.deepEqual(x.spoke(), []);
  cmd = { command: 'stealth', value: true };
  await x.e.send('stealth on');
  assert.equal(x.s().stealth, true); assert.equal(x.s().state, 'idle'); assert.deepEqual(x.s().turns, []);
  assert.ok(x.log.includes('main:true'));   // main must not depend on the backend to hear about it
});
test('silence, or a recording without words, says so and names the mic', async t => {
  for (const blob of [null, {}]) {
    const x = setup(t, { api: { transcribe: async () => '' }, audio: { record: async o => { o.onMic('Default - Headset (Bluetooth)'); return blob; } } });
    await x.e.listen();
    assert.match(x.s().notice, /didn't catch any words through Headset\./); assert.equal(x.s().state, 'idle');
  }
});
test('confirm waits for an answer', async t => {
  const sent = []; let reply = 'CONFIRM: delete notes.txt';
  const x = setup(t, { api: { chat: async b => { sent.push(b.message); return { type: 'done', reply }; } } });
  await x.e.send('delete it');
  assert.equal(x.s().confirm, 'delete notes.txt'); assert.equal(sent.length, 1);
  await x.e.answerConfirm(false);
  assert.equal(sent.length, 1); assert.equal(x.s().confirm, null);
  await x.e.send('delete it'); reply = 'Done.'; await x.e.answerConfirm(true);
  assert.equal(sent.at(-1), 'Yes, please proceed.');
});
test('the mic waits for ownership, and losing it cancels', async t => {
  let recorded = 0;
  const x = setup(t, { owner: 'hud', audio: { record: ({ signal }) => { recorded++; return new Promise(r => signal.addEventListener('abort', () => r(null))); } } });
  await tick();
  await x.e.listen(); assert.equal(recorded, 0); assert.match(x.s().notice, /busy/);
  const p = x.e.listen(); x.on.owner({ owner: 'notch' }); await tick(60);
  assert.equal(recorded, 1); assert.equal(x.s().state, 'listening');
  x.on.owner({ owner: 'hud' }); await p; assert.equal(x.s().state, 'idle');
});
test('the mic never opens while a hidden HUD is still speaking, and its echo is dropped', async t => {
  let recorded = 0;
  const x = setup(t, { api: { transcribe: async () => 'the meeting is at noon' }, audio: { record: async () => { recorded++; return {}; } } });
  x.on.mirror({ state: 'speaking', response: 'The meeting is at noon.', level: 0.4 });
  await x.e.listen(); assert.equal(recorded, 0);
  x.on.mirror(null);
  await x.e.listen(); assert.equal(recorded, 1);
  assert.ok(!x.log.some(l => l.startsWith('chat')));
});
test('hands-free ignores speech not addressed to NEXT', async t => {
  const heard = ['so I told them no', 'Next, what time is it?']; let n = 0;
  const x = setup(t, { api: { transcribe: async () => heard.shift() ?? '' }, audio: { record: async () => null, async *utterances(sig) { while (n++ < 2 && !sig.aborted) yield {}; } } });
  await tick(); x.on.settings({ handsFree: true }); await tick(30);
  assert.deepEqual(x.log.filter(l => l.startsWith('chat')), ['chat:what time is it?']);
});
test('always listening: first request and follow-ups need no name, and off means off', async t => {
  const heard = ['what time is it', 'and in Tokyo']; let n = 0, open = 0;
  const x = setup(t, { api: { transcribe: async () => heard.shift() ?? '' }, audio: { async *utterances(sig) {
    open++;
    try { if (n++ < 1) yield {}; await new Promise(r => sig.aborted ? r() : sig.addEventListener('abort', r)); } finally { open--; }
  } } });
  await tick(); x.on.settings({ handsFree: true });
  assert.equal(x.s().state, 'listening'); assert.match(x.s().answer, /is on/);
  await tick(40);
  assert.deepEqual(x.log.filter(l => l.startsWith('chat')), ['chat:what time is it', 'chat:and in Tokyo']);
  assert.equal(open, 1);
  x.on.settings({ handsFree: false }); await tick();
  assert.equal(open, 0); assert.equal(x.s().state, 'idle'); assert.match(x.s().answer, /is off/);
});
test('always listening: silence after switching on is not an error', async t => {
  const x = setup(t, { audio: { record: async o => { o.onMic('Desk Mic'); return null; } } });
  await tick(); x.on.settings({ handsFree: true }); await tick();
  assert.match(x.s().answer, /Still listening through Desk Mic/); assert.equal(x.s().notice, '');
});
test('the widget says the backend is down and recovers', async t => {
  let up = false;
  const x = setup(t, { api: { history: async () => { if (!up) throw new TypeError('Failed to fetch'); return [{ role: 'user', content: 'old' }]; } } });
  x.on.summon(); await tick();
  assert.match(x.s().notice, /isn't running/);
  up = true; await tick(40);
  assert.equal(x.s().notice, ''); assert.equal(x.s().turns[0].content, 'old');
});
test('the emergency stop ends the exchange and says so', async t => {
  const d = deferred(), x = setup(t, { api: { chat: () => d.promise } });
  const p = x.e.send('hello'); await tick();
  x.on.notice({ text: 'Everything stopped.' });
  d.resolve({ type: 'done', reply: 'late' }); await p;
  assert.equal(x.s().state, 'idle'); assert.equal(x.s().notice, 'Everything stopped.');
  assert.equal(x.s().answer, ''); assert.deepEqual(x.spoke(), []);
});
test('always listening reopens a mic that ended or failed, and reports a failure once', async t => {
  for (const fails of [false, true]) {
    let opens = 0, notices = 0;
    const x = setup(t, { api: { transcribe: async () => 'Next, are you there?' }, audio: { async *utterances(sig) {
      if (++opens < 4) { if (fails) throw new Error('mic is busy'); return; }
      if (opens === 4) yield {};
      await new Promise(r => sig.aborted ? r() : sig.addEventListener('abort', r));
    }, record: async () => null } });
    let last = ''; x.e.subscribe(() => { const n = x.s().notice; if (n && n !== last) notices++; last = n; });
    await tick(); x.on.settings({ handsFree: true }); await tick(250);
    assert.deepEqual(x.log.filter(l => l.startsWith('chat')), ['chat:are you there?']);
    assert.equal(notices, fails ? 1 : 0);
    x.on.settings({ handsFree: false }); const n = opens; await tick(60);
    assert.equal(opens, n);                                   // off means no more attempts
  }
});
test('always listening says once why speech without the name was ignored', async t => {
  const heard = ['what about tomorrow', 'and the day after']; let n = 0;
  const x = setup(t, { timing: { followMs: 0 }, api: { transcribe: async () => heard.shift() ?? '' }, audio: { record: async () => null, async *utterances(sig) {
    await new Promise(r => setTimeout(r, 15));
    while (n < 2 && x.log.some(l => l.startsWith('chat')) && !sig.aborted) { n++; yield {}; }
    await new Promise(r => sig.aborted ? r() : sig.addEventListener('abort', r));
  } } });
  const hints = []; x.e.subscribe(() => { if (/Start with/.test(x.s().answer) && hints.at(-1) !== x.s().answer) hints.push(x.s().answer); });
  await tick(); x.on.settings({ handsFree: true }); await tick();
  await x.e.send('hello'); await tick(60);
  assert.equal(n, 2); assert.equal(hints.length, 1);
  assert.deepEqual(x.log.filter(l => l.startsWith('chat')), ['chat:hello']);
});
test('during a tour "next" is an answer, not our name', async t => {
  const heard = ['Next.', 'so I told them no', 'go back']; let n = 0;
  const x = setup(t, { timing: { followMs: 0 }, api: { transcribe: async () => heard.shift() ?? '', chat: async b => { x.log.push(`chat:${b.message}`); return { type: 'done', reply: '', command: { command: 'tour', value: true } }; } },
    audio: { record: async () => null, async *utterances(sig) { if (n++ < 3) yield {}; await new Promise(r => sig.aborted ? r() : sig.addEventListener('abort', r)); } } });
  await tick(); x.on.tour({ on: true }); x.on.settings({ handsFree: true }); await tick(80);
  assert.deepEqual(x.log.filter(l => l.startsWith('chat')), ['chat:Next.']);
});
test('a bubble is read aloud, but not in stealth', async t => {
  const x = setup(t); await tick();
  x.on.say({ text: 'It is a slope.' }); await tick(); assert.deepEqual(x.spoke(), ['tts:It is a slope.']); assert.equal(x.s().state, 'idle');
  x.on.mode({ stealth: true }); x.on.say({ text: 'Again.' }); await tick(); assert.equal(x.spoke().length, 1);
});
test('“teach me …” offers the tutor until the next message', async t => {
  const x = setup(t);
  await x.e.send('Teach me the chain rule.');
  assert.equal(x.s().lesson, 'the chain rule'); assert.equal(x.s().answer, 'Hi.');
  x.e.openTutor(x.s().lesson);
  assert.ok(x.log.includes('tutor:the chain rule')); assert.equal(x.s().lesson, null);
  await x.e.send('hello'); assert.equal(x.s().lesson, null);
});
test('due reviews appear once a day, only in the open widget', async t => {
  let asked = 0;
  const x = setup(t, { api: { due: async () => { asked++; return [{ id: 'a', name: 'Limits' }]; } } });
  assert.deepEqual(x.s().due, []); x.e.expand(); await tick(); assert.equal(x.s().due[0].name, 'Limits');
  x.e.collapse(); assert.deepEqual(x.s().due, []); x.e.expand(); await tick(); assert.deepEqual(x.s().due, []); assert.equal(asked, 1);
});
