import { commentInsights } from "../../shared/comment-insights";
import { keywordIdeas, type KeywordIdeas } from "../../shared/keywords";
import type { Competitors } from "./competitors";
import type { Keywords } from "./keywords";
import type { YouTube } from "./service";

/** Gathers what is already saved for the selected channel. It never contacts YouTube. */
export function savedKeywordIdeas({ youtube, competitors, keywords }: {
  youtube: Pick<YouTube, "state" | "history" | "commentsInbox" | "latestAudit">;
  competitors: () => Pick<Competitors, "list">; keywords: () => Pick<Keywords, "list">;
}): KeywordIdeas {
  const { snapshot, connected } = youtube.state();
  const history = youtube.history();
  const titles = snapshot && history?.channelId === snapshot.id ? (history.uploads?.rows ?? []).map(row => row.title) : [];
  const audit = youtube.latestAudit();
  return {
    audit: audit && { startDate: audit.query.startDate, endDate: audit.query.endDate },
    ideas: keywordIdeas({
      terms: audit?.data.terms ?? [],
      topics: commentInsights((connected && snapshot ? youtube.commentsInbox()?.items : null) ?? [], titles).topics,
      videos: competitors().list().channels.flatMap(({ title, snapshot: saved }) =>
        (saved?.videos ?? []).map(video => ({ title: video.title, channel: title, views: video.views }))),
      titles, channel: snapshot?.title ?? "",
      saved: keywords().list().keywords.map(record => record.keyword),
    }),
  };
}
