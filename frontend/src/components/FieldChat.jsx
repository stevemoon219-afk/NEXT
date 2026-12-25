import { useEffect, useRef } from "react";
import { T, FONT_UI, rgba } from "../theme";
import Icon from "./shell/Icon";
import { IconButton } from "./shell/ui";

/* Clean conversation view for Field mode. */
export default function FieldChat({ log, transcript, response, status, accent = T.blue, onClose }) {
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [log, transcript, response]);

  const isListening  = status === "LISTENING";
  const isProcessing = status === "PROCESSING";
  const isSpeaking   = status === "SPEAKING";

  return (
    <div style={{
      height: "100%", maxWidth: 760, margin: "0 auto", width: "100%",
      display: "flex", flexDirection: "column", fontFamily: FONT_UI,
      background: T.panelSolid, backdropFilter: T.blur,
      border: `1px solid ${T.border}`, borderRadius: T.radius,
      boxShadow: "0 18px 50px rgba(0,0,0,0.45)", overflow: "hidden",
      animation: "n-center-in 0.25s ease-out",
    }}>
      <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 12px 10px 16px", borderBottom: `1px solid ${T.borderSub}`, flexShrink: 0 }}>
        <Icon name="field" size={15} color={accent} />
        <span style={{ fontSize: 13, fontWeight: 500, color: T.text, flex: 1 }}>Field chat</span>
        {onClose && <IconButton icon="close" title="Close" onClick={onClose} />}
      </header>

      <div style={{ flex: 1, overflowY: "auto", padding: "16px 20px", display: "flex", flexDirection: "column", gap: 12 }}>
        {log.length === 0 && !isListening && !isProcessing && (
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 10, color: T.textMuted }}>
            <Icon name="logo" size={26} color={T.textMuted} stroke={1.6} />
            <span style={{ fontSize: 13.5, color: T.textSub }}>Speak or type below to start.</span>
          </div>
        )}

        {log.map((m, i) => (
          <Bubble key={i} role={m.role} text={m.content} accent={accent} />
        ))}

        {isListening && transcript && (
          <Bubble role="user" text={transcript} accent={T.green} live />
        )}

        {isProcessing && (
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Avatar accent={T.orange} />
            <div style={{
              padding: "10px 14px", background: "rgba(255,255,255,0.04)",
              border: `1px solid ${T.borderSub}`, borderRadius: "14px 14px 14px 4px",
              display: "flex", gap: 5, alignItems: "center",
            }}>
              {[0, 1, 2].map(i => (
                <div key={i} style={{
                  width: 6, height: 6, borderRadius: "50%", background: T.orange,
                  animation: `n-pulse 1s ${i * 0.18}s ease-in-out infinite`,
                }} />
              ))}
            </div>
          </div>
        )}

        {isSpeaking && response && log[log.length - 1]?.content !== response && (
          <Bubble role="assistant" text={response} accent={T.purple} live />
        )}

        <div ref={bottomRef} />
      </div>

      {isListening && (
        <div style={{ display: "flex", gap: 3, alignItems: "flex-end", justifyContent: "center", padding: "6px 0 12px", borderTop: `1px solid ${T.borderSub}` }}>
          {[12, 7, 18, 9, 22, 6, 16, 10, 20, 8, 14].map((h, i) => (
            <div key={i} style={{
              width: 3, height: h, background: rgba(T.green, 0.8), borderRadius: 2,
              animation: `n-wave 0.65s ease-in-out ${i * 0.06}s infinite`,
            }} />
          ))}
        </div>
      )}
    </div>
  );
}

function Avatar({ accent }) {
  return (
    <div style={{
      width: 26, height: 26, borderRadius: "50%", flexShrink: 0,
      border: `1px solid ${T.border}`, background: rgba(accent, 0.12),
      display: "flex", alignItems: "center", justifyContent: "center",
    }}>
      <Icon name="logo" size={12} color={accent} stroke={2} />
    </div>
  );
}

function Bubble({ role, text, accent, live = false }) {
  const isUser = role === "user";
  return (
    <div style={{
      display: "flex", flexDirection: isUser ? "row-reverse" : "row",
      alignItems: "flex-end", gap: 9, animation: "n-fadein 0.18s ease-out",
    }}>
      {!isUser && <Avatar accent={accent} />}
      <div style={{
        maxWidth: "78%", padding: "10px 14px",
        borderRadius: isUser ? "16px 16px 4px 16px" : "16px 16px 16px 4px",
        background: isUser ? "rgba(79,140,255,0.16)" : "rgba(255,255,255,0.05)",
        border: `1px solid ${live ? rgba(accent, 0.45) : isUser ? "rgba(79,140,255,0.22)" : T.borderSub}`,
        color: T.text, fontSize: 13.5, lineHeight: 1.55,
        fontFamily: FONT_UI, whiteSpace: "pre-wrap", wordBreak: "break-word", userSelect: "text",
      }}>
        {text}
      </div>
    </div>
  );
}
