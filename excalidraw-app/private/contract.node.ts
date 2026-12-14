import { test } from "node:test";
import assert from "node:assert/strict";

import { ApiError, DrawApi, type Board } from "./api";
import { SaveQueue } from "./saveQueue";
import { prepareScene } from "./files";
const board = (revision: number): Board => ({
  id: "a",
  name: "Доска",
  revision,
  updatedAt: "2026-01-01",
  createdAt: "2026-01-01",
  scene: { elements: [], appState: {}, fileIds: [] },
});
const scene = { elements: [], appState: {}, fileIds: [] };
const me = {
  userId: "u",
  status: "approved" as const,
  isOwner: false,
  csrfToken: "csrf",
};
test("CAS uses current revision and follows changes during an in-flight save", async () => {
  const revisions: number[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queue = new SaveQueue(
    board(1),
    async (revision) => {
      revisions.push(revision);
      if (revisions.length === 1) {
        await gate;
      }
      return board(revision + 1);
    },
    () => {},
  );
  queue.change(scene);
  const saving = queue.flush();
  queue.change({ ...scene, elements: [{ id: "next" }] });
  release();
  await saving;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(revisions, [1, 2]);
  assert.equal(queue.board.revision, 3);
  assert.equal(queue.status, "idle");
  queue.dispose();
});
test("pending appears before request, disappears only after server ack", async () => {
  const statuses: string[] = [];
  let release!: () => void;
  const ack = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queue = new SaveQueue(
    board(1),
    async (revision) => {
      await ack;
      return board(revision + 1);
    },
    (status) => statuses.push(status),
  );
  assert.equal(queue.status, "idle");
  queue.change(scene);
  assert.equal(queue.status, "pending");
  const request = queue.flush();
  assert.equal(queue.status, "pending");
  assert.equal(queue.pending, true);
  release();
  await request;
  assert.equal(queue.status, "idle");
  assert.equal(queue.pending, false);
  assert.deepEqual(statuses, ["pending", "pending", "idle"]);
  queue.dispose();
});
test("409 freezes CAS and keeps unsaved revision", async () => {
  let calls = 0;
  const queue = new SaveQueue(
    board(1),
    async () => {
      calls++;
      throw new ApiError(409, "revision_conflict", 2);
    },
    () => {},
  );
  queue.change(scene);
  await queue.flush();
  await queue.flush();
  assert.equal(calls, 1);
  assert.equal(queue.board.revision, 1);
  assert.equal(queue.status, "conflict");
  assert.equal(queue.dirty, true);
  queue.change({ ...scene, elements: [{ id: "later" }] });
  assert.equal(queue.status, "conflict");
  await queue.flush();
  assert.equal(calls, 1);
  queue.dispose();
});
test("rename shares board CAS and refuses unsaved edits or conflicting revision", async () => {
  const queue = new SaveQueue(
    board(4),
    async (revision) => board(revision + 1),
    () => {},
  );
  queue.change(scene);
  let renameCalls = 0;
  await assert.rejects(
    queue.rename("Новое", async () => {
      renameCalls++;
      return board(5);
    }),
    /save_in_progress/,
  );
  assert.equal(renameCalls, 0);
  await queue.flush();
  const renamed = await queue.rename("Новое", async (revision, name) => {
    assert.equal(revision, 5);
    assert.equal(name, "Новое");
    return { ...board(6), name };
  });
  assert.equal(renamed.name, "Новое");
  assert.equal(queue.board.revision, 6);
  await assert.rejects(
    queue.rename("Ещё", async () => {
      throw new ApiError(409, "revision_conflict", 7);
    }),
    ApiError,
  );
  assert.equal(queue.status, "conflict");
  assert.equal(queue.pending, true);
  assert.equal(queue.board.revision, 6);
  queue.dispose();
});

test("network failure retains draft and revision for explicit retry", async () => {
  let calls = 0;
  const queue = new SaveQueue(
    board(1),
    async (revision) => {
      if (!calls++) {
        throw new Error("offline");
      }
      return board(revision + 1);
    },
    () => {},
  );
  queue.change(scene);
  await queue.flush();
  assert.equal(queue.status, "failed");
  assert.equal(queue.board.revision, 1);
  assert.equal(queue.pending, true);
  await queue.flush();
  assert.equal(queue.status, "idle");
  assert.equal(queue.board.revision, 2);
  queue.dispose();
});
test("API sends CSRF, expectedRevision and configured host-relative path", async () => {
  const previous = globalThis.fetch;
  let url = "";
  let options!: RequestInit;
  globalThis.fetch = async (input, init) => {
    url = String(input);
    options = init!;
    return new Response(JSON.stringify(board(2)), { status: 200 });
  };
  try {
    await new DrawApi(me).patch("a", 1, { scene });
    assert.equal(url, `${import.meta.env.BASE_URL}api/v1/draw/boards/a`);
    assert.equal(
      (options.headers as Record<string, string>)["X-Draw-CSRF"],
      "csrf",
    );
    assert.equal(JSON.parse(options.body as string).expectedRevision, 1);
    assert.equal(options.credentials, "same-origin");
  } finally {
    globalThis.fetch = previous;
  }
});
test("scene never persists image dataURL; uploads binary first", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  let count = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(Uint8Array.from([137, 80, 78, 71]), {
      headers: { "Content-Type": "image/png" },
    });
  try {
    const result = await prepareScene(
      {
        upload: async (blob: Blob) => {
          count++;
          assert.equal(blob.type, "image/png");
          return { id };
        },
      } as DrawApi,
      [{ id: "image", type: "image", fileId: id }] as never,
      { viewBackgroundColor: "#fff", openDialog: { token: "secret" } },
      {
        [id]: {
          id,
          mimeType: "image/png",
          dataURL: "data:image/png;base64,iVBORw==",
          created: 0,
        },
      } as never,
      new Map(),
    );
    assert.equal(count, 1);
    assert.deepEqual(result.fileIds, [id]);
    assert.equal((result.elements[0] as { fileId: string }).fileId, id);
    assert.equal(JSON.stringify(result).includes("data:image"), false);
    assert.equal(JSON.stringify(result).includes("secret"), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("API exposes 409 without silently retrying", async () => {
  const previous = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(
      JSON.stringify({ error: "revision_conflict", currentRevision: 7 }),
      { status: 409 },
    );
  };
  try {
    await assert.rejects(
      new DrawApi(me).patch("a", 1, { scene }),
      (error: unknown) =>
        error instanceof ApiError &&
        error.status === 409 &&
        error.currentRevision === 7,
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = previous;
  }
});
test("file upload sends raw bytes and CSRF, read uses no-store", async () => {
  const previous = globalThis.fetch;
  const captured: Array<[string, RequestInit]> = [];
  globalThis.fetch = async (input, init) => {
    captured.push([String(input), init!]);
    return captured.length === 1
      ? new Response(
          JSON.stringify({ id: "file", mimeType: "image/png", size: 2 }),
          { status: 201 },
        )
      : new Response(new Uint8Array([1, 2]), {
          headers: { "Content-Type": "image/png" },
        });
  };
  try {
    const client = new DrawApi(me);
    await client.upload(
      new Blob([new Uint8Array([1, 2])], { type: "image/png" }),
    );
    const content = await client.file("file");
    assert.equal(
      captured[0][0],
      `${import.meta.env.BASE_URL}api/v1/draw/files`,
    );
    assert.equal(
      (captured[0][1].headers as Record<string, string>)["X-Draw-CSRF"],
      "csrf",
    );
    assert.ok(captured[0][1].body instanceof Blob);
    assert.equal(captured[1][1].cache, "no-store");
    assert.equal(content.size, 2);
  } finally {
    globalThis.fetch = previous;
  }
});
