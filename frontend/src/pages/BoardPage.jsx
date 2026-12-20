import { useState, useEffect } from "react";
import MiniHeader from "../components/MiniHeader";
import WhiteboardPanel from "../components/WhiteboardPanel";

export default function BoardPage() {
  const [data, setData] = useState({ rawContent: "", taskName: "", displayType: "auto" });

  useEffect(() => {
    try {
      const saved = localStorage.getItem("next-board");
      if (saved) setData(JSON.parse(saved));
    } catch {}

    const ch = new BroadcastChannel("next-board");
    ch.onmessage = e => setData(e.data);
    return () => ch.close();
  }, []);

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column", background: "#050d1a" }}>
      <MiniHeader title="board" />
      <div style={{ flex: 1, overflow: "hidden" }}>
        <WhiteboardPanel
          rawContent={data.rawContent}
          taskName={data.taskName}
          displayType={data.displayType || "auto"}
          streaming={false}
          standalone
        />
      </div>
    </div>
  );
}
