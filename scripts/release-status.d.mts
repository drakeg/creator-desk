export function releaseStatus(
  response: Response,
): Promise<"new" | "draft" | "published">;
export function releaseDecision(input: {
  status: "new" | "draft" | "published";
  version: string;
  parentVersion: string;
}): "publish" | "already-published" | "not-release-commit";
