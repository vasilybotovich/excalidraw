import { defineConfig } from "vitest/config";

// Avoid browser HMR preamble from the app config in jsdom test modules.
export default defineConfig({
  resolve: { conditions: ["excalidraw-source"] },
  test: { include: ["private/**/*.test.tsx"], environment: "jsdom" },
});
