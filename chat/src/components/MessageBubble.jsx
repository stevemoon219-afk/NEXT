import { teachTopic } from '../notch/logic.js';

/**
 * MessageBubble — renders one turn.
 *
 * Variants:
 *  user      right-aligned, accent tint bubble
 *  assistant left-aligned, minimal surface bubble
 *  confirm   full-width card with yes/no action buttons
 */
export default function MessageBubble({ message, onConfirm, onCancel }) {
  const { role, content, streaming, attachments = [], confirmAction, thinking } = message;
  const isUser = role === 'user';
  const topic = isUser ? teachTopic(content || '') : null;

  // ── CONFIRM card ──────────────────────────────────────────────────────────
  if (confirmAction) {
    return (
      <div className="msg-wrap msg-confirm-wrap">
        <div className="confirm-card">
          <div className="confirm-header">
            <span className="confirm-label">Confirm action</span>
          </div>
          <p className="confirm-text">{confirmAction}</p>
          <div className="confirm-btns">
            <button className="btn-confirm-yes" onClick={onConfirm}>
              Yes, proceed
            </button>
            <button className="btn-confirm-no" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ── Normal bubble ─────────────────────────────────────────────────────────
  return (
    <div className={`msg-wrap ${isUser ? 'msg-user' : 'msg-assistant'}`}>
      {!isUser && (
        <div className="msg-avatar" aria-hidden>N</div>
      )}

      <div className={`bubble ${isUser ? 'bubble-user' : 'bubble-assistant'}`}>
        {/* Attachment previews */}
        {attachments.length > 0 && (
          <div className="attach-preview-multi">
            {attachments.map((att, i) => (
              <div key={i} className="attach-preview">
                {att.previewUrl && (
                  <img
                    src={att.previewUrl}
                    alt={att.filename}
                    className="attach-img"
                    loading="lazy"
                  />
                )}
                {att.filename && !att.previewUrl && (
                  <div className="attach-file-chip">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                    <span className="attach-name">{att.filename}</span>
                  </div>
                )}
                {att.notePath && (
                  <div className="obsidian-badge">
                    <span>Saved → {att.notePath}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Thinking summary — live while streaming, collapsible afterwards */}
        {!isUser && thinking && (
          <details className="thinking" open={streaming && !content}>
            <summary>{streaming && !content ? 'thinking…' : 'thinking'}</summary>
            <div className="thinking-body">{thinking}</div>
          </details>
        )}

        {/* Text content */}
        {(content || streaming) && (
          <div className="bubble-text">
            {content}
            {streaming && <span className="cursor" aria-hidden>▋</span>}
          </div>
        )}
        {topic && <a className="open-tutor" href={`/tutor.html?topic=${encodeURIComponent(topic)}`}>Open in tutor</a>}
      </div>

      {isUser && (
        <div className="msg-avatar msg-avatar-user" aria-hidden>S</div>
      )}
    </div>
  );
}
