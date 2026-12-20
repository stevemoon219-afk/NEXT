import { useState, useEffect, useMemo, useRef } from "react";
import Prism from "prismjs";
import "prismjs/components/prism-javascript";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-css";
import "prismjs/components/prism-python";
import "prismjs/components/prism-bash";
import "prismjs/components/prism-jsx";

const PRISM_THEME = `
.token.keyword { color: #c084fc; }
.token.string { color: #86efac; }
.token.comment { color: rgba(14,165,233,0.4); font-style: italic; }
.token.function { color: #38bdf8; }
.token.number { color: #fb923c; }
.token.operator { color: #f0abfc; }
.token.tag { color: #f87171; }
.token.attr-name { color: #fbbf24; }
.token.attr-value { color: #86efac; }
.token.punctuation { color: rgba(14,165,233,0.6); }
.token.class-name { color: #67e8f9; }
.token.property { color: #38bdf8; }
`;

function parseCodeBlocks(text) {
  const blocks = [];
  const re = /```(\w+)?\n?([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    blocks.push({ lang: m[1] || "text", code: m[2].trim() });
  }
  return blocks;
}

function buildPreviewHtml(blocks) {
  const html = blocks.find(b => ["html", "html5", "markup"].includes(b.lang));
  const css = blocks.find(b => b.lang === "css");
  const js = blocks.find(b => ["javascript", "js"].includes(b.lang));
  const jsx = blocks.find(b => ["jsx", "react"].includes(b.lang));

  if (jsx) {
    return `<!DOCTYPE html><html><head>
<script src="https://unpkg.com/react@18/umd/react.development.js"></script>
<script src="https://unpkg.com/react-dom@18/umd/react-dom.development.js"></script>
<script src="https://unpkg.com/@babel/standalone/babel.min.js"></script>
<style>body{margin:0;background:#030817;color:#0ea5e9;font-family:monospace}</style>
</head><body><div id="root"></div>
<script type="text/babel">
${jsx.code}
const el = typeof App!=='undefined' ? React.createElement(App) : React.createElement('div',null,'Rendered');
ReactDOM.createRoot(document.getElementById('root')).render(el);
</script></body></html>`;
  }

  if (html) {
    let doc = html.code;
    if (css && !doc.includes("<style>")) doc = `<style>${css.code}</style>\n` + doc;
    if (js && !doc.includes("<script>")) doc += `\n<script>${js.code}</script>`;
    if (!doc.includes("<!DOCTYPE")) doc = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0">${doc}</body></html>`;
    return doc;
  }

  if (css) {
    return `<!DOCTYPE html><html><head><style>body{margin:0;background:#030817}${css.code}</style></head><body><div class="demo"></div></body></html>`;
  }

  return null;
}

