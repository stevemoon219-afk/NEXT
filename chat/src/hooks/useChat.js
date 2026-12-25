/**
 * useChat — all message state and backend communication.
 *
 * Handles:
 *  • Streaming SSE replies (incremental render)
 *  • CONFIRM: prefix detection → prompts user before AI executes action
 *  • Attachment metadata attached to user messages
 *  • Session persistence in localStorage
 */
import { useState, useRef, useCallback } from 'react';
import { streamChat, getScreenshots } from '../api';
import { uid, fmtTime } from '../utils';

const SESSION_KEY = 'next_sessions';
const ACTIVE_KEY  = 'next_active_session';

function loadSessions() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || []; }
  catch { return []; }
}

function saveSessions(sessions) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(sessions.slice(0, 50)));
}

const WATCH_ON_RE  = /\b(watch (this|my screen|the screen)|look at (this|my screen|the screen)|keep an eye on (this|my screen|the screen))\b/i;
const WATCH_OFF_RE = /\bstop watching\b/i;

export function useChat({ onSpeak } = {}) {
  const [messages,       setMessages]       = useState([]);
  const [streaming,      setStreaming]       = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState(null); // { id, action }
  const [sessions,       setSessions]       = useState(loadSessions);
  const [watching,       setWatching]       = useState(false);
  const [sessionId,      setSessionId]      = useState(() =>
    localStorage.getItem(ACTIVE_KEY) || null
  );

  const pendingRef = useRef(null); // mirror of pendingConfirm for closure access
  const watchingRef = useRef(false); // mirror of watching for closure access
  watchingRef.current = watching;
  pendingRef.current = pendingConfirm;

  // ── Session management ────────────────────────────────────────────────────

  const newSession = useCallback(() => {
    const id = uid();
    setSessionId(id);
    setMessages([]);
    setPendingConfirm(null);
    localStorage.setItem(ACTIVE_KEY, id);
  }, []);

  const loadSession = useCallback(session => {
    setSessionId(session.id);
    setMessages(session.messages || []);
    setPendingConfirm(null);
    localStorage.setItem(ACTIVE_KEY, session.id);
  }, []);

  // Persist messages whenever they change
  const persistMessages = useCallback((msgs, sid) => {
    if (!sid) return;
    setSessions(prev => {
      const existing = prev.find(s => s.id === sid);
      const updated = {
        id:       sid,
        title:    msgs.find(m => m.role === 'user')?.content?.slice(0, 48) || 'New session',
        date:     fmtTime(),
        // Drop ephemeral blob: URLs before saving to localStorage so reloaded sessions don't show broken images.
        messages: msgs.map(m => m.attachments?.length
          ? { ...m, attachments: m.attachments.map(({ previewUrl: _drop, ...rest }) => rest) }
          : m),
      };
      const next = existing
        ? prev.map(s => s.id === sid ? updated : s)
        : [updated, ...prev];
      saveSessions(next);
      return next;
    });
  }, []);

  // ── Core send ─────────────────────────────────────────────────────────────

  const send = useCallback(async (text, attachments = []) => {
    const t = text.trim();
    if (!t && attachments.length === 0) return;

    // Watch mode — silent toggle, no chat round-trip, no response (stay-silent rule)
    if (WATCH_ON_RE.test(t))  { setWatching(true);  return; }
    if (WATCH_OFF_RE.test(t)) { setWatching(false); return; }

    // Ensure we have a session
    let sid = sessionId;
    if (!sid) {
      sid = uid();
      setSessionId(sid);
      localStorage.setItem(ACTIVE_KEY, sid);
    }

    // Handle pending-confirm response
    if (pendingRef.current) {
      const isCancel = /\b(no|cancel|abort|stop|never\s?mind|forget|negative)\b/i.test(t);
      const userMsg  = { id: uid(), role: 'user', content: t };
      setMessages(prev => [...prev, userMsg]);
      setPendingConfirm(null);

      if (isCancel) {
        const cancelMsg = { id: uid(), role: 'assistant', content: 'Cancelled, sir.' };
        setMessages(prev => {
          const next = [...prev, cancelMsg];
          persistMessages(next, sid);
          return next;
        });
        onSpeak?.('Cancelled, sir.');
        return;
      }
      // User confirmed — fall through to stream (context already has the action)
    } else {
      // Normal user message
      const userMsg = {
        id:          uid(),
        role:        'user',
        content:     t,
        attachments: attachments.length > 0
          ? attachments.map(a => ({
              previewUrl: a.previewUrl,
              filename:   a.filename,
              notePath:   a.notePath,
              analysis:   a.analysis,
            }))
          : [],
      };
      setMessages(prev => {
        const next = [...prev, userMsg];
        persistMessages(next, sid);
        return next;
      });
    }

    // Add streaming-placeholder assistant message
    const aId = uid();
    setMessages(prev => [
      ...prev,
      { id: aId, role: 'assistant', content: '', streaming: true },
    ]);
    setStreaming(true);

    let full = '';
    let thinking = '';

    // Prepend attachment context so NEXT knows about the files and where they're saved
    const analyses = attachments
      .filter(a => a.analysis || a.notePath)
      .map((a, i) => {
        const header = `[Attachment ${i + 1}: ${a.filename}]`;
        const saved  = a.notePath ? `Already saved to Obsidian: ${a.notePath}` : '';
        const body   = a.analysis || '';
        return [header, saved, body].filter(Boolean).join('\n');
      })
      .join('\n\n');
    const messageWithContext = analyses ? `${analyses}\n\n${t}` : t;

    // Watch mode — attach fresh screenshots of every Mac display as context
    const screens = watchingRef.current ? await getScreenshots().catch(() => []) : [];

    try {
      await streamChat(
        messageWithContext,
        chunk => {
          full += chunk;
          setMessages(prev =>
            prev.map(m => m.id === aId ? { ...m, content: full } : m)
          );
        },
        ev => {
          setStreaming(false);
          if (ev?.command) {   // handled by the backend, not part of the conversation
            setMessages(prev => {
              const at   = prev.findIndex(m => m.id === aId);
              const next = prev.filter((m, i) => i !== at && !(i === at - 1 && m.role === 'user'));
              persistMessages(next, sid);
              return next;
            });
            if (ev.reply) onSpeak?.(ev.reply);
            return;
          }
          if (!full.trim()) full = 'I got an empty reply back, sir. Please try that again.';
          setMessages(prev => prev.map(m => m.id === aId ? { ...m, content: full } : m));

          if (full.startsWith('CONFIRM:')) {
            // Replace the placeholder with a confirm card
            const action = full.slice(8).trim();
            setPendingConfirm({ id: aId, action });
            setMessages(prev => {
              const next = prev.map(m =>
                m.id === aId
                  ? { ...m, content: '', confirmAction: action, streaming: false }
                  : m
              );
              persistMessages(next, sid);
              return next;
            });
            onSpeak?.(`${action} — shall I proceed, sir?`);
          } else {
            setMessages(prev => {
              const next = prev.map(m =>
                m.id === aId ? { ...m, streaming: false } : m
              );
              persistMessages(next, sid);
              return next;
            });
            onSpeak?.(full);
          }
        },
        'normal',
        screens,
        null,
        chunk => {   // think-out-loud: accumulate thinking summary on the streaming bubble
          thinking += chunk;
          setMessages(prev => prev.map(m => m.id === aId ? { ...m, thinking } : m));
        },
        attachments.map(a => a.b64).filter(Boolean),
      );
    } catch (err) {
      setStreaming(false);
      setMessages(prev =>
        prev.map(m =>
          m.id === aId
            ? { ...m, content: `Connection error — ${err.message}`, streaming: false }
            : m
        )
      );
    }
  }, [sessionId, onSpeak, persistMessages]);

  // ── Confirm / cancel handlers (for the confirm card buttons) ──────────────

  const handleConfirm = useCallback(proceed => {
    if (!pendingRef.current) return;
    setPendingConfirm(null);

    if (proceed) {
      // Re-send a plain "yes, proceed" so the AI executes the action
      send('Yes, please proceed.');
    } else {
      const cancelMsg = { id: uid(), role: 'assistant', content: 'Cancelled, sir.' };
      setMessages(prev => {
        const next = [...prev, cancelMsg];
        persistMessages(next, sessionId);
        return next;
      });
      onSpeak?.('Cancelled, sir.');
    }
  }, [send, onSpeak, persistMessages, sessionId]);

  return {
    messages,
    send,
    streaming,
    pendingConfirm,
    handleConfirm,
    sessions,
    newSession,
    loadSession,
    watching,
  };
}
