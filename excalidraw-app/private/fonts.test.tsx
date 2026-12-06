// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";

import { ExcalidrawFontFace } from "../../packages/excalidraw/fonts/ExcalidrawFontFace";

const previous = window.EXCALIDRAW_ASSET_PATH;
afterEach(() => {
  window.EXCALIDRAW_ASSET_PATH = previous;
});

test("private fonts use only local URLs, ordinary builds retain upstream fallback", () => {
  window.EXCALIDRAW_ASSET_PATH = "/";
  const face = new ExcalidrawFontFace("QA Font", "assets/qa.woff2");
  const urls = face.urls.map((url) => url.toString());
  expect(urls[0]).toBe(
    new URL("/assets/qa.woff2", window.location.origin).toString(),
  );
  expect(urls.some((url) => url.startsWith("https://esm.sh/"))).toBe(
    !import.meta.env.PRIVATE_DRAW,
  );
});
