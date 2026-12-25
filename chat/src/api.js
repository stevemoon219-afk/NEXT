/**
 * NEXT Chat API client
 *
 * URL resolution (in priority order):
 *  1. localStorage 'next_backend_url'  — user override via Settings
 *  2. '' (empty string)                — same-origin; works when FastAPI serves
 *     the build (Electron at localhost:8000, mobile at ts.net hostname)
 *
 * In Vite dev (localhost:5175) the vite.config.js proxy rewrites all API paths
 * to localhost:8000, so relative paths still resolve correctly.
 *
 * Auth: every API request carries  Authorization: Bearer <token>
 * where the token is stored in localStorage 'next_auth_token'.
 * The /health endpoint is exempt (no auth needed for connectivity checks).
 */

export function getBackendUrl() {
  return localStorage.getItem('next_backend_url') || '';
}

export function getAuthToken() {
  return localStorage.getItem('next_auth_token') || '';
}

/** Build the common headers for every API call. */
export function apiHeaders(extra = {}) {
  const h = { ...extra };
  const token = getAuthToken();
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

// ── Health / connectivity ─────────────────────────────────────────────────────

/**
 * Ping /health. Auth-exempt — intentionally no Bearer header so we can tell
 * "backend unreachable" from "backend reachable but wrong token".
 * Returns { ok: bool, auth: bool, latencyMs: number }.
 */
export async function healthCheck() {
  const base = getBackendUrl();
  const t0   = Date.now();
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) });
    const data = res.ok ? await res.json() : {};
    return { ok: res.ok, auth: data.auth ?? false, latencyMs: Date.now() - t0 };
  } catch {
    return { ok: false, auth: false, latencyMs: Date.now() - t0 };
  }
}

// ── Chat / stream ─────────────────────────────────────────────────────────────

/**
 * Stream a chat reply via SSE.
 * @param {string}   message
 * @param {function} onChunk   called with each text delta
 * @param {function} onDone    called when stream ends
 * @param {string}   [intent]  normal | workspace | teach | split
 */
export async function streamChat(message, onChunk, onDone, intent = 'normal', screens = [], onTool = null, onThinking = null, images = []) {
  const base = getBackendUrl();
  const res  = await fetch(`${base}/chat/stream`, {
    method:  'POST',
    headers: apiHeaders({ 'Content-Type': 'application/json' }),
    body:    JSON.stringify({ message, intent, screens, images }),
  });

  if (res.status === 401) throw new Error('Unauthorized — check auth token in Settings');
  if (!res.ok)            throw new Error(`HTTP ${res.status}`);

  const reader = res.body.getReader();
  const dec    = new TextDecoder();
  let   buf    = '';

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buf += dec.decode(value, { stream: !done });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        let ev;
        try { ev = JSON.parse(line.slice(6)); } catch { continue; } // malformed chunk — skip
        if (ev.type === 'text')  onChunk(ev.text);
        if (ev.type === 'tool')  onTool?.(ev);
        if (ev.type === 'thinking') onThinking?.(ev.text);
        if (ev.type === 'done')  { onDone(ev); return; }
        if (ev.type === 'error') throw new Error(ev.error || 'stream error');
      }
    }
    if (done) break;
  }
  onDone?.();
}

// ── STT ───────────────────────────────────────────────────────────────────────

/** Upload recorded audio blob; backend transcribes with local Whisper. */
export async function sttUpload(blob) {
  const base = getBackendUrl();
  const form = new FormData();
  const ext  = blob.type.includes('mp4') ? 'mp4' : 'webm';
  form.append('audio', blob, `recording.${ext}`);
  const res = await fetch(`${base}/stt`, {
    method:  'POST',
    headers: apiHeaders(),
    body:    form,
  });
  return res.json();
}

// ── File upload → Obsidian pipeline ──────────────────────────────────────────

/** Upload a file; backend analyzes and writes a note to Obsidian. */
export async function uploadFile(file) {
  const base = getBackendUrl();
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await fetch(`${base}/upload`, {
    method:  'POST',
    headers: apiHeaders(),
    body:    form,
  });
  if (!res.ok) throw new Error(`Upload failed: ${res.status}`);
  return res.json();
}

// ── Misc ──────────────────────────────────────────────────────────────────────

export async function getMemory(n = 40) {
  const base = getBackendUrl();
  const res  = await fetch(`${base}/memory`, { headers: apiHeaders() });
  return res.json();
}

/** Fetch fresh screenshots of every display on the Mac (used in watch mode). */
export async function getScreenshots() {
  const base = getBackendUrl();
  const res  = await fetch(`${base}/screenshot`, { headers: apiHeaders() });
  const data = await res.json();
  return data.images || (data.image ? [data.image] : []);
}

// ── Approvals ─────────────────────────────────────────────────────────────────

export async function getApprovals() {
  const res = await fetch(`${getBackendUrl()}/api/approvals`, { headers: apiHeaders() });
  return res.ok ? (await res.json()).approvals || [] : [];
}

export async function answerApproval(id, allow) {
  const res = await fetch(`${getBackendUrl()}/api/approvals/${encodeURIComponent(id)}`, {
    method:  'POST',
    headers: apiHeaders({ 'Content-Type': 'application/json' }),
    body:    JSON.stringify({ allow }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
}
