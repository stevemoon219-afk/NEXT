/**
 * InfiniteBoard — tldraw infinite canvas overlay.
 * Supports freehand drawing, shapes, text, and sticky notes.
 */
import { Tldraw } from "@tldraw/tldraw";
import "@tldraw/tldraw/tldraw.css";
import { T, FONT_UI } from "../theme";
import { IconButton } from "./shell/ui";

export default function InfiniteBoard({ onClose }) {
  return (
    <div style={{
      position: "absolute", inset: 0, zIndex: 75,
      display: "flex", flexDirection: "column", fontFamily: FONT_UI,
      background: T.panelSolid,
    }}>
      <div style={{
        flexShrink: 0, height: 42,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        padding: "0 10px 0 16px",
        background: T.panelSolid, backdropFilter: T.blur,
        borderBottom: `1px solid ${T.borderSub}`, zIndex: 1,
      }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: T.text }}>Canvas</span>
        {onClose && <IconButton icon="close" title="Close" onClick={onClose} />}
      </div>

      <div style={{ flex: 1, position: "relative", minHeight: 0 }}>
        <Tldraw persistenceKey="next-infinite-board" autoFocus />
      </div>
    </div>
  );
}
