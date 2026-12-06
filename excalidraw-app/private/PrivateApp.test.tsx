// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { PrivateApp } from "./PrivateApp";
import { restoreFiles } from "./files";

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
  current = "bob";
  fireEvent.click(screen.getByText("Проверить доступ"));
  await waitFor(() => {
    expect(screen.queryByTestId("editor")).toBeNull();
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
