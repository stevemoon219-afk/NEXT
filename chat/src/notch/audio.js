/** Microphone and playback. Every path closes its tracks and AudioContext. */

function meter(ctx, source) {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  return {
    analyser,
    rms() {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      return Math.sqrt(sum / buf.length);
    },
  };
}

const closeStream = s => s?.getTracks().forEach(t => t.stop());

const openMic = () =>
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });

/**
 * Record one utterance: resolves with a Blob after the speaker goes quiet, or null if
 * nobody spoke. Aborting the signal resolves null. Pass `stream` to reuse an open mic.
 */
export async function record({ signal, stream, onLevel = () => {}, onMic = () => {}, silenceMs = 1500, waitMs = 7000, maxMs = 60000 }) {
  const mic = stream || await openMic();
  let ctx, timer, recorder;
  try {
    if (signal?.aborted) return null;
    onMic(mic.getAudioTracks()[0]?.label || '');
    ctx = new AudioContext();
    const m = meter(ctx, ctx.createMediaStreamSource(mic));
    const type = ['audio/webm;codecs=opus', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t));
    recorder = new MediaRecorder(mic, type ? { mimeType: type } : undefined);
    const chunks = [];
    recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
    const stopped = new Promise(r => { recorder.onstop = r; });
    recorder.start(250);

    const spoke = await new Promise(resolve => {
      const t0 = performance.now(), abort = () => resolve(false);
      let floor = 0.006, loud = 0, heardAt = 0;
      signal?.addEventListener('abort', abort, { once: true });
      mic.getAudioTracks()[0]?.addEventListener('ended', abort, { once: true });
      timer = setInterval(() => {
        const rms = m.rms(), now = performance.now();
        onLevel(Math.min(1, rms * 7));
        const speech = rms > Math.max(0.012, floor * 2.5);
        if (!speech) floor += (rms - floor) * 0.05;
        loud = speech ? loud + 1 : 0;
        if (loud >= 3 || (heardAt && speech)) heardAt = now;
        if (heardAt ? now - heardAt > silenceMs || now - t0 > maxMs : now - t0 > waitMs) resolve(!!heardAt);
      }, 50);
    });
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    return spoke && !signal?.aborted ? new Blob(chunks, { type: recorder.mimeType }) : null;
  } finally {
    clearInterval(timer);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    if (!stream) closeStream(mic);
    ctx?.close().catch(() => {});
    onLevel(0);
  }
}

/** Hold the mic open and yield utterances until aborted (hands-free mode). */
export async function* utterances(signal) {
  const stream = await openMic();
  try {
    while (!signal.aborted && stream.active) {
      const blob = await record({ signal, stream, waitMs: 15000, silenceMs: 1000, maxMs: 20000 });
      if (blob) yield blob;
    }
  } finally { closeStream(stream); }
}

/** Play encoded audio; resolves when it ends or the signal aborts. */
export async function play(data, { signal, onStart = () => {}, onLevel = () => {} }) {
  const ctx = new AudioContext();
  let timer, src;
  try {
    const buffer = await ctx.decodeAudioData(data);
    if (signal?.aborted) return;
    await ctx.resume();
    src = ctx.createBufferSource();
    src.buffer = buffer;
    const m = meter(ctx, src);
    m.analyser.connect(ctx.destination);
    const ended = new Promise(resolve => {
      src.onended = resolve;
      signal?.addEventListener('abort', resolve, { once: true });
    });
    src.start();
    onStart();
    timer = setInterval(() => onLevel(Math.min(1, m.rms() * 4.5)), 33);
    await ended;
  } finally {
    clearInterval(timer);
    try { src?.stop(); } catch { /* never started */ }
    ctx.close().catch(() => {});
    onLevel(0);
  }
}
