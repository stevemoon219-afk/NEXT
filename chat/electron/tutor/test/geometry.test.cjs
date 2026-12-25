'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readState, restore, beside } = require('../geometry.cjs');

const AREA = { x: 0, y: 33, width: 1512, height: 900 };
const inside = (b, a) => b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width && b.y + b.height <= a.y + a.height;

test('a missing or damaged state file gives the default size', () => {
  for (const raw of [undefined, null, 'x', { width: 'a', x: 5 }]) assert.deepEqual(readState(raw), { width: 640, height: 720, x: null, y: null, pinned: true });
  assert.deepEqual(readState({ width: 100, height: 9e9, x: 1.6, y: 2, pinned: false }), { width: 480, height: 9e9, x: 2, y: 2, pinned: false });
});
test('comes back where it was, and never off the display', () => {
  assert.deepEqual(restore(readState({ width: 700, height: 600, x: 50, y: 60 }), AREA), { x: 50, y: 60, width: 700, height: 600 });
  for (const s of [{ x: -5000, y: -5000 }, { x: 9000, y: 9000 }, { width: 5000, height: 5000, x: 0, y: 0 }, {}]) assert.ok(inside(restore(readState(s), AREA), AREA));
});
test('opens beside its target without covering it', () => {
  const clear = (b, [x, y, w, h]) => b.x >= x + w || b.x + b.width <= x || b.y >= y + h || b.y + b.height <= y;
  for (const t of [[100, 200, 80, 20], [1300, 400, 60, 20], [5, 35, 10, 10]]) {
    const b = beside(t, readState(), AREA);
    assert.ok(inside(b, AREA) && clear(b, t), JSON.stringify([t, b]));
  }
  assert.equal(beside([100, 200, 80, 20], readState(), AREA).x, 194);       // right of it first
  assert.equal(beside([400, 100, 700, 700], readState(), AREA), null);
});
