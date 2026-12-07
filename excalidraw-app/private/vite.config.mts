import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";

const root = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.PRIVATE_BASE || "/";
if (base !== "/" && base !== "/draw/") {
  throw new Error("PRIVATE_BASE must be / or /draw/");
}
export default defineConfig({
  root,
  base,
  publicDir: false,
  envDir: path.join(root, "__no_upstream_dotenv__"), // never read upstream .env files
  define: { "import.meta.env.PRIVATE_DRAW": JSON.stringify(true) },
  resolve: { conditions: ["excalidraw-source"] },
  plugins: [react(), svgr()],
  build: {
    outDir: path.resolve(root, "../private-build"),
    emptyOutDir: true,
    sourcemap: false,
  },
});
