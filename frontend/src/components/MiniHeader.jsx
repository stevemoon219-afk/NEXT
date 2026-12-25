import { T, FONT_UI, FONT_HEAD } from "../theme";
import Icon from "./shell/Icon";
import { IconButton } from "./shell/ui";

export default function MiniHeader({ title = "", onClose }) {
  return (
    <div style={{
      height: 44, display: "flex", alignItems: "center", justifyContent: "space-between",
      padding: "0 12px 0 16px", borderBottom: `1px solid ${T.borderSub}`,
      background: T.panelSolid, backdropFilter: T.blur,
      fontFamily: FONT_UI, flexShrink: 0,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <Icon name="logo" size={16} color={T.blue} stroke={2} />
        <span style={{ fontFamily: FONT_HEAD, fontWeight: 700, fontSize: 13.5, letterSpacing: "0.16em", color: T.text }}>NEXT</span>
        {title && (
          <>
            <span style={{ color: T.textMuted, fontSize: 12 }}>·</span>
            <span style={{ fontSize: 13, fontWeight: 500, color: T.textSub }}>{title}</span>
          </>
        )}
      </div>
      {onClose && <IconButton icon="close" title="Close" onClick={onClose} />}
    </div>
  );
}
