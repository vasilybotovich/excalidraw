import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { Excalidraw, MainMenu } from "@excalidraw/excalidraw";
import { loadLibraryFromBlob } from "@excalidraw/excalidraw/data/blob";

import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  BinaryFiles,
  AppState,
} from "@excalidraw/excalidraw/types";
import type { OrderedExcalidrawElement } from "@excalidraw/element/types";

import {
  ApiError,
  DrawApi,
  type Board,
  type Identity,
  type Scene,
  type Summary,
} from "./api";
import { restoreFiles, prepareScene } from "./files";
import { SaveQueue, type SaveStatus } from "./saveQueue";

const message = (error: unknown) =>
  error instanceof ApiError
    ? (
        {
          401: "Сессия истекла",
          403: "Нет доступа",
          404: "Доска не найдена",
          409: "Конфликт версий",
          413: "Слишком большой файл",
          429: "Слишком много запросов",
          503: "Сервис временно недоступен",
        } as Record<number, string>
      )[error.status] || "Ошибка запроса"
    : "Сеть недоступна или запрос не выполнен";
type OpenBoard = { board: Board; files: BinaryFiles };
type Theme = "light" | "dark";
const themeKey = "private-draw-theme";
const initialTheme = (): Theme => {
  try {
    const saved = window.localStorage.getItem(themeKey);
    if (saved === "light" || saved === "dark") {
      return saved;
    }
  } catch {
    /* Storage can be disabled. */
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
};
export function PrivateApp() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const changeTheme = (next: Theme | "system") => {
    const resolved =
      next === "system"
        ? window.matchMedia?.("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : next;
    setTheme(resolved);
    try {
      window.localStorage.setItem(themeKey, resolved);
    } catch {
      /* Storage can be disabled. */
    }
  };
  useEffect(() => {
    document.documentElement.dataset.privateTheme = theme;
    return () => {
      delete document.documentElement.dataset.privateTheme;
    };
  }, [theme]);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [access, setAccess] = useState("Проверяем доступ…");
  const [items, setItems] = useState<Summary[]>([]);
  const [open, setOpen] = useState<OpenBoard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<SaveStatus>("Сохранено");
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [requestCount, setRequestCount] = useState<number | null>(null);
  const libraryInput = useRef<HTMLInputElement | null>(null);
  const editor = useRef<ExcalidrawImperativeAPI | null>(null);
  const queue = useRef<SaveQueue | null>(null);
  const files = useRef<BinaryFiles>({});
  const uploaded = useRef(new Map<string, string>());
  const signature = useRef("");
  const generation = useRef(0);
  const userId = useRef<string | null>(null);
  const firstChange = useRef(false);
  const checkSequence = useRef(0);
  const api = useMemo(
    () => (identity?.status === "approved" ? new DrawApi(identity) : null),
    [identity],
  );
  const clear = useCallback(() => {
    generation.current++;
    queue.current?.dispose();
    queue.current = null;
    editor.current = null;
    files.current = {};
    uploaded.current.clear();
    signature.current = "";
    firstChange.current = false;
    setOpen(null);
    setItems([]);
    setStatus("Сохранено");
    setRenaming(false);
  }, []);
  const check = useCallback(async () => {
    const request = ++checkSequence.current;
    try {
      const next = await DrawApi.me();
      if (request !== checkSequence.current) {
        return;
      }
      if (
        userId.current &&
        (userId.current !== next.userId || next.status !== "approved")
      ) {
        clear();
        setRequestCount(null);
      }
      userId.current = next.userId;
      setIdentity(next);
      if (next.status !== "approved" || !next.isOwner) {
        setRequestCount(null);
      }
      setAccess(
        next.status === "approved"
          ? ""
          : next.status === "pending"
          ? "Доступ ожидает одобрения"
          : "Доступ отозван",
      );
    } catch (e) {
      if (request !== checkSequence.current) {
        return;
      }
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        clear();
        userId.current = null;
        setIdentity(null);
        setAccess(message(e));
      } else {
        setError("Не удалось проверить доступ: сеть недоступна");
        if (!userId.current) {
          setAccess("Сеть недоступна");
        }
      }
    }
  }, [clear]);
  useEffect(() => {
    void check();
    const timer = setInterval(() => {
      void check();
    }, 30_000);
    return () => {
      clearInterval(timer);
      queue.current?.dispose();
    };
  }, [check]);
  const loadList = useCallback(
    async (client: DrawApi) => {
      const current = generation.current;
      try {
        const result = await client.list();
        if (
          current !== generation.current ||
          userId.current !== client.identity.userId
        ) {
          return;
        }
        setItems(result.items);
        setError("");
      } catch (e) {
        if (
          current !== generation.current ||
          userId.current !== client.identity.userId
        ) {
          return;
        }
        setError(message(e));
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          void check();
        }
      }
    },
    [check],
  );
  useEffect(() => {
    if (api && !open) {
      void loadList(api);
    }
  }, [api, open, loadList]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(message(e));
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        void check();
      }
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (!api?.identity.isOwner) {
      return;
    }
    let active = true;
    void api
      .requests()
      .then(({ count }) => {
        if (active && userId.current === api.identity.userId) {
          setRequestCount(count);
        }
      })
      .catch(() => {
        if (active) {
          setRequestCount(null);
        }
      });
    return () => {
      active = false;
    };
  }, [api]);
  const openBoard = async (client: DrawApi, id: string) => {
    const current = ++generation.current;
    const board = await client.get(id);
    const binary = await restoreFiles(client, board.scene);
    if (current !== generation.current) {
      return;
    }
    queue.current?.dispose();
    files.current = binary;
    uploaded.current.clear();
    for (const id of board.scene.fileIds) {
      uploaded.current.set(id, id);
    }
    firstChange.current = true;
    signature.current = "";
    const save = new SaveQueue(
      board,
      async (revision, scene) => {
        const prepared = await prepareScene(
          client,
          scene.elements as OrderedExcalidrawElement[],
          scene.appState,
          files.current,
          uploaded.current,
        );
        try {
          return await client.patch(id, revision, { scene: prepared });
        } catch (e) {
          if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
            void check();
          }
          throw e;
        }
      },
      setStatus,
    );
    queue.current = save;
    setOpen({ board, files: binary });
  };
  const mayLeave = () =>
    !queue.current?.pending ||
    window.confirm(
      "Сохранение ещё не завершено. Выйти без сохранения изменений?",
    );
  const back = () => {
    if (!mayLeave()) {
      return;
    }
    clear();
  };
  const renameBoard = async () => {
    if (!open || !api || !queue.current) {
      return;
    }
    const name = nameDraft.trim();
    if (name.length < 1 || name.length > 120) {
      setError("Название: от 1 до 120 символов");
      return;
    }
    if (name === open.board.name) {
      setRenaming(false);
      return;
    }
    const current = generation.current;
    const save = queue.current;
    setBusy(true);
    setError("");
    try {
      const board = await save.rename(name, (revision, value) =>
        api.patch(open.board.id, revision, { name: value }),
      );
      if (current === generation.current && queue.current === save) {
        setOpen((previous) => (previous ? { ...previous, board } : previous));
        setRenaming(false);
      }
    } catch (e) {
      if (current === generation.current) {
        setError(
          e instanceof Error && e.message === "save_in_progress"
            ? "Дождитесь сохранения доски и повторите переименование"
            : message(e),
        );
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          void check();
        }
      }
    } finally {
      setBusy(false);
    }
  };
  const change = (
    elements: readonly OrderedExcalidrawElement[],
    state: AppState,
    binary: BinaryFiles,
  ) => {
    if (!queue.current || !open) {
      return;
    }
    files.current = binary;
    const appState = {
      viewBackgroundColor: state.viewBackgroundColor,
      gridSize: state.gridSize,
      gridStep: state.gridStep,
    };
    const scene: Scene = {
      elements: JSON.parse(JSON.stringify(elements)),
      appState,
      fileIds: [],
    };
    const next = JSON.stringify([
      scene.elements,
      appState,
      Object.keys(binary),
    ]);
    if (firstChange.current) {
      firstChange.current = false;
      signature.current = next;
      return;
    }
    if (next !== signature.current) {
      signature.current = next;
      queue.current.change(scene);
    }
  };
  const importLibrary = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !editor.current) {
      return;
    }
    try {
      await editor.current.updateLibrary({
        libraryItems: await loadLibraryFromBlob(file),
        merge: true,
      });
      setError("");
    } catch {
      setError("Не удалось импортировать .excalidrawlib");
    }
    event.target.value = "";
  };
  if (!identity || identity.status !== "approved" || !api) {
    return (
      <main>
        <h1>Мои доски</h1>
        <p role="status">{access}</p>
        <button onClick={() => void check()}>Проверить ещё раз</button>
      </main>
    );
  }
  return (
    <>
      {!open && (
        <header>
          <strong>Мои доски</strong>
          <button onClick={() => void check()}>Проверить доступ</button>
        </header>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {open ? (
        <div className="editor" key={open.board.id}>
          <Excalidraw
            langCode="ru-RU"
            theme={theme}
            onThemeChange={changeTheme}
            initialData={{
              elements: open.board.scene
                .elements as ExcalidrawInitialDataState["elements"],
              appState: open.board.scene
                .appState as ExcalidrawInitialDataState["appState"],
              files: open.files,
            }}
            onExcalidrawAPI={(value) => {
              editor.current = value;
            }}
            onChange={change}
            UIOptions={{
              canvasActions: {
                loadScene: false,
                saveToActiveFile: false,
                saveAsImage: true,
              },
            }}
          >
            <MainMenu>
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.DefaultItems.SearchMenu />
              <MainMenu.DefaultItems.Help />
              <MainMenu.Separator />
              <MainMenu.Group title="Excalidraw links">
                <MainMenu.DefaultItems.Socials />
              </MainMenu.Group>
              <MainMenu.Separator />
              <MainMenu.Group title="Мои доски">
                <MainMenu.ItemCustom className="private-menu-name">
                  {renaming ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void renameBoard();
                      }}
                    >
                      <input
                        autoFocus
                        aria-label="Название доски"
                        maxLength={120}
                        value={nameDraft}
                        onChange={(event) => setNameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.stopPropagation();
                            setRenaming(false);
                          }
                        }}
                      />
                      <button type="submit" disabled={busy}>
                        Сохранить
                      </button>
                      <button type="button" onClick={() => setRenaming(false)}>
                        Отмена
                      </button>
                    </form>
                  ) : (
                    <>
                      <strong title={open.board.name}>{open.board.name}</strong>
                      <button
                        type="button"
                        aria-label="Переименовать доску"
                        onClick={() => {
                          setNameDraft(
                            queue.current?.board.name ?? open.board.name,
                          );
                          setRenaming(true);
                        }}
                      >
                        ✎
                      </button>
                    </>
                  )}
                </MainMenu.ItemCustom>
                <MainMenu.ItemCustom className="private-menu-status">
                  <span
                    role="status"
                    className={status === "Сохранено" ? "" : "warning"}
                  >
                    {status}
                  </span>
                </MainMenu.ItemCustom>
                {status === "Не сохранено" && (
                  <MainMenu.Item onSelect={() => void queue.current?.flush()}>
                    Повторить сохранение
                  </MainMenu.Item>
                )}
                {status === "Конфликт версий" && (
                  <MainMenu.Item
                    onSelect={() => {
                      if (
                        window.confirm(
                          "Отбросить несохранённый черновик и загрузить версию с сервера?",
                        )
                      ) {
                        const id = open.board.id;
                        clear();
                        void run(() => openBoard(api, id));
                      }
                    }}
                  >
                    Загрузить с сервера
                  </MainMenu.Item>
                )}
                <MainMenu.Item onSelect={back}>К списку досок</MainMenu.Item>
                <MainMenu.Item onSelect={() => libraryInput.current?.click()}>
                  Импорт .excalidrawlib
                </MainMenu.Item>
                <MainMenu.ItemLink
                  href="https://libraries.excalidraw.com/"
                  rel="noreferrer"
                  referrerPolicy="no-referrer"
                >
                  Каталог библиотек ↗
                </MainMenu.ItemLink>
                {identity.isOwner && (
                  <MainMenu.ItemCustom className="private-menu-status">
                    <a
                      href={`${import.meta.env.BASE_URL}admin`}
                      onClick={(event) => {
                        if (!mayLeave()) {
                          event.preventDefault();
                        }
                      }}
                    >
                      Заявки: {requestCount ?? "—"}
                    </a>
                  </MainMenu.ItemCustom>
                )}
                <MainMenu.Item onSelect={() => void check()}>
                  Проверить доступ
                </MainMenu.Item>
              </MainMenu.Group>
              <MainMenu.Separator />
              <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
            </MainMenu>
          </Excalidraw>
          <input
            ref={libraryInput}
            className="private-library-input"
            aria-label="Файл библиотеки"
            type="file"
            accept=".excalidrawlib"
            onChange={(event) => void importLibrary(event)}
          />
        </div>
      ) : (
        <main>
          <h1>Мои доски</h1>
          <p className="catalog-intro">
            Ваше пространство для идей и набросков.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem(
                "boardName",
              ) as HTMLInputElement;
              const name = input.value.trim();
              if (name.length < 1 || name.length > 120) {
                setError("Название: от 1 до 120 символов");
                return;
              }
              void run(async () => {
                const created = await api.create(name);
                input.value = "";
                await loadList(api);
                await openBoard(api, created.id);
              });
            }}
          >
            <input
              name="boardName"
              maxLength={120}
              placeholder="Название доски"
              required
            />
            <button disabled={busy}>Создать доску</button>
          </form>
          {!items.length && (
            <p role="status">Пока нет досок. Создайте первую выше.</p>
          )}
          <ul className="board-list">
            {items.map((item) => (
              <li key={item.id}>
                <span>{item.name}</span>
                <button
                  disabled={busy}
                  onClick={() => void run(() => openBoard(api, item.id))}
                >
                  Открыть
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    const name = window
                      .prompt("Новое название", item.name)
                      ?.trim();
                    if (name && name.length <= 120) {
                      void run(async () => {
                        await api.patch(item.id, item.revision, { name });
                        await loadList(api);
                      });
                    }
                  }}
                >
                  Переименовать
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        "Удалить доску без возможности восстановления?",
                      )
                    ) {
                      void run(async () => {
                        await api.remove(item.id, item.revision);
                        await loadList(api);
                      });
                    }
                  }}
                >
                  Удалить
                </button>
              </li>
            ))}
          </ul>
        </main>
      )}
    </>
  );
}
