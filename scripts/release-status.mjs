import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export async function releaseStatus(response) {
  if (response.status === 404) return "new";
  if (!response.ok)
    throw new Error(`GitHub release lookup failed (HTTP ${response.status})`);
  const release = await response.json();
  if (!release || typeof release.draft !== "boolean")
    throw new Error("Invalid GitHub release response");
  return release.draft ? "draft" : "published";
}

// Only the commit that introduced a version may publish it. A later merge still
// carries the same version number while the release build is queued, running or
// failed, and must never put its own code into that release.
export function releaseDecision({ status, version, parentVersion }) {
  if (status === "published") return "already-published";
  return version === parentVersion ? "not-release-commit" : "publish";
}

function parentPackageVersion() {
  // Fails closed: without the parent commit there is no proof of a version change.
  const text = execFileSync("git", ["show", "HEAD^1:package.json"], {
    encoding: "utf8",
  });
  const { version } = JSON.parse(text);
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error("Invalid version in the parent commit");
  return version;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  const output = process.env.GITHUB_OUTPUT;
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repository ?? "") ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    !token ||
    !output
  )
    throw new Error("Missing or invalid release workflow configuration");
  const response = await globalThis.fetch(
    `https://api.github.com/repos/${repository}/releases/tags/v${version}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: globalThis.AbortSignal.timeout(30_000),
      redirect: "error",
    },
  );
  const status = await releaseStatus(response);
  const decision = releaseDecision({
    status,
    version,
    parentVersion: parentPackageVersion(),
  });
  appendFileSync(output, `publish=${decision === "publish"}\n`);
  if (decision === "already-published")
    console.log(
      `v${version} is already published; preserving its tag and downloads. Bump the version to publish new installers.`,
    );
  else if (decision === "not-release-commit")
    console.log(
      `::warning::v${version} is not published yet, and this commit did not introduce it. Only the version-change commit's own build may publish it. If that build failed, fix the cause and release a new patch version.`,
    );
  else
    console.log(
      `v${version}: ${status === "draft" ? "resume draft" : "create release"}.`,
    );
}
