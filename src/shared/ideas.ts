import { z } from "zod";
import { researchVideo } from "./research";

/** Pipeline order matters: it drives the board columns and the ready-first sort. */
export const IDEA_STATUSES = [
  "idea", "researching", "ready", "filming", "published", "archived",
] as const;
export const ideaStatus = z.enum(IDEA_STATUSES);
export type IdeaStatus = z.infer<typeof ideaStatus>;
export const MAX_IDEAS_PER_WORKSPACE = 200;
export const MAX_IDEA_SOURCES = 5;
export const MAX_IDEA_TASKS = 12;
/** Settings rows are rejected above 10,000 characters, so leave headroom. */
export const MAX_IDEA_CHARACTERS = 9500;

/** A citation to a public video. It is a link for research, never a media source. */
export const ideaSource = z.object({
  videoId: researchVideo.shape.id,
  title: researchVideo.shape.title,
  channelTitle: researchVideo.shape.channelTitle,
  publishedAt: researchVideo.shape.publishedAt,
  checkedAt: z.iso.datetime(),
}).strict();
export type IdeaSource = z.infer<typeof ideaSource>;

const normalize = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Copying a source title is not an original concept. Punctuation and case do not count. */
export function copiesSourceTitle(title: string, sources: { title: string }[]): boolean {
  const own = normalize(title);
  return own !== "" && sources.some((source) => normalize(source.title) === own);
}

const ideaFields = z.object({
  title: z.string().trim().min(3, "Give the idea a working title of at least 3 characters.").max(160),
  hook: z.string().trim().max(300),
  angle: z.string().trim().max(1200),
  notes: z.string().trim().max(2000),
  status: ideaStatus,
  sources: z.array(ideaSource).max(MAX_IDEA_SOURCES),
  tasks: z.array(z.object({
    text: z.string().trim().min(1, "Remove empty checklist items.").max(160),
    done: z.boolean(),
  }).strict()).max(MAX_IDEA_TASKS),
}).strict();
const originalTitle = {
  check: (idea: { title: string; sources: { title: string }[] }) =>
    !copiesSourceTitle(idea.title, idea.sources),
  options: {
    path: ["title"],
    message: "Write your own working title. This one repeats a source video's title.",
  },
};
export const ideaDraft = ideaFields.refine(originalTitle.check, originalTitle.options);
export type IdeaDraft = z.infer<typeof ideaDraft>;
export const ideaRecord = ideaFields.extend({
  id: z.uuid(),
  workspaceId: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).strict().refine(originalTitle.check, originalTitle.options);
export type IdeaRecord = z.infer<typeof ideaRecord>;
export const saveIdeaInput = z.object({ id: z.uuid().optional(), value: ideaDraft }).strict();
export type SaveIdeaInput = z.infer<typeof saveIdeaInput>;
export const ideaIdInput = z.object({ id: z.uuid() }).strict();

export const emptyIdea = (sources: IdeaSource[] = []): IdeaDraft => ({
  title: "", hook: "", angle: "", notes: "", status: "idea", sources, tasks: [],
});

/** Preparation the creator has actually recorded. It says nothing about demand or views. */
export function ideaProgress(idea: IdeaDraft): { done: number; total: number; next: string | null } {
  const steps = [
    { done: idea.hook !== "", next: "Write the hook" },
    { done: idea.angle !== "", next: "Write your angle" },
    { done: idea.sources.length > 0, next: "Add a research source" },
    ...idea.tasks.map((task) => ({ done: task.done, next: task.text })),
  ];
  return {
    done: steps.filter((step) => step.done).length,
    total: steps.length,
    next: idea.status === "published" || idea.status === "archived"
      ? null
      : (steps.find((step) => !step.done)?.next ?? null),
  };
}
export type IdeaSort = "ready" | "recent";
/** Furthest along the pipeline first, then the largest share of finished steps. */
export function selectIdeas<T extends IdeaRecord>(
  ideas: T[],
  { search, status, sort }: { search: string; status: IdeaStatus | "active" | "all"; sort: IdeaSort },
): T[] {
  const text = search.trim().toLowerCase();
  const stage = (idea: IdeaRecord) =>
    ["published", "archived"].includes(idea.status) ? -1 : IDEA_STATUSES.indexOf(idea.status);
  const share = (idea: IdeaRecord) => {
    const { done, total } = ideaProgress(idea);
    return done / total;
  };
  return ideas
    .filter((idea) => status === "all" ||
      (status === "active" ? stage(idea) >= 0 : idea.status === status))
    .filter((idea) => !text || [
      idea.title, idea.hook, idea.angle, idea.notes,
      ...idea.tasks.map((task) => task.text),
      ...idea.sources.flatMap((source) => [source.title, source.channelTitle]),
    ].some((value) => value.toLowerCase().includes(text)))
    .sort((a, b) =>
      (sort === "ready" ? stage(b) - stage(a) || share(b) - share(a) : 0) ||
      b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}
