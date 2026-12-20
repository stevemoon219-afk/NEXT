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

  // ── CONFIRM card ──────────────────────────────────────────────────────────
  if (confirmAction) {
    return (
      <div className="msg-wrap msg-confirm-wrap">
        <div className="confirm-card">
          <div className="confirm-header">
            <span className="confirm-icon">⚠</span>
            <span className="confirm-label">CONFIRM ACTION</span>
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
                    <span className="attach-icon">📎</span>
                    <span className="attach-name">{att.filename}</span>
                  </div>
                )}
                {att.notePath && (
                  <div className="obsidian-badge">
                    <span>◈</span>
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
      </div>

      {isUser && (
        <div className="msg-avatar msg-avatar-user" aria-hidden>S</div>
      )}
    </div>
  );
}
