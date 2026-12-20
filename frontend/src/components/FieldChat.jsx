import { useEffect, useRef } from "react";

/* Chat bubble view for Field (outside) mode.
   Replaces the ParticleCore sphere — everything else on screen stays. */
export default function FieldChat({ log, transcript, response, status }) {
  const bottomRef = useRef(null);

  // Auto-scroll to newest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [log, transcript, response]);

  const isListening  = status === "LISTENING";
  const isProcessing = status === "PROCESSING";
  const isSpeaking   = status === "SPEAKING";

  return (
    <div style={{
      height: "100%", display: "flex", flexDirection: "column",
      background: "transparent",
    }}>
      {/* Message list */}
      <div style={{
        flex: 1, overflowY: "auto", padding: "14px 16px",
        display: "flex", flexDirection: "column", gap: 10,
        scrollbarWidth: "thin",
        scrollbarColor: "rgba(14,165,233,0.15) transparent",
      }}>
        {log.length === 0 && (
          <div style={{
            flex: 1, display: "flex", alignItems: "center", justifyContent: "center",
            flexDirection: "column", gap: 10, opacity: 0.35,
          }}>
            <div style={{ fontSize: 28, opacity: 0.4 }}>⬡</div>
            <span style={{ fontSize: 8, letterSpacing: "0.25em", color: "#0ea5e9" }}>
              FIELD MODE ACTIVE
            </span>
            <span style={{ fontSize: 7, letterSpacing: "0.15em", color: "rgba(14,165,233,0.6)" }}>
              SPEAK OR TYPE BELOW
            </span>
          </div>
        )}

        {log.map((m, i) => (
          <Bubble key={i} role={m.role} text={m.content} />
        ))}

        {/* Live transcript bubble while listening */}
        {isListening && transcript && (
          <Bubble role="user" text={transcript} live />
        )}

        {/* NEXT typing indicator while processing */}
        {isProcessing && (
          <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
            <Avatar />
            <div style={{
              padding: "10px 14px",
              background: "rgba(168,85,247,0.08)",
              border: "1px solid rgba(168,85,247,0.2)",
              borderRadius: "14px 14px 14px 3px",
              display: "flex", gap: 5, alignItems: "center",
            }}>
              {[0,1,2].map(i => (
                <div key={i} style={{
                  width: 6, height: 6, borderRadius: "50%",
                  background: "rgba(168,85,247,0.6)",
                  animation: `n-pulse 1s ${i * 0.18}s ease-in-out infinite`,
                }} />
              ))}
            </div>
          </div>
        )}

        {/* Live response bubble while speaking (before it lands in log) */}
        {isSpeaking && response && log[log.length - 1]?.content !== response && (
          <Bubble role="assistant" text={response} live />
        )}

        <div ref={bottomRef} />
      </div>

      {/* Listening wave at the very bottom of the chat area */}
      {isListening && (
        <div style={{
          display: "flex", gap: 3, alignItems: "flex-end", justifyContent: "center",
          padding: "6px 0 10px",
        }}>
          {[12, 7, 18, 9, 22, 6, 16, 10, 20, 8, 14].map((h, i) => (
            <div key={i} style={{
              width: 3, height: h, background: "#00ff99", borderRadius: 2,
              animation: `n-wave 0.65s ease-in-out ${i * 0.06}s infinite`,
            }} />
          ))}
        </div>
      )}
    </div>
  );
}

function Avatar() {
  return (
    <div style={{
      width: 26, height: 26, borderRadius: "50%", flexShrink: 0,
      border: "1px solid rgba(168,85,247,0.35)",
      background: "rgba(168,85,247,0.08)",
      display: "flex", alignItems: "center", justifyContent: "center",
      fontSize: 10, color: "rgba(168,85,247,0.7)",
    }}>⬡</div>
  );
}

function Bubble({ role, text, live = false }) {
  const isUser = role === "user";
  return (
    <div style={{
      display: "flex",
      flexDirection: isUser ? "row-reverse" : "row",
      alignItems: "flex-end",
      gap: 8,
      animation: "n-fadein 0.18s ease-out",
    }}>
      {!isUser && <Avatar />}

      <div style={{
        maxWidth: "78%",
        padding: "10px 14px",
        borderRadius: isUser
          ? "14px 14px 3px 14px"
          : "14px 14px 14px 3px",
        background: isUser
          ? "rgba(14,165,233,0.09)"
          : "rgba(168,85,247,0.09)",
        border: `1px solid ${isUser
          ? `rgba(14,165,233,${live ? 0.5 : 0.25})`
          : `rgba(168,85,247,${live ? 0.5 : 0.25})`}`,
        color: isUser
          ? "rgba(186,230,253,0.92)"
          : "rgba(233,213,255,0.92)",
        fontSize: 12, lineHeight: 1.65,
        fontFamily: "'Share Tech Mono', monospace",
        boxShadow: live
          ? `0 0 12px ${isUser ? "rgba(14,165,233,0.15)" : "rgba(168,85,247,0.15)"}`
          : "none",
        transition: "border-color 0.3s",
        wordBreak: "break-word",
      }}>
        {text}
      </div>

      {isUser && (
        <div style={{
          width: 26, height: 26, borderRadius: "50%", flexShrink: 0,
          border: "1px solid rgba(14,165,233,0.3)",
          background: "rgba(14,165,233,0.07)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 9, color: "rgba(14,165,233,0.6)", letterSpacing: "0.05em",
          fontFamily: "'Orbitron', monospace",
        }}>SIR</div>
      )}
    </div>
  );
}
