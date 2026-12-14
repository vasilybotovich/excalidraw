/** v1 contract: site project/contracts/draw-api-v1.md. No authentication tokens are persisted. */
export type Summary = {
  id: string;
  name: string;
  revision: number;
  updatedAt: string;
};
export type Scene = {
  elements: unknown[];
  appState: Record<string, unknown>;
  fileIds: string[];
};
export type Board = Summary & { createdAt: string; scene: Scene };
export type Identity = {
  userId: string;
  status: "pending" | "approved" | "revoked";
  isOwner: boolean;
  csrfToken: string;
};
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public currentRevision?: number,
  ) {
    super(code);
  }
}
const root = `${import.meta.env.BASE_URL}api/v1/draw`;
export class DrawApi {
  constructor(public identity: Identity) {}
  private async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    binary = false,
  ): Promise<T> {
    const response = await fetch(root + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      // A stalled PATCH/upload must not leave the save indicator spinning forever.
      // Retrying an uncertain PATCH retains expectedRevision (CAS), so a late
      // server commit becomes a visible 409 instead of silently overwriting.
      signal: AbortSignal.timeout(20_000),
      headers: {
        ...(method !== "GET" ? { "X-Draw-CSRF": this.identity.csrfToken } : {}),
        ...(body !== undefined
          ? {
              "Content-Type": binary ? (body as Blob).type : "application/json",
            }
          : {}),
      },
      body:
        body === undefined
          ? undefined
          : binary
          ? (body as Blob)
          : JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new ApiError(
        response.status,
        error.error || "request_failed",
        error.currentRevision,
      );
    }
    if (response.status === 204) {
      return undefined as T;
    }
    return (
      binary && method === "GET" ? response.blob() : response.json()
    ) as T;
  }
  static async me(): Promise<Identity> {
    const response = await fetch(`${root}/me`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      throw new ApiError(response.status, "invalid_session");
    }
    return response.json();
  }
  requests() {
    return this.request<{ items: unknown[]; count: number }>("/admin/requests");
  }
  list() {
    return this.request<{ items: Summary[] }>("/boards");
  }
  create(name: string) {
    return this.request<Board>("/boards", "POST", { name: name.trim() });
  }
  get(id: string) {
    return this.request<Board>(`/boards/${encodeURIComponent(id)}`);
  }
  patch(
    id: string,
    expectedRevision: number,
    change: { name?: string; scene?: Scene },
  ) {
    return this.request<Board>(`/boards/${encodeURIComponent(id)}`, "PATCH", {
      expectedRevision,
      ...change,
    });
  }
  remove(id: string, expectedRevision: number) {
    return this.request<void>(`/boards/${encodeURIComponent(id)}`, "DELETE", {
      expectedRevision,
    });
  }
  upload(blob: Blob) {
    return this.request<{ id: string; mimeType: string; size: number }>(
      "/files",
      "POST",
      blob,
      true,
    );
  }
  file(id: string) {
    return this.request<Blob>(
      `/files/${encodeURIComponent(id)}`,
      "GET",
      undefined,
      true,
    );
  }
}
