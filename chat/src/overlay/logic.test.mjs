import test from 'node:test';
import assert from 'node:assert';
import { place, rectOf, reveal, tailAt, timeLeft } from './logic.js';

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

// ── Placement ──
const AREA = [0, 33, 1728, 1010], SIZE = [320, 200];
const inside = (p, a = AREA, [w, h] = SIZE) => p.x >= a[0] + 16 && p.y >= a[1] + 16 && p.x + w <= a[0] + a[2] - 16 && p.y + h <= a[1] + a[3] - 16;
const clear = (p, r, [w, h] = SIZE) => p.x >= r[0] + r[2] || p.x + w <= r[0] || p.y >= r[1] + r[3] || p.y + h <= r[1];
test('right first, then left, below, above; 12 points away', () => {
  const at = target => place({ target, size: SIZE, area: AREA });
  assert.deepEqual(at([400, 400, 100, 40]), { x: 512, y: 320, side: 'right' });
  assert.equal(at([1500, 400, 100, 40]).side, 'left');
  assert.equal(at([200, 100, 1400, 40]).side, 'below');
  assert.equal(at([200, 960, 1400, 40]).side, 'above');
});
test('stays on the display and off the target everywhere, on a second display too', () => {
  for (const area of [AREA, [0, 0, 1280, 720]]) for (let x = 0; x < area[2]; x += 61) for (let y = area[1]; y < area[1] + area[3]; y += 47) for (const s of [[8, 8], [60, 24], [500, 300]]) {
    const t = [x, y, ...s], p = place({ target: t, size: SIZE, area });
    assert.ok(inside(p, area), JSON.stringify({ t, p })); assert.ok(clear(p, t), JSON.stringify({ t, p }));
  }
});
test('never covers the text cursor; falls back to a line in free space', () => {
  const t = [400, 400, 100, 40], caret = [600, 410, 2, 18];
  const p = place({ target: t, size: SIZE, area: AREA, avoid: [caret] });
  assert.equal(p.side, 'left'); assert.ok(clear(p, caret));
  const big = [300, 150, 1130, 780], q = place({ target: big, size: SIZE, area: AREA });
  assert.equal(q.side, 'line'); assert.ok(inside(q));
});
test('keeps its side while the text grows, and the tail points at the target', () => {
  const t = [700, 400, 100, 40];
  assert.equal(place({ target: t, size: SIZE, area: AREA, prefer: 'left' }).side, 'left');
  const p = place({ target: t, size: SIZE, area: AREA });
  assert.equal(p.y + tailAt(p, SIZE, t), 420);
});
test('a box can be drawn from any corner', () => assert.deepEqual(rectOf({ x: 9, y: 8 }, { x: 2, y: 3 }), [2, 3, 7, 5]));
test('the tutor tail starts at its window and ends at the target', async () => {
  const { wedge } = await import('./logic.js');
  const [a, b, tip] = wedge([200, 0, 400, 400], [50, 180, 100, 40]);
  assert.deepEqual([a[0], b[0], tip[0]], [200, 200, 150]); assert.equal(Math.abs(a[1] - b[1]), 22);
  assert.equal(wedge([0, 0, 400, 400], [50, 180, 100, 40]), null);
});
