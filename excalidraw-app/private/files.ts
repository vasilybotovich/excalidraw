import type {
  BinaryFiles,
  BinaryFileData,
  DataURL,
} from "@excalidraw/excalidraw/types";
import type {
  OrderedExcalidrawElement,
  FileId,
} from "@excalidraw/element/types";

import type { DrawApi, Scene } from "./api";
const supported = new Set(["image/png", "image/jpeg", "image/webp"]);
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stateKeys = ["viewBackgroundColor", "gridSize", "gridStep"] as const;
export const dataUrlToBlob = async (value: string): Promise<Blob> => {
  if (!/^data:image\/(png|jpeg|webp);base64,/i.test(value)) {
    throw new Error("Недопустимый формат изображения");
  }
  const comma = value.indexOf(",");
  const mimeType = value.slice(5, value.indexOf(";"));
  const bytes = Uint8Array.from(atob(value.slice(comma + 1)), (char) =>
    char.charCodeAt(0),
  );
  return new Blob([bytes], { type: mimeType });
};
const blobToDataURL = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () =>
      reject(new Error("Не удалось прочитать изображение"));
    reader.readAsDataURL(blob);
  });
export async function restoreFiles(
  api: DrawApi,
  scene: Scene,
): Promise<BinaryFiles> {
  const entries = await Promise.all(
    scene.fileIds.map(async (id) => {
      if (!uuid.test(id)) {
        throw new Error("Некорректный ID файла");
      }
      const blob = await api.file(id);
      if (!supported.has(blob.type)) {
        throw new Error("Некорректный тип изображения");
      }
      return [
        id,
        {
          id: id as FileId,
          mimeType: blob.type as BinaryFileData["mimeType"],
          dataURL: (await blobToDataURL(blob)) as DataURL,
          created: Date.now(),
        },
      ] as const;
    }),
  );
  return Object.fromEntries(entries) as BinaryFiles;
}
export async function prepareScene(
  api: DrawApi,
  elements: readonly OrderedExcalidrawElement[],
  appState: Record<string, unknown>,
  files: BinaryFiles,
  uploaded: Map<string, string>,
): Promise<Scene> {
  const sceneElements = JSON.parse(
    JSON.stringify(elements.filter((element) => !element.isDeleted)),
  ) as Array<Record<string, unknown>>;
  const ids = new Set<string>();
  for (const element of sceneElements) {
    if (
      element.type !== "image" ||
      element.isDeleted ||
      typeof element.fileId !== "string"
    ) {
      continue;
    }
    const localId = element.fileId;
    // Only IDs restored from this board (or uploaded this session) are trusted.
    // Excalidraw may generate a UUID locally; its shape alone is not ownership.
    let id = uploaded.get(localId);
    if (!id) {
      const file = files[localId as FileId];
      if (!file) {
        throw new Error("Изображение отсутствует в редакторе");
      }
      const blob = await dataUrlToBlob(file.dataURL);
      if (!supported.has(blob.type) || blob.size > 2 * 1024 * 1024) {
        throw new Error("Изображение должно быть PNG, JPEG или WebP до 2 МиБ");
      }
      id = (await api.upload(blob)).id;
      if (!uuid.test(id)) {
        throw new Error("Некорректный ID загруженного файла");
      }
      uploaded.set(localId, id);
    }
    element.fileId = id;
    ids.add(id);
  }
  const safeState: Record<string, unknown> = {};
  for (const key of stateKeys) {
    if (appState[key] != null) {
      safeState[key] = appState[key];
    }
  }
  return { elements: sceneElements, appState: safeState, fileIds: [...ids] };
}
