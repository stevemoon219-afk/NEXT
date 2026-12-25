import { useState, useCallback, useEffect } from 'react';
import { useChat }            from './hooks/useChat.js';
import { useTTS }             from './hooks/useTTS.js';
import { useHealth }          from './hooks/useHealth.js';
import MessageList            from './components/MessageList.jsx';
import Approvals              from './components/Approvals.jsx';
import InputBar               from './components/InputBar.jsx';
import Sidebar                from './components/Sidebar.jsx';
import SettingsModal          from './components/SettingsModal.jsx';
import ConnectionStatus       from './components/ConnectionStatus.jsx';

const Icon = ({ d, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const MENU = 'M4 7h16M4 12h16M4 17h16';
const VOL_ON = 'M11 5L6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13';
const VOL_OFF = 'M11 5L6 9H3v6h3l5 4V5zM22 9l-6 6M16 9l6 6';
const GEAR = 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8 4l-2-.6-.4-1.5 1.2-1.7-1.4-1.4-1.7 1.2-1.5-.4L14 4h-4l-.6 2-1.5.4-1.7-1.2-1.4 1.4 1.2 1.7-.4 1.5L4 12l2 .6.4 1.5-1.2 1.7 1.4 1.4 1.7-1.2 1.5.4L10 20h4l.6-2 1.5-.4 1.7 1.2 1.4-1.4-1.2-1.7.4-1.5z';
const PIN = 'M12 2a5 5 0 0 0-5 5c0 4 5 11.5 5 11.5S17 11 17 7a5 5 0 0 0-5-5zm0 7a2 2 0 1 1 0-4 2 2 0 0 1 0 4z';
const CLOSE = 'M6 6l12 12M18 6L6 18';

const isWidget = typeof window !== 'undefined'
  && window.nextDesktop?.isElectron
  && new URLSearchParams(window.location.search).get('widget') === '1';

export default function App() {
  const [sidebarOpen,  setSidebarOpen]  = useState(false);
  const [pinned, setPinned] = useState(true);   // widget mode: mirrors the panel's "Keep on Top" state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ttsEnabled,   setTtsEnabled]   = useState(
    () => localStorage.getItem('next_tts') !== 'false'
  );

  const { speak, stop }   = useTTS({ enabled: ttsEnabled });

  const toggleTts = useCallback(() => {
    setTtsEnabled(v => {
      const next = !v;
      localStorage.setItem('next_tts', String(next));
      if (!next) stop(); // cancel any speech in progress
      return next;
    });
  }, [stop]);
  const { status: connStatus, latency, recheck } = useHealth();

  const {
    messages,
    send,
    streaming,
    pendingConfirm,
    handleConfirm,
    sessions,
    newSession,
    loadSession,
    watching,
  } = useChat({ onSpeak: speak });

  const handleSend = useCallback(
    (text, attachment) => send(text, attachment),
    [send],
  );

  // When settings saved: re-run health check immediately
  const handleSettingsSaved = useCallback(() => {
    recheck();
  }, [recheck]);

  useEffect(() => {
    const onKey = e => {
      if (e.key !== 'Escape') return;
      if (settingsOpen) setSettingsOpen(false);
      else if (sidebarOpen) setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen, sidebarOpen]);

  return (
    <div className={`app${isWidget ? ' app-widget' : ''}`}>
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        sessions={sessions}
        onNewChat={newSession}
        onSelectSession={loadSession}
      />

      <div className="chat-pane">
        {/* ── Header ── */}
        <header className={`chat-header${isWidget ? ' widget-drag' : ''}`}>
          <button
            className="header-btn"
            onClick={() => setSidebarOpen(v => !v)}
            aria-label="Toggle sidebar"
            aria-expanded={sidebarOpen}
          >
            <Icon d={MENU} size={18} />
          </button>

          <div className="header-title">
            <span className="header-brand">NEXT</span>
            {streaming && (
              <span className="header-status">
                <span className="status-dot" />
                Thinking…
              </span>
            )}
          </div>

          <div className="header-actions">
            {/* Connection status — clicking opens Settings */}
            <ConnectionStatus
              status={connStatus}
              latency={latency}
              onClick={() => setSettingsOpen(true)}
            />

            <button
              className={`header-btn ${ttsEnabled ? 'tts-on' : ''}`}
              onClick={toggleTts}
              aria-label={ttsEnabled ? 'Mute TTS' : 'Enable TTS'}
              title={ttsEnabled ? 'Voice on' : 'Voice off'}
            >
              <Icon d={ttsEnabled ? VOL_ON : VOL_OFF} size={17} />
            </button>

            <button
              className="header-btn"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings"
            >
              <Icon d={GEAR} size={17} />
            </button>

            {isWidget && (
              <>
                <button
                  className={`header-btn no-drag ${pinned ? 'tts-on' : ''}`}
                  onClick={async () => setPinned(await window.nextDesktop.toggleAlwaysOnTop())}
                  aria-label={pinned ? 'Unpin from top' : 'Keep on top'}
                  title={pinned ? 'Always on top — click to unpin' : 'Click to keep on top'}
                >
                  <Icon d={PIN} size={16} />
                </button>
                <button
                  className="header-btn no-drag"
                  onClick={() => window.nextDesktop.hide()}
                  aria-label="Hide widget"
                  title="Hide (reopen from the menu bar)"
                >
                  <Icon d={CLOSE} size={16} />
                </button>
              </>
            )}
          </div>
        </header>

        {/* ── Unreachable banner ── */}
        {(connStatus === 'unreachable' || connStatus === 'unauthorized') && (
          <div className="offline-banner">
            {connStatus === 'unreachable'
              ? 'Mac unreachable — check that the backend is running and awake.'
              : 'Auth token missing or wrong — open Settings and paste the token from .env.'}
          </div>
        )}

        {/* ── Watch-mode banner ── */}
        {watching && (
          <div className="watch-banner">
            <span className="watch-dot" /> Watching your Mac’s screen
          </div>
        )}

        {/* ── Conversation ── */}
        <MessageList
          messages={messages}
          onConfirm={() => handleConfirm(true)}
          onCancel={()  => handleConfirm(false)}
        />

        <Approvals active={streaming} />

        {/* ── Input ── */}
        <InputBar
          onSend={handleSend}
          disabled={streaming || connStatus === 'unreachable'}
        />
      </div>

      {settingsOpen && (
        <SettingsModal
          onClose={() => setSettingsOpen(false)}
          onSaved={handleSettingsSaved}
          ttsEnabled={ttsEnabled}
          onToggleTts={toggleTts}
        />
      )}
    </div>
  );
}
