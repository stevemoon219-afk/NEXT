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
        if (heardAt ? now - heardAt > silenceMs || now - t0 > maxMs : now - t0 > waitMs && !loud) resolve(!!heardAt);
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

/** The input macOS is using now. Its name changes when a headset connects or goes away. */
const inputName = async () => {
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  const mics = all.filter(d => d.kind === 'audioinput');
  return (mics.find(d => d.deviceId === 'default') || mics[0])?.label || '';
};
const DEAD_ROUNDS = 4;      // this many 15 s rounds of pure zeros: the mic is open but delivers nothing

/**
 * Hold the mic open and yield utterances until aborted (hands-free mode). Also returns when
 * the mic stops being useful (unplugged, replaced, silent after sleep): the caller reopens it.
 * The next recording starts before an utterance is handed over, so nothing said meanwhile is lost.
 */
export async function* utterances(signal, { open = openMic, take = record, name = inputName, devices = navigator.mediaDevices } = {}) {
  const stream = await open();
  const mine = new AbortController();            // ends our recording whichever way we leave
  const end = () => mine.abort();
  signal.addEventListener('abort', end, { once: true });
  let changed = false, zeros = 0, sound = false;
  const opened = await name();
  const onDevices = async () => { if (await name() !== opened) { changed = true; end(); } };
  devices?.addEventListener?.('devicechange', onDevices);
  const next = () => {
    const p = take({ signal: mine.signal, stream, waitMs: 15000, silenceMs: 1000, maxMs: 20000, onLevel: l => { if (l > 0) sound = true; } });
    p.catch(() => {});                           // reported where it is awaited
    return p;
  };
  try {
    if (signal.aborted) return;
    let pending = next();
    for (;;) {
      const blob = await pending;
      if (signal.aborted || changed || !stream.active) return;
      zeros = sound ? 0 : zeros + 1;
      sound = false;
      if (zeros >= DEAD_ROUNDS) return;
      pending = next();
      if (blob) yield blob;
    }
  } finally {
    end();
    signal.removeEventListener('abort', end);
    devices?.removeEventListener?.('devicechange', onDevices);
    closeStream(stream);
  }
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
