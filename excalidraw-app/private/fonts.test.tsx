// @vitest-environment jsdom
import { expect, test } from "vitest";

import { ExcalidrawFontFace } from "../../packages/excalidraw/fonts/ExcalidrawFontFace";

test("private fonts use only local URLs, ordinary builds retain upstream fallback", () => {
  // The upstream suite defines this property as read-only; the private suite does not.
  const previous = Object.getOwnPropertyDescriptor(
    window,
    "EXCALIDRAW_ASSET_PATH",
  );
  const canSet = !previous || previous.writable === true;
  if (canSet) {
    window.EXCALIDRAW_ASSET_PATH = "/";
  }
  try {
    const base = window.EXCALIDRAW_ASSET_PATH;
    expect(typeof base).toBe("string");
    const face = new ExcalidrawFontFace("QA Font", "assets/qa.woff2");
    const urls = face.urls.map((url) => url.toString());
    expect(urls[0]).toBe(
      new URL(
        "assets/qa.woff2",
        new URL(base as string, `${window.location.origin}/`),
      ).toString(),
    );
    expect(urls.some((url) => url.startsWith("https://esm.sh/"))).toBe(
      !import.meta.env.PRIVATE_DRAW,
    );
  } finally {
    if (canSet) {
      if (previous) {
        Object.defineProperty(window, "EXCALIDRAW_ASSET_PATH", previous);
      } else {
        Reflect.deleteProperty(window, "EXCALIDRAW_ASSET_PATH");
      }
    }
  }
});
