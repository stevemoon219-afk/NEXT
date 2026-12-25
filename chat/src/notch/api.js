/** Backend requests. The page may be a bundled file, so every URL is absolute. */
import { apiBase, createSseParser } from './logic.js';

const BASE = apiBase(location.search, location.origin);

async function request(path, opts) {
  const res = await fetch(BASE + path, opts);          // a TypeError here means "unreachable"
  if (!res.ok) throw new Error(`NEXT's backend answered ${res.status}`);
  return res;
}
const json = (body, signal) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });

export const history = async signal => (await (await request('/memory', { signal })).json()).messages || [];
export const due = async signal => (await (await request('/api/learner', { signal })).json()).due || [];
export const screens = async signal => (await (await request('/screenshot', { signal })).json()).images || [];
export const tts = async (text, signal) => (await request('/tts', json({ text }, signal))).arrayBuffer();

export async function transcribe(blob, signal) {
  const form = new FormData();
  form.append('audio', blob, blob.type.includes('mp4') ? 'speech.mp4' : 'speech.webm');
  const d = await (await request('/stt', { method: 'POST', body: form, signal })).json();
  if (d.error) throw new Error(`Couldn't transcribe that: ${d.error}`);
  return (d.transcript || '').trim();
}

/** Streams one exchange. Resolves with the `done` event; throws on `error` or a cut connection. */
export async function chat(body, onEvent, signal) {
  const res = await request('/chat/stream', json(body, signal));
  const reader = res.body.getReader(), dec = new TextDecoder(), parse = createSseParser();
  for (;;) {
    const { done, value } = await reader.read();
    if (value) {
      for (const ev of parse(dec.decode(value, { stream: !done }))) {
        if (ev.type === 'error') throw new Error(ev.error || 'Something went wrong.');
        if (ev.type === 'done') return ev;
        onEvent(ev);
      }
    }
    if (done) throw new Error('The reply was cut off.');
  }
}
