/**
 * Streaming TTS helpers (adapted from Nexus's _SentenceBuf + sequential playback):
 *  - cleanForSpeech(): strips markdown so TTS reads natural prose.
 *  - createSentenceBuffer(): accumulates streamed deltas, holds briefly to detect
 *    "CONFIRM:" gates or open code fences, and emits complete sentences as they arrive.
 *  - createTtsQueue(): fetches /tts audio (with prefetching + Web Speech fallback)
 *    and plays queued sentences sequentially without gaps.
 */

export function cleanForSpeech(text) {
  return text
    .replace(/```[\s\S]*?```/g, "code block.")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/_(.+?)_/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function createSentenceBuffer() {
  let raw = "";
  let spokenUpTo = 0;
  let suppressed = false;

  const splitComplete = (text) => {
    const parts = text.split(/(?<=[.!?])\s+/);
    if (parts.length <= 1) return { sentences: [], tail: text };
    return { sentences: parts.slice(0, -1), tail: parts[parts.length - 1] };
  };

  return {
    push(chunk) {
      raw += chunk;
      if (suppressed) return [];

      // Wait until we can rule out a CONFIRM: gate
      if (raw.length < 9 && !raw.includes("\n")) return [];
      if (raw.trimStart().startsWith("CONFIRM:")) {
        suppressed = true;
        return [];
      }

      // Pause emission if inside an unclosed fenced code block
      const fenceCount = (raw.match(/```/g) || []).length;
      if (fenceCount % 2 === 1) return [];

      const slice = raw.slice(spokenUpTo);
      const { sentences, tail } = splitComplete(slice);
      if (!sentences.length) return [];

      spokenUpTo = raw.length - tail.length;
      return sentences.map(cleanForSpeech).filter(Boolean);
    },

    flush() {
      if (suppressed) return [];
      const rem = cleanForSpeech(raw.slice(spokenUpTo));
      spokenUpTo = raw.length;
      return rem ? [rem] : [];
    },

    isSuppressed: () => suppressed,
  };
}

export function createTtsQueue({ apiBase, getHeaders, onStart, onDone }) {
  let queue = [];
  let playing = false;
  let audioEl = null;
  let generation = 0;
  let controllers = new Set();

  const stop = () => {
    generation += 1;
    queue = [];
    for (const c of controllers) c.abort();
    controllers.clear();
    if (audioEl) {
      audioEl.onended = null;
      audioEl.onerror = null;
      audioEl.pause();
      audioEl.src = "";
      audioEl = null;
    }
    window.speechSynthesis?.cancel();
    playing = false;
  };

  const fetchBlobUrl = async (text, gen) => {
    const ctrl = new AbortController();
    controllers.add(ctrl);
    try {
      const headers = getHeaders ? getHeaders({ "Content-Type": "application/json" }) : { "Content-Type": "application/json" };
      const r = await fetch(`${apiBase()}/tts`, {
        method: "POST",
        headers,
        body: JSON.stringify({ text }),
        signal: ctrl.signal,
      });
      if (!r.ok || gen !== generation) throw new Error(`TTS ${r.status}`);
      const blob = await r.blob();
      return URL.createObjectURL(blob);
    } finally {
      controllers.delete(ctrl);
    }
  };

  const speakBrowser = (text, gen) => new Promise((resolve) => {
    if (gen !== generation || !window.speechSynthesis) { resolve(); return; }
    const s = window.speechSynthesis;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.92;
    u.pitch = 0.85;
    u.volume = 1;
    const go = () => {
      if (gen !== generation) { resolve(); return; }
      const v = s.getVoices();
      const PRIORITY = [
        "Daniel", "Malcolm", "Google UK English Male",
        "Microsoft Ryan Online (Natural)", "Microsoft George Online (Natural)",
        "Microsoft Guy Online (Natural)", "Tom", "Alex", "Aaron", "Google US English",
      ];
      const found = PRIORITY.reduce((acc, n) => acc || v.find(x => x.name === n || x.name.includes(n)), null);
      if (found) u.voice = found;
      u.onend = resolve;
      u.onerror = resolve;
      s.speak(u);
    };
    if (s.getVoices().length) go();
    else {
      s.onvoiceschanged = () => { s.onvoiceschanged = null; go(); };
      setTimeout(go, 150);
    }
  });

  const pump = async (gen) => {
    if (playing || gen !== generation) return;
    if (!queue.length) return;
    playing = true;
    onStart?.();

    try {
      while (queue.length && gen === generation) {
        const item = queue.shift();
        let url = null;
        try {
          url = await item.promise;
        } catch {
          url = null;
        }
        if (gen !== generation) {
          if (url) URL.revokeObjectURL(url);
          break;
        }
        if (url) {
          await new Promise((resolve) => {
            const audio = new Audio(url);
            audioEl = audio;
            const cleanup = () => {
              URL.revokeObjectURL(url);
              if (audioEl === audio) audioEl = null;
              resolve();
            };
            audio.onended = cleanup;
            audio.onerror = cleanup;
            audio.play().catch(cleanup);
          });
        } else {
          await speakBrowser(item.text, gen);
        }
      }
    } finally {
      if (gen === generation) {
        playing = false;
        onDone?.();
      }
    }
  };

  const enqueue = (text) => {
    const clean = text?.trim();
    if (!clean) return;
    const gen = generation;
    const promise = fetchBlobUrl(clean, gen).catch(() => null);
    queue.push({ text: clean, promise });
    pump(gen);
  };

  const speak = (text) => {
    stop();
    const clean = cleanForSpeech(text || "");
    if (!clean) { onDone?.(); return; }
    enqueue(clean);
  };

  return { enqueue, speak, stop, isPlaying: () => playing };
}
