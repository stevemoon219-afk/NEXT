import MindMap from "../components/MindMap";
import { useNavigate } from "react-router-dom";

export default function MindMapPage() {
  const navigate = useNavigate();
  return (
    <div style={{ width: "100vw", height: "100vh", background: "#030817" }}>
      <MindMap onClose={() => navigate("/")} />
    </div>
  );
}
