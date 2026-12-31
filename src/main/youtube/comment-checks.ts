import type { CommentCheckState } from "../../shared/comment-replies";
import { checkSetting, setChecksInput } from "../../shared/comment-replies";
import { CoreError } from "../../shared/contracts";
import { CHECKS, readInboxTime } from "../storage/comments";
import type { Store } from "../storage/store";
import { GoogleError } from "./http";
import type { YouTube } from "./service";

const MINUTE = 60_000;
const LONGEST_WAIT = 6 * 60 * MINUTE;
const QUOTA_WAIT = 3 * 60 * MINUTE;
const TIME_LIMIT = 15_000;
type Failure = { at: number; count: number; retryAt: number; paused: boolean; message: string };

/** Opt-in checks for the selected channel, only while the app is running. */
export class CommentChecks {
  private failures = new Map<string, Failure>();
  private controller: AbortController | null = null;
  constructor(
    private store: Store,
    private youtube: Pick<YouTube, "state" | "refreshComments">,
    /** Runs one check in the same queue as the creator's own actions. */
    private enqueue: (operation: () => Promise<void>) => Promise<void>,
    private now: () => number = () => Date.now(),
  ) {}

  private current() {
    const id = this.store.state().selectedWorkspaceId;
    const { connected, snapshot } = this.youtube.state();
    if (!id || !connected || !snapshot) return null;
    const saved = checkSetting.safeParse(this.store.setting(CHECKS + id, null));
    const minutes = saved.success && saved.data.channelId === snapshot.id ? saved.data.minutes : null;
    const lastCheckedAt = readInboxTime(this.store.db, id, snapshot.id);
    const last = lastCheckedAt ? Date.parse(lastCheckedAt) : 0;
    // A successful refresh, manual or automatic, clears an earlier problem.
    if ((this.failures.get(id)?.at ?? Infinity) <= last) this.failures.delete(id);
    const failure = this.failures.get(id);
    return {
      id, channelId: snapshot.id, minutes, lastCheckedAt, failure,
      due: minutes === null || failure?.paused ? null : failure?.retryAt ?? last + minutes * MINUTE,
    };
  }

  state(): CommentCheckState {
    const current = this.current();
    return {
      minutes: current?.minutes ?? null,
      checking: !!this.controller,
      paused: !!current?.failure?.paused,
      lastCheckedAt: current?.lastCheckedAt ?? null,
      nextAt: current?.due == null ? null : new Date(Math.max(current.due, this.now())).toISOString(),
      error: current?.minutes ? current.failure?.message ?? null : null,
    };
  }

  set(input: unknown): CommentCheckState {
    const { minutes } = setChecksInput.parse(input);
    const current = this.current();
    if (!current) throw new CoreError("INVALID_INPUT", "Connect and sync your own channel first.");
    const { id, channelId } = current;
    this.store.transaction(() => {
      if (minutes === null) this.store.db.prepare("DELETE FROM settings WHERE key=?").run(CHECKS + id);
      else this.store.db.prepare(
        "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(CHECKS + id, JSON.stringify(checkSetting.parse({ workspaceId: id, channelId, minutes })));
    });
    this.failures.delete(id);
    if (minutes === null) this.cancel();
    return this.state();
  }

  cancel() {
    this.controller?.abort();
  }

  /** Called on a timer. Does nothing unless the selected channel opted in and is due. */
  async tick(): Promise<void> {
    if (this.controller) return;
    const due = () => {
      const current = this.current();
      return current?.due != null && current.due <= this.now() ? current : null;
    };
    if (!due()) return;
    const controller = new AbortController();
    this.controller = controller;
    try {
      await this.enqueue(async () => {
        // The creator may have refreshed, switched channel or opted out while this waited.
        const current = controller.signal.aborted ? null : due();
        if (!current) return;
        try {
          await this.youtube.refreshComments({ threads: 100 },
            AbortSignal.any([controller.signal, AbortSignal.timeout(TIME_LIMIT)]));
        } catch (error) {
          if (controller.signal.aborted || (error instanceof CoreError && error.code === "CANCELLED")) return;
          this.fail(current.id, current.minutes!, error);
        }
      });
    } finally {
      this.controller = null;
    }
  }

  private fail(id: string, minutes: number, error: unknown) {
    const count = (this.failures.get(id)?.count ?? 0) + 1;
    const google = error instanceof GoogleError ? error : null;
    const quota = /quota|limitexceeded/i.test(google?.reason ?? "") || google?.status === 429;
    const wait = Math.min(minutes * MINUTE * 2 ** (count - 1), LONGEST_WAIT);
    const at = this.now();
    this.failures.set(id, {
      at, count, retryAt: at + (quota ? Math.max(wait, QUOTA_WAIT) : wait),
      // Waiting cannot fix a refused request, so stop spending quota on it.
      paused: !quota && !!google && [400, 401, 403].includes(google.status),
      message: error instanceof CoreError ? error.message : "Comments could not be checked.",
    });
  }
}
