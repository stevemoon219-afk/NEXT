import { useEffect, useRef, useState } from "react";

export default function CameraFeed() {
  const videoRef = useRef(null);
  const [error, setError] = useState(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    let stream;
    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 320 },
          height: { ideal: 240 },
        },
      })
      .then(s => {
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          setActive(true);
        }
      })
      .catch(e => setError(e.message));

    return () => stream?.getTracks().forEach(t => t.stop());
  }, []);

  return (
    <div style={{ width: "100%", height: "100%", position: "relative", overflow: "hidden" }}>
      {active ? (
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0.85 }}
        />
      ) : (
        <div style={{
          width: "100%", height: "100%",
          display: "flex", alignItems: "center", justifyContent: "center",
          flexDirection: "column", gap: 6,
        }}>
          {error ? (
            <span style={{ fontSize: 9, color: "rgba(255,80,80,0.7)", letterSpacing: "0.1em", textAlign: "center", padding: "0 8px" }}>
              {error}
            </span>
          ) : (
            <span style={{ fontSize: 9, color: "rgba(14,165,233,0.4)", letterSpacing: "0.15em" }}>
              INITIALIZING…
            </span>
          )}
        </div>
      )}
      {active && (
        <div style={{
          position: "absolute", top: 4, right: 6,
          display: "flex", alignItems: "center", gap: 4,
        }}>
          <span style={{
            width: 5, height: 5, borderRadius: "50%", background: "#00ff99",
            boxShadow: "0 0 6px #00ff99", display: "inline-block",
            animation: "n-pulse 1.4s infinite",
          }} />
          <span style={{ fontSize: 7, letterSpacing: "0.18em", color: "rgba(0,255,153,0.7)" }}>LIVE</span>
        </div>
      )}
    </div>
  );
}
