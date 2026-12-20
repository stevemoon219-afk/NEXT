import InfiniteBoard from "../components/InfiniteBoard";
import { useNavigate } from "react-router-dom";

export default function InfiniteBoardPage() {
  const navigate = useNavigate();
  return (
    <div style={{ width: "100vw", height: "100vh" }}>
      <InfiniteBoard onClose={() => navigate("/")} />
    </div>
  );
}
