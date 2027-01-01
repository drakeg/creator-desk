import type { ChangeResult } from "./evidence";
import { z } from "zod";
import { optimizationResult, type OptimizationResult } from "./optimization";

export const MAX_TRANSCRIPT = 240_000;
export const suggestionKind = z.enum(["titles", "description", "tags"]);
export type SuggestionKind = z.infer<typeof suggestionKind>;
export const suggestInput = z.object({
  kind: suggestionKind,
  /** The metadata on screen. A newer version on YouTube stops the request. */
  original: optimizationResult,
  instructions: z.string().trim().max(500),
  transcript: z.string().max(MAX_TRANSCRIPT, "Use a transcript of 240,000 characters or fewer."),
}).strict();
export type SuggestInput = z.infer<typeof suggestInput>;

/** Everything an AI provider is given. IDs, analytics and account details are left out. */
export type SuggestionContext = {
  title: string;
  description: string;
  tags: string[];
  otherTitles: string[];
  missingSections: string[];
  transcript: string;
  instructions: string;
};
export type TitleSuggestion = {
  title: string; improves: "clarity" | "specificity" | "hook"; reason: string; check: string[];
};
export type TagSuggestion = { tag: string; reason: string };
export type Suggestions = { videoId: string; transcriptShare: number | null } & (
  | { kind: "titles"; titles: TitleSuggestion[] }
  | { kind: "description"; text: string; removed: number; check: string[] }
  | { kind: "tags"; add: TagSuggestion[]; remove: TagSuggestion[] });

export const REVIEW_DEPTHS = [50, 200, 500] as const;
export const reviewChannelInput = z.object({ videos: z.literal(REVIEW_DEPTHS) }).strict();
export type ReviewChannelInput = z.infer<typeof reviewChannelInput>;
export type ChannelReview = {
  videos: OptimizationResult[];
  /** Synced uploads YouTube did not return, for example because they were deleted. */
  unavailable: number;
  total: number;
};
export type MetadataChange = {
  id: string; videoId: string; at: string;
  fields: { field: "title" | "description" | "tags"; before: string; after: string }[];
  /** What saved Reach days show on each side of this change. */
  result: ChangeResult;
};

/** Keep whole passages from across the video when a transcript is too long to send. */
export function transcriptExcerpt(transcript: string, budget: number): { text: string; share: number | null } {
  const text = transcript.trim();
  if (!text) return { text: "", share: null };
  if (text.length <= budget) return { text, share: 1 };
  if (budget < 200) return { text: "", share: 0 };
  const parts = Math.min(8, Math.max(1, Math.floor(budget / 400)));
  const size = Math.floor(budget / parts) - 3;
  const picked = Array.from({ length: parts }, (_, i) => {
    const start = parts === 1 ? 0 : Math.floor(i * (text.length - size) / (parts - 1));
    const piece = text.slice(start, start + size);
    return (start ? piece.replace(/^\S*\s/, "") : piece).replace(/\s\S*$/, "").trim();
  });
  return {
    text: picked.join("\n…\n"),
    share: Math.min(1, picked.reduce((sum, part) => sum + part.length, 0) / text.length),
  };
}