function CodeView({ blocks, rawContent }) {
  const copyRef = useRef({});

  // Prose fallback — when content was routed here but contains no code blocks
  if (blocks.length === 0 && rawContent) {
    return (
      <div style={{ height: "100%", overflowY: "auto", padding: "16px 20px" }}>
        <pre style={{
          margin: 0, fontSize: 12, lineHeight: 1.8,
          color: "rgba(255,255,255,0.78)",
          fontFamily: "'Share Tech Mono',monospace",
          whiteSpace: "pre-wrap", wordBreak: "break-word",
        }}>{rawContent}</pre>
      </div>
    );
  }

  return (
    <div style={{ height: "100%", overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 12 }}>
      <style>{PRISM_THEME}</style>
      {blocks.map((b, i) => {
        const grammar = Prism.languages[b.lang] || Prism.languages.markup;
        const html = grammar ? Prism.highlight(b.code, grammar, b.lang) : b.code;
        return (
          <div key={i} style={{ background: "rgba(0,0,0,0.3)", border: "1px solid rgba(14,165,233,0.15)", borderRadius: 4, overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 12px", borderBottom: "1px solid rgba(14,165,233,0.1)", background: "rgba(14,165,233,0.04)" }}>
              <span style={{ fontSize: 8, letterSpacing: "0.2em", color: "rgba(14,165,233,0.5)" }}>{b.lang.toUpperCase()}</span>
              <button onClick={() => { navigator.clipboard.writeText(b.code); copyRef.current[i] = true; }} style={{ fontSize: 7, letterSpacing: "0.15em", background: "none", border: "1px solid rgba(14,165,233,0.2)", color: "rgba(14,165,233,0.6)", cursor: "pointer", padding: "2px 8px", borderRadius: 2 }}>COPY</button>
            </div>
            <pre style={{ margin: 0, padding: "12px 14px", overflowX: "auto", fontSize: 11, lineHeight: 1.65, fontFamily: "'Share Tech Mono',monospace", color: "rgba(200,230,255,0.85)" }}>
              <code dangerouslySetInnerHTML={{ __html: html }} />
            </pre>
          </div>
        );
      })}
      {blocks.length === 0 && (
        <div style={{ fontSize: 9, color: "rgba(14,165,233,0.3)", letterSpacing: "0.15em", padding: 12 }}>AWAITING CODE GENERATION…</div>
      )}
    </div>
  );
}

export default function WorkspacePanel({ rawContent, taskName, streaming, onClose, standalone = false }) {
  const [tab, setTab] = useState("preview");
  const [progress, setProgress] = useState(0);
  const [copied, setCopied] = useState(false);
  const progressRef = useRef(null);

  const blocks = useMemo(() => parseCodeBlocks(rawContent), [rawContent]);
  const previewHtml = useMemo(() => buildPreviewHtml(blocks), [blocks]);

  // Auto-switch tabs: prose content → code tab, preview-able content → preview tab
  useEffect(() => {
    if (!rawContent) return;
    if (previewHtml) setTab("preview");
    else setTab("code");
  }, [rawContent, previewHtml]);

  // Animate progress bar while streaming
  useEffect(() => {
    if (streaming) {
      setProgress(0);
      progressRef.current = setInterval(() => setProgress(p => Math.min(p + 1.2, 92)), 120);
    } else {
      clearInterval(progressRef.current);
      setProgress(100);
    }
    return () => clearInterval(progressRef.current);
  }, [streaming]);

  // Sync to pop-out via BroadcastChannel
  useEffect(() => {
    if (!standalone && rawContent) {
      try {
        const ch = new BroadcastChannel("next-workspace");
        ch.postMessage({ rawContent, taskName });
        localStorage.setItem("next-workspace", JSON.stringify({ rawContent, taskName }));
        ch.close();
      } catch {}
    }
  }, [rawContent, taskName, standalone]);

  const TABS = ["PREVIEW", "CODE"];
  const tabStyle = (t) => ({
    padding: "4px 14px", fontSize: 8, letterSpacing: "0.2em", cursor: "pointer",
    border: "none", background: "none", color: tab === t ? "#0ea5e9" : "rgba(14,165,233,0.35)",
    borderBottom: tab === t ? "1.5px solid #0ea5e9" : "1.5px solid transparent",
    fontFamily: "'Orbitron',monospace", fontWeight: tab === t ? 700 : 400,
    transition: "all 0.15s",
  });

  return (
    <div style={{
      display: "flex", flexDirection: "column", height: "100%",
      background: "#030817", border: standalone ? "none" : "1px solid rgba(14,165,233,0.2)",
      boxShadow: "inset 0 0 40px rgba(14,165,233,0.03), -4px 0 24px rgba(14,165,233,0.06)",
    }}>
      {/* Header */}
      <div style={{ flexShrink: 0, borderBottom: "1px solid rgba(14,165,233,0.12)", background: "rgba(14,165,233,0.03)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 12px 0" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 7, letterSpacing: "0.25em", color: "rgba(14,165,233,0.5)" }}>◈ NEXT WORKSPACE</span>
            {taskName && <span style={{ fontSize: 8, color: "rgba(14,165,233,0.7)", letterSpacing: "0.1em" }}>{taskName}</span>}
          </div>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {!standalone && (
              <>
                <button onClick={() => { window.open("/workspace", "_blank"); }} style={{ fontSize: 7, letterSpacing: "0.15em", background: "none", border: "1px solid rgba(14,165,233,0.2)", color: "rgba(14,165,233,0.5)", cursor: "pointer", padding: "3px 8px", borderRadius: 2, fontFamily: "monospace" }}>POP OUT</button>
                <button onClick={onClose} style={{ width: 18, height: 18, borderRadius: "50%", background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)", color: "rgba(239,68,68,0.6)", cursor: "pointer", fontSize: 9, display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
              </>
            )}
          </div>
        </div>

        {/* Progress bar */}
        <div style={{ height: 2, background: "rgba(14,165,233,0.08)", margin: "6px 0 0" }}>
          <div style={{ height: "100%", background: "#0ea5e9", width: `${progress}%`, transition: "width 0.3s", boxShadow: "0 0 8px #0ea5e9" }} />
        </div>

        {/* Tabs */}
        <div style={{ display: "flex", paddingLeft: 8 }}>
          {TABS.map(t => <button key={t} style={tabStyle(t)} onClick={() => setTab(t)}>{t}</button>)}
        </div>
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflow: "hidden" }}>
        {tab === "preview" && (
          previewHtml ? (
            <iframe
              srcDoc={previewHtml}
              sandbox="allow-scripts"
              style={{ width: "100%", height: "100%", border: "none" }}
              title="preview"
            />
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", flexDirection: "column", gap: 10 }}>
              <span style={{ fontSize: 9, color: "rgba(14,165,233,0.3)", letterSpacing: "0.15em" }}>
                {streaming ? "GENERATING…" : blocks.length > 0 ? "SWITCH TO CODE TAB TO VIEW" : "NO PREVIEW AVAILABLE"}
              </span>
              {streaming && (
                <div style={{ display: "flex", gap: 4 }}>
                  {[0,1,2].map(i => <div key={i} style={{ width: 6, height: 6, borderRadius: "50%", background: "#0ea5e9", animation: `n-pulse 1s ${i * 0.2}s infinite` }} />)}
                </div>
              )}
            </div>
          )
        )}
        {tab === "code" && <CodeView blocks={blocks} rawContent={rawContent} />}
      </div>
    </div>
  );
}
