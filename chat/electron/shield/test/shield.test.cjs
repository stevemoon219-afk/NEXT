'use strict';
const test = require('node:test'), assert = require('node:assert'), http = require('node:http');
const { createShield } = require('../index.cjs');

const item = (id, r = [10, 20, 300, 200]) => ({ id, body: { shield: r } });
const wait = ms => new Promise(r => setTimeout(r, ms));
async function setup(t, answer) {
  const server = http.createServer((q, s) => answer(s)).listen(0, '127.0.0.1');
  await new Promise(r => server.on('listening', r));
  const log = [], shield = createShield({ backendUrl: `http://127.0.0.1:${server.address().port}`, beatMs: 40, log: () => {},
    open: b => { log.push(['open', b]); return { setBounds: n => log.push(['move', n]), destroy: () => log.push(['destroy']) }; } });
  t.after(() => { shield.destroy(); server.closeAllConnections(); server.close(); });
  return { shield, log };
}

test('covers the page area only, moves with it, and goes with its item', async t => {
  const { shield, log } = await setup(t, s => s.end('{}'));
  shield.update([item('a')]);
  shield.update([item('a')]);
  shield.update([item('a', [11, 20, 300, 200])]);
  await wait(200);
  assert.equal(shield.count(), 1);
  shield.update([]);
  assert.deepEqual(log.map(l => l[0]), ['open', 'move', 'destroy']);
  assert.deepEqual(log[0][1], { x: 10, y: 20, width: 300, height: 200 });
});

test('two missed heartbeats remove it, and it stays away until the lock is over', async t => {
  let ok = true;
  const { shield } = await setup(t, s => { s.statusCode = ok ? 200 : 500; s.end('{}'); });
  shield.update([item('a')]);
  await wait(150);
  assert.equal(shield.count(), 1);
  ok = false;
  await wait(200);
  assert.equal(shield.count(), 0);
  shield.update([item('a')]);
  assert.equal(shield.count(), 0);
  ok = true;
  shield.update([]);
  shield.update([item('b')]);
  assert.equal(shield.count(), 1);
});

test('bad areas open nothing', async t => {
  const { shield } = await setup(t, s => s.end('{}'));
  shield.update([item('a', null), item('b', [0, 0, NaN, 5]), item('c', [0, 0, 0, 0]), { id: 'd', body: {} }]);
  assert.equal(shield.count(), 0);
});
