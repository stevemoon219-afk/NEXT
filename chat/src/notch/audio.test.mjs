import test from 'node:test';
import assert from 'node:assert/strict';
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: undefined }, configurable: true });
const { utterances } = await import('./audio.js');

const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));
function mic() {
  const m = { closed: 0, takes: [], label: 'Desk Mic', devices: new EventTarget() };
  m.stream = { active: true, getTracks: () => [{ stop: () => { m.closed++; m.stream.active = false; } }] };
  m.deps = {
    open: async () => m.stream, name: async () => m.label, devices: m.devices,
    take: ({ signal, onLevel }) => new Promise(r => {
      m.takes.push((blob, level = 0.1) => { onLevel(level); r(blob); });
      signal.addEventListener('abort', () => r(null), { once: true });
    }),
  };
  return m;
}

test('the next recording is already running while an utterance is being handled', async () => {
  const m = mic(), stop = new AbortController(), it = utterances(stop.signal, m.deps);
  const first = it.next(); await tick();
  m.takes[0]('one');
  assert.equal((await first).value, 'one');
  assert.equal(m.takes.length, 2);                 // recording, although nobody asked for the next one yet
  m.takes[1]('two');
  assert.equal((await it.next()).value, 'two');
  const last = it.next(); stop.abort();
  assert.equal((await last).done, true); assert.equal(m.closed, 1);
});
test('returns when the input changes, but not for other device changes', async () => {
  const m = mic(), it = utterances(new AbortController().signal, m.deps), p = it.next(); await tick();
  m.devices.dispatchEvent(new Event('devicechange')); await tick();
  assert.equal(m.closed, 0);
  m.label = 'AirPods'; m.devices.dispatchEvent(new Event('devicechange'));
  assert.equal((await p).done, true); assert.equal(m.closed, 1);
});
test('returns when the mic delivers only zeros', async () => {
  const m = mic(), it = utterances(new AbortController().signal, m.deps), p = it.next();
  for (let i = 0; i < 4; i++) { await tick(); m.takes[i](null, 0); }
  assert.equal((await p).done, true); assert.equal(m.closed, 1);
});
