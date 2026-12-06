// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { PrivateApp } from "./PrivateApp";
import { prepareScene, restoreFiles } from "./files";

import { DrawApi } from "./api";

vi.mock("@excalidraw/excalidraw", () => ({
  Excalidraw: () => <div data-testid="editor">Редактор</div>,
}));
vi.mock("@excalidraw/excalidraw/data/blob", () => ({
  loadLibraryFromBlob: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
test("account change removes old scene before showing new boards", async () => {
  let current = "alice";
  const board = {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Личная",
    revision: 1,
    updatedAt: "2026-01-01",
    createdAt: "2026-01-01",
    scene: { elements: [], appState: {}, fileIds: [] },
  };
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (input.endsWith("/me")) {
        return json({
          userId: current,
          status: "approved",
          csrfToken: "csrf",
          isOwner: false,
        });
      }
      if (input.endsWith("/boards")) {
        return json({ items: current === "alice" ? [board] : [] });
      }
      if (input.endsWith(`/boards/${board.id}`)) {
        return json(board);
      }
      throw new Error(`Unexpected request ${input}`);
    }),
  );
  render(<PrivateApp />);
  await screen.findByText("Личная");
  fireEvent.click(screen.getByText("Открыть"));
  await screen.findByTestId("editor");
  const catalog = screen.getByRole("link", { name: /Каталог библиотек/ });
  expect(catalog.getAttribute("href")).toBe(
    "https://libraries.excalidraw.com/",
  );
  expect(catalog.getAttribute("target")).toBe("_blank");
  expect(catalog.getAttribute("rel")).toContain("noreferrer");
  expect(catalog.getAttribute("href")).not.toContain(board.id);
  current = "bob";
  fireEvent.click(screen.getByText("Проверить доступ"));
  await waitFor(() => {
    expect(screen.queryByTestId("editor")).toBeNull();
    expect(
      screen.queryByRole("link", { name: /Каталог библиотек/ }),
    ).toBeNull();
    expect(screen.queryByText("Личная")).toBeNull();
  });
});

test("pending account never requests boards", async () => {
  const fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          userId: "pending",
          status: "pending",
          csrfToken: "csrf",
          isOwner: false,
        }),
        { status: 200 },
      ),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(<PrivateApp />);
  await screen.findByText("Доступ ожидает одобрения");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("editor")).toBeNull();
});
test("protected image bytes restore as Excalidraw BinaryFiles", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const client = new DrawApi({
    userId: "u",
    status: "approved",
    isOwner: false,
    csrfToken: "csrf",
  });
  vi.spyOn(client, "file").mockResolvedValue(
    new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
  );
  const binary = await restoreFiles(client, {
    elements: [],
    appState: {},
    fileIds: [id],
  });
  expect(
    binary[id as keyof typeof binary].dataURL.startsWith(
      "data:image/png;base64,",
    ),
  ).toBe(true);
});

test("deleting an uploaded image removes its tombstone and file reference", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const api = new DrawApi({
    userId: "u",
    status: "approved",
    isOwner: false,
    csrfToken: "csrf",
  });
  const upload = vi
    .spyOn(api, "upload")
    .mockResolvedValue({ id, mimeType: "image/png", size: 8 });
  const localId = "image-before-upload";
  const files = {
    [localId]: {
      id: localId,
      mimeType: "image/png",
      dataURL: "data:image/png;base64,iVBORw0KGgo=",
      created: Date.now(),
    },
  } as unknown as Parameters<typeof prepareScene>[3];
  const live = [
    { id: "element", type: "image", fileId: localId, isDeleted: false },
  ] as unknown as Parameters<typeof prepareScene>[1];
  const uploaded = new Map<string, string>();
  const inserted = await prepareScene(api, live, {}, files, uploaded);
  expect(inserted.fileIds).toEqual([id]);
  expect(upload).toHaveBeenCalledTimes(1);
  const deleted = [
    { id: "element", type: "image", fileId: localId, isDeleted: true },
  ] as unknown as Parameters<typeof prepareScene>[1];
  const saved = await prepareScene(api, deleted, {}, files, uploaded);
  expect(saved.elements).toEqual([]);
  expect(saved.fileIds).toEqual([]);
  expect(upload).toHaveBeenCalledTimes(1);
});

test("private entrypoint loads local font base without inline script", () => {
  const dir = existsSync(join(process.cwd(), "private/index.html"))
    ? join(process.cwd(), "private")
    : join(process.cwd(), "excalidraw-app/private");
  const html = readFileSync(join(dir, "index.html"), "utf8");
  const entry = readFileSync(join(dir, "main.tsx"), "utf8");
  expect(html).not.toMatch(/<script(?![^>]*src=)[^>]*>/i);
  expect(entry).toContain(
    "window.EXCALIDRAW_ASSET_PATH = import.meta.env.BASE_URL",
  );
  expect(entry.indexOf("EXCALIDRAW_ASSET_PATH")).toBeLessThan(
    entry.indexOf('import("./PrivateApp")'),
  );
});
