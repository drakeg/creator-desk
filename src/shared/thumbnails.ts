export const MAX_THUMBNAILS = 3;
export const MAX_THUMBNAIL_BYTES = 8 * 1024 * 1024;
/** A local image read for comparison. It is never saved or uploaded. */
export interface ThumbnailFile { name: string; bytes: number; dataUrl: string }

/** Measurable problems only. Whether an image is appealing is the creator's call. */
export function thumbnailIssues({ width, height, bytes }: { width: number; height: number; bytes: number }): string[] {
  const issues: string[] = [];
  if (width < 640) issues.push(`${width} pixels wide. YouTube requires at least 640.`);
  else if (width < 1280 || height < 720) issues.push(`${width}×${height}. YouTube recommends 1280×720 or larger.`);
  if (height > 0 && Math.abs(width / height - 16 / 9) > 0.02)
    issues.push("Not 16:9, so the previews crop it.");
  if (bytes > 2 * 1024 * 1024) issues.push("Over 2 MB. YouTube may refuse it.");
  return issues;
}
