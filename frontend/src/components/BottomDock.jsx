/**
 * BottomDock — compact glassmorphic floating accessory bar.
 * ~35% smaller than the original — feels like an OS dock, not a nav bar.
 */

function hexRgb(hex) {
  const h = hex.replace("#","");
  const n = parseInt(h,16);
  return `${(n>>16)&255},${(n>>8)&255},${n&255}`;
}

const ICON_SIZE = 28; // down from 42

function DockBtn({ icon, label, active, color = "#0ea5e9", onClick, pulse, disabled }) {
  const rgb = hexRgb(color);
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      style={{
        width: ICON_SIZE, height: ICON_SIZE, borderRadius: 8, flexShrink: 0,
        background: active ? `rgba(${rgb},0.16)` : "rgba(255,255,255,0.03)",
        border: `1px solid rgba(${rgb},${active ? 0.45 : 0.12})`,
        color: active ? color : "rgba(255,255,255,0.28)",
        cursor: disabled ? "not-allowed" : "pointer",
        display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center",
        fontSize: 13, gap: 1,
        opacity: disabled ? 0.25 : 1,
        transition: "all 0.15s",
        boxShadow: active ? `0 0 10px rgba(${rgb},0.2)` : "none",
        animation: pulse ? "n-pulse 1.2s ease-in-out infinite" : "none",
      }}
    >
      <span style={{ lineHeight: 1, fontSize: 13 }}>{icon}</span>
      <span style={{
        fontSize: 5, letterSpacing: "0.1em",
        fontFamily: "monospace",
        color: active ? color : "rgba(255,255,255,0.15)",
      }}>{label}</span>
    </button>
  );
}

function Sep() {
  return <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.06)", flexShrink: 0 }} />;
}

export default function BottomDock({
  status, onToggleVoice, onInterrupt,
  fieldMode,    onToggleField,
  captions,     onToggleCaptions,
  showSchedule, onToggleSchedule,
  showMindMap,  onToggleMindMap,
  showResearch, onToggleResearch,
  showNews,     onToggleNews,
  showBoard,    onToggleBoard,
  showSidebars, onToggleSidebars,
  showMap,      onToggleMap,
  inputVal, onInputChange, onSubmit,
  onInterruptCb,
}) {
  const isSpeaking   = status === "SPEAKING";
  const isListening  = status === "LISTENING";
  const isProcessing = status === "PROCESSING";
  const busy         = isProcessing;

  return (
    <div style={{
      position: "fixed", bottom: 0, left: 0, right: 0,
      zIndex: 80, display: "flex", justifyContent: "center",
      padding: "0 0 10px", pointerEvents: "none",
    }}>
      <div style={{
        pointerEvents: "all",
        display: "flex", alignItems: "center", gap: 5,
        padding: "6px 10px",
        backdropFilter: "blur(24px) saturate(180%)",
        background: "rgba(3,3,12,0.7)",
        border: "1px solid rgba(255,255,255,0.06)",
        borderRadius: 16,
        boxShadow: "0 8px 32px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.04)",
      }}>

        {/* Mic / interrupt */}
        <DockBtn
          icon={isSpeaking ? "⏹" : "🎤"}
          label={isSpeaking ? "STOP" : isListening ? "MIC·ON" : "MIC"}
          active={isListening || isSpeaking}
          color={isListening ? "#00ff99" : isSpeaking ? "#ffaa00" : "#0ea5e9"}
          pulse={isListening || isSpeaking}
          onClick={isSpeaking ? onInterrupt : onToggleVoice}
        />

        <Sep />

        {/* Compact text input */}
        <input
          value={inputVal}
          onChange={e => onInputChange?.(e.target.value)}
          onKeyDown={e => e.key === "Enter" && !busy && onSubmit?.()}
          placeholder="command…"
          disabled={busy || isListening}
          style={{
            width: 160, padding: "5px 10px",
            background: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.07)",
            borderRadius: 8, color: "rgba(255,255,255,0.7)",
            fontFamily: "'Share Tech Mono',monospace", fontSize: 10,
            outline: "none", letterSpacing: "0.04em",
            opacity: busy || isListening ? 0.35 : 1,
          }}
        />
        <button
          onClick={onSubmit}
          disabled={!inputVal?.trim() || busy || isListening}
          style={{
            width: ICON_SIZE, height: ICON_SIZE, borderRadius: 8,
            background: "rgba(14,165,233,0.08)",
            border: "1px solid rgba(14,165,233,0.15)",
            color: "rgba(14,165,233,0.5)",
            cursor: "pointer", fontSize: 8,
            fontFamily: "'Orbitron',monospace", letterSpacing: "0.1em",
            fontWeight: 700, opacity: !inputVal?.trim() || busy ? 0.2 : 1,
          }}
        >TX</button>

        <Sep />

        {/* Feature group */}
        <DockBtn icon="CC"  label="CAPS"  active={captions}     color="#38bdf8" onClick={onToggleCaptions} />
        <DockBtn icon="🏕"  label="FIELD" active={fieldMode}    color="#fbbf24" onClick={onToggleField} />
        <DockBtn icon="🗺"  label="MAP"   active={showMap}      color="#06b6d4" onClick={onToggleMap} />
        <DockBtn icon="📅"  label="SCHED" active={showSchedule} color="#10b981" onClick={onToggleSchedule} />
        <DockBtn icon="🕸"  label="MAP3D" active={showMindMap}  color="#a855f7" onClick={onToggleMindMap} />
        <DockBtn icon="✏️"  label="BOARD" active={showBoard}    color="#f97316" onClick={onToggleBoard} />
        <DockBtn icon="🔬"  label="RSRCH" active={showResearch} color="#06b6d4" onClick={onToggleResearch} />
        <DockBtn icon="📰"  label="NEWS"  active={showNews}     color="#f59e0b" onClick={onToggleNews} />

        <Sep />

        {/* Sidebar toggle */}
        <DockBtn icon="◫"  label="HUD"   active={showSidebars} color="#0ea5e9" onClick={onToggleSidebars} />
      </div>
    </div>
  );
}
