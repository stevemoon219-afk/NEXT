import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from './logic.js';

test('transitions follow the contract', () => {
  assert.equal(L.transition('idle', 'mic'), 'listening');
  assert.equal(L.transition('listening', 'heard'), 'thinking');
  assert.equal(L.transition('thinking', 'speak'), 'speaking');
  assert.equal(L.transition('thinking', 'speak', true), 'thinking');
  assert.equal(L.transition('idle', 'speak'), 'idle');
  assert.equal(L.transition('speaking', 'reset'), 'idle');
});
test('only a local API base is accepted', () => {
  assert.equal(L.apiBase('?api=http%3A%2F%2Flocalhost%3A8000', 'o'), 'http://localhost:8000');
  for (const bad of ['https://evil.com', 'http://localhost.evil.com', 'http://localhost:8000@evil.com', '']) assert.equal(L.apiBase(`?api=${encodeURIComponent(bad)}`, 'o'), 'o');
});
test('SSE survives split chunks and bad lines', () => {
  const p = L.createSseParser();
  assert.deepEqual(p('data: {"type":"te'), []);
  assert.deepEqual(p('xt","text":"a"}\n\ndata: nope\ndata: {"type":"error","error":"x"}\n'), [{ type: 'text', text: 'a' }, { type: 'error', error: 'x' }]);
});
test('markdown', () => {
  assert.equal(L.stripMarkdown('# Hi\n**bold** and `code` [link](http://x.y)\n- a\n- b'), 'Hi. bold and code link. a. b');
  assert.equal(L.stripMarkdown('snake_case_name stays, 2*3*4 too'), 'snake_case_name stays, 2*3*4 too');
  assert.equal(L.tidy('## T\n- **a**\n```js\nx = 1\n```'), 'T\n• a\n\nx = 1');
  assert.equal(L.tidy('* it is *fast*, 2 * 3 * 4'), '• it is fast, 2 * 3 * 4');
  assert.match(L.spokenText('word '.repeat(200)), /The rest is on screen\.$/);
  assert.ok(L.spokenText('One sentence here. '.repeat(60)).length < 320);
  assert.equal(L.spokenText('Done, sir.'), 'Done, sir.');
});
test('screen references', () => {
  for (const t of ["what's on my screen", 'look at this', 'What am I looking at?']) assert.ok(L.refersToScreen(t), t);
  for (const t of ['what time is it', 'tell me about screen printing']) assert.ok(!L.refersToScreen(t), t);
});
test('yes and no', () => {
  assert.equal(L.yesNo('Yes, please.'), true);
  assert.equal(L.yesNo('go ahead'), true);
  assert.equal(L.yesNo("no, don't"), false);
  assert.equal(L.yesNo('yes but cancel the second one'), false);
  assert.equal(L.yesNo('yes, what is it exactly'), null);
  assert.equal(L.yesNo('what would happen?'), null);
});
test('hands-free needs the name first', () => {
  assert.equal(L.wakeRequest('Next, stealth on.'), 'stealth on.');
  assert.equal(L.wakeRequest('Next. Stealth on.'), 'Stealth on.');
  assert.equal(L.wakeRequest('Hey Next what time is it'), 'what time is it');
  assert.equal(L.wakeRequest('Next.'), '');
  assert.equal(L.wakeRequest('Next week I am away'), null);
  assert.equal(L.wakeRequest('Nextdoor is loud'), null);
  assert.equal(L.wakeRequest('I will do it next'), null);
});
test('echo', () => {
  const said = 'Two things, sir. A design review at two, then you are free until dinner.';
  assert.ok(L.isEcho('a design review at two then you are free', said));
  assert.ok(!L.isEcho('move the design review to three please', said));
  assert.ok(!L.isEcho('yes', said));
});
test('confirm', () => {
  assert.equal(L.parseConfirm('CONFIRM: delete the file'), 'delete the file');
  assert.equal(L.parseConfirm('I can confirm: yes'), null);
});
test('finds the topic of a teach-me request', async () => {
  const { teachTopic } = await import('./logic.js');
  for (const [text, topic] of [['teach me the chain rule', 'the chain rule'], ['Hey, please teach me about Kant!', 'Kant'], ['Can you teach me how to solve 2x = 4?', 'how to solve 2x = 4'],
    ['teach me something', null], ['She will teach me piano', null], ['what is the chain rule', null], ['', null]]) assert.equal(teachTopic(text), topic, text);
});
