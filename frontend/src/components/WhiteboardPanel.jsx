import { useState, useEffect, useRef, useCallback } from "react";
import Prism from "prismjs";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-css";
import "prismjs/components/prism-python";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-jsx";

const LATEX_SYMBOLS = {
  "\\pm": "±", "\\mp": "∓", "\\times": "×", "\\cdot": "·", "\\div": "÷",
  "\\neq": "≠", "\\leq": "≤", "\\geq": "≥", "\\approx": "≈", "\\equiv": "≡",
  "\\to": "→", "\\rightarrow": "→", "\\leftarrow": "←", "\\Rightarrow": "⇒", "\\implies": "⇒",
  "\\iff": "⇔", "\\infty": "∞", "\\partial": "∂", "\\nabla": "∇",
  "\\sum": "∑", "\\prod": "∏", "\\int": "∫", "\\oint": "∮",
  "\\forall": "∀", "\\exists": "∃", "\\in": "∈", "\\notin": "∉", "\\subset": "⊂",
  "\\cup": "∪", "\\cap": "∩", "\\degree": "°", "\\dots": "…", "\\cdots": "⋯",
  "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\delta": "δ", "\\epsilon": "ε",
  "\\varepsilon": "ε", "\\zeta": "ζ", "\\eta": "η", "\\theta": "θ", "\\lambda": "λ",
  "\\mu": "μ", "\\nu": "ν", "\\xi": "ξ", "\\pi": "π", "\\rho": "ρ",
  "\\sigma": "σ", "\\tau": "τ", "\\phi": "φ", "\\varphi": "φ", "\\chi": "χ",
  "\\psi": "ψ", "\\omega": "ω",
  "\\Gamma": "Γ", "\\Delta": "Δ", "\\Theta": "Θ", "\\Lambda": "Λ",
  "\\Sigma": "Σ", "\\Phi": "Φ", "\\Psi": "Ψ", "\\Omega": "Ω",
};

function formatMathText(tex) {
  let out = tex.trim();
  // \frac{a}{b} -> (a)/(b)
  for (let i = 0; i < 3; i++) {
    out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)");
  }
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  for (const [cmd, sym] of Object.entries(LATEX_SYMBOLS)) {
    out = out.split(cmd).join(sym);
  }
  out = out
    .replace(/\\left\s*/g, "")
    .replace(/\\right\s*/g, "")
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\mathrm\{([^{}]*)\}/g, "$1")
    .replace(/\\mathbf\{([^{}]*)\}/g, "$1")
    .replace(/\^\{([^{}]+)\}/g, "^($1)")
    .replace(/_\{([^{}]+)\}/g, "_($1)");
  return out;
}

function parseBoardContent(text, displayType = "auto") {
  if (!text) return [];
  if (displayType === "code") {
    return [{ type: "code", lang: "text", code: text }];
  }
  if (displayType === "math") {
    return text.split("\n").filter(l => l.trim()).map(l => ({
      type: "math",
      text: formatMathText(l.replace(/^\$\$|\$\$$/g, "").replace(/^\$|\$$/g, "")),
    }));
  }

  const segments = [];
  const blockRe = /```(\w+)?\n?([\s\S]*?)```|\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]/g;
  let last = 0;
  let m;

  const pushProse = (chunk) => {
    const lines = chunk.split("\n").filter(l => l.trim());
    for (const line of lines) {
      const stepMatch = line.match(/^(\d+)\.\s+(.*)/);
      if (stepMatch) {
        segments.push({ type: "step", num: stepMatch[1], text: stepMatch[2] });
      } else if (line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
        segments.push({ type: "heading", text: line.replace(/^#{1,3}\s+/, "") });
      } else if (line.startsWith("**") && line.endsWith("**") && line.indexOf("**", 2) === line.length - 2) {
        segments.push({ type: "heading", text: line.slice(2, -2) });
      } else {
        segments.push({ type: "text", text: line });
      }
    }
  };

  while ((m = blockRe.exec(text)) !== null) {
    if (m.index > last) pushProse(text.slice(last, m.index));
    if (m[2] !== undefined) {
      segments.push({ type: "code", lang: m[1] || "text", code: m[2].trim() });
    } else {
      segments.push({ type: "math", text: formatMathText(m[3] ?? m[4] ?? "") });
    }
    last = blockRe.lastIndex;
  }
  if (last < text.length) pushProse(text.slice(last));
  return segments;
}

function renderInlineRich(text) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\$[^$\n]+\$)/g);
  return parts.map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**")) {
      return <span key={i} style={{ color: "#fbbf24", fontWeight: 700 }}>{p.slice(2, -2)}</span>;
    }
    if (p.startsWith("`") && p.endsWith("`")) {
      return (
        <code key={i} style={{
          fontFamily: "'Share Tech Mono', 'JetBrains Mono', monospace",
          fontSize: "0.85em",
          padding: "1px 6px",
          borderRadius: 4,
          background: "rgba(56,189,248,0.12)",
          color: "#7dd3fc",
        }}>{p.slice(1, -1)}</code>
      );
    }
    if (p.startsWith("$") && p.endsWith("$") && p.length > 2) {
      return (
        <span key={i} style={{
          fontFamily: "'Georgia', 'Times New Roman', serif",
          fontStyle: "italic",
          color: "#a5f3fc",
          padding: "0 3px",
        }}>{formatMathText(p.slice(1, -1))}</span>
      );
    }
    return <span key={i}>{p}</span>;
  });
}

