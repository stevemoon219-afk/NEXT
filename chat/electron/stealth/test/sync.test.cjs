'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { createSync } = require('../sync.cjs');

/** Minimal /api/mode with the contract's semantics. */
async function backend({ port = 0, stealth = false, boot = 'A' } = {}) {
  const b = { stealth, rev: 0, boot, posts: [], polls: 0, waiters: new Set() };
  const mirror = () => JSON.stringify({ stealth: b.stealth, rev: b.rev, boot: b.boot });
  b.change = v => { if (v === b.stealth) return; b.stealth = v; b.rev++; for (const r of b.waiters) r.end(mirror()); b.waiters.clear(); };
  const srv = http.createServer((req, res) => {
    if (req.method === 'POST') {
      let body = ''; req.on('data', c => { body += c; });
      req.on('end', () => { const p = JSON.parse(body); b.posts.push(p); b.change(p.stealth); res.end(mirror()); });
      return;
    }
    b.polls++;
    const q = new URL(req.url, 'http://x').searchParams;
    if (Number(q.get('wait')) !== b.rev || q.get('boot') !== b.boot) return res.end(mirror());
    b.waiters.add(res); res.on('close', () => b.waiters.delete(res));
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  b.port = srv.address().port;
  b.url = `http://127.0.0.1:${b.port}`;
  b.close = () => new Promise(r => { srv.close(r); srv.closeAllConnections(); });
  return b;
}

async function until(cond, what) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > 4000) assert.fail(`timed out: ${what}`);
    await new Promise(r => setTimeout(r, 5));
  }
}

/** A main process with its own value; backoff runs 50x faster. */
function client(url, stealth = false, extra = {}) {
  const c = { stealth, remote: [] };
  c.sync = createSync({
    backendUrl: url,
    getStealth: () => c.stealth,
    onRemote: v => { c.remote.push(v); c.stealth = v; },
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 5000 && ms !== 8000 ? ms : ms / 50),
    ...extra,
  });
  c.local = v => { c.stealth = v; c.sync.push(); };
  return c;
}

test('first contact posts the persisted value', async () => {
  const b = await backend(); const c = client(b.url, true);
  c.sync.start();
  await until(() => b.waiters.size === 1, 'long-poll');
  assert.deepEqual(b.posts, [{ stealth: true, source: 'electron' }]);
  assert.equal(b.stealth, true);
  c.sync.stop(); await b.close();
});

test('a backend change is applied and not echoed', async () => {
  const b = await backend(); const c = client(b.url);
  c.sync.start();
  await until(() => b.waiters.size === 1, 'long-poll');
  b.change(true);
  await until(() => c.remote.length === 1 && b.waiters.size === 1, 'applied, polling again');
  assert.deepEqual(c.remote, [true]);
  assert.equal(b.posts.length, 1);
  c.sync.stop(); await b.close();
});

test('a toggle during a pending poll posts at once', async () => {
  const b = await backend(); const c = client(b.url);
  c.sync.start();
  await until(() => b.waiters.size === 1, 'long-poll');
  c.local(true);
  await until(() => b.posts.length === 2 && b.waiters.size === 1, 'second post');
  assert.equal(b.stealth, true);
  assert.deepEqual(c.remote, []);
  c.sync.stop(); await b.close();
});

test('rapid toggles end on the last local value', async () => {
  const b = await backend(); const c = client(b.url);
  c.sync.start();
  await until(() => b.waiters.size === 1, 'long-poll');
  for (const v of [true, false, true]) { c.local(v); await new Promise(r => setTimeout(r, 1)); }
  await until(() => b.stealth === true && b.waiters.size === 1, 'settled');
  assert.equal(c.stealth, true);
  assert.deepEqual(c.remote, []);
  c.sync.stop(); await b.close();
});

test('backend down, then up: main wins', async () => {
  const first = await backend(); const c = client(first.url);
  c.sync.start();
  await until(() => first.waiters.size === 1, 'long-poll');
  await first.close();
  c.local(true);
  const b = await backend({ port: first.port, boot: 'B', stealth: false });
  await until(() => b.waiters.size === 1, 'reconnected');
  assert.equal(b.stealth, true);
  assert.deepEqual(c.remote, []);
  c.sync.stop(); await b.close();
});

test('a new boot id gets the local value again', async () => {
  const b = await backend({ stealth: true }); const c = client(b.url, true);
  c.sync.start();
  await until(() => b.waiters.size === 1, 'long-poll');
  b.boot = 'B'; b.stealth = true; b.rev = 4; b.change(false);   // answers the poll as a new process would
  await until(() => b.posts.length === 2 && b.waiters.size === 1, 'posted again');
  assert.equal(b.stealth, true);
  assert.deepEqual(c.remote, []);
  c.sync.stop(); await b.close();
});

test('backoff grows from 1 s to 10 s', async () => {
  const waits = [];
  const c = client('http://x', false, {
    fetch: async () => { throw new Error('down'); },
    setTimeout: (fn, ms) => { if (ms !== 5000) waits.push(ms); return setTimeout(fn, ms === 5000 ? ms : 0); },
  });
  c.sync.start();
  await until(() => waits.length >= 6, 'retries');
  c.sync.stop();
  assert.deepEqual(waits.slice(0, 6), [1000, 2000, 4000, 8000, 10000, 10000]);
});

test('stop() ends a pending poll and a pending retry', async () => {
  const b = await backend(); const c = client(b.url);
  c.sync.start();
  await until(() => b.waiters.size === 1, 'long-poll');
  const polls = b.polls;
  c.sync.stop();
  await until(() => b.waiters.size === 0, 'poll dropped');
  b.change(true);
  await new Promise(r => setTimeout(r, 100));
  assert.equal(b.polls, polls);
  assert.deepEqual(c.remote, []);
  await b.close();

  let calls = 0;
  const d = client('http://x', false, { fetch: async () => { calls++; throw new Error('down'); } });
  d.sync.start();
  await until(() => calls === 1, 'first attempt');
  d.sync.stop();
  await new Promise(r => setTimeout(r, 100));
  assert.equal(calls, 1);
});
