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
  HamburgerMenuIcon,
  CloseIcon,
  ExternalLinkIcon,
  file,
  LibraryIcon,
  LoadIcon,
  RetryIcon,
  save,
  warning,
  usersIcon,
  MoonIcon,
  PlusIcon,
  pencilIcon,
  SunIcon,
  TrashIcon,
  eyeIcon,
} from "../../packages/excalidraw/components/icons";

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
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [requestCount, setRequestCount] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [catalogName, setCatalogName] = useState("");
  const [confirmation, setConfirmation] = useState<{
    title: string;
    action: () => void;
  } | null>(null);
  const menuButton = useRef<HTMLButtonElement | null>(null);
  const boardRenameTrigger = useRef<HTMLButtonElement | null>(null);
  const catalogRenameTrigger = useRef<HTMLButtonElement | null>(null);
  const cancelBoardRename = () => {
    setRenaming(false);
    setTimeout(() => boardRenameTrigger.current?.focus(), 0);
  };
  const cancelCatalogRename = () => {
    setEditingId(null);
    setTimeout(() => catalogRenameTrigger.current?.focus(), 0);
  };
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
    setStatus("idle");
    setRenaming(false);
    setMenuOpen(false);
    setEditingId(null);
    setConfirmation(null);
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
  const leaveWhenReady = (action: () => void) => {
    if (queue.current?.pending) {
      setConfirmation({
        title: "Сохранение ещё не завершено. Выйти без сохранения изменений?",
        action,
      });
    } else {
      action();
    }
  };
  const back = () => {
    leaveWhenReady(clear);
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
        setTimeout(() => boardRenameTrigger.current?.focus(), 0);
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
        <div className="catalog-header">
          <div className="catalog-menu-wrap">
            <button
              ref={menuButton}
              type="button"
              className="catalog-menu-toggle dropdown-menu-button main-menu-trigger"
              aria-label="Открыть меню"
              title="Меню"
              aria-expanded={menuOpen}
              aria-controls="catalog-navigation"
              onClick={() => setMenuOpen((value) => !value)}
            >
              {HamburgerMenuIcon}
              {identity.isOwner &&
                requestCount !== null &&
                requestCount > 0 && (
                  <span className="pending-dot" aria-hidden="true" />
                )}
            </button>
            {menuOpen && (
              <nav
                id="catalog-navigation"
                className="catalog-menu"
                aria-label="Меню досок"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setMenuOpen(false);
                    menuButton.current?.focus();
                  }
                }}
              >
                <a
                  href={import.meta.env.BASE_URL}
                  onClick={() => setMenuOpen(false)}
                >
                  Мои доски
                </a>
                {identity.isOwner && (
                  <a href={`${import.meta.env.BASE_URL}admin`}>
                    Заявки: {requestCount ?? "—"}
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    changeTheme(theme === "light" ? "dark" : "light");
                    setMenuOpen(false);
                    menuButton.current?.focus();
                  }}
                >
                  {theme === "light" ? MoonIcon : SunIcon}
                  {theme === "light" ? "Тёмная тема" : "Светлая тема"}
                </button>
                <form
                  method="post"
                  action={`${import.meta.env.BASE_URL}auth/logout`}
                >
                  <input type="hidden" name="csrf" value={identity.csrfToken} />
                  <button type="submit">Выйти</button>
                </form>
              </nav>
            )}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {open ? (
        <div className="editor" key={open.board.id} data-save-state={status}>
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
                    <span
                      className="private-menu-board-icon"
                      aria-hidden="true"
                    >
                      {file}
                    </span>
                  ) : null}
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
                            cancelBoardRename();
                          }
                        }}
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        aria-label="Сохранить название"
                        title="Сохранить"
                      >
                        {save}
                      </button>
                      <button
                        type="button"
                        aria-label="Отменить переименование"
                        title="Отмена"
                        onClick={cancelBoardRename}
                      >
                        {CloseIcon}
                      </button>
                    </form>
                  ) : (
                    <>
                      <span
                        className="private-menu-board-icon"
                        aria-hidden="true"
                      >
                        {file}
                      </span>
                      <strong title={open.board.name}>{open.board.name}</strong>
                      <button
                        type="button"
                        ref={boardRenameTrigger}
                        aria-label="Переименовать доску"
                        onClick={() => {
                          setNameDraft(
                            queue.current?.board.name ?? open.board.name,
                          );
                          setRenaming(true);
                        }}
                      >
                        {pencilIcon}
                      </button>
                    </>
                  )}
                </MainMenu.ItemCustom>
                {status !== "idle" && (
                  <MainMenu.ItemCustom className="private-menu-status">
                    <span
                      role="status"
                      className={status === "pending" ? "" : "warning"}
                    >
                      {status === "pending"
                        ? "Сохранение…"
                        : status === "conflict"
                        ? "Конфликт версий — изменения не сохранены"
                        : "Не сохранено"}
                    </span>
                  </MainMenu.ItemCustom>
                )}
                {status === "failed" && (
                  <MainMenu.Item
                    icon={RetryIcon}
                    onSelect={() => void queue.current?.flush()}
                  >
                    Повторить сохранение
                  </MainMenu.Item>
                )}
                {status === "conflict" && (
                  <MainMenu.Item
                    icon={warning}
                    onSelect={() => {
                      setConfirmation({
                        title:
                          "Отбросить несохранённый черновик и загрузить версию с сервера?",
                        action: () => {
                          const id = open.board.id;
                          clear();
                          void run(() => openBoard(api, id));
                        },
                      });
                    }}
                  >
                    Загрузить с сервера
                  </MainMenu.Item>
                )}
                <MainMenu.Item icon={LoadIcon} onSelect={back}>
                  К списку досок
                </MainMenu.Item>
                <MainMenu.Item
                  icon={LibraryIcon}
                  onSelect={() => libraryInput.current?.click()}
                >
                  Импорт .excalidrawlib
                </MainMenu.Item>
                <MainMenu.ItemLink
                  icon={ExternalLinkIcon}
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
                        if (queue.current?.pending) {
                          event.preventDefault();
                          const href = event.currentTarget.href;
                          leaveWhenReady(() => window.location.assign(href));
                        }
                      }}
                    >
                      {usersIcon} Заявки: {requestCount ?? "—"}
                    </a>
                  </MainMenu.ItemCustom>
                )}
                <MainMenu.Item icon={RetryIcon} onSelect={() => void check()}>
                  Проверить доступ
                </MainMenu.Item>
              </MainMenu.Group>
              <MainMenu.Separator />
              <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
              <MainMenu.ItemCustom>
                <form
                  method="post"
                  action={`${import.meta.env.BASE_URL}auth/logout`}
                >
                  <input type="hidden" name="csrf" value={identity.csrfToken} />
                  <button type="submit">Выйти</button>
                </form>
              </MainMenu.ItemCustom>
              <MainMenu.DefaultItems.ChangeCanvasBackground />
            </MainMenu>
          </Excalidraw>
          <span
            className="private-sr-only"
            aria-live="polite"
            aria-atomic="true"
          >
            {status === "pending"
              ? "Сохранение…"
              : status === "failed"
              ? "Изменения не сохранены. Откройте меню для повтора."
              : status === "conflict"
              ? "Конфликт версий. Изменения не сохранены."
              : ""}
          </span>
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
        <main className="catalog">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = catalogName.trim();
              if (name.length < 1 || name.length > 120) {
                setError("Название: от 1 до 120 символов");
                return;
              }
              void run(async () => {
                const created = await api.create(name);
                setCatalogName("");
                await loadList(api);
                await openBoard(api, created.id);
              });
            }}
          >
            <input
              name="boardName"
              aria-label="Название новой доски"
              value={catalogName}
              onChange={(event) => setCatalogName(event.target.value)}
              maxLength={120}
              placeholder="Название доски"
              required
            />
            <button
              className="catalog-icon create-button"
              aria-label="Создать доску"
              title="Создать доску"
              disabled={busy}
            >
              {PlusIcon}
            </button>
          </form>
          {!items.length && (
            <p role="status">Пока нет досок. Создайте первую выше.</p>
          )}
          <ul className="board-list">
            {items.map((item) => (
              <li key={item.id}>
                {editingId === item.id ? (
                  <form
                    className="catalog-rename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const name = nameDraft.trim();
                      if (!name || name.length > 120) {
                        setError("Название: от 1 до 120 символов");
                        return;
                      }
                      if (name === item.name) {
                        setEditingId(null);
                        return;
                      }
                      void run(async () => {
                        await api.patch(item.id, item.revision, { name });
                        setEditingId(null);
                        await loadList(api);
                        setTimeout(
                          () => catalogRenameTrigger.current?.focus(),
                          0,
                        );
                      });
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={`Новое название: ${item.name}`}
                      maxLength={120}
                      value={nameDraft}
                      onChange={(event) => setNameDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          cancelCatalogRename();
                        }
                      }}
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      aria-label="Сохранить название"
                      title="Сохранить"
                      className="catalog-icon rename-control"
                    >
                      {save}
                    </button>
                    <button
                      type="button"
                      aria-label="Отменить переименование"
                      title="Отмена"
                      className="catalog-icon rename-control"
                      onClick={cancelCatalogRename}
                    >
                      {CloseIcon}
                    </button>
                  </form>
                ) : (
                  <span>{item.name}</span>
                )}
                <div className="catalog-actions">
                  <button
                    className="catalog-icon"
                    aria-label={`Открыть: ${item.name}`}
                    title="Открыть"
                    disabled={busy}
                    onClick={() => void run(() => openBoard(api, item.id))}
                  >
                    {eyeIcon}
                  </button>
                  <button
                    className="catalog-icon"
                    aria-label={`Переименовать: ${item.name}`}
                    title="Переименовать"
                    disabled={busy}
                    onClick={(event) => {
                      catalogRenameTrigger.current = event.currentTarget;
                      setEditingId(item.id);
                      setNameDraft(item.name);
                    }}
                  >
                    {pencilIcon}
                  </button>
                  <button
                    className="catalog-icon destructive"
                    aria-label={`Удалить: ${item.name}`}
                    title="Удалить"
                    disabled={busy}
                    onClick={() => {
                      setConfirmation({
                        title: `Удалить «${item.name}» без возможности восстановления?`,
                        action: () =>
                          void run(async () => {
                            await api.remove(item.id, item.revision);
                            await loadList(api);
                          }),
                      });
                    }}
                  >
                    {TrashIcon}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </main>
      )}
      {confirmation && (
        <div className="private-dialog-backdrop">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="private-confirm-title"
            className="private-dialog"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setConfirmation(null);
              }
              if (event.key === "Tab") {
                const buttons = event.currentTarget.querySelectorAll("button");
                const first = buttons[0];
                const last = buttons[buttons.length - 1];
                if (
                  event.shiftKey &&
                  event.currentTarget.ownerDocument.activeElement === first
                ) {
                  event.preventDefault();
                  last?.focus();
                } else if (
                  !event.shiftKey &&
                  event.currentTarget.ownerDocument.activeElement === last
                ) {
                  event.preventDefault();
                  first?.focus();
                }
              }
            }}
          >
            <p id="private-confirm-title">{confirmation.title}</p>
            <div>
              <button
                autoFocus
                type="button"
                onClick={() => setConfirmation(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = confirmation.action;
                  setConfirmation(null);
                  action();
                }}
              >
                Подтвердить
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
