/**
 * useTTS — Text-to-speech via backend /tts (Kokoro + Edge TTS fallback),
 * with sentence-by-sentence queued playback & Web Speech fallback.
 */
import { useCallback, useEffect, useRef } from 'react';
import { cleanForSpeech } from '../utils';
import { getBackendUrl, apiHeaders } from '../api';

export function useTTS({ enabled }) {
  const stateRef = useRef({
    queue: [],
    playing: false,
    audio: null,
    generation: 0,
    controllers: new Set(),
  });

  const stop = useCallback(() => {
    const st = stateRef.current;
    st.generation += 1;
    st.queue = [];
    for (const c of st.controllers) c.abort();
    st.controllers.clear();
    if (st.audio) {
      st.audio.onended = null;
      st.audio.onerror = null;
      st.audio.pause();
      st.audio.src = '';
      st.audio = null;
    }
    window.speechSynthesis?.cancel();
    st.playing = false;
  }, []);

  useEffect(() => {
    if (!enabled) stop();
  }, [enabled, stop]);

  const fetchAudioUrl = useCallback(async (text, gen) => {
    const st = stateRef.current;
    const ctrl = new AbortController();
    st.controllers.add(ctrl);
    try {
      const base = getBackendUrl();
      const res = await fetch(`${base}/tts`, {
        method: 'POST',
        headers: apiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ text }),
        signal: ctrl.signal,
      });
      if (!res.ok || gen !== st.generation) throw new Error(`TTS ${res.status}`);
      const blob = await res.blob();
      return URL.createObjectURL(blob);
    } finally {
      st.controllers.delete(ctrl);
    }
  }, []);

  const pump = useCallback(async (gen) => {
    const st = stateRef.current;
    if (st.playing || gen !== st.generation || !st.queue.length) return;
    st.playing = true;
    try {
      while (st.queue.length && gen === st.generation) {
        const item = st.queue.shift();
        let url = null;
        try {
          url = await item.promise;
        } catch {
          url = null;
        }
        if (gen !== st.generation) {
          if (url) URL.revokeObjectURL(url);
          break;
        }
        if (url) {
          await new Promise((resolve) => {
            const audio = new Audio(url);
            st.audio = audio;
            const done = () => {
              URL.revokeObjectURL(url);
              if (st.audio === audio) st.audio = null;
              resolve();
            };
            audio.onended = done;
            audio.onerror = done;
            audio.play().catch(done);
          });
        } else if (window.speechSynthesis) {
          await new Promise((resolve) => {
            const u = new SpeechSynthesisUtterance(item.text);
            u.rate = 0.92;
            u.pitch = 0.85;
            u.onend = resolve;
            u.onerror = resolve;
            window.speechSynthesis.speak(u);
          });
        }
      }
    } finally {
      if (gen === st.generation) st.playing = false;
    }
  }, []);

  const enqueue = useCallback((sentence) => {
    if (!enabled) return;
    const clean = sentence?.trim();
    if (!clean) return;
    const st = stateRef.current;
    const gen = st.generation;
    const promise = fetchAudioUrl(clean, gen).catch(() => null);
    st.queue.push({ text: clean, promise });
    pump(gen);
  }, [enabled, fetchAudioUrl, pump]);

  const speak = useCallback((text) => {
    if (!enabled) return;
    stop();
    const clean = cleanForSpeech(text || '');
    if (!clean) return;
    enqueue(clean);
  }, [enabled, stop, enqueue]);

  return { speak, enqueue, stop };
}
