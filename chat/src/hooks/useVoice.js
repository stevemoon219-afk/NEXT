/**
 * useVoice — microphone recording hook.
 *
 * iOS Safari strategy:
 *  1. Warm up on first user touch anywhere — requests mic permission once,
 *     stores stream in module-level ref so reloads don't re-prompt (PWA).
 *  2. AudioContext is unlocked on the same first gesture — this suppresses
 *     the iOS "recording started" beep on subsequent taps.
 *  3. Stream is never fully closed; reused across all recordings.
 */
import { useState, useRef, useCallback, useEffect } from 'react';
import { sttUpload } from '../api';

// Module-level — survives hot-reload in dev, reused across component mounts
let _sharedStream = null;
let _audioCtx     = null;

async function warmUpAudio() {
  // Unlock AudioContext (suppresses iOS beep)
  if (!_audioCtx) {
    _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const buf    = _audioCtx.createBuffer(1, 1, 22050);
    const silent = _audioCtx.createBufferSource();
    silent.buffer = buf;
    silent.connect(_audioCtx.destination);
    silent.start(0);
  }
  if (_audioCtx.state === 'suspended') await _audioCtx.resume();

  // Acquire mic stream (permission prompt happens here — only once per PWA origin)
  if (!_sharedStream?.active) {
    _sharedStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Connect to AudioContext to register the audio session — keeps it alive
    // and prevents iOS from treating the next MediaRecorder as a new session
    const src  = _audioCtx.createMediaStreamSource(_sharedStream);
    const gain = _audioCtx.createGain();
    gain.gain.value = 0; // silent monitor — no echo
    src.connect(gain);
    gain.connect(_audioCtx.destination);
  }
  return _sharedStream;
}

export function useVoice({ onTranscript } = {}) {
  const [isRecording,    setIsRecording]    = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const recorderRef = useRef(null);
  const chunksRef   = useRef([]);
  const cancelNextRef = useRef(false); // true → discard the next recording, no transcribe/send

  // Warm up mic on first user interaction — permission prompt fires early,
  // before the mic button is even tapped
  useEffect(() => {
    const warm = () => {
      warmUpAudio().catch(() => {});
      document.removeEventListener('touchstart', warm);
      document.removeEventListener('mousedown',  warm);
    };
    document.addEventListener('touchstart', warm, { once: true, passive: true });
    document.addEventListener('mousedown',  warm, { once: true });
    return () => {
      document.removeEventListener('touchstart', warm);
      document.removeEventListener('mousedown',  warm);
    };
  }, []);

  const startRecording = useCallback(async () => {
    if (isRecording) return;
    try {
      const stream   = await warmUpAudio();
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';

      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = e => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        if (cancelNextRef.current) {
          cancelNextRef.current = false;
          onTranscript?.('', true);
          return;
        }
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (blob.size < 1000) { onTranscript?.('', true); return; }

        setIsTranscribing(true);
        try {
          const { transcript, error } = await sttUpload(blob);
          if (error) console.warn('STT error:', error);
          onTranscript?.(transcript?.trim() || '', true);
        } catch (err) {
          console.error('STT upload failed:', err);
          onTranscript?.('', true);
        }
        setIsTranscribing(false);
      };

      recorder.start(100);
      recorderRef.current = recorder;
      setIsRecording(true);
    } catch (err) {
      console.error('Mic error:', err);
    }
  }, [isRecording, onTranscript]);

  const stopRecording = useCallback(() => {
    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop();
      recorderRef.current = null;
    }
    setIsRecording(false);
  }, []);

  // Discard the current recording entirely — no transcription, no send (redo)
  const cancelRecording = useCallback(() => {
    if (recorderRef.current?.state === 'recording') {
      cancelNextRef.current = true;
      recorderRef.current.stop();
      recorderRef.current = null;
    }
    setIsRecording(false);
  }, []);

  return { isRecording, isTranscribing, startRecording, stopRecording, cancelRecording };
}
