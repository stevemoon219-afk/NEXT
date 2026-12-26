import { useState, useEffect, useRef, useCallback } from "react";
import ParticleCore    from "./components/ParticleCore";
import MediaPopup      from "./components/MediaPopup";
import WorkspacePanel  from "./components/WorkspacePanel";
import FieldChat       from "./components/FieldChat";
import Rail            from "./components/shell/Rail";
import TopBar          from "./components/shell/TopBar";
import NavBar          from "./components/shell/NavBar";
import Icon            from "./components/shell/Icon";
import { SnippetCard, SessionCard } from "./components/shell/LeftColumn";
import { TasksCard, ActivityCard } from "./components/shell/RightColumn";
import MemoryPanel     from "./components/MemoryPanel";
import SettingsPanel   from "./components/SettingsPanel";
import RecipesPanel    from "./components/RecipesPanel";
import ThesesPanel     from "./components/ThesesPanel";
import { T, FONT_UI, FONT_HEAD, accentFor, hexRgb, rgba } from "./theme";
import SchedulePanel   from "./components/SchedulePanel";
import VaultGraph      from "./components/VaultGraph";
import InfiniteBoard   from "./components/InfiniteBoard";
import WhiteboardPanel from "./components/WhiteboardPanel";
import ResearchMonitor from "./components/ResearchMonitor";
import NewsScroll      from "./components/NewsScroll";
import MapView         from "./components/MapView";
import { useMode, detectIntent } from "./hooks/useMode";
import { loadSttConfig, sttConfig, correctTranscript, pickAlternative, recordUntilSilence, transcribeBlob, releaseMic } from "./stt";
import { useStream }    from "./hooks/useStream";
import { useSchedule }  from "./hooks/useSchedule";
import { useResearch }  from "./hooks/useResearch";

import { API } from "./api";
const MIN_SILENCE = 3000; // ms gap between TTS ending and mic restarting
const SHUTDOWN_PHRASES = ["shut down", "shutdown", "close next", "go offline", "power down", "stand down", "turn yourself off", "close yourself", "goodbye next"];
const SLEEP_PHRASES    = ["go to sleep", "sleep mode", "sleep now", "hibernate", "take a rest", "standby mode", "go standby", "rest now", "snooze"];
const WATCH_ON_RE      = /\b(watch (this|my screen|the screen)|look at (this|my screen|the screen)|keep an eye on (this|my screen|the screen))\b/i;
const WATCH_OFF_RE     = /\bstop watching\b/i;

// ── Output routing ─────────────────────────────────────────────────────────