export default function WhiteboardPanel({
  rawContent,
  taskName,
  displayType = "auto",
  streaming,
  onClose,
  onSwitchCanvas,
  standalone = false,
}) {
  const [dark, setDark] = useState(true);
  const [displayed, setDisplayed] = useState("");
  const [charIndex, setCharIndex] = useState(0);
  const intervalRef = useRef(null);
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const animFrameRef = useRef(null);
  const prevContentRef = useRef("");

  // Sync to pop-out via BroadcastChannel
  useEffect(() => {
    if (!standalone && rawContent) {
      try {
        const ch = new BroadcastChannel("next-board");
        ch.postMessage({ rawContent, taskName, displayType });
        localStorage.setItem("next-board", JSON.stringify({ rawContent, taskName, displayType }));
        ch.close();
      } catch {}
    }
  }, [rawContent, taskName, displayType, standalone]);

  // Typewriter effect — handles both appended stream chunks and new/reset content
  useEffect(() => {
    if (!rawContent) {
      clearInterval(intervalRef.current);
      prevContentRef.current = "";
      setCharIndex(0);
      setDisplayed("");
      return;
    }

    const isContinuation = rawContent.startsWith(prevContentRef.current);
    if (!isContinuation) {
      setCharIndex(0);
      setDisplayed("");
    }

    if (rawContent !== prevContentRef.current) {
      prevContentRef.current = rawContent;
      clearInterval(intervalRef.current);
      intervalRef.current = setInterval(() => {
        setCharIndex(prev => {
          const next = prev + 3;
          if (next >= rawContent.length) {
            clearInterval(intervalRef.current);
            return rawContent.length;
          }
          return next;
        });
      }, 12);
    }
    return () => clearInterval(intervalRef.current);
  }, [rawContent]);

  useEffect(() => {
    setDisplayed(rawContent?.slice(0, charIndex) ?? "");
  }, [charIndex, rawContent]);

  // Scroll to bottom as text grows
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [displayed]);

  // Animated cursor dot on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    let t = 0;

    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const pulse = 0.5 + 0.5 * Math.sin(t * 0.1);
      const r = 4 + pulse * 2;
      ctx.beginPath();
      ctx.arc(canvas.width / 2, canvas.height / 2, r, 0, Math.PI * 2);
      ctx.fillStyle = dark ? `rgba(14,165,233,${0.6 + pulse * 0.4})` : `rgba(37,99,235,${0.6 + pulse * 0.4})`;
      ctx.shadowColor = dark ? "#0ea5e9" : "#2563eb";
      ctx.shadowBlur = 8 + pulse * 6;
      ctx.fill();
      t++;
      animFrameRef.current = requestAnimationFrame(draw);
    };
    animFrameRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animFrameRef.current);
  }, [dark]);

  const handleReplay = useCallback(() => {
    prevContentRef.current = "";
    setCharIndex(0);
    setDisplayed("");
    setTimeout(() => {
      prevContentRef.current = rawContent || "";
      clearInterval(intervalRef.current);
      intervalRef.current = setInterval(() => {
        setCharIndex(prev => {
          const next = prev + 3;
          if (next >= (rawContent?.length ?? 0)) {
            clearInterval(intervalRef.current);
            return rawContent?.length ?? 0;
          }
          return next;
        });
      }, 12);
    }, 100);
  }, [rawContent]);

  const handleSave = useCallback(() => {
    const blob = new Blob([rawContent || ""], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `next-board-${Date.now()}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [rawContent]);

  const bg = dark ? "#050d1a" : "#f8fafc";
  const textColor = dark ? "rgba(220,240,255,0.92)" : "#1e293b";
  const stepBadgeBg = dark ? "rgba(14,165,233,0.15)" : "rgba(37,99,235,0.1)";
  const stepBadgeColor = dark ? "#38bdf8" : "#2563eb";
  const borderColor = dark ? "rgba(14,165,233,0.15)" : "rgba(37,99,235,0.15)";
  const mutedColor = dark ? "rgba(14,165,233,0.35)" : "rgba(37,99,235,0.4)";
  const toolbarBg = dark ? "rgba(14,165,233,0.04)" : "rgba(37,99,235,0.04)";

  const segments = parseBoardContent(displayed, displayType);
  const isTyping = streaming || charIndex < (rawContent?.length ?? 0);

  return (
    <div style={{
      display: "flex", flexDirection: "column", height: "100%",
      background: bg,
      border: standalone ? "none" : `1px solid ${borderColor}`,
      fontFamily: "'Caveat', 'Share Tech Mono', cursive",
      transition: "background 0.3s",
    }}>
      {/* Header */}
      <div style={{
        flexShrink: 0, borderBottom: `1px solid ${borderColor}`,
        background: toolbarBg, padding: "6px 12px",
        display: "flex", alignItems: "center", justifyContent: "space-between",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 7, letterSpacing: "0.25em", color: mutedColor, fontFamily: "monospace" }}>◈ NEXT BOARD</span>
          {taskName && (
            <span style={{ fontSize: 11, color: stepBadgeColor, letterSpacing: "0.05em" }}>{taskName}</span>
          )}
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {onSwitchCanvas && (
            <button onClick={onSwitchCanvas} style={toolBtn(dark)}>DRAW CANVAS</button>
          )}
          <button onClick={() => setDark(d => !d)} style={toolBtn(dark)}>{dark ? "LIGHT" : "DARK"}</button>
          <button onClick={handleReplay} style={toolBtn(dark)}>REPLAY</button>
          <button onClick={handleSave} style={toolBtn(dark)}>SAVE</button>
          {!standalone && (
            <>
              <button onClick={() => window.open(`${import.meta.env.BASE_URL}board`, "_blank")} style={toolBtn(dark)}>POP OUT</button>
              <button onClick={onClose} style={{
                width: 18, height: 18, borderRadius: "50%",
                background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)",
                color: "rgba(239,68,68,0.6)", cursor: "pointer", fontSize: 9,
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>✕</button>
            </>
          )}
        </div>
      </div>

      {/* Board content */}
      <div ref={containerRef} style={{
        flex: 1, overflowY: "auto", padding: "20px 28px",
        scrollbarWidth: "thin",
        scrollbarColor: dark ? "rgba(14,165,233,0.2) transparent" : "rgba(37,99,235,0.2) transparent",
      }}>
        {segments.length === 0 && !streaming && (
          <div style={{ color: mutedColor, fontSize: 13, letterSpacing: "0.1em", fontFamily: "monospace", paddingTop: 20 }}>
            AWAITING WHITEBOARD SESSION…
          </div>
        )}

        {segments.map((seg, i) => {
          if (seg.type === "math") {
            return (
              <div key={i} style={{
                margin: "12px 0 16px",
                padding: "14px 20px",
                borderRadius: 8,
                background: dark ? "rgba(14,165,233,0.08)" : "rgba(37,99,235,0.06)",
                border: `1px solid ${borderColor}`,
                fontFamily: "'Georgia', 'Times New Roman', serif",
                fontSize: 22,
                lineHeight: 1.5,
                color: dark ? "#e0f2fe" : "#0f172a",
                textAlign: "center",
                letterSpacing: "0.02em",
              }}>{seg.text}</div>
            );
          }
          if (seg.type === "code") {
            const grammar = Prism.languages[seg.lang] || Prism.languages.markup;
            const html = grammar ? Prism.highlight(seg.code, grammar, seg.lang) : seg.code;
            return (
              <div key={i} style={{
                margin: "10px 0 16px",
                borderRadius: 6,
                background: dark ? "rgba(0,0,0,0.45)" : "#0f172a",
                border: `1px solid ${borderColor}`,
                overflow: "hidden",
              }}>
                <div style={{
                  display: "flex", justifyContent: "space-between", alignItems: "center",
                  padding: "4px 12px", borderBottom: `1px solid ${borderColor}`,
                  background: "rgba(14,165,233,0.05)",
                }}>
                  <span style={{ fontSize: 9, letterSpacing: "0.18em", color: stepBadgeColor, fontFamily: "monospace" }}>
                    {seg.lang.toUpperCase()}
                  </span>
                  <button
                    onClick={() => navigator.clipboard?.writeText(seg.code)}
                    style={toolBtn(true)}
                  >COPY</button>
                </div>
                <pre style={{
                  margin: 0, padding: "12px 14px", overflowX: "auto",
                  fontFamily: "'Share Tech Mono', 'JetBrains Mono', monospace",
                  fontSize: 13, lineHeight: 1.55, color: "#e2e8f0",
                }}>
                  <code dangerouslySetInnerHTML={{ __html: html }} />
                </pre>
              </div>
            );
          }
          if (seg.type === "step") {
            return (
              <div key={i} style={{ display: "flex", gap: 14, marginBottom: 18, alignItems: "flex-start" }}>
                <div style={{
                  flexShrink: 0, width: 28, height: 28, borderRadius: "50%",
                  background: stepBadgeBg, border: `1px solid ${stepBadgeColor}`,
                  color: stepBadgeColor, display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 15, fontWeight: 700, lineHeight: 1,
                }}>{seg.num}</div>
                <div style={{ fontSize: 22, lineHeight: 1.5, color: textColor, paddingTop: 2 }}>
                  {renderInlineRich(seg.text)}
                </div>
              </div>
            );
          }
          if (seg.type === "heading") {
            return (
              <div key={i} style={{
                fontSize: 26, fontWeight: 700, color: stepBadgeColor,
                marginBottom: 14, marginTop: i > 0 ? 10 : 0,
                borderBottom: `1px solid ${borderColor}`, paddingBottom: 6,
              }}>{seg.text}</div>
            );
          }
          return (
            <div key={i} style={{ fontSize: 20, lineHeight: 1.6, color: textColor, marginBottom: 10 }}>
              {renderInlineRich(seg.text)}
            </div>
          );
        })}

        {/* Cursor dot */}
        {isTyping && (
          <span style={{ display: "inline-block", verticalAlign: "middle", marginLeft: 4 }}>
            <canvas ref={canvasRef} width={16} height={16} style={{ display: "block" }} />
          </span>
        )}

        {/* Streaming dots */}
        {streaming && (
          <div style={{ display: "flex", gap: 5, marginTop: 10, paddingLeft: 2 }}>
            {[0,1,2].map(i => (
              <div key={i} style={{
                width: 7, height: 7, borderRadius: "50%",
                background: stepBadgeColor,
                animation: `n-pulse 1s ${i * 0.2}s infinite`,
                opacity: 0.7,
              }} />
            ))}
          </div>
        )}
      </div>

      {/* Bottom progress bar */}
      <div style={{ height: 2, background: dark ? "rgba(14,165,233,0.08)" : "rgba(37,99,235,0.08)", flexShrink: 0 }}>
        {isTyping && (
          <div style={{
            height: "100%",
            background: stepBadgeColor,
            width: rawContent ? `${Math.round((charIndex / rawContent.length) * 100)}%` : "0%",
            transition: "width 0.1s",
            boxShadow: `0 0 6px ${stepBadgeColor}`,
          }} />
        )}
      </div>
    </div>
  );
}

function toolBtn(dark) {
  return {
    fontSize: 7, letterSpacing: "0.15em", background: "none", cursor: "pointer",
    border: `1px solid ${dark ? "rgba(14,165,233,0.2)" : "rgba(37,99,235,0.2)"}`,
    color: dark ? "rgba(14,165,233,0.5)" : "rgba(37,99,235,0.5)",
    padding: "3px 8px", borderRadius: 2, fontFamily: "monospace",
  };
}
