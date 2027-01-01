import {
  competitorCheckSetting, MANUAL_CHECK_RESERVE, setCompetitorChecksInput,
  type CompetitorCheckState, type CompetitorEvent, type CompetitorList,
} from "../../shared/competitors";
import { CoreError } from "../../shared/contracts";
import type { Store } from "../storage/store";
import { COMPETITOR_CHECKS, type Competitors } from "./competitors";
import { GoogleError } from "./http";
import type { YouTube } from "./service";

const HOUR = 3_600_000;
const RETRY = HOUR;
type Failure = { at: number; retryAt: number; paused: boolean; message: string };

/** Opt-in watchlist checks for the selected channel, one channel at a time, while the app is open. */
export class CompetitorChecks {
  private checking = false;
  /** By workspace and channel. An unavailable channel must not hold up the others. */
  private failures = new Map<string, Failure>();
  constructor(
    private store: Store,
    private youtube: Pick<YouTube, "state">,
    private competitors: () => Pick<Competitors, "list" | "refresh">,
    private enqueue: (operation: () => Promise<void>) => Promise<void>,
    private notify: (events: CompetitorEvent[], list: CompetitorList) => void = () => {},
    private now: () => number = () => Date.now(),
  ) {}

  private current() {
    const id = this.store.state().selectedWorkspaceId;
    if (!id || !this.youtube.state().connected) return null;
    const saved = competitorCheckSetting.safeParse(this.store.setting(COMPETITOR_CHECKS + id, null));
    if (!saved.success) return { id, hours: null, next: null, list: null, failures: [] };
    const list = this.competitors().list();
    const failures: Failure[] = [];
    const due = list.channels.map((channel) => {
      const last = channel.snapshot ? Date.parse(channel.snapshot.fetchedAt) : 0;
      const failure = this.failures.get(`${id}:${channel.channelId}`);
      if (failure && failure.at > last) failures.push(failure);
      return { channelId: channel.channelId, at: Math.max(last + saved.data.hours * HOUR,
        failure && failure.at > last ? failure.retryAt : 0) };
    }).sort((a, b) => a.at - b.at);
    const paused = failures.some((failure) => failure.paused);
    return { id, hours: saved.data.hours, list, failures,
      // The daily allowance resets at midnight UTC, so a used-up allowance just waits.
      next: paused || list.checksRemainingToday <= MANUAL_CHECK_RESERVE ? null : due[0] ?? null };
  }
  state(): CompetitorCheckState {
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
  set(input: unknown): CompetitorCheckState {
    const { hours } = setCompetitorChecksInput.parse(input);
    const id = this.store.state().selectedWorkspaceId;
    if (!id || !this.youtube.state().connected)
      throw new CoreError("INVALID_INPUT", "Connect and sync your own channel first.");
    this.store.transaction(() => {
      if (hours === null) this.store.db.prepare("DELETE FROM settings WHERE key=?").run(COMPETITOR_CHECKS + id);
      else this.store.db.prepare(
        "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ).run(COMPETITOR_CHECKS + id, JSON.stringify(competitorCheckSetting.parse({ workspaceId: id, hours })));
    });
    for (const key of this.failures.keys()) if (key.startsWith(id)) this.failures.delete(key);
    return this.state();
  }
  /** Called on a timer. Checks at most one channel, so the creator's own actions never wait long. */
  async tick(): Promise<void> {
    if (this.checking) return;
    const due = () => {
      const current = this.current();
      return current?.next && current.next.at <= this.now() ? current : null;
    };
    if (!due()) return;
    this.checking = true;
    try {
      await this.enqueue(async () => {
        // The creator may have switched channel, opted out or checked by hand while this waited.
        const current = due();
        if (!current) return;
        const { channelId } = current.next!;
        const known = new Set(current.list!.events.map((event) => event.id));
        try {
          const list = await this.competitors().refresh({ channelId });
          this.failures.delete(`${current.id}:${channelId}`);
          const fresh = list.events.filter((event) => !known.has(event.id));
          if (fresh.length) this.notify(fresh, list);
        } catch (error) {
          if (error instanceof CoreError && error.code === "CANCELLED") return;
          const at = this.now();
          const google = error instanceof GoogleError ? error : null;
          const quota = /quota|limitexceeded/i.test(google?.reason ?? "") || google?.status === 429;
          this.failures.set(`${current.id}:${channelId}`, {
            at, retryAt: at + (error instanceof CoreError && error.code === "NOT_FOUND"
              // A channel that is gone will not be back within the hour.
              ? current.hours! * HOUR : RETRY * (quota ? 3 : 1)),
            // Waiting cannot fix a refused request, so stop spending quota on it.
            paused: !quota && !!google && [400, 401, 403].includes(google.status),
            message: error instanceof CoreError ? error.message : "A watched channel could not be checked.",
          });
        }
      });
    } finally {
      this.checking = false;
    }
  }
}
