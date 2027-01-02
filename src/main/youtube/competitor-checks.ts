import {
  CHECK_HOURS, competitorCheckSetting, MANUAL_CHECK_RESERVE, setCompetitorChecksInput,
  type CompetitorEvent, type CompetitorList,
} from "../../shared/competitors";
import type { Store } from "../storage/store";
import { COMPETITOR_CHECKS, type Competitors } from "./competitors";
import { ScheduledChecks, type CheckPlan } from "./scheduled-checks";
import type { YouTube } from "./service";

type Hours = (typeof CHECK_HOURS)[number];
/** Opt-in watchlist checks. */
export class CompetitorChecks extends ScheduledChecks<Hours> {
  constructor(
    store: Store, youtube: Pick<YouTube, "state">,
    private readonly competitors: () => Pick<Competitors, "list" | "refresh">,
    enqueue: (operation: () => Promise<void>) => Promise<void>,
    private readonly notify: (events: CompetitorEvent[], list: CompetitorList) => void = () => {},
    now: () => number = () => Date.now(),
  ) {
    super(store, youtube, enqueue, now, { prefix: COMPETITOR_CHECKS, failed: "A watched channel could not be checked." });
  }
  protected plan(workspaceId: string): CheckPlan<Hours> | null {
    const saved = competitorCheckSetting.safeParse(this.store.setting(COMPETITOR_CHECKS + workspaceId, null));
    if (!saved.success) return null;
    const { channels, checksRemainingToday } = this.competitors().list();
    return { hours: saved.data.hours, allowed: checksRemainingToday > MANUAL_CHECK_RESERVE,
      items: channels.map(({ channelId, snapshot }) => ({ id: channelId, last: snapshot ? Date.parse(snapshot.fetchedAt) : 0 })) };
  }
  protected choice(input: unknown, workspaceId: string) {
    const { hours } = setCompetitorChecksInput.parse(input);
    return hours === null ? null : competitorCheckSetting.parse({ workspaceId, hours });
  }
  protected async run(channelId: string) {
    const known = new Set(this.competitors().list().events.map((event) => event.id));
    const list = await this.competitors().refresh({ channelId });
    const fresh = list.events.filter((event) => !known.has(event.id));
    if (fresh.length) this.notify(fresh, list);
  }
}
