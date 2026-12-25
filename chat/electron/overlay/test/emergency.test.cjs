'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { createEmergency, isBackend } = require('../emergency.cjs');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { for (let t = 0; t < ms; t += 20) { if (await f()) return; await sleep(20); } throw new Error('timed out'); };

/** A stand-in backend whose command line looks like ours: node <dir>/uvicorn.cjs main:app */
async function backend(t, { name = 'uvicorn.cjs' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'next-stop-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, `const s = require('http').createServer((q, r) => {
    if (q.url.endsWith('/stop')) console.log('STOP');
    r.end(JSON.stringify({ pid: process.pid, stopped: false }));
  }).listen(0, '127.0.0.1', () => console.log('PORT ' + s.address().port));`);
  const p = spawn(process.execPath, [file, 'main:app']);
  let out = '', exited = false;
  p.stdout.on('data', d => { out += d; });
  p.on('exit', () => { exited = true; });
  t.after(() => p.kill('SIGKILL'));
  await until(() => /PORT \d+/.test(out));
  return { p, url: `http://127.0.0.1:${out.match(/PORT (\d+)/)[1]}`, out: () => out, exited: () => exited };
}
function emergency(t, url, extra = {}) {
  const seen = [];
  const e = createEmergency({
    backendUrl: url, beatMs: 50, log: () => {},
    onHide: () => seen.push('hide'), onReport: how => seen.push(how),
    onLost: () => seen.push('lost'), onBack: () => seen.push('back'), ...extra,
  });
  t.after(() => e.destroy());
  e.start();
  return { e, seen };
}

test('a healthy backend is asked to stop and keeps running', async t => {
  const b = await backend(t), { e, seen } = emergency(t, b.url);
  await sleep(200);
  assert.equal(await e.stop(), 'stopped');
  assert.deepEqual(seen, ['hide', 'stopped']);
  assert.match(b.out(), /STOP/);
  assert.equal(b.exited(), false);
});

test('a frozen backend: hidden at once, process ended within 3 seconds', async t => {
  const b = await backend(t), { e, seen } = emergency(t, b.url);
  await sleep(300);
  b.p.kill('SIGSTOP');
  const t0 = Date.now(), done = e.stop();
  assert.equal(seen[0], 'hide');                         // same tick, before any network call
  assert.equal(await done, 'ended');
  await until(b.exited);
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});

test('a process that is not the backend is never ended', async t => {
  const b = await backend(t, { name: 'other.cjs' }), { e } = emergency(t, b.url);
  await sleep(300);
  b.p.kill('SIGSTOP');
  assert.equal(await e.stop(), 'gone');
  await sleep(100);
  assert.equal(b.exited(), false);
  assert.equal(isBackend('/usr/bin/python3 -m uvicorn main:app --port 8000'), true);
});

test('two missed heartbeats take the bubbles down; an answer brings them back', async t => {
  const b = await backend(t), { seen } = emergency(t, b.url);
  await sleep(200);
  b.p.kill('SIGSTOP');
  await until(() => seen.includes('lost'));
  b.p.kill('SIGCONT');
  await until(() => seen.includes('back'));
});
