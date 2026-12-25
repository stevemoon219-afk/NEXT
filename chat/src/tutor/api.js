/** Tutor requests. Same address and token as the phone chat. */
import { apiHeaders, getBackendUrl, sttUpload } from '../api.js';
import { createSseParser } from '../notch/logic.js';

async function request(path, opts = {}) {
  const res = await fetch(getBackendUrl() + path, { ...opts, headers: apiHeaders({ ...(opts.body && { 'Content-Type': 'application/json' }) }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `NEXT’s backend answered ${res.status}.`);
  return res;
}
const json = async (path, opts) => (await request(path, opts)).json();
const post = (path, body, signal) => request(path, { method: 'POST', body: JSON.stringify(body), signal });

export const start = async (topic, mode) => (await (await post('/api/tutor/start', { topic, mode: mode || undefined })).json()).lesson_id;
export const lesson = id => json(`/api/tutor/${encodeURIComponent(id)}`);
export const lessons = async () => (await json('/api/tutor')).lessons;
export const learner = () => json('/api/learner');
export const forget = id => json(`/api/learner/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** Streams one step. Resolves with the lesson; throws on an error event or a cut connection. */
export async function run(id, what, body, onEvent, signal) {
  const res = await post(`/api/tutor/${encodeURIComponent(id)}/${what}`, body, signal);
  const reader = res.body.getReader(), dec = new TextDecoder(), parse = createSseParser();
  for (;;) {
    const { done, value } = await reader.read();
    if (value) for (const ev of parse(dec.decode(value, { stream: !done }))) {
      if (ev.type === 'error') throw new Error(ev.error);
      if (ev.type === 'done') return ev.lesson;
      onEvent(ev);
    }
    if (done) throw new Error('The connection was cut off. Your lesson is saved; try again.');
  }
}

export async function transcribe(blob) {
  const d = await sttUpload(blob);
  if (d.error) throw new Error(`Couldn’t transcribe that: ${d.error}`);
  return (d.transcript || '').trim();
}
