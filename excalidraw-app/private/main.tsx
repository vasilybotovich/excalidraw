import { createRoot } from "react-dom/client";

import "./private.css";

// Set the local asset base before importing the editor/font modules. Inline
// bootstrap scripts are blocked by the gateway's script-src 'self' CSP.
window.EXCALIDRAW_ASSET_PATH = import.meta.env.BASE_URL;
const root = document.getElementById("root");
if (!root) {
  throw new Error("root missing");
}
void import("./PrivateApp").then(({ PrivateApp }) => {
  createRoot(root).render(<PrivateApp />);
});