const LINKS = /(?:https?:\/\/|www\.)[^\s<>]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w.])@[\w.-]{3,}|\b(?:[a-z0-9-]+\.)+(?:com|org|net|io|co|tv|me|ly|be|gg|shop|store|app|us|uk|ca)\b(?:\/[^\s<>]*)?/giu;
const TIMES = /(?<![\d:])(?:\d{1,2}:)?\d{1,2}:\d{2}(?![\d:])/g;
const NUMBERS = /\d+(?:[.,]\d+)*/g;
const PROMOTIONS = /\b(?:sponsor\w*|affiliate\w*|discounts?|coupons?|promo codes?|giveaways?|partnership|paid promotion)\b/giu;
const DISCLOSURE = /\b(?:sponsor\w*|affiliate\w*|paid promotion|commission|disclosure|disclaimer|#ad)\b/iu;

const tidyLink = (link: string) => link.toLocaleLowerCase()
  .replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[).,;:!?'"\]/]+$/, "");
const links = (text: string) => (text.match(LINKS) ?? []).map(tidyLink);
const seconds = (time: string) => time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
const times = (text: string) => (text.match(TIMES) ?? []).map(seconds);
const promotions = (text: string) => (text.match(PROMOTIONS) ?? []).map(word => word.toLocaleLowerCase());

/** True if text carries a link, time or promotion the creator never supplied. */
export function hasInventedReference(text: string, source: string): boolean {
  const missing = <T,>(found: T[], known: T[]) => found.some(item => !known.includes(item));
  return missing(links(text), links(source)) || missing(times(text), times(source)) ||
    missing(promotions(text), promotions(source));
}
/** Numbers the creator should check, because they are not in the supplied material. */
export function unsupportedNumbers(text: string, source: string): string[] {
  const plain = (value: string) => value.replace(/,/g, "");
  const known = new Set((source.match(NUMBERS) ?? []).map(plain));
  return [...new Set((text.match(NUMBERS) ?? []).filter(value => !known.has(plain(value))))];
}
/** Drop whole sentences rather than leave a half-edited claim behind. */
export function keepGrounded(text: string, source: string): { text: string; removed: number } {
  let removed = 0;
  const lines = text.replace(/\r\n?/g, "\n").replace(/[<>]/g, "").split("\n").map(line => {
    const sentences = line.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter(sentence => !hasInventedReference(sentence, source));
    removed += sentences.length - kept.length;
    return kept.join(" ");
  });
  return { text: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}
/** Nobody can know these from the supplied data, so they are not shown as reasons. */
const PREDICTION = /\b(?:ctr|click[- ]?through|rank(?:s|ing|ings|ed)?|algorithm\w*|viral\w*|search volume|competition score|(?:more|boosts?|increases?|maximi[sz]es?|drives?|gets?|higher) (?:\w+ )?(?:views|clicks|reach|traffic|impressions|engagement))\b/iu;
export function honestReason(reason: string): string {
  const text = reason.replace(/\s+/g, " ").trim().slice(0, 300);
  return !text || PREDICTION.test(text) ? "The provider gave no reason that your material supports." : text;
}

/** A draft always keeps what is already there. Only the creator deletes text. */
export function addToDescription(current: string, addition: string, where: "above" | "below"): string {
  if (!current.trim()) return addition;
  return where === "above" ? `${addition}\n\n${current}` : `${current}\n\n${addition}`;
}
/** Links and disclosure lines that an edit would take off YouTube. */
export function lostReferences(before: string, after: string): string[] {
  const keptLinks = new Set(links(after));
  const keptText = after.replace(/\s+/g, " ").toLocaleLowerCase();
  const lost = [...new Set((before.match(LINKS) ?? []).filter(link => !keptLinks.has(tidyLink(link))))];
  for (const raw of before.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (DISCLOSURE.test(line) && !keptText.includes(line.toLocaleLowerCase()) &&
        !lost.some(link => line.includes(link))) lost.push(line);
  }
  return lost;
}

/** YouTube counts a comma between tags and two quotes around a tag with spaces. */
export const MAX_TAGS_LENGTH = 500;
export const tagsLength = (tags: readonly string[]) =>
  tags.reduce((total, tag) => total + tag.length + (tag.includes(" ") ? 2 : 0) + 1, 0);
export const splitTags = (draft: string) => draft.split(",").map(tag => tag.trim()).filter(Boolean);
const fold = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
const words = (value: string) => fold(value).match(/[\p{L}\p{N}]+/gu) ?? [];
export type TagCheck = { tag: string; issue: "duplicate" | "unmentioned"; reason: string };

/** Explains which tags to look at. It cannot know whether a tag suits the video. */
export function checkTags(tags: readonly string[], context: string): TagCheck[] {
  const known = words(context);
  // Treats forms such as battery and batteries as the same word.
  const related = (word: string) => known.some(other => {
    if (other === word) return true;
    const stem = Math.max(4, Math.min(word.length, other.length) - 2);
    return word.length >= stem && word.slice(0, stem) === other.slice(0, stem);
  });
  const seen = new Set<string>();
  const checks: TagCheck[] = [];
  for (const tag of tags) {
    if (seen.has(fold(tag))) {
      checks.push({ tag, issue: "duplicate", reason: "Repeats another tag, ignoring capitals and spacing." });
      continue;
    }
    seen.add(fold(tag));
    const meaningful = words(tag).filter(word => word.length >= 3);
    if (known.length && meaningful.length && !meaningful.some(related))
      checks.push({ tag, issue: "unmentioned",
        reason: "None of its words appear in the title, description or transcript. Keep it if it still describes the video." });
  }
  return checks;
}
/** Remove one tag from a draft. A repeated tag loses only its last copy. */
export function removeTag(draft: string, tag: string): string {
  const tags = splitTags(draft);
  const index = tags.lastIndexOf(tag);
  return index < 0 ? draft : tags.filter((_, i) => i !== index).join(", ");
}
