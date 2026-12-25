import { useState, useEffect } from "react";
import MiniHeader from "../components/MiniHeader";
import WhiteboardPanel from "../components/WhiteboardPanel";

export default function BoardPage() {
  const [data, setData] = useState(() => {
    try {
      const saved = localStorage.getItem("next-board");
      return saved ? JSON.parse(saved) : { rawContent: "", taskName: "", displayType: "auto" };
    } catch {
      return { rawContent: "", taskName: "", displayType: "auto" };
    }
  });

  useEffect(() => {
    const ch = new BroadcastChannel("next-board");
    ch.onmessage = e => setData(e.data);
    return () => ch.close();
  }, []);

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column", background: "#060913" }}>
      <MiniHeader title="Whiteboard" />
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
