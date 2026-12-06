import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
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
export function PrivateApp() {
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [access, setAccess] = useState("Проверяем доступ…");
  const [items, setItems] = useState<Summary[]>([]);
  const [open, setOpen] = useState<OpenBoard | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<SaveStatus>("Сохранено");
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
      }
      userId.current = next.userId;
      setIdentity(next);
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
  const back = () => {
    if (
      queue.current?.dirty &&
      !window.confirm("Есть несохранённые изменения. Выйти без сохранения?")
    ) {
      return;
    }
    clear();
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
      <header>
        <strong>{open ? open.board.name : "Мои доски"}</strong>
        {open && (
          <>
            <span
              role="status"
              className={status === "Сохранено" ? "" : "warning"}
            >
              {status}
            </span>
            {status === "Не сохранено" && (
              <button onClick={() => void queue.current?.flush()}>
                Повторить сохранение
              </button>
            )}
            {status === "Конфликт версий" && (
              <button
                onClick={() => {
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
              </button>
            )}
            <label>
              Импорт .excalidrawlib{" "}
              <input
                type="file"
                accept=".excalidrawlib"
                onChange={(event) => void importLibrary(event)}
              />
            </label>
            <a
              className="library-catalog-link"
              href="https://libraries.excalidraw.com/"
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              Каталог библиотек ↗
            </a>
            <button onClick={back}>К списку</button>
          </>
        )}
        <button onClick={() => void check()}>Проверить доступ</button>
      </header>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {open ? (
        <div className="editor" key={open.board.id}>
          <Excalidraw
            langCode="ru-RU"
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
          />
        </div>
      ) : (
        <main>
          <h1>Мои доски</h1>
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
          <ul>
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
