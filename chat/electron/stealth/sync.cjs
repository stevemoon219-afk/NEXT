'use strict';
/**
 * Keeps the backend's /api/mode mirror in step with main, which owns the value.
 *
 * One loop, one request at a time: POST when we have something to say (first contact,
 * a new backend process, a local change), otherwise long-poll for backend changes.
 * A local change aborts the poll in flight, so a stale answer can never undo it.
 */
const MIN_BACKOFF  = 1_000;
const MAX_BACKOFF  = 10_000;
const POST_TIMEOUT = 5_000;
const POLL_TIMEOUT = 40_000;   // the server answers after about 25 s

function createSync({
  backendUrl, getStealth, onRemote,
  fetch = globalThis.fetch,
  setTimeout = globalThis.setTimeout,
  clearTimeout = globalThis.clearTimeout,
  log = () => {},
}) {
  const url = `${backendUrl}/api/mode`;
  let running  = false;
  let run      = 0;        // identifies the current loop, so stop() then start() can't leave two
  let mustPost = true;
  let boot     = null;
  let rev      = 0;
  let backoff  = MIN_BACKOFF;
  let poll     = null;     // AbortController of the long-poll in flight
  let inFlight = null;     // AbortController of any request in flight
  let wake     = null;     // ends the current sleep early

  async function request(target, init, timeout) {
    const ac = new AbortController();
    inFlight = ac;
    if (!init) poll = ac;
    const timer = setTimeout(() => ac.abort(), timeout);
    try {
      const res = await fetch(target, { ...init, signal: ac.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const m = await res.json();
      if (typeof m?.stealth !== 'boolean' || !Number.isInteger(m.rev) || typeof m.boot !== 'string') {
        throw new Error('unexpected /api/mode response');
      }
      return m;
    } finally {
      clearTimeout(timer);
      if (inFlight === ac) inFlight = null;
      if (poll === ac) poll = null;
    }
  }

  function sleep(ms) {
    return new Promise(resolve => {
      const timer = setTimeout(done, ms);
      function done() { clearTimeout(timer); wake = null; resolve(); }
      wake = done;
    });
  }

  async function loop(id) {
    const live = () => running && run === id;
    while (live()) {
      try {
        if (mustPost) {
          mustPost = false;
          const m = await request(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ stealth: getStealth(), source: 'electron' }),
          }, POST_TIMEOUT);
          if (!live()) return;
          ({ rev, boot } = m);
        } else {
          const asked = { rev, boot };
          const t0 = Date.now();
          const m = await request(`${url}?wait=${rev}&boot=${encodeURIComponent(boot)}`, null, POLL_TIMEOUT);
          if (!live()) return;
          if (mustPost) continue;                              // changed locally meanwhile: local wins
          if (m.boot !== boot) { mustPost = true; continue; }  // backend restarted: main wins
          rev = m.rev;
          if (m.stealth !== getStealth()) onRemote(m.stealth);
          // A server that ignores ?wait would otherwise make this a busy loop.
          if (m.rev === asked.rev && Date.now() - t0 < 1_000) await sleep(MIN_BACKOFF);
        }
        backoff = MIN_BACKOFF;
      } catch (e) {
        if (!live()) return;
        if (mustPost && e.name === 'AbortError') continue;     // poll dropped on purpose by push()
        log(`[stealth] backend sync: ${e.message}; retrying in ${backoff / 1000}s`);
        mustPost = true;
        await sleep(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF);
      }
    }
  }

  return {
    start() {
      if (running) return;
      running = true; mustPost = true; backoff = MIN_BACKOFF;
      loop(++run);
    },
    /** The value changed locally: tell the backend as soon as possible. */
    push() { mustPost = true; poll?.abort(); },
    stop() { running = false; inFlight?.abort(); wake?.(); },
  };
}

module.exports = { createSync };
