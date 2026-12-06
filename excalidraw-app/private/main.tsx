import { createRoot } from "react-dom/client";

import { PrivateApp } from "./PrivateApp";
import "./private.css";
const root = document.getElementById("root");
if (!root) {
  throw new Error("root missing");
}
createRoot(root).render(<PrivateApp />);
