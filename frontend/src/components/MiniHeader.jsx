export default function MiniHeader({ title = "", onClose }) {
  return (
    <div style={{
      height: 44, display: "flex", alignItems: "center", justifyContent: "space-between",
      padding: "0 16px",
      borderBottom: "1px solid rgba(140,170,255,0.12)",
      background: "rgba(255,255,255,0.03)",
      backdropFilter: "blur(18px) saturate(150%)",
      fontFamily: "'Inter',system-ui,sans-serif",
      flexShrink: 0,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{
          fontFamily: "'Orbitron',monospace", fontWeight: 900, fontSize: 14,
          letterSpacing: "0.35em", color: "#0ea5e9",
          textShadow: "0 0 16px rgba(14,165,233,0.6)",
        }}>NEXT</span>
        {title && (
          <>
            <span style={{ color: "rgba(14,165,233,0.3)", fontSize: 10 }}>◈</span>
            <span style={{ fontSize: 12.5, fontWeight: 500, color: "rgba(232,238,255,0.9)" }}>
              {title}
            </span>
          </>
        )}
      </div>
      {onClose && (
        <button onClick={onClose} style={{
          width: 22, height: 22, borderRadius: "50%",
          background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.35)",
          color: "rgba(239,68,68,0.7)", cursor: "pointer", fontSize: 10,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>✕</button>
      )}
    </div>
  );
}
