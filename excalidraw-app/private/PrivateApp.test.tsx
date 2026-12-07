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
  Excalidraw: ({
    children,
    theme,
    onThemeChange,
    onChange,
  }: {
    children: React.ReactNode;
    theme: string;
    onThemeChange: (theme: "light" | "dark") => void;
    onChange: (
      elements: never[],
      state: { viewBackgroundColor: string },
      files: {},
    ) => void;
  }) => (
    <div data-testid="editor" data-theme={theme}>
      Редактор
      <button
        onClick={() => onThemeChange(theme === "light" ? "dark" : "light")}
      >
        Сменить тему
      </button>
      <button
        onClick={() => {
          onChange([], { viewBackgroundColor: "#fff" }, {});
          onChange([], { viewBackgroundColor: "#eee" }, {});
        }}
      >
        Изменить сцену
      </button>
      {children}
    </div>
  ),
  MainMenu: Object.assign(
    ({ children }: { children: React.ReactNode }) => <nav>{children}</nav>,
    {
      Group: ({
        title,
        children,
      }: {
        title: string;
        children: React.ReactNode;
      }) => (
        <section>
          <h2>{title}</h2>
          {children}
        </section>
      ),
      Item: ({
        children,
        onSelect,
      }: {
        children: React.ReactNode;
        onSelect: () => void;
      }) => <button onClick={onSelect}>{children}</button>,
      ItemLink: ({
        children,
        ...props
      }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
        <a target="_blank" {...props}>
          {children}
        </a>
      ),
      ItemCustom: ({ children }: { children: React.ReactNode }) => (
        <div>{children}</div>
      ),
      Separator: () => <hr />,
      DefaultItems: {
        SaveAsImage: () => null,
        SearchMenu: () => null,
        Help: () => null,
        Socials: () => null,
        ToggleTheme: () => null,
        ChangeCanvasBackground: () => null,
      },
    },
  ),
}));
vi.mock("@excalidraw/excalidraw/data/blob", () => ({
  loadLibraryFromBlob: vi.fn(),
}));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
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
  expect(screen.queryByText(/Заявки:/)).toBeNull();
  expect(
    (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.some(([url]) =>
      String(url).endsWith("/admin/requests"),
    ),
  ).toBe(false);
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
test("inline rename updates the same board with CAS; requests only for owner", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  let board = {
    id,
    name: "Исходная",
    revision: 3,
    updatedAt: "2026-01-01",
    createdAt: "2026-01-01",
    scene: { elements: [], appState: {}, fileIds: [] },
  };
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/me")) {
        return new Response(
          JSON.stringify({
            userId: "owner",
            status: "approved",
            isOwner: true,
            csrfToken: "csrf",
          }),
        );
      }
      if (url.endsWith("/admin/requests")) {
        return new Response(JSON.stringify({ items: [{}, {}], count: 53 }));
      }
      if (url.endsWith("/boards")) {
        return new Response(JSON.stringify({ items: [board] }));
      }
      if (url.endsWith(`/boards/${id}`)) {
        if (init?.method === "PATCH") {
          const change = JSON.parse(init.body as string);
          expect(change).toEqual({ expectedRevision: 3, name: "Новое имя" });
          expect((init.headers as Record<string, string>)["X-Draw-CSRF"]).toBe(
            "csrf",
          );
          board = { ...board, name: change.name, revision: 4 };
        }
        return new Response(JSON.stringify(board));
      }
      throw new Error(url);
    }),
  );
  render(<PrivateApp />);
  await screen.findByText("Исходная");
  fireEvent.click(screen.getByText("Открыть"));
  await screen.findByTestId("editor");
  const admin = await screen.findByRole("link", { name: "Заявки: 53" });
  expect(admin.getAttribute("href")).toBe("/admin");
  expect(admin.tabIndex).toBe(0);
  admin.focus();
  expect(document.activeElement).toBe(admin);
  fireEvent.keyDown(admin, { key: "Enter" });
  fireEvent.click(screen.getByText("Сменить тему"));
  expect(screen.getByTestId("editor").getAttribute("data-theme")).toBe("dark");
  expect(document.documentElement.dataset.privateTheme).toBe("dark");
  expect(localStorage.getItem("private-draw-theme")).toBe("dark");
  fireEvent.click(screen.getByText("К списку досок"));
  expect(document.documentElement.dataset.privateTheme).toBe("dark");
  fireEvent.click(await screen.findByText("Открыть"));
  await screen.findByTestId("editor");
  expect(screen.getByTestId("editor").getAttribute("data-theme")).toBe("dark");
  fireEvent.click(screen.getByRole("button", { name: "Переименовать доску" }));
  fireEvent.keyDown(screen.getByRole("textbox", { name: "Название доски" }), {
    key: "Escape",
  });
  expect(screen.queryByRole("textbox", { name: "Название доски" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Переименовать доску" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Название доски" }), {
    target: { value: " Новое имя " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
  await screen.findByText("Новое имя");
  expect(calls.filter(({ init }) => init?.method === "PATCH")).toHaveLength(1);
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  fireEvent.click(screen.getByText("Изменить сцену"));
  fireEvent.click(screen.getByText("К списку досок"));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("editor")).toBeTruthy();
  fireEvent.click(screen.getByRole("link", { name: "Заявки: 53" }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId("editor")).toBeTruthy();
  expect(
    calls.filter(({ url }) => url.endsWith("/admin/requests")),
  ).toHaveLength(1);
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
