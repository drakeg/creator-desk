import type { InboxItem } from "./comments";

/** What a saved comment asks for. Found with word rules, so the wording always links back to a comment. */
export const INSIGHT_KINDS = ["question", "request", "problem"] as const;
export type InsightKind = (typeof INSIGHT_KINDS)[number];
/** Author names are left out on purpose: this is about what is asked, not who asked. */
export interface CommentInsight {
  threadId: string;
  kind: InsightKind;
  text: string;
  videoId: string | null;
  publishedAt: string;
  answered: boolean | null;
}
export interface CommentTopic {
  phrase: string;
  /** Different viewers, so one person repeating themselves is not a pattern. */
  viewers: number;
  asks: number;
  threadIds: string[];
  /** One of your titles that already contains every word of the phrase. */
  covered: string | null;
}
export interface CommentInsights {
  comments: number;
  insights: CommentInsight[];
  topics: CommentTopic[];
}
export const MIN_TOPIC_VIEWERS = 3;
const MAX_TOPICS = 15;

const REQUEST = /\b(?:(?:can|could|would|will) you (?:please |maybe |also )?(?:do|make|show|cover|film|share|post|review|explain|test|try|add|talk)|(?:please|pls) (?:do|make|show|cover|film|share|post|review|explain|test|try|add)|(?:i'?d|i would|we'?d|we would) (?:really )?(?:love|like) (?:to (?:see|know|hear)|a (?:video|tour|review))|(?:do|make|need|want) (?:a|another|more) (?:videos?|parts?|tours?|reviews?|tutorials?)|video (?:on|about) (?:how|the|your))\b/iu;
const PROBLEM = /\b(?:(?:can'?t|cannot|couldn'?t|could not|hard to|unable to) (?:hear|see|read|find|understand|follow)|(?:link|links|sound|audio|volume|music|mic|captions?|subtitles?) (?:\w+ ){0,3}(?:broken|dead|missing|wrong|off|low|loud|bad|too|not|isn'?t|doesn'?t|don'?t)|(?:does|do|did|is|are)(?:n'?t| not) work(?:ing)?|(?:too|so) (?:quiet|loud|fast|long|blurry|dark|shaky)|(?:that'?s|this is|you'?re) (?:wrong|incorrect|not (?:right|true|correct)))\b/iu;
const ASKING = /^(?:who|what|when|where|why|how|which|is|are|do|does|did|can|could|would|should|will|has|have|any(?:one|body)?)\b/iu;
const clean = (text: string) => text.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
function sentences(text: string): string[] {
  return text.replace(/https?:\/\/\S+/gi, " ").split(/(?<=[.!?])\s+|\n+/).map(clean).filter(Boolean);
}
const isQuestion = (sentence: string) => /\?["')\]]*$/.test(sentence) ||
  (ASKING.test(sentence) && /^(?:who|what|when|where|why|how|which)\b/iu.test(sentence) &&
    sentence.split(" ").length >= 4 && !/!$/.test(sentence));

const STOP = new Set(("the and for with from that this your you are was our into about how what why when where who which " +
  "have has had his her him she they them their there here its it's i'm i'd i'll i've we're we've you're don't didn't can't " +
  "not but all any can could would should will just like get got did does one out now too very really more most some " +
  "also been being were than then only even much many such over off own same see saw know think want need make made " +
  "going go let way thing things lot lots good great nice love loved awesome amazing thank thanks please hope back " +
  "still because after before while again always never ever every other first last new old right well yes yeah " +
  "video videos channel channels watch watching watched subscribed subscribe sub guys guy man sir hello hey hi lol " +
  "show showing share sharing keep look looking looks look's time year years day days people something anything " +
  "tell use used using put say said take work works worked working best better big little long bit few two three").split(" "));
/** Treats simple plurals as the same word. */
export const stem = (word: string) => word.length > 4 && /[^s]s$/.test(word) ? word.slice(0, -1) : word;
export const words = (text: string) => (clean(text).toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [])
  .map(word => word.replace(/'s$/, ""));
export const useful = (word: string) => word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word);

/** Questions, requests and problems in saved comments, and the topics several viewers raise. */
export function commentInsights(items: readonly InboxItem[], titles: readonly string[]): CommentInsights {
  const insights: CommentInsight[] = [];
  const topics = new Map<string, {
    surface: Map<string, number>; viewers: Set<string>; asks: Set<string>; threads: Map<string, string>;
  }>();
  for (const item of items) {
    const parts = sentences(item.text);
    const found = new Map<InsightKind, string>();
    for (const sentence of parts) {
      // A sentence counts once, as the most specific thing it says.
      const kind: InsightKind | null = PROBLEM.test(sentence) ? "problem" : REQUEST.test(sentence) ? "request"
        : isQuestion(sentence) ? "question" : null;
      if (kind && !found.has(kind)) found.set(kind, sentence);
    }
    for (const [kind, text] of found) insights.push({
      threadId: item.id, kind, text: text.length > 300 ? `${text.slice(0, 299)}…` : text,
      videoId: item.videoId, publishedAt: item.publishedAt,
      answered: item.response === "unknown" ? null : item.response === "responded",
    });
    const seen = new Set<string>();
    for (const sentence of parts) {
      const list = words(sentence);
      list.forEach((word, i) => {
        if (!useful(word)) return;
        const next = list[i + 1];
        for (const surface of [word, ...(next && useful(next) ? [`${word} ${next}`] : [])]) {
          const key = surface.split(" ").map(stem).join(" ");
          if (seen.has(key)) continue;
          seen.add(key);
          let topic = topics.get(key);
          if (!topic) topics.set(key, topic = { surface: new Map(), viewers: new Set(), asks: new Set(), threads: new Map() });
          topic.surface.set(surface, (topic.surface.get(surface) ?? 0) + 1);
          // Without a name, each comment counts as its own viewer.
          const viewer = item.author || item.id;
          topic.viewers.add(viewer);
          if (found.size) topic.asks.add(viewer);
          topic.threads.set(item.id, item.publishedAt);
        }
      });
    }
  }
  const known = titles.map(title => ({ title, words: new Set(words(title).map(stem)) }));
  const common = [...topics].filter(([, topic]) => topic.viewers.size >= MIN_TOPIC_VIEWERS);
  // "Battery" adds nothing when nearly everyone wrote "battery bank".
  const pairs = common.filter(([key]) => key.includes(" "));
  const kept = common.filter(([key, topic]) => key.includes(" ") || !pairs.some(([pair, other]) =>
    pair.split(" ").includes(key) && other.viewers.size >= topic.viewers.size * 0.6));
  return {
    comments: items.length,
    insights: insights.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.threadId.localeCompare(b.threadId)),
    topics: kept.map(([key, topic]) => ({
      phrase: [...topic.surface].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0],
      viewers: topic.viewers.size,
      asks: topic.asks.size,
      threadIds: [...topic.threads].sort((a, b) => b[1].localeCompare(a[1])).map(([id]) => id),
      covered: known.find(item => key.split(" ").every(word => item.words.has(word)))?.title ?? null,
    })).sort((a, b) => b.asks - a.asks || b.viewers - a.viewers || a.phrase.localeCompare(b.phrase)).slice(0, MAX_TOPICS),
  };
}
