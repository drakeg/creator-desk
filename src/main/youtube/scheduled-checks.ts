import { CoreError } from "../../shared/contracts";
import type { Store } from "../storage/store";
import { GoogleError } from "./http";
import type { YouTube } from "./service";

const HOUR = 3_600_000;
const RETRY = HOUR;
type Failure = { at: number; retryAt: number; paused: boolean; message: string };
export interface CheckPlan<H extends number> {
  hours: H;
  /** False while the rest of today's allowance is kept for the creator. */
  allowed: boolean;
  /** When each item was last checked, in milliseconds. 0 means never. */
  items: { id: string; last: number }[];
}
export interface CheckState<H extends number> {
  hours: H | null;
  checking: boolean;
  /** Stopped until the creator acts, for example when Google access was revoked. */
  paused: boolean;
  nextAt: string | null;
  error: string | null;
}

/** Opt-in checks for the selected channel, one item at a time, while the app is open. */
export abstract class ScheduledChecks<H extends number> {
  private checking = false;
  /** By workspace and item. One that cannot be checked must not hold up the others. */
  private failures = new Map<string, Failure>();
  protected constructor(
    protected readonly store: Store,
    private readonly youtube: Pick<YouTube, "state">,
    private readonly enqueue: (operation: () => Promise<void>) => Promise<void>,
    private readonly now: () => number,
    private readonly text: { prefix: string; failed: string },
  ) {}
  /** Null while the creator has not opted in. */
  protected abstract plan(workspaceId: string): CheckPlan<H> | null;
  protected abstract run(id: string): Promise<void>;
  /** Validates the choice and returns what to save, or null to switch checks off. */
  protected abstract choice(input: unknown, workspaceId: string): object | null;

  private current() {
    const workspaceId = this.store.state().selectedWorkspaceId;
    if (!workspaceId || !this.youtube.state().connected) return null;
    const plan = this.plan(workspaceId);
    if (!plan) return { workspaceId, hours: null, next: null, failures: [] };
    const failures: Failure[] = [];
    const due = plan.items.map(({ id, last }) => {
      const failure = this.failures.get(`${workspaceId}:${id}`);
      const failed = failure && failure.at > last;
      if (failed) failures.push(failure);
      return { id, at: Math.max(last + plan.hours * HOUR, failed ? failure.retryAt : 0) };
    }).sort((a, b) => a.at - b.at);
    const paused = failures.some((failure) => failure.paused);
    return { workspaceId, hours: plan.hours, failures,
      // The daily allowance resets at midnight UTC, so a used-up allowance just waits.
      next: paused || !plan.allowed ? null : due[0] ?? null };
  }
  state(): CheckState<H> {
    const current = this.current();
    const latest = current?.failures.sort((a, b) => b.at - a.at)[0];
    return {
      hours: current?.hours ?? null,
      checking: this.checking,
      paused: !!current?.failures.some((failure) => failure.paused),
      nextAt: current?.next ? new Date(Math.max(current.next.at, this.now())).toISOString() : null,
      error: latest?.message ?? null,
    };
  }
  set(input: unknown): CheckState<H> {
    const id = this.store.state().selectedWorkspaceId;
    if (!id || !this.youtube.state().connected)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own channel first.");
    const value = this.choice(input, id);
    this.store.transaction(() => {
      if (!value) this.store.db.prepare("DELETE FROM settings WHERE key=?").run(this.text.prefix + id);
      else this.store.db.prepare(
        "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(this.text.prefix + id, JSON.stringify(value));
    });
    for (const key of this.failures.keys()) if (key.startsWith(id)) this.failures.delete(key);
    return this.state();
  }
  /** Called on a timer. Checks at most one item, so the creator's own actions never wait long. */
  async tick(): Promise<void> {
    if (this.checking) return;
    const due = () => {
      const current = this.current();
      return current?.next && current.next.at <= this.now() ? { ...current, hours: current.hours!, next: current.next } : null;
    };
    if (!due()) return;
    this.checking = true;
    try {
      await this.enqueue(async () => {
        // The creator may have switched channel, opted out or checked by hand while this waited.
        const current = due();
        if (!current) return;
        const key = `${current.workspaceId}:${current.next.id}`;
        try {
          await this.run(current.next.id);
          this.failures.delete(key);
        } catch (error) {
          if (error instanceof CoreError && error.code === "CANCELLED") return;
          const at = this.now();
          const google = error instanceof GoogleError ? error : null;
          const quota = /quota|limitexceeded/i.test(google?.reason ?? "") || google?.status === 429;
          this.failures.set(key, {
            at, retryAt: at + (error instanceof CoreError && error.code === "NOT_FOUND"
              // Something that is gone will not be back within the hour.
              ? current.hours * HOUR : RETRY * (quota ? 3 : 1)),
            // Waiting cannot fix a refused request, so stop spending quota on it.
            paused: !quota && !!google && [400, 401, 403].includes(google.status),
            message: error instanceof CoreError ? error.message : this.text.failed,
          });
        }
      });
    } finally {
      this.checking = false;
    }
  }
}
