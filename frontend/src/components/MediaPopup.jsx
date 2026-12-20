import { useEffect, useState } from "react";

export default function MediaPopup({ popups = [] }) {
  const visible = popups.slice(0, 3);

  if (!visible.length) {
    return (
      <div style={{
        width: "100%", height: "100%",
        display: "flex", alignItems: "center", justifyContent: "center",
        flexDirection: "column", gap: 6,
      }}>
        <span style={{ fontSize: 9, color: "rgba(14,165,233,0.25)", letterSpacing: "0.15em" }}>
          MEDIA OFFLINE
        </span>
        <span style={{ fontSize: 7, color: "rgba(14,165,233,0.15)", letterSpacing: "0.12em" }}>
          AWAITING CONTEXT TRIGGER
        </span>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden" }}>
      {visible.map((p, i) => (
        <PopupCard key={p.id} popup={p} index={i} total={visible.length} />
      ))}
    </div>
  );
}

function PopupCard({ popup, index, total }) {
  const [show, setShow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setShow(true), 80); return () => clearTimeout(t); }, []);

  const stackOffset = index * 6;
  return (
    <div style={{
      position: "absolute", inset: stackOffset,
      border: "1px solid rgba(14,165,233,0.45)",
      boxShadow: "0 0 12px rgba(14,165,233,0.15), inset 0 0 20px rgba(14,165,233,0.04)",
      overflow: "hidden", background: "#030817",
      opacity: show ? 1 : 0,
      transform: show ? "scale(1)" : "scale(0.96)",
      transition: "opacity 0.4s ease, transform 0.4s ease",
      zIndex: total - index,
    }}>
      {popup.url && (
        <img
          src={popup.url}
          alt={popup.topic || "media"}
          style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0.88 }}
          onError={e => { e.target.style.display = "none"; }}
        />
      )}
      {popup.topic && (
        <div style={{
          position: "absolute", bottom: 0, left: 0, right: 0,
          padding: "4px 8px",
          background: "linear-gradient(transparent, rgba(3,8,23,0.9))",
          fontSize: 8, letterSpacing: "0.15em",
          color: "rgba(56,189,248,0.8)",
        }}>
          ◈ {popup.topic.toUpperCase()}
        </div>
      )}
    </div>
  );
}
