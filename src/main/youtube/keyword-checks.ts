import {
  KEYWORD_HOURS, keywordCheckSetting, rankMove, setKeywordChecksInput, type KeywordRecord, type RankMove,
} from "../../shared/keywords";
import { SEARCH_RESERVE } from "../../shared/research";
import type { Store } from "../storage/store";
import { KEYWORD_CHECKS, type Keywords } from "./keywords";
import { ScheduledChecks, type CheckPlan } from "./scheduled-checks";
import type { YouTube } from "./service";

type Hours = (typeof KEYWORD_HOURS)[number];
/** Opt-in rank checks for tracked keywords. */
export class KeywordChecks extends ScheduledChecks<Hours> {
  constructor(
    store: Store, youtube: Pick<YouTube, "state">,
    private readonly keywords: () => Pick<Keywords, "list" | "recheck">,
    enqueue: (operation: () => Promise<void>) => Promise<void>,
    private readonly notify: (record: KeywordRecord, move: RankMove) => void = () => {},
    now: () => number = () => Date.now(),
  ) {
    super(store, youtube, enqueue, now, { prefix: KEYWORD_CHECKS, failed: "A tracked keyword could not be checked." });
  }
  protected plan(workspaceId: string): CheckPlan<Hours> | null {
    const saved = keywordCheckSetting.safeParse(this.store.setting(KEYWORD_CHECKS + workspaceId, null));
    if (!saved.success) return null;
    const { keywords, searchesRemainingToday } = this.keywords().list();
    return { hours: saved.data.hours, allowed: searchesRemainingToday > SEARCH_RESERVE,
      items: keywords.filter((record) => record.tracked).map(({ id, points }) =>
        ({ id, last: points.length ? Date.parse(points.at(-1)!.at) : 0 })) };
  }
  protected choice(input: unknown, workspaceId: string) {
    const { hours } = setKeywordChecksInput.parse(input);
    return hours === null ? null : keywordCheckSetting.parse({ workspaceId, hours });
  }
  protected async run(id: string) {
    const record = (await this.keywords().recheck({ id })).keywords.find((item) => item.id === id);
    const move = record && rankMove(record.points);
    if (move?.notable) this.notify(record!, move);
  }
}