// Strip markdown so it doesn't get read aloud character-by-character
function cleanForSpeech(text) {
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

// Returns true if reply should go to the Workspace Panel instead of TTS
function needsPanel(text) {
  return /```/.test(text) || text.length > 300;
}

// Pull a spoken gist from a reply that's being routed to the panel
function extractGist(text) {
  const prose = text.replace(/```[\s\S]*?```/g, "").trim();
  const sentence = prose.match(/[^\n.!?]{10,}[.!?]/)?.[0]?.trim() || prose.slice(0, 100).trim();
  return sentence || "Full response on screen.";
}

const PANEL_ANNOUNCE = {
  deep: "Thinking it through, sir.",
  workspace: "Building that for you now, sir.",
  teach:     "Whiteboard mode engaged, sir.",
  split:     "Building and explaining simultaneously, sir.",
};

const HEADLINE = { STANDBY: "How can I help?", LISTENING: "Listening…", PROCESSING: "Thinking…" };

export default function Next() {
  const recogRef = useRef(null);
  const whisperRef = useRef(null);   // active whisper-engine recording session
  const cancelNextRef = useRef(false);          // true → next rec.onend should discard, not send
  const restartFailRef = useRef({ count: 0, windowStart: 0 }); // backoff guard for runaway restarts
  const voiceInputRef = useRef("");
  const autoRef = useRef(true);
  const statusRef = useRef("STANDBY");
  const startVoiceRef = useRef(null);
  const micTappedRef  = useRef(false);   // this recording was started with the mic button
  const convRef = useRef([]);
  const popupIdRef = useRef(0);
  const activateRef = useRef(null);
  const speakEndRef = useRef(0);   // timestamp when TTS audio last finished
  const ttsAudioRef = useRef(null);
  const isSpeakingRef = useRef(false);
  const watchingRef = useRef(false);
  const [watching, setWatching] = useState(false);

  const [status, setStatus] = useState("STANDBY");
  const [transcript, setTranscript] = useState("");
  const [response, setResponse] = useState("");
  const [thought,  setThought]  = useState("");     // live thinking summary (think-out-loud)
  const [inputVal, setInputVal] = useState("");
  const [log, setLog] = useState([]);
  const [toolLog, setToolLog] = useState([]);
  const [mediaPopups, setMediaPopups] = useState([]);
  const [activated, setActivated] = useState(false);
  const [sleeping,      setSleeping]      = useState(false);
  const [captions,      setCaptions]      = useState(false);
  const [fieldMode,     setFieldMode]     = useState(false);
  const [offline,       setOffline]       = useState(false);
  const [showSchedule,  setShowSchedule]  = useState(false);
  const [showMindMap,   setShowMindMap]   = useState(false);
  const [showBoard,     setShowBoard]     = useState(false);
  const [teachCanvas,   setTeachCanvas]   = useState(false);   // Teach mode: free-drawing canvas over the lesson
  const [showResearch,  setShowResearch]  = useState(false);
  const [showNews,      setShowNews]      = useState(false);
  const [showSidebars,  setShowSidebars]  = useState(true);
  const [showMap,       setShowMap]       = useState(false);
  const [showMemory,    setShowMemory]    = useState(false);
  const [showSettings,  setShowSettings]  = useState(false);
  const [theses,        setTheses]        = useState(null);   // the same for a thesis
  const [recipes,       setRecipes]       = useState(null);   // null = closed, otherwise { id } of the recipe to open
  const [winWidth,      setWinWidth]      = useState(() => (typeof window !== "undefined" ? window.innerWidth : 1280));

  // Electron menu-bar panel — this build is loaded at /hud/?widget=1 inside a frameless,
  // resizable window; the TopBar becomes the drag handle and gets pin/hide controls.
  const isElectronWidget = typeof window !== "undefined"
    && window.nextDesktop?.isElectron
    && new URLSearchParams(window.location.search).get("widget") === "1";
  const [widgetPinned, setWidgetPinned] = useState(true);

  // Shared with the notch island (Electron only): one window may hold the mic at a time,
  // and stealth mode silences speech. In a plain browser the HUD always owns its mic.
  const [micAllowed, setMicAllowed] = useState(!isElectronWidget);
  const [hudVisible, setHudVisible] = useState(true);
  const micAllowedRef = useRef(!isElectronWidget);
  const stealthRef    = useRef(false);
  const publishedRef  = useRef({ state: "idle", transcript: "", response: "", level: 0 });
  const dropReplyRef  = useRef(false);   // quick hide: don't speak a reply still in flight
  const [mapQuery,      setMapQuery]      = useState("New York");
  const [pendingConfirm, setPendingConfirm] = useState(null); // { action: string } | null

  const schedule = useSchedule();
  const research = useResearch();
  const [now, setNow] = useState(new Date());

  const { mode, taskName, rawContent, resetMode, appendContent, startMode } = useMode();
  const { streamMessage, streaming } = useStream();

  useEffect(() => { statusRef.current = status; }, [status]);

  // Track window width so sidebars gracefully collapse on narrower panels (e.g. Electron default 900 px)
  useEffect(() => {
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Double-clap detection before activation
  useEffect(() => {
    if (activated || !micAllowed) return;
    let cancelled = false;
    let audioCtx, analyser, source, stream, raf;
    let firstClap = 0;
    let clapLocked = false;

    const THRESHOLD = 52;
    const MIN_GAP   = 220;
    const MAX_GAP   = 1400;

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.1;
        source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const check = () => {
          if (activated) return;
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((s, v) => s + v, 0) / data.length;
          const t = Date.now();
          if (avg > THRESHOLD && !clapLocked) {
            clapLocked = true;
            if (firstClap === 0 || t - firstClap > MAX_GAP) {
              firstClap = t;
            } else if (t - firstClap >= MIN_GAP) {
              cleanup();
              activateRef.current?.();
              return;
            }
          } else if (avg < THRESHOLD * 0.55) {
            clapLocked = false;
          }
          raf = requestAnimationFrame(check);
        };
        check();
      } catch { /* mic unavailable before activation */ }
    };

    const cleanup = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach(t => t.stop());
      if (audioCtx?.state !== "closed") audioCtx?.close();
    };

    start();
    return cleanup;
  }, [activated, micAllowed]);

  // Clock
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Poll screenshot while watching — avoids wasteful background captures when idle
  useEffect(() => {
    if (!activated || !hudVisible || !watching) return;
    const poll = async () => {
      try { await fetch(`${API}/screenshot`); } catch { /* ignore screenshot poll failures */ }
    };
    poll();
    const t = setInterval(poll, 2000);
    return () => clearInterval(t);
  }, [activated, watching, hudVisible]);

  // Auto-restart listening after STANDBY.
  // Always wait MIN_SILENCE ms after TTS ends so the mic never catches NEXT's echo.
  useEffect(() => {
    if (status !== "STANDBY" || streaming || !autoRef.current || !activated || !micAllowed) return;

    const elapsed = Date.now() - speakEndRef.current;
    const wait    = Math.max(600, MIN_SILENCE - elapsed); // at least 600 ms even on first boot

    const t = setTimeout(() => {
      // Final guard: don't start if TTS audio (Kokoro or fallback) is somehow still going
      if (isSpeakingRef.current || window.speechSynthesis.speaking || window.speechSynthesis.pending) return;
      startVoiceRef.current?.();
    }, wait);

    return () => clearTimeout(t);
  }, [status, streaming, activated, micAllowed]);

  const stopSpeak = useCallback(() => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.src = "";
      ttsAudioRef.current = null;
    }
    window.speechSynthesis.cancel();
    isSpeakingRef.current = false;
  }, []);

  // Local recordings live in whisperRef, not recogRef. A cancelled one is discarded quietly.
  const cancelRecording = useCallback(() => {
    if (!whisperRef.current) return;
    cancelNextRef.current = true;
    whisperRef.current.cancel();
    whisperRef.current = null;
  }, []);

  // Stealth means nothing is spoken. The app pushes the mode; a browser tab has to ask.
  const speechMuted = useCallback(async () => {
    if (isElectronWidget) return stealthRef.current;
    try {
      const r = await fetch(`${API}/api/mode`, { signal: AbortSignal.timeout(800) });
      return r.ok ? !!(await r.json()).stealth : false;
    } catch { return false; }
  }, [isElectronWidget]);

  // Loudness of NEXT's voice, so the notch island can animate with it
  const publishLevel = useCallback((audio) => {
    if (!window.nextDesktop?.publishState || !audio.captureStream) return;
    audio.addEventListener("playing", () => {
      try {
        const ctx = new AudioContext();
        const an  = ctx.createAnalyser(); an.fftSize = 512;
        ctx.createMediaStreamSource(audio.captureStream()).connect(an);
        const buf = new Float32Array(an.fftSize);
        const t = setInterval(() => {
          if (audio.paused || audio.ended) { clearInterval(t); ctx.close(); return; }
          an.getFloatTimeDomainData(buf);
          let sum = 0; for (const v of buf) sum += v * v;
          window.nextDesktop.publishState({ ...publishedRef.current, level: Math.min(1, Math.sqrt(sum / buf.length) * 5) });
        }, 66);
      } catch { /* animation only */ }
    }, { once: true });
  }, []);

  const speak = useCallback(async (text) => {
    // 1. Kill the mic first — completely, before any audio plays
    cancelRecording();
    if (recogRef.current) {
      try { recogRef.current.abort(); } catch { /* ignore */ }
      recogRef.current = null;
    }
    stopSpeak();
    if (dropReplyRef.current || await speechMuted()) {
      speakEndRef.current = Date.now();
      setStatus("STANDBY");
      return;
    }
    isSpeakingRef.current = true;

    const done = () => {
      speakEndRef.current = Date.now();
      isSpeakingRef.current = false;
      setStatus("STANDBY");
    };

    try {
      const r = await fetch(`${API}/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!r.ok) throw new Error(`TTS ${r.status}`);
      const blob = await r.blob();
      if (!isSpeakingRef.current) return;   // stopped (stealth, quick hide, interrupt) while loading
      const url  = URL.createObjectURL(blob);
      const audio = new Audio(url);
      ttsAudioRef.current = audio;
      publishLevel(audio);
      audio.onended = () => { URL.revokeObjectURL(url); done(); };
      audio.onerror = () => { URL.revokeObjectURL(url); done(); };
      setTimeout(() => { if (ttsAudioRef.current === audio) audio.play().catch(done); }, 200);
    } catch {
      if (!isSpeakingRef.current) return;
      // Fallback: browser speechSynthesis with Daniel/male-voice priority
      const s = window.speechSynthesis;
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.90; u.pitch = 0.80; u.volume = 1;
      const go = () => {
        const v = s.getVoices();
        const PRIORITY = [
          "Daniel", "Malcolm", "Google UK English Male",
          "Microsoft George Online (Natural)", "Microsoft Ryan Online (Natural)",
          "Microsoft Guy Online (Natural)", "Microsoft Mark Online (Natural)",
          "Tom", "Alex", "Aaron", "Evan", "Google US English",
        ];
        const found =
          PRIORITY.reduce((acc, name) => acc || v.find(x => x.name === name || x.name.includes(name)), null) ||
          v.find(x => x.lang?.startsWith("en") &&
            !["female","zira","siri","samantha","victoria","karen","moira","tessa","fiona"]
              .some(w => x.name.toLowerCase().includes(w)));
        if (found) u.voice = found;
        u.onend = done;
        u.onerror = done;
        setTimeout(() => s.speak(u), 200);
      };
      s.getVoices().length ? go() : (s.onvoiceschanged = go);
    }
  }, [stopSpeak, cancelRecording, speechMuted, publishLevel]);

  // ── Link to the Electron shell: mode, mic ownership, visibility, quick hide ──
  useEffect(() => {
    if (!isElectronWidget || !window.nextDesktop.publishState) return;
    const state = { LISTENING: "listening", PROCESSING: "thinking", SPEAKING: "speaking" }[status] || "idle";
    publishedRef.current = { state, transcript, response, level: 0 };
    window.nextDesktop.publishState(publishedRef.current);
  }, [isElectronWidget, status, transcript, response]);

  useEffect(() => {
    if (!isElectronWidget || !window.nextDesktop.onVoiceOwner) return;
    const d = window.nextDesktop;
    const silence = () => { stopSpeak(); setStatus(s => (s === "SPEAKING" ? "STANDBY" : s)); };
    const setOwner = ({ owner }) => {
      const mine = owner === "hud";
      micAllowedRef.current = mine;
      setMicAllowed(mine);
      if (!mine) { cancelRecording(); releaseMic(); }
    };
    const setStealth = ({ stealth }) => { stealthRef.current = stealth; if (stealth) silence(); };
    const offs = [
      d.onVoiceOwner(setOwner),
      d.onMode(setStealth),
      d.onVisibility(({ visible }) => setHudVisible(visible)),
      d.onQuiet(() => { if (statusRef.current === "PROCESSING") dropReplyRef.current = true; silence(); }),
    ];
    d.getVoiceOwner().then(setOwner);
    d.getMode().then(setStealth);
    return () => offs.forEach(off => off());
  }, [isElectronWidget, stopSpeak, cancelRecording]);

  const shutdown = useCallback(() => {
    speak("Standing by, sir. Neural interface going offline.");
    setTimeout(async () => {
      try { await fetch(`${API}/shutdown`, { method: "POST" }); } catch { /* backend already stopped */ }
      // window.close() is blocked by Chrome for user-opened tabs — show offline screen instead
      setOffline(true);
    }, 2800);
  }, [speak]);

  const sleep = useCallback(() => {
    speak("Going to sleep, sir. Clap twice or tap to wake me.");
    setTimeout(() => {
      stopSpeak();
      cancelRecording();
      if (recogRef.current) { try { recogRef.current.abort(); } catch { /* ignore */ } recogRef.current = null; }
      autoRef.current = false;
      resetMode();
      setStatus("STANDBY");
      setTranscript("");
      setResponse("");
      setSleeping(true);
      setActivated(false);
    }, 2600);
  }, [speak, resetMode, stopSpeak, cancelRecording]);

  const sendMessage = useCallback(async (text) => {
    if (!text.trim()) return;
    if (SHUTDOWN_PHRASES.some(p => text.toLowerCase().includes(p))) { shutdown(); return; }
    if (SLEEP_PHRASES.some(p => text.toLowerCase().includes(p)))    { sleep();    return; }

    // Watch mode — silent toggle, no chat response (Response Awareness: stay silent)
    if (WATCH_ON_RE.test(text))  { watchingRef.current = true;  setWatching(true);  setStatus("STANDBY"); setTranscript(text); setInputVal(""); return; }
    if (WATCH_OFF_RE.test(text)) { watchingRef.current = false; setWatching(false); setStatus("STANDBY"); setTranscript(text); setInputVal(""); return; }

    // Pending confirmation — cancel if user declines
    if (pendingConfirm) {
      if (/\b(no|cancel|abort|stop|never mind|forget it|negative)\b/i.test(text)) {
        setPendingConfirm(null);
        speak("Cancelled, sir.");
        setStatus("STANDBY");
        return;
      }
      // Affirmative or anything else — clear the gate and let it fall through to the API
      setPendingConfirm(null);
    }

    // Map intent — "show me a map of X", "map of X", "where is X"
    const mapMatch = text.match(/(?:show (?:me )?(?:a )?map of|map of|where is|navigate to|open map of)\s+(.+)/i);
    if (mapMatch) {
      setMapQuery(mapMatch[1].trim());
      setShowMap(true);
      speak(`Showing map of ${mapMatch[1].trim()}, sir.`);
      return;
    }

    dropReplyRef.current = false;
    const intent = detectIntent(text);
    // Internal system triggers — don't show in chat log or transcript
    const isGreeting = text === "greet" || text === "wake";
    const msgs = isGreeting
      ? [...convRef.current]
      : [...convRef.current, { role: "user", content: text, ts: Date.now() }];
    convRef.current = msgs;
    setLog([...msgs]);
    if (!isGreeting) setTranscript(text);
    setResponse("");
    setStatus("PROCESSING");
    setInputVal("");
    // The backend recognised a command (stealth, show/hide this window): it never reached
    // the model, so take it back out of the visible log.
    const runCommand = ({ command, value }, reply) => {
      if (!isGreeting) { convRef.current = msgs.slice(0, -1); setLog([...convRef.current]); }
      setTranscript(""); setResponse(reply || ""); setThought("");
      if (intent !== "normal") resetMode();
      if (command === "stealth") { stealthRef.current = value; window.nextDesktop?.setStealth?.(value); }
      if (command === "hud") (value ? window.nextDesktop?.openHud : window.nextDesktop?.closeHud)?.();
      if (command === "recipes") openRecipesRef.current?.();
      if (command === "theses" || command === "thesis") openThesesRef.current?.();
      if (reply) { setStatus("SPEAKING"); speak(reply); }
      else { stopSpeak(); setStatus("STANDBY"); }
    };
    const EMPTY = "No reply came back, sir. Please try again.";

    let screens = [];
    if (!isGreeting) {
      try {
        const r = await fetch(`${API}/screenshot`);
        const d = await r.json();
        screens = d.images || (d.image ? [d.image] : []);
      } catch { /* screenshot unavailable */ }
    }

    const pushMedia = (url, topic = "") => {
      const id = ++popupIdRef.current;
      setMediaPopups(prev => [{ id, url, topic }, ...prev].slice(0, 3));
    };

    if (intent !== "normal") {
      // Streaming mode — open workspace/whiteboard panel
      setTeachCanvas(false);
      startMode(intent, text);
      const announcement = PANEL_ANNOUNCE[intent] || "Processing, sir.";
      setResponse(announcement);
      setStatus("SPEAKING");
      speak(announcement);

      streamMessage({
        message: text,
        intent,
        screens,
        onChunk: (chunk) => appendContent(chunk),
        onTool: (t) => setToolLog(prev => [{ ...t, ts: Date.now() }, ...prev].slice(0, 30)),
        onMedia: (url) => pushMedia(url),
        onThinking: (t) => setThought(prev => (prev + t).slice(-600)),
        onStart: () => { setThought(""); },
        onDone: (full, ev) => {
          if (ev?.command) { runCommand(ev.command, ev.reply); return; }
          setThought("");
          if (!full.trim()) { setResponse(EMPTY); setStatus("SPEAKING"); speak(EMPTY); return; }
          const full2 = [...msgs, { role: "assistant", content: full, ts: Date.now() }];
          convRef.current = full2;
          setLog([...full2]);
        },
        onError: (e) => {
          console.warn("stream error:", e);
          const msg = "Streaming disruption, sir.";
          setResponse(msg);
          setStatus("SPEAKING");
          speak(msg);
        },
      });
    } else {
      // Streamed reply (tool-capable) — text is collected and post-processed once complete,
      // while thinking summaries and tool calls update live.
      try {
        const streamedTools = new Set();
        const data = await new Promise((resolve, reject) => {
          streamMessage({
            message: text, intent: "normal", screens,
            onChunk:    () => {},
            onTool:     (t) => {
              streamedTools.add(`${t.tool}:${t.input}`);
              setToolLog(prev => [{ ...t, ts: Date.now() }, ...prev].slice(0, 30));
            },
            onMedia:    (url) => pushMedia(url),
            onThinking: (t) => setThought(prev => (prev + t).slice(-600)),
            onStart:    () => { setThought(""); },
            onDone:     (full, ev) => resolve({ reply: full, tools: ev?.tools || [], media: ev?.media || null, command: ev?.command, commandReply: ev?.reply }),
            onError:    (e) => reject(new Error(e || "stream error")),
          });
        });
        setThought("");
        if (data.command) { runCommand(data.command, data.commandReply); return; }
        if (!data.reply.trim()) { setResponse(EMPTY); setStatus("SPEAKING"); speak(EMPTY); return; }

        const full2 = [...msgs, { role: "assistant", content: data.reply, ts: Date.now() }];
        convRef.current = full2;
        setLog([...full2]);

        const missedTools = (data.tools || []).filter(t => !streamedTools.has(`${t.tool}:${t.input}`));
        if (missedTools.length) {
          setToolLog(prev => [
            ...missedTools.map(t => ({ ...t, ts: Date.now() })),
            ...prev,
          ].slice(0, 30));
        }

        if (data.media) {
          const topic = data.tools?.find(t => t.tool === "search_image")?.input?.replace(/.*"topic":"([^"]+)".*/, "$1") || "";
          setMediaPopups(prev => prev.some(p => p.url === data.media)
            ? prev
            : [{ id: ++popupIdRef.current, url: data.media, topic }, ...prev].slice(0, 3));
        }

        // Gate: AI is asking for confirmation before a consequential action
        if (data.reply.startsWith("CONFIRM:")) {
          const action = data.reply.slice(8).trim();
          setPendingConfirm({ action });
          const spoken = cleanForSpeech(`${action} — shall I proceed, sir?`);
          setResponse(spoken);
          setStatus("SPEAKING");
          speak(spoken);
          return;
        }

        // Route: long or code-containing replies go to the Workspace Panel
        if (needsPanel(data.reply)) {
          const gist = extractGist(data.reply);
          const label = data.reply.replace(/```[\s\S]*?```/g, "").slice(0, 40).trim() || "Response";
          startMode("workspace", label);
          appendContent(data.reply);
          const spoken = cleanForSpeech(`On the Panel — ${gist}`);
          setResponse(spoken);
          setStatus("SPEAKING");
          speak(spoken);
        } else {
          const spoken = cleanForSpeech(data.reply);
          setResponse(spoken);
          setStatus("SPEAKING");
          speak(spoken);
        }
      } catch (e) {
        console.warn("chat request failed:", e);
        const msg = "Network error, sir. Backend may be down.";
        setResponse(msg);
        setStatus("SPEAKING");
        speak(msg);
      }
    }
  }, [speak, shutdown, sleep, streamMessage, startMode, appendContent, pendingConfirm, resetMode, stopSpeak]);

  // ── Whisper engine: record locally until silence, transcribe on the backend ──
  const startWhisperVoice = useCallback(async () => {
    const tapped = micTappedRef.current;
    micTappedRef.current = false;
    // Only after a press of the mic button: between turns, silence is normal.
    const unheard = mic => {
      const name = mic.replace(/^Default - /, "").replace(/ \((Built-in|Bluetooth|[0-9a-f:]+)\)$/i, "");
      autoRef.current = false;         // listening again at once would hide this
      setResponse(`I didn't catch any words${name ? ` through ${name}` : ""}, sir. Check System Settings → Sound → Input, then tap the mic again.`);
    };
    setStatus("LISTENING");
    setTranscript("");
    voiceInputRef.current = "";
    try {
      cancelNextRef.current = false;
      const session = await recordUntilSilence();
      if (!micAllowedRef.current) { session.cancel(); releaseMic(); setStatus("STANDBY"); return; }
      whisperRef.current = session;
      const blob = await session.done;
      if (whisperRef.current === session) whisperRef.current = null;
      if (cancelNextRef.current) { cancelNextRef.current = false; setStatus(s => (s === "LISTENING" ? "STANDBY" : s)); return; }
      if (!blob) {
        if (tapped) unheard(session.mic);
        setStatus("STANDBY");
        const now = Date.now();
        const w = restartFailRef.current;
        if (now - w.windowStart > 8000) { w.windowStart = now; w.count = 0; }
        if (++w.count >= 4) { autoRef.current = false; setResponse("Mic having trouble, sir — tap to retry."); }
        return;
      }
      setStatus("PROCESSING");
      setTranscript("…");
      const q = await transcribeBlob(blob);
      if (q) { restartFailRef.current = { count: 0, windowStart: 0 }; setTranscript(q); sendMessage(q); }
      else { setTranscript(""); if (tapped) unheard(session.mic); setStatus("STANDBY"); }
    } catch (e) {
      console.warn("whisper stt:", e);
      whisperRef.current = null;
      setResponse("Local transcription unavailable, sir.");
      setStatus("STANDBY");
    }
  }, [sendMessage]);

  const startVoice = useCallback(() => {
    if (!micAllowedRef.current) return;   // the notch island has the mic
    const s = statusRef.current;
    if (s === "PROCESSING" || s === "SPEAKING" || s === "LISTENING") return;
    // Don't start if synthesis is still audible
    if (isSpeakingRef.current || window.speechSynthesis.speaking || window.speechSynthesis.pending) return;
    // Don't start if we just finished speaking (belt-and-suspenders)
    if (Date.now() - speakEndRef.current < MIN_SILENCE) return;
    // Electron bundles bare Chromium, which has no Google API key baked in — the online
    // Web Speech API (webkitSpeechRecognition) silently never returns results there, so the
    // app-shell build always uses the local Whisper engine regardless of the config setting.
    if (sttConfig().stt_engine === "whisper" || window.nextDesktop?.isElectron) { startWhisperVoice(); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setResponse("Voice recognition unavailable, sir."); return; }
    if (recogRef.current) { try { recogRef.current.abort(); } catch { /* ignore */ } }

    const rec = new SR();
    // continuous = true  → browser won't auto-stop on short pauses
    // interimResults = true → we see words appear live as you speak
    rec.continuous      = true;
    rec.interimResults  = true;
    rec.lang            = "en-US";
    rec.maxAlternatives = 3;   // lets pickAlternative prefer a hypothesis containing a known term

    let finalText    = "";       // confirmed words so far
    let silenceTimer = null;     // fires rec.stop() after user goes quiet
    const SILENCE_MS = 2800;     // ms of silence before we decide you're done — generous for thinking pauses

    const scheduleStop = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => {
        try { rec.stop(); } catch { /* ignore */ }
      }, SILENCE_MS);
    };

    rec.onresult = e => {
      // Reset the silence clock every time new speech arrives
      scheduleStop();

      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) {
          finalText += pickAlternative(e.results[i]) + " ";
        } else {
          interim += e.results[i][0].transcript;
        }
      }
      // Show the running total + current interim word(s)
      const display = (finalText + interim).trim();
      setTranscript(display);
      voiceInputRef.current = display;
    };

    rec.onend = () => {
      clearTimeout(silenceTimer);

      // Manual cancel (toggleVoice "redo") — discard everything, no send
      if (cancelNextRef.current) {
        cancelNextRef.current = false;
        voiceInputRef.current = "";
        setTranscript("");
        setStatus("STANDBY");
        return;
      }

      // Use finalText first (fully confirmed); fall back to voiceInputRef
      const q = correctTranscript((finalText.trim() || voiceInputRef.current).trim());
      voiceInputRef.current = "";

      if (q) {
        restartFailRef.current = { count: 0, windowStart: 0 }; // real speech — reset backoff
        sendMessage(q);
        return;
      }

      // Empty end (no speech at all) — track runaway-restart backoff
      setStatus("STANDBY");
      const now = Date.now();
      const w = restartFailRef.current;
      if (now - w.windowStart > 8000) { w.windowStart = now; w.count = 0; }
      w.count += 1;
      if (w.count >= 4) {
        // Mic is cycling on/off without ever catching speech — stop auto-restart loop
        autoRef.current = false;
        setResponse("Mic having trouble, sir — tap to retry.");
      }
    };

    rec.onerror = e => {
      clearTimeout(silenceTimer);
      // "no-speech" just means silence — not an error worth surfacing
      if (e.error !== "aborted" && e.error !== "no-speech") setStatus("STANDBY");
    };

    recogRef.current = rec;
    rec.start();
    // Kick off the initial silence timer — if user never speaks, we'll stop cleanly
    scheduleStop();
    setStatus("LISTENING");
    setTranscript("");
    finalText = "";
  }, [sendMessage, startWhisperVoice]);

  useEffect(() => { startVoiceRef.current = startVoice; }, [startVoice]);

  // STT config (engine, vocabulary, corrections) — refreshed periodically so NEXT's self-edits apply live
  useEffect(() => { loadSttConfig(true); const t = setInterval(() => loadSttConfig(true), 60_000); return () => clearInterval(t); }, []);

  // Interrupt NEXT mid-sentence and start listening immediately
  const interrupt = useCallback(() => {
    stopSpeak();
    cancelRecording();
    if (recogRef.current) { try { recogRef.current.abort(); } catch { /* ignore */ } recogRef.current = null; }
    speakEndRef.current = 0;       // bypass min-silence guard
    statusRef.current = "STANDBY"; // make startVoice think we're idle
    setStatus("STANDBY");
    setResponse("");
    setTimeout(() => startVoiceRef.current?.(), 80);
  }, [stopSpeak, cancelRecording]);

  // Voice-amplitude interrupt — if user speaks louder than speaker bleed while NEXT talks, cut it off
  useEffect(() => {
    if (status !== "SPEAKING" || !activated || !micAllowed) return;
    let cancelled = false;
    let audioCtx, analyser, source, stream, raf;
    const THRESHOLD = 68; // 0-255; speaker bleed ~20-40, direct speech ~70+

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.15;
        source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const check = () => {
          if (cancelled || statusRef.current !== "SPEAKING") { cleanup(); return; }
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((s, v) => s + v, 0) / data.length;
          if (avg > THRESHOLD) { cleanup(); interrupt(); return; }
          raf = requestAnimationFrame(check);
        };
        // Short delay so NEXT's first audio burst doesn't trigger immediately
        setTimeout(check, 600);
      } catch { /* mic unavailable for voice interrupt */ }
    };
    const cleanup = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach(t => t.stop());
      if (audioCtx?.state !== "closed") audioCtx?.close();
    };
    start();
    return cleanup;
  }, [status, activated, micAllowed, interrupt]);

  const activate = useCallback((wasSleeping) => {
    const s = window.speechSynthesis;
    s.speak(Object.assign(new SpeechSynthesisUtterance(" "), { volume: 0 }));
    setSleeping(false);
    setActivated(true);
    autoRef.current = true;
    setTimeout(() => {
      sendMessage(wasSleeping ? "wake" : "greet");
    }, 600);
  }, [sendMessage]);

  useEffect(() => { activateRef.current = activate; }, [activate]);

  const toggleVoice = useCallback(() => {
    if (status === "SPEAKING") {
      interrupt();                   // cut NEXT off and listen
    } else if (status === "LISTENING") {
      // Manual stop = cancel/redo, not send — lets you discard a bad capture and retry
      cancelNextRef.current = true;
      autoRef.current = false;
      recogRef.current?.stop(); whisperRef.current?.stop();
      setStatus("STANDBY");
    } else {
      autoRef.current = true;
      micTappedRef.current = true;
      startVoice();
    }
  }, [status, startVoice, interrupt]);

  const panelOpen     = mode !== "normal";
  const showWorkspace = mode === "workspace" || mode === "split";
  const showTeachBoard = mode === "teach" || mode === "split";

  const busy  = status === "PROCESSING";
  const fmtTime = d => d.toLocaleTimeString("en-US", { hour12: false });
  const fmtDate = d => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

  // Any content occupying the center stage (sphere docks & pauses)
  const contentActive = panelOpen || fieldMode || showWorkspace || showTeachBoard
    || showMap || showBoard || showMindMap;

  const RAIL = 64, TOP = 48, NAV = 72;   // shell geometry (px)
  const accent = accentFor(status, panelOpen ? mode : "normal");
  const accRgb = hexRgb(accent);
  const overlayOpen = showMemory || showSettings || !!recipes || !!theses;
  const stageActive = contentActive || overlayOpen;
  const sidebarsVisible = showSidebars && !stageActive && winWidth >= 960;

  const openRecipesRef = useRef(null);
  const openThesesRef = useRef(null);
  useEffect(() => {
    const d = window.nextDesktop;
    if (!d?.getWanted) return;
    const look = () => d.getWanted().then(w => { if (w?.page === "recipes") openRecipesRef.current?.(w.recipe); if (w?.page === "theses") openThesesRef.current?.(w.thesis); });
    look();
    return d.onShow(look);
  }, []);

  // Escape closes the topmost open overlay or mode panel
  useEffect(() => {
    const onKey = e => {
      if (e.key !== "Escape") return;
      if (showSettings) { setShowSettings(false); return; }
      if (recipes)      { setRecipes(null); return; }
      if (theses)       { setTheses(null); return; }
      if (showMemory)   { setShowMemory(false); return; }
      if (showNews)     { setShowNews(false); return; }
      if (showResearch) { setShowResearch(false); return; }
      if (showSchedule) { setShowSchedule(false); return; }
      if (teachCanvas)  { setTeachCanvas(false); return; }
      if (showBoard)    { setShowBoard(false); return; }
      if (showMindMap)  { setShowMindMap(false); return; }
      if (showMap)      { setShowMap(false); return; }
      if (fieldMode)    { setFieldMode(false); return; }
      if (panelOpen)    { resetMode(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showSettings, recipes, theses, showMemory, showNews, showResearch, showSchedule, teachCanvas, showBoard, showMindMap, showMap, fieldMode, panelOpen, resetMode]);

  const closeAll = () => {
    resetMode(); setFieldMode(false); setShowMap(false); setShowBoard(false); setShowMindMap(false);
    setShowSchedule(false); setShowResearch(false); setShowNews(false); setShowMemory(false); setShowSettings(false); setRecipes(null); setTheses(null);
    setTeachCanvas(false);
  };
  const navSelect = (id) => {
    const wasOpen = { canvas: showBoard, content: showWorkspace, insights: showResearch, memory: showMemory, tasks: showSchedule, map3d: showMindMap, settings: showSettings, recipes: !!recipes, theses: !!theses }[id];
    closeAll();
    if (wasOpen) return;                       // second tap on an active destination = back home
    if (id === "canvas")   setShowBoard(true);
    if (id === "content")  startMode("workspace", "Content Gen");
    if (id === "insights") setShowResearch(true);
    if (id === "memory")   setShowMemory(true);
    if (id === "tasks")    setShowSchedule(true);
    if (id === "map3d")    setShowMindMap(true);
    if (id === "settings") setShowSettings(true);
    if (id === "recipes")  setRecipes({ id: "" });
    if (id === "theses")   setTheses({ id: "" });
  };
  // The menu, a voice command or a finished recording asks for the Recipes page.
  openRecipesRef.current = (id = "") => { closeAll(); setRecipes({ id }); };
  openThesesRef.current  = (id = "") => { closeAll(); setTheses({ id }); };
  const activeNav = showMindMap ? "map3d" : showBoard ? "canvas" : showWorkspace ? "content" : showResearch ? "insights"
    : showMemory ? "memory" : showSchedule ? "tasks" : showSettings ? "settings" : recipes ? "recipes" : theses ? "theses" : "home";

  return (
    <div style={{
      width: "100vw", height: "100vh", background: T.bg,
      color: T.text, fontFamily: FONT_UI,
      overflow: "hidden", position: "relative",
      "--acc": accent, "--acc-rgb": accRgb,
    }}>
      {/* ── Local keyframes ── */}
      <style>{`
        @keyframes n-pulse  { 0%,100%{opacity:1}  50%{opacity:0.2} }
        @keyframes n-wave   { 0%,100%{transform:scaleY(1)} 50%{transform:scaleY(0.2)} }
        @keyframes n-blink  { 0%,100%{opacity:0.9} 50%{opacity:0.1} }
        @keyframes n-fadein { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none} }
        @keyframes n-center-in { from{opacity:0;transform:scale(0.97)} to{opacity:1;transform:scale(1)} }
        @keyframes n-watch-pulse { 0%,100%{opacity:0.55} 50%{opacity:1} }
      `}</style>

      {/* Watch-mode border + label */}
      {watching && (
        <div style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 9999, border: `2px solid ${T.cyan}`, boxShadow: `inset 0 0 36px ${rgba(T.cyan, 0.22)}`, animation: "n-watch-pulse 2.4s ease-in-out infinite" }}>
          <div style={{ position: "absolute", top: 52, left: "50%", transform: "translateX(-50%)", display: "flex", alignItems: "center", gap: 8, padding: "5px 14px", borderRadius: 99, background: T.panelSolid, border: `1px solid ${rgba(T.cyan, 0.55)}`, fontSize: 11.5, fontWeight: 500, color: T.cyan, fontFamily: FONT_UI }}>
            <span style={{ width: 6, height: 6, borderRadius: "50%", background: T.cyan, animation: "n-pulse 1.4s infinite" }} />Watching screen
          </div>
        </div>
      )}

      {/* ── Activation / sleep overlay ── */}
      {!activated && (
        <div onClick={() => activate(sleeping)} role="button" tabIndex={0}
          onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(sleeping); } }}
          style={{ position:"fixed", inset:0, zIndex:200, cursor:"pointer", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:18, background: sleeping ? "rgba(6,9,19,0.97)" : "rgba(6,9,19,0.92)", backdropFilter:"blur(14px)", transition:"background 0.5s" }}>
          <div style={{ width:76, height:76, borderRadius:"50%", border:`1px solid rgba(255,255,255,${sleeping?0.10:0.18})`, background:`radial-gradient(circle at 40% 35%, ${rgba(T.blue, sleeping?0.06:0.16)}, transparent 70%)`, boxShadow:`0 0 48px ${sleeping?rgba(T.blue,0.06):rgba(T.blue,0.22)}`, display:"flex", alignItems:"center", justifyContent:"center", animation: sleeping ? "n-pulse 3s ease-in-out infinite" : "none" }}>
            <Icon name="logo" size={28} color={sleeping ? "rgba(235,240,252,0.32)" : T.text} stroke={1.8} />
          </div>
          <div style={{ fontSize:16, letterSpacing:"0.26em", color: sleeping ? "rgba(235,240,252,0.45)" : T.text, fontFamily:FONT_HEAD, fontWeight:700 }}>{sleeping ? "NEXT IS SLEEPING" : "NEXT"}</div>
          <div style={{ fontSize:13.5, color:T.textSub, fontFamily: FONT_UI }}>{sleeping ? "Click or clap twice to wake" : "Click or clap twice to start"}</div>
          {sleeping && <div style={{display:"flex",gap:6,marginTop:2}}>{[0,1,2].map(i=><div key={i} style={{ width:5,height:5,borderRadius:"50%",background:rgba(T.blue,0.35), animation:`n-pulse 2.5s ${i*0.4}s ease-in-out infinite` }}/>)}</div>}
        </div>
      )}

      {/* ── Shell chrome ── */}
      <Rail active={activeNav} accent={accent}
        onSelect={navSelect}
        onPower={() => { if (window.confirm("Shut down the NEXT backend?")) shutdown(); }} />
      <TopBar accent={accent} status={status} modeLabel={(panelOpen || fieldMode) ? (fieldMode ? "Field" : mode.charAt(0).toUpperCase() + mode.slice(1)) + " mode" : ""}
        right={<span style={{ display:"flex", gap:10, fontSize:12, color:T.textSub, fontVariantNumeric:"tabular-nums" }}><span>{fmtDate(now)}</span><span style={{ color:T.text }}>{fmtTime(now)}</span></span>}
        widget={isElectronWidget ? {
          pinned: widgetPinned,
          onTogglePin: async () => setWidgetPinned(await window.nextDesktop.toggleAlwaysOnTop()),
          onHide: () => window.nextDesktop.hide(),
          onMinimize: () => window.nextDesktop.minimize(),
          onToggleMaximize: () => window.nextDesktop.toggleMaximize(),
        } : null} />

      {/* ── STAGE: three columns (responsive) ── */}
      <div style={{ position:"fixed", top:TOP, left:RAIL, right:0, bottom:NAV, zIndex:5, display:"flex", flexDirection:"column" }}>
        <div style={{ flex:1, minHeight:0, display:"grid", gap:12, padding:"6px 16px 8px",
          gridTemplateColumns: sidebarsVisible ? "minmax(220px, 340px) minmax(280px, 1fr) minmax(220px, 360px)" : "1fr",
          transition:"grid-template-columns 0.28s ease" }}>

          {/* Left column */}
          {sidebarsVisible && (
            <div style={{ display:"flex", flexDirection:"column", gap:12, minHeight:0, animation:"n-fadein 0.35s ease-out" }}>
              <SnippetCard log={log} accent={accent} onOpen={() => navSelect("content")} />
              <SessionCard log={log} onOpen={() => setFieldMode(true)} />
            </div>
          )}

          {/* Center — the core */}
          <div style={{ position:"relative", minHeight:0, opacity: stageActive ? 0 : 1, transition:"opacity 0.38s ease", pointerEvents: stageActive ? "none" : "auto" }}>
            <div style={{ position:"absolute", top:"6%", left:0, right:0, textAlign:"center", pointerEvents:"none", zIndex:2 }}>
              <div style={{ fontFamily:FONT_UI, fontWeight:500, fontSize:"clamp(20px, 2.4vw, 28px)", letterSpacing:"-0.015em", color:T.text, transition:"opacity .3s", opacity: HEADLINE[status] ? 1 : 0 }}>{HEADLINE[status] || "\u00a0"}</div>
              {thought && (status === "PROCESSING" || streaming) && (
                <div style={{ margin:"10px auto 0", maxWidth:420, fontSize:12.5, lineHeight:1.5, color:T.textMuted, display:"-webkit-box", WebkitLineClamp:3, WebkitBoxOrient:"vertical", overflow:"hidden" }}>{thought.slice(-300)}</div>
              )}
            </div>
            <ParticleCore status={status} paused={stageActive || !activated}/>

            {/* Response */}
            {response && (status==="SPEAKING"||status==="STANDBY") && !captions && (
              <div style={{ position:"absolute", bottom:26, left:"50%", transform:"translateX(-50%)", width:"min(82%, 600px)", textAlign:"center", fontSize:14, lineHeight:1.6, color: status==="SPEAKING" ? T.text : T.textSub, fontFamily:FONT_UI }}>{response}</div>
            )}
            {transcript && status==="LISTENING" && !captions && (
              <div style={{ position:"absolute", bottom:30, left:"50%", transform:"translateX(-50%)", width:"min(76%, 560px)", textAlign:"center", fontSize:13.5, color:rgba(T.green,0.92), lineHeight:1.5, fontFamily:FONT_UI }}>{transcript}</div>
            )}
            {captions && (
              <div style={{ position:"absolute", bottom:0, left:0, right:0, backdropFilter:"blur(12px)", background:"rgba(6,9,19,0.78)", borderTop:`1px solid ${T.borderSub}`, borderRadius:10, padding:"10px 18px", minHeight:46, display:"flex", alignItems:"center" }}>
                <span style={{ fontSize:13.5, lineHeight:1.5, color:T.text, fontFamily:FONT_UI }}>{status==="LISTENING"?(transcript||"…"):(response||"…")}</span>
              </div>
            )}
            {status==="LISTENING" && (
              <div style={{ position:"absolute", bottom:4, left:"50%", transform:"translateX(-50%)", display:"flex", gap:3, alignItems:"flex-end" }}>
                {[16,9,24,12,20,7,18,10,22,9,16].map((h,i)=>(<div key={i} style={{ width:3, height:h, background:rgba(T.green,0.7), borderRadius:2, animation:`n-wave 0.65s ease-in-out ${i*0.06}s infinite` }}/>))}
              </div>
            )}
          </div>

          {/* Right column */}
          {sidebarsVisible && (
            <div style={{ display:"flex", flexDirection:"column", gap:12, minHeight:0, animation:"n-fadein 0.35s ease-out" }}>
              <TasksCard blocks={schedule.blocks} conflicts={schedule.conflicts} onOpen={() => navSelect("tasks")} onToggle={() => navSelect("tasks")} />
              <ActivityCard toolLog={toolLog} research={research.status} onOpen={() => navSelect("insights")} />
            </div>
          )}
        </div>
      </div>

      {/* Think-out-loud: one quiet line under the top bar while NEXT reasons */}
      {thought && (status === "PROCESSING" || streaming) && stageActive && (
        <div style={{ position:"fixed", top:TOP + 4, left:"50%", transform:"translateX(-50%)", zIndex:95, maxWidth:"min(640px, 60vw)",
          fontFamily:FONT_UI, fontSize:12.5, lineHeight:1.5, color:T.textMuted, textAlign:"center", pointerEvents:"none",
          display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical", overflow:"hidden", animation:"n-fadein 0.25s ease-out" }}>
          {thought.slice(-240)}
        </div>
      )}

      {/* ── Docked orb — assistant anchor while content fills the stage ── */}
      {activated && contentActive && !fieldMode && (
        <button type="button" onClick={closeAll} title="Back to home (Esc)" aria-label="Back to home"
          style={{ position:"fixed", right:18, bottom: NAV + 14, width: 48, height: 48, borderRadius:"50%",
          background:`radial-gradient(circle at 40% 35%, ${rgba(accent,0.22)}, ${T.panelSolid} 72%)`, border:`1px solid ${rgba(accent,0.42)}`,
          boxShadow:`0 0 24px ${rgba(accent,0.22)}`, zIndex:40, cursor:"pointer",
          display:"flex", alignItems:"center", justifyContent:"center", transition:"all 0.25s ease" }}>
          <Icon name="logo" size={18} color={accent} stroke={2} />
        </button>
      )}

      {/* ── Content panels ── */}
      {fieldMode && !showWorkspace && !showTeachBoard && !showMap && !showBoard && !showMindMap && !overlayOpen && (
        <div style={{ position:"fixed", top:TOP, left:RAIL, right:0, bottom:NAV, zIndex:12, padding:"6px 16px 8px" }}>
          <FieldChat log={log} transcript={transcript} response={response} status={status} accent={accent} onClose={() => setFieldMode(false)} />
        </div>
      )}
      {showWorkspace && (
        <div style={{ position:"fixed", top:TOP, left:RAIL, right:0, bottom:NAV, zIndex:15, padding:"6px 16px 8px", animation:"n-center-in 0.25s ease-out" }}>
          <WorkspacePanel rawContent={rawContent} taskName={taskName} streaming={streaming} onClose={resetMode}/>
        </div>
      )}
      {showTeachBoard && !showWorkspace && (
        <div style={{ position:"fixed", top:TOP, left:RAIL, right:0, bottom:NAV, zIndex:15, padding:"6px 16px 8px", animation:"n-center-in 0.25s ease-out" }}>
          <WhiteboardPanel rawContent={rawContent} taskName={taskName} streaming={streaming} onClose={resetMode}
            onTutor={taskName ? () => (window.nextDesktop?.openTutor ? window.nextDesktop.openTutor({ topic: taskName }) : window.open(`/tutor.html?topic=${encodeURIComponent(taskName)}`, "_blank")) : undefined}
            onSwitchCanvas={() => setTeachCanvas(true)}/>
          {teachCanvas && <InfiniteBoard onClose={() => setTeachCanvas(false)}/>}
        </div>
      )}
      {showMap && (
        <div style={{ position:"fixed", top:TOP, left:RAIL, right:0, bottom:0, zIndex:25, animation:"n-center-in 0.3s ease-out" }}>
          <MapView query={mapQuery} onClose={() => setShowMap(false)} />
        </div>
      )}
      {showBoard && !showTeachBoard && (
        <div style={{ position:"fixed", top:TOP, left:RAIL, right:0, bottom:NAV, zIndex:75 }}>
          <InfiniteBoard onClose={() => setShowBoard(false)}/>
        </div>
      )}
      {showMindMap && <VaultGraph accent={accent} onClose={() => setShowMindMap(false)}/>}
      {showSchedule && (
        <SchedulePanel blocks={schedule.blocks} conflicts={schedule.conflicts} onClose={() => setShowSchedule(false)} onAdd={schedule.addBlock} onRemove={schedule.removeBlock}/>
      )}
      {showResearch && (
        <ResearchMonitor status={research.status} results={research.results} onStart={research.start} onCancel={research.cancel} onClose={() => setShowResearch(false)}/>
      )}
      {showNews && <NewsScroll onClose={() => setShowNews(false)}/>}
      {showMemory && <MemoryPanel onClose={() => setShowMemory(false)} onSettings={() => navSelect("settings")} />}
      {showSettings && <SettingsPanel accent={accent} onClose={() => setShowSettings(false)} />}
      {theses && <ThesesPanel key={theses.id} accent={accent} open={theses.id} onClose={() => setTheses(null)} />}
      {recipes && <RecipesPanel accent={accent} open={recipes.id} onClose={() => setRecipes(null)} />}

      {/* Media popups */}
      {mediaPopups.length > 0 && (
        <MediaPopup
          popups={mediaPopups}
          bottomOffset={contentActive && !fieldMode ? NAV + 76 : NAV + 14}
          onDismiss={id => setMediaPopups(prev => prev.filter(p => p.id !== id))}
        />
      )}

      {/* ── Bottom navigation ── */}
      {activated && !offline && (
        <NavBar accent={accent} status={status} onMic={toggleVoice} onInterrupt={interrupt}
          value={inputVal} onChange={setInputVal} onSubmit={() => sendMessage(inputVal)} busy={busy}
          utilities={[
            { id:"field",    icon:"field", label:"Field chat",          active: fieldMode,     onClick: () => setFieldMode(f => !f) },
            { id:"cc",       icon:"cc",    label:"Captions",            active: captions,      onClick: () => setCaptions(c => !c) },
            { id:"news",     icon:"news",  label:"News",                active: showNews,      onClick: () => setShowNews(n => !n) },
            { id:"map",      icon:"map",   label:"Map",                 active: showMap,       color: T.green, onClick: () => setShowMap(m => !m) },
            ...(winWidth >= 960 ? [{ id:"focus", icon:"spark", label:"Focus (hide panels)", active: !showSidebars, onClick: () => setShowSidebars(s => !s) }] : []),
          ]} />
      )}

      {/* ── Offline ── */}
      {offline && (
        <div style={{ position:"fixed", inset:0, zIndex:300, background:T.bg, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:16 }}>
          <div style={{ width:58, height:58, borderRadius:"50%", border:`1px solid ${rgba(T.red,0.28)}`, background:rgba(T.red,0.06), display:"flex", alignItems:"center", justifyContent:"center" }}>
            <Icon name="power" size={22} color={rgba(T.red,0.75)} />
          </div>
          <div style={{ fontFamily:FONT_HEAD, fontWeight:700, fontSize:14, letterSpacing:"0.26em", color:rgba(T.red,0.85) }}>NEXT IS OFFLINE</div>
          <div style={{ fontSize:13.5, color:T.textSub, fontFamily:FONT_UI }}>Type NEXT in Terminal to start it again.</div>
        </div>
      )}
    </div>
  );
}
