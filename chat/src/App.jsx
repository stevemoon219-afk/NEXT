import { useState, useCallback } from 'react';
import { useChat }            from './hooks/useChat.js';
import { useTTS }             from './hooks/useTTS.js';
import { useHealth }          from './hooks/useHealth.js';
import MessageList            from './components/MessageList.jsx';
import InputBar               from './components/InputBar.jsx';
import Sidebar                from './components/Sidebar.jsx';
import SettingsModal          from './components/SettingsModal.jsx';
import ConnectionStatus       from './components/ConnectionStatus.jsx';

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
            <span className="header-icon">☰</span>
          </button>

          <div className="header-title">
            <span className="header-brand">NEXT</span>
            {streaming && (
              <span className="header-status">
                <span className="status-dot" />
                thinking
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
              className={`header-btn tts-btn ${ttsEnabled ? 'tts-on' : ''}`}
              onClick={toggleTts}
              aria-label={ttsEnabled ? 'Mute TTS' : 'Enable TTS'}
              title={ttsEnabled ? 'Voice on' : 'Voice off'}
            >
              {ttsEnabled ? '🔊' : '🔇'}
            </button>

            <button
              className="header-btn"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings"
            >
              <span className="header-icon">⚙</span>
            </button>

            {isWidget && (
              <>
                <button
                  className={`header-btn no-drag ${pinned ? 'tts-on' : ''}`}
                  onClick={async () => setPinned(await window.nextDesktop.toggleAlwaysOnTop())}
                  aria-label={pinned ? 'Unpin from top' : 'Keep on top'}
                  title={pinned ? 'Always on top — click to unpin' : 'Click to keep on top'}
                >
                  <span className="header-icon">{pinned ? '📌' : '📍'}</span>
                </button>
                <button
                  className="header-btn no-drag"
                  onClick={() => window.nextDesktop.hide()}
                  aria-label="Hide widget"
                  title="Hide (reopen from the menu bar)"
                >
                  <span className="header-icon">✕</span>
                </button>
              </>
            )}
          </div>
        </header>

        {/* ── Unreachable banner ── */}
        {(connStatus === 'unreachable' || connStatus === 'unauthorized') && (
          <div className="offline-banner">
            {connStatus === 'unreachable'
              ? '⚠ Mac unreachable — check that the backend is running and the Mac is awake.'
              : '⚠ Auth token missing or wrong — open Settings and paste the token from .env.'}
          </div>
        )}

        {/* ── Watch-mode banner ── */}
        {watching && (
          <div className="watch-banner">
            <span className="watch-dot" /> WATCHING YOUR MAC'S SCREEN
          </div>
        )}

        {/* ── Conversation ── */}
        <MessageList
          messages={messages}
          onConfirm={() => handleConfirm(true)}
          onCancel={()  => handleConfirm(false)}
        />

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
