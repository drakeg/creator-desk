import { z } from "zod";

export const audienceQuery = z.object({
  channelId: z.string().regex(/^UC[A-Za-z0-9_-]{22}$/),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
}).strict().refine((value) => value.startDate <= value.endDate, {
  message: "Choose dates in chronological order.",
});
export type AudienceQuery = z.infer<typeof audienceQuery>;

export const amount = z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** Compact [code, views, minutes watched] rows keep a full country list in one record. */
export const volumeRow = z.tuple([z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), amount, amount]);
export type VolumeRow = z.infer<typeof volumeRow>;
export const distinct = (rows: unknown[][], columns: number) =>
  new Set(rows.map((row) => row.slice(0, columns).join("|"))).size === rows.length;
export const volumeRows = (max: number) => z.array(volumeRow).max(max)
  .refine((rows) => distinct(rows, 1), "Duplicate audience rows.");
export const MAX_COUNTRIES = 260;
export const audienceData = z.object({
  /** Null when YouTube returned no channel total; it is never assumed to be zero. */
  total: z.object({ views: amount, minutes: amount }).strict().nullable(),
  countries: volumeRows(MAX_COUNTRIES),
  devices: volumeRows(20),
  subscribed: volumeRows(5),
  /** [ageGroup, gender, viewerPercentage], normalized by YouTube over signed-in viewers. */
  demographics: z.array(z.tuple([
    z.string().regex(/^age\d{2}-(\d{2})?$/), z.string().regex(/^[A-Za-z_]{1,30}$/),
    z.number().finite().min(0).max(100),
  ])).max(40).refine((rows) => distinct(rows, 2), "Duplicate demographic rows."),
}).strict();
export type AudienceData = z.infer<typeof audienceData>;
export const audienceRecord = z.object({
  workspaceId: z.uuid(),
  query: audienceQuery,
  fetchedAt: z.iso.datetime(),
  data: audienceData,
}).strict();
export type AudienceRecord = z.infer<typeof audienceRecord>;

const labels: Record<string, string> = {
  DESKTOP: "Computer", MOBILE: "Mobile phone", TABLET: "Tablet", TV: "TV",
  GAME_CONSOLE: "Game console", UNKNOWN_PLATFORM: "Unknown device",
  SUBSCRIBED: "Subscribed", UNSUBSCRIBED: "Not subscribed",
  female: "Female", male: "Male", user_specified: "User-specified",
};
/** Unrecognized values stay visible under YouTube's own name. */
export const audienceLabel = (code: string) => labels[code] ?? code;
export const ageLabel = (code: string) => {
  const [from, to] = code.replace("age", "").split("-");
  return to ? `${from}–${to}` : `${from}+`;
};
export function countryLabel(code: string, locale?: string): string {
  if (code === "ZZ") return "Unknown country";
  try {
    return new Intl.DisplayNames(locale, { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
export interface VolumeShare { code: string; views: number; minutes: number; share: number | null }
/** Shares use only the returned rows as their denominator. */
export function volumeShares(rows: VolumeRow[]): { rows: VolumeShare[]; views: number } {
  const views = rows.reduce((sum, row) => sum + row[1], 0);
  return {
    views,
    rows: rows.map(([code, count, minutes]) => ({
      code, views: count, minutes, share: views > 0 ? count / views : null,
    })).sort((a, b) => b.views - a.views || a.code.localeCompare(b.code)),
  };
}
/** An age and gender grid. A group YouTube withheld is null, never 0%. */
export function demographicGrid(rows: AudienceData["demographics"]) {
  const order = ["female", "male", "user_specified"];
  const rank = (gender: string) => (order.indexOf(gender) + order.length + 1) % (order.length + 1);
  const genders = [...new Set(rows.map((row) => row[1]))]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const ages = [...new Set(rows.map((row) => row[0]))].sort();
  return {
    genders,
    ages: ages.map((age) => ({
      age,
      values: genders.map((gender) =>
        rows.find((row) => row[0] === age && row[1] === gender)?.[2] ?? null),
    })),
    returned: rows.reduce((sum, row) => sum + row[2], 0),
  };
}
