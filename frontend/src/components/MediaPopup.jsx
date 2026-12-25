import { T, FONT_UI } from "../theme";
import { IconButton } from "./shell/ui";

export default function MediaPopup({ popups = [], onDismiss, bottomOffset = 86 }) {
  const visible = popups.slice(0, 3);
  if (!visible.length) return null;

  return (
    <div style={{
      position: "fixed", right: 16, bottom: bottomOffset, zIndex: 55,
      display: "flex", flexDirection: "column", gap: 10, width: 240,
      fontFamily: FONT_UI, pointerEvents: "none",
    }}>
      {visible.map(p => (
        <div key={p.id} style={{
          position: "relative", borderRadius: T.radius, overflow: "hidden",
          background: T.panelSolid, border: `1px solid ${T.border}`,
          boxShadow: "0 14px 40px rgba(0,0,0,0.45)", pointerEvents: "auto",
          animation: "n-fadein 0.25s ease-out",
        }}>
          {p.url && (
            <img src={p.url} alt={p.topic || "Media"}
              style={{ width: "100%", height: 150, objectFit: "cover", display: "block" }}
              onError={e => { e.currentTarget.style.display = "none"; }} />
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 8px 7px 12px" }}>
            <span style={{ flex: 1, fontSize: 12, color: T.textSub, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {p.topic || "Image"}
            </span>
            {onDismiss && <IconButton icon="close" title="Dismiss" size={12} onClick={() => onDismiss(p.id)} style={{ width: 24, height: 24 }} />}
          </div>
        </div>
      ))}
    </div>
  );
}
