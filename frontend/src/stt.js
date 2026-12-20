/**
 * Speech-to-text helpers for the HUD.
 *
 *  • loadSttConfig()      — pulls stt_engine / stt_vocabulary / stt_corrections from the backend
 *  • correctTranscript()  — exact heard→meant fixes + fuzzy snap of near-miss words onto vocabulary
 *  • pickAlternative()    — among Chrome's alternatives, prefer one that contains a vocabulary term
 *  • recordUntilSilence() — MediaRecorder + RMS silence detection (used by the whisper engine)
 *  • transcribeBlob()     — POST /stt (local Whisper, vocabulary-biased)
 */
import { API } from "./api";

let cfg = { stt_engine: "browser", stt_vocabulary: [], stt_corrections: {} };
let loadedAt = 0;

export async function loadSttConfig(force = false) {
  if (!force && Date.now() - loadedAt < 30_000) return cfg;
  try {
    const r = await fetch(`${API}/config`);
    if (r.ok) {
      const c = await r.json();
      cfg = {
        stt_engine:      c.stt_engine || "browser",
        stt_vocabulary:  (c.stt_vocabulary || []).filter(Boolean),
        stt_corrections: c.stt_corrections || {},
      };
      loadedAt = Date.now();
    }
  } catch { /* backend down — keep last known config */ }
  return cfg;
}
export const sttConfig = () => cfg;

// ── Text correction ──────────────────────────────────────────────────────
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i), cur = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function correctTranscript(text) {
  if (!text) return text;
  let out = text;
  // 1. exact fixes (whole word / phrase, case-insensitive)
  for (const [heard, meant] of Object.entries(cfg.stt_corrections)) {
    if (heard) out = out.replace(new RegExp(`\\b${esc(heard)}\\b`, "gi"), meant);
  }
  // 2. fuzzy snap: a word within ~20% edits of a vocabulary term becomes that term
  const vocab = cfg.stt_vocabulary.filter(v => !v.includes(" "));
  if (vocab.length) {
    out = out.replace(/[A-Za-z][A-Za-z'-]{4,}/g, w => {
      const lw = w.toLowerCase();
      for (const v of vocab) {
        const lv = v.toLowerCase();
        if (lw === lv) return w;
        const d = levenshtein(lw, lv);
        if (d <= Math.max(1, Math.floor(lv.length * 0.2))) return v;
      }
      return w;
    });
  }
  return out;
}

/** Chrome may offer several alternatives per result — prefer one containing a vocabulary term. */
export function pickAlternative(result) {
  if (!cfg.stt_vocabulary.length || result.length < 2) return result[0].transcript;
  for (let i = 0; i < result.length; i++) {
    const t = result[i].transcript.toLowerCase();
    if (cfg.stt_vocabulary.some(v => t.includes(v.toLowerCase()))) return result[i].transcript;
  }
  return result[0].transcript;
}

// ── Whisper engine: record → silence → upload ────────────────────────────
let sharedStream = null;
async function mic() {
  if (sharedStream?.active) return sharedStream;
  sharedStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  return sharedStream;
}

/** Let go of the microphone entirely (macOS shows its indicator while it is held). */
export function releaseMic() {
  sharedStream?.getTracks().forEach(t => t.stop());
  sharedStream = null;
}

/**
 * Records until `silenceMs` of quiet after speech was heard (or `maxMs`).
 * Returns { stop, done, mic } — `done` resolves to a Blob (or null if nothing was said).
 */
export async function recordUntilSilence({ silenceMs = 1600, maxMs = 30000, onLevel } = {}) {
  const stream = await mic();
  const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus"
             : MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
  const rec = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };

  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const src = ctx.createMediaStreamSource(stream);
  const an  = ctx.createAnalyser(); an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);

  let spoke = false, quietSince = 0, cancelled = false, timer;
  const t0 = Date.now();
  const tick = () => {
    if (rec.state !== "recording") return;
    an.getFloatTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    onLevel?.(rms);
    const now = Date.now();
    if (rms > 0.015) { spoke = true; quietSince = 0; }
    else if (spoke && !quietSince) quietSince = now;
    if ((spoke && quietSince && now - quietSince > silenceMs) || now - t0 > maxMs || (!spoke && now - t0 > 6000)) rec.stop();
    else timer = setTimeout(tick, 60);
  };

  const done = new Promise(resolve => {
    rec.onstop = () => {
      clearTimeout(timer);
      try { src.disconnect(); ctx.close(); } catch { /* already closed */ }
      if (cancelled || !spoke) return resolve(null);
      resolve(new Blob(chunks, { type: mime }));
    };
  });
  rec.start(100);
  tick();
  return { done, mic: stream.getAudioTracks()[0]?.label || "", stop: () => rec.state === "recording" && rec.stop(), cancel: () => { cancelled = true; rec.state === "recording" && rec.stop(); } };
}

export async function transcribeBlob(blob) {
  const form = new FormData();
  form.append("audio", blob, blob.type.includes("mp4") ? "clip.mp4" : "clip.webm");
  const r = await fetch(`${API}/stt`, { method: "POST", body: form });
  if (!r.ok) throw new Error(`STT HTTP ${r.status}`);
  const { transcript, error } = await r.json();
  if (error) throw new Error(error);
  return correctTranscript((transcript || "").trim());
}
