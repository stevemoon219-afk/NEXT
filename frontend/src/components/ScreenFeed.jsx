export default function ScreenFeed({ image }) {
  return (
    <div style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden" }}>
      {image ? (
        <img
          src={`data:image/png;base64,${image}`}
          alt="screen"
          style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0.82 }}
        />
      ) : (
        <div style={{
          width: "100%", height: "100%",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <span style={{ fontSize: 9, color: "rgba(14,165,233,0.35)", letterSpacing: "0.15em" }}>
            AWAITING FEED…
          </span>
        </div>
      )}
      <div style={{
        position: "absolute", top: 4, left: 6,
        display: "flex", alignItems: "center", gap: 4,
      }}>
        <span style={{
          width: 5, height: 5, borderRadius: "50%",
          background: image ? "#0ea5e9" : "rgba(14,165,233,0.3)",
          boxShadow: image ? "0 0 6px #0ea5e9" : "none",
          display: "inline-block",
        }} />
        <span style={{ fontSize: 7, letterSpacing: "0.18em", color: "rgba(14,165,233,0.6)" }}>
          {image ? "SCREEN FEED" : "OFFLINE"}
        </span>
      </div>
    </div>
  );
}
