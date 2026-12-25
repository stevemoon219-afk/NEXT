import test from 'node:test';
import assert from 'node:assert/strict';
import { arrows, blocks, can, current, fit, forBoard, inline, num, settled, ticks } from './logic.js';

test('splits text into prose, equations and code', () => {
  assert.deepEqual(blocks('One.\nTwo.\n\n$$a=b$$\nThen:\n```python\nprint("$5")\n```\nEnd'),
    [{ text: 'One.\nTwo.' }, { math: 'a=b' }, { text: 'Then:' }, { code: 'print("$5")', lang: 'python' }, { text: 'End' }]);
  assert.deepEqual(blocks('```\nstill typing'), [{ code: 'still typing', lang: '' }]);
  assert.deepEqual(blocks(''), []);
});
test('finds inline math, bold and code', () => {
  assert.deepEqual(inline("so $f'(u)$ is **outer**, `x`"), [{ text: 'so ' }, { math: "f'(u)" }, { text: ' is ' }, { bold: 'outer' }, { text: ', ' }, { code: 'x' }]);
  assert.deepEqual(inline('nudge *at $u=7$*, 2 * 3 * 4'), [{ text: 'nudge ' }, { em: 'at $u=7$' }, { text: ', 2 * 3 * 4' }]);
  assert.deepEqual(inline('$5 and $6 more'), [{ text: '$5 and $6 more' }]);
  assert.deepEqual(inline('<img src=x onerror=alert(1)>'), [{ text: '<img src=x onerror=alert(1)>' }]);
});
test('holds back unfinished math while streaming', () => {
  assert.equal(settled('rate $x$ then $\\frac{1'), 'rate $x$ then ');
  assert.equal(settled('done $$a$$ ok'), 'done $$a$$ ok');
  assert.equal(settled('now $$a='), 'now ');
  assert.equal(settled('code `$x` stays'), 'code `$x` stays');
});
const L = { step: 'try', waiting: 'answer', asked: 'try', goal: 'g', title: 'T', question: { text: 'Q?', choices: ['a', 'b'] },
  turns: [{ who: 'next', say: 'old' }, { who: 'steve', text: '5' }, { who: 'next', say: 'new', kind: 'hint' }] };
test('shows one idea: the last turn and the answer before it', () => {
  assert.equal(current(L).turn.say, 'new'); assert.equal(current(L).answer.text, '5');
  assert.deepEqual(current({ turns: [] }), { turn: null, answer: null });
});
test('buttons follow the step', () => {
  assert.equal(can(L).hint, true); assert.equal(can({ ...L, asked: 'diagnose', step: 'diagnose' }).hint, false);
  assert.equal(can({ ...L, waiting: 'continue' }).hint, false); assert.equal(can({ ...L, waiting: 'paused' }).why, false); assert.equal(can({ ...L, waiting: 'paused' }).quiz, false);
});
test('whiteboard text', () => assert.deepEqual(forBoard(L), { rawContent: 'new\n\n**Question**\n\nQ?\n\n1. a\n\n2. b', taskName: 'T', displayType: 'auto' }));
test('ticks and numbers', () => {
  assert.deepEqual(ticks(-2, 5), [-2, 0, 2, 4]); assert.deepEqual(ticks(0, 0.5), [0, 0.1, 0.2, 0.3, 0.4, 0.5]);
  assert.equal(num(-2.25), '−2.25'); assert.equal(num(0), '0');
});
test('force arrows point the right way', () => {
  const [w, n, f] = arrows([{ size: 40, angle: -90 }, { size: 20, angle: 90 }, { size: 0, angle: 0 }], 100);
  assert.ok(Math.abs(w.y - 100) < 1e-9 && Math.abs(n.y + 50) < 1e-9 && f.x === 0);
});
test('photos shrink but never grow', () => { assert.deepEqual(fit(4032, 3024), [1568, 1176]); assert.deepEqual(fit(300, 200), [300, 200]); });
