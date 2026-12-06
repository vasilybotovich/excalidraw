import { ApiError, type Board, type Scene } from "./api";
export type SaveStatus =
  | "Сохранено"
  | "Сохранение…"
  | "Не сохранено"
  | "Конфликт версий";
/** Single writer; the most recent in-memory snapshot wins, but never overwrites a 409. */
export class SaveQueue {
  private latest: Scene | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private stopped = false;
  private conflicted = false;
  private counter = 0;
  private savedCounter = 0;
  status: SaveStatus = "Сохранено";
  constructor(
    public board: Board,
    private patch: (revision: number, scene: Scene) => Promise<Board>,
    private notify: (status: SaveStatus) => void,
  ) {}
  get dirty() {
    return this.counter !== this.savedCounter;
  }
  get pending() {
    return this.dirty || this.busy;
  }
  change(scene: Scene) {
    if (this.stopped) {
      return;
    }
    this.latest = scene;
    this.counter++;
    if (this.conflicted) {
      return; // keep editing the in-memory draft, never retry a conflicted revision
    }
    this.setStatus("Не сохранено");
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      void this.flush();
    }, 900);
  }
  private setStatus(status: SaveStatus) {
    this.status = status;
    if (!this.stopped) {
      this.notify(status);
    }
  }
  async flush() {
    if (this.stopped || this.busy || this.conflicted || !this.latest) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const scene = this.latest;
    const version = this.counter;
    this.busy = true;
    let succeeded = false;
    this.setStatus("Сохранение…");
    try {
      const board = await this.patch(this.board.revision, scene);
      if (this.stopped) {
        return;
      }
      this.board = board;
      this.savedCounter = version;
      succeeded = true;
      if (version === this.counter) {
        this.latest = null;
        this.setStatus("Сохранено");
      } else {
        this.setStatus("Не сохранено");
      }
    } catch (error) {
      if (this.stopped) {
        return;
      }
      if (error instanceof ApiError && error.status === 409) {
        this.conflicted = true;
        this.setStatus("Конфликт версий");
      } else {
        this.setStatus("Не сохранено");
      }
    } finally {
      this.busy = false;
      if (
        !this.stopped &&
        !this.conflicted &&
        this.latest &&
        this.savedCounter < this.counter &&
        succeeded
      ) {
        void this.flush();
      }
    }
  }
  /** Rename uses the scene queue revision; never race or force a CAS. */
  async rename(
    name: string,
    patchName: (revision: number, name: string) => Promise<Board>,
  ) {
    if (this.stopped || this.busy || this.conflicted || this.dirty) {
      throw new Error("save_in_progress");
    }
    this.busy = true;
    try {
      const board = await patchName(this.board.revision, name);
      if (!this.stopped) {
        this.board = board;
      }
      return board;
    } catch (error) {
      if (!this.stopped && error instanceof ApiError && error.status === 409) {
        this.conflicted = true;
        this.setStatus("Конфликт версий");
      }
      throw error;
    } finally {
      this.busy = false;
      if (!this.stopped && !this.conflicted && this.dirty && this.latest) {
        void this.flush();
      }
    }
  }
  dispose() {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.latest = null;
  }
}
