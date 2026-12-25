import test from 'node:test';
import assert from 'node:assert';
import { reveal, timeLeft } from './logic.js';

test('hidden and reordering characters are shown', () => {
  assert.equal(reveal('ls\u202e txt'), 'ls\\u202e txt');
  assert.equal(reveal('a\u200bb\rc'), 'a\\u200bb\\u000dc');
  assert.equal(reveal('한국어\n\tok é'), '한국어\n\tok é');
});
test('time left', () => {
  assert.equal(timeLeft(120000, 0), '2:00');
  assert.equal(timeLeft(61000, 0), '1:01');
  assert.equal(timeLeft(9500, 0), '10 s');
  assert.equal(timeLeft(0, 5000), '0 s');
});
