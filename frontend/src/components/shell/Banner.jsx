import { T, FONT_UI, FONT_MONO, rgba } from "../../theme";

/** Center ribbon: "NEXT: Your Dynamic Interaction Core" with status chips at both ends. */
const Chip = ({ items, align }) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 3, alignItems: align === "right" ? "flex-end" : "flex-start", fontFamily: FONT_MONO, fontSize: 8.5, letterSpacing: "0.12em", color: T.textSub }}>
      {items.map(([k, v, c]) => (
        <span key={k} style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {align !== "right" && <i style={{ width: 5, height: 5, borderRadius: "50%", background: c, boxShadow: `0 0 6px ${c}` }} />}
          {k}: <b style={{ color: c, fontWeight: 400 }}>{v}</b>
          {align === "right" && <i style={{ width: 5, height: 5, borderRadius: "50%", background: c, boxShadow: `0 0 6px ${c}` }} />}
        </span>
      ))}
    </div>
  );

export default function Banner({ accent, status, uplink = "ACTIVE", online = true }) {
  const sys = online ? "OPTIMAL" : "DEGRADED";
  return (
    <div style={{ position: "relative", height: 46, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 18px", fontFamily: FONT_UI }}>
      <Chip items={[["SYSTEM STATUS", sys, online ? T.green : T.red], ["UPLINK", uplink, T.green]]} />
      <div style={{ position: "absolute", left: "50%", top: 4, transform: "translateX(-50%)", padding: "0 34px", height: 38, display: "flex", alignItems: "center",
        background: "linear-gradient(180deg, rgba(20,26,50,0.85), rgba(8,11,24,0.85))",
        clipPath: "polygon(22px 0, calc(100% - 22px) 0, 100% 100%, 0 100%)",
        borderBottom: `1px solid ${rgba(accent, 0.45)}`, boxShadow: `0 6px 24px ${rgba(accent, 0.15)}` }}>
        <span style={{ fontSize: 15, fontWeight: 500, color: T.text, letterSpacing: "0.01em", whiteSpace: "nowrap" }}>
          <span style={{ color: accent }}>NEXT:</span> Your Dynamic Interaction Core
        </span>
      </div>
      <Chip align="right" items={[["UPLINK", uplink, T.green], ["SYSTEM STATUS", status, accent]]} />
    </div>
  );
}
