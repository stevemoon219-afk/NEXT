'use strict';
/**
 * Emergency stop. Runs in Electron main so it works when the backend is frozen:
 * hide everything, ask the backend to stop, and if it doesn't answer, end its process.
 * No Electron dependency, so it can be tested with plain Node.
 */
const { execFile } = require('child_process');

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** What a process is, or '' if it has gone. Process IDs get reused: never end one by number alone. */
const describe = pid => new Promise(r => {
  execFile('/bin/ps', ['-o', 'command=', '-p', String(pid)], { timeout: 500 }, (_e, out) => r(String(out || '').trim()));
});
const isBackend = command => /uvicorn/.test(command) && /main:app/.test(command);

function createEmergency({
  backendUrl, onHide, onReport = () => {}, onLost = () => {}, onBack = () => {}, onBeat = () => {},
  beatMs = 1000, answerMs = 1000, log = console.warn,
}) {
  let pid = null, misses = 0, running = true, timer = null, stopping = null;

  async function beat() {
    try {
      const r = await fetch(`${backendUrl}/api/control/heartbeat`, { signal: AbortSignal.timeout(1000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = await r.json();
      if (Number.isInteger(b.pid) && b.pid > 1) pid = b.pid;
      if (misses >= 2) onBack();
      onBeat(b);
      misses = 0;
    } catch {
      if (++misses === 2) onLost();          // nobody is left to take the bubbles down
    }
    if (running) timer = setTimeout(beat, beatMs);
  }

  async function endProcess() {
    const target = pid;
    if (!target || !isBackend(await describe(target))) return 'gone';
    const alive = async () => isBackend(await describe(target));
    try { process.kill(target, 'SIGTERM'); } catch { return 'gone'; }
    for (let t = 0; t < 1000; t += 100) { await sleep(100); if (!await alive()) return 'ended'; }
    try { process.kill(target, 'SIGKILL'); } catch { /* it ended just now */ }
    await sleep(100);
    return await alive() ? 'failed' : 'ended';
  }

  async function run() {
    let how;
    try {
      const r = await fetch(`${backendUrl}/api/control/stop`, { method: 'POST', signal: AbortSignal.timeout(answerMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      how = 'stopped';
    } catch (e) {
      log(`[stop] backend didn't answer (${e.message})`);
      how = await endProcess();
    }
    onReport(how);
    return how;
  }

  return {
    start() { beat(); },
    /** Hides first, in the same tick. Pressing again while it works only hides again. */
    stop() {
      onHide();
      stopping ||= run().finally(() => { stopping = null; });
      return stopping;
    },
    destroy() { running = false; clearTimeout(timer); },
  };
}

module.exports = { createEmergency, isBackend };
