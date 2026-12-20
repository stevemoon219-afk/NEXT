/**
 * ConnectionStatus — small header indicator.
 *
 * ok           → green dot, silent
 * checking     → dim pulsing dot
 * unreachable  → red dot + "Mac unreachable" tooltip / label
 * unauthorized → amber dot + "check token"
 */
export default function ConnectionStatus({ status, latency, onClick }) {
  const STATE = {
    ok:           { color: '#22c55e', label: null,                  pulse: false },
    checking:     { color: 'rgba(255,255,255,0.25)', label: null,   pulse: true  },
    unreachable:  { color: '#ef4444', label: 'Mac unreachable',     pulse: false },
    unauthorized: { color: '#f59e0b', label: 'Check auth token',    pulse: false },
  };

  const { color, label, pulse } = STATE[status] || STATE.checking;

  return (
    <button
      className="conn-status"
      onClick={onClick}
      title={
        status === 'ok'
          ? `Connected${latency != null ? ` · ${latency} ms` : ''}`
          : label || 'Checking…'
      }
      aria-label={`Connection: ${status}`}
    >
      <span
        className="conn-dot"
        style={{
          background:  color,
          boxShadow:   status === 'ok' ? `0 0 5px ${color}` : 'none',
          animation:   pulse ? 'conn-pulse 1.2s ease-in-out infinite' : 'none',
        }}
      />
      {label && (
        <span className="conn-label">{label}</span>
      )}
    </button>
  );
}
