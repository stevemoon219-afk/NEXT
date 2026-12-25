/**
 * Sidebar — session history.
 *
 * Desktop: always-visible left column (260 px).
 * Mobile:  slides in from the left over the conversation; has a backdrop to dismiss.
 * Controlled entirely by the `open` prop + CSS classes.
 */
export default function Sidebar({ open, onClose, sessions, onNewChat, onSelectSession }) {
  return (
    <>
      {/* Backdrop — mobile only (hidden on ≥768 via CSS) */}
      {open && (
        <div
          className="sidebar-backdrop"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`} aria-label="Session history">
        <div className="sidebar-header">
          <span className="sidebar-brand">NEXT</span>
          <button
            className="sidebar-close-btn"
            onClick={onClose}
            aria-label="Close sidebar"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <button
          className="new-session-btn"
          onClick={() => { onNewChat(); onClose(); }}
        >
          + New session
        </button>

        <div className="session-list" role="list">
          {sessions.length === 0 && (
            <div className="session-empty">No sessions yet.</div>
          )}
          {sessions.map(s => (
            <button
              key={s.id}
              className="session-item"
              role="listitem"
              onClick={() => { onSelectSession(s); onClose(); }}
            >
              <div className="session-title" title={s.title}>{s.title}</div>
              <div className="session-date">{s.date}</div>
            </button>
          ))}
        </div>

        <div className="sidebar-footer">
          <span className="sidebar-ver">NEXT · Chat Interface</span>
        </div>
      </aside>
    </>
  );
}
