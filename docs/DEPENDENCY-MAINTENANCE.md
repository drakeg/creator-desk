# Dependency maintenance

Review dependency updates individually, including the generated lockfile. Keep clean installation, lint, type checks, tests, audit, native packaging, and installed-app tests enabled.

## TypeScript compatibility

TypeScript stays at 6.0.3 because typescript-eslint 8.72.1 supports `>=4.8.4 <6.1.0`. Renovate's matching `allowedVersions` rule prevents incompatible compiler PRs. Revisit the rule when the lint tooling supports newer compilers; update the compiler and compatible tooling together and regenerate the lockfile without bypassing peer validation.

See [the supported dependency versions](https://typescript-eslint.io/users/dependency-versions/).

## Build runtime compatibility

Builds use Node 22.23.4, the validated supported LTS toolchain. The Node 26.13.0 update from PR #4 caused reproducible Linux installer verification failures: dpkg installed the package, but /opt/creator-desk/creator-desk was absent. The same native workflow with Node 22 passed, including Electron 45.2.1. Restore the known working build runtime and defer the major migration rather than weakening installed-app checks. The precise packaging interaction under Node 26 remains unresolved.

Renovate allows Node 22 updates but defers newer build-runtime majors. Revisit this constraint with a dedicated migration that passes native installer checks on every platform. This setting controls the build host, not the Node runtime bundled by Electron.

## Release versions

Every main-branch dependency update still builds and tests all four desktop targets. The publisher checks GitHub after those checks pass. An already published version is preserved and publication is skipped successfully; a new version creates a release, and an existing draft can resume. Authentication, rate-limit, server, and malformed-response errors fail the job instead of being treated as a missing release.

Bump package.json and package-lock.json, update the app's reported version and release notes, and merge through a checked PR when new installers are ready. Never replace published assets for the same version.

## Audit review (2026-12-31)

`npm audit` reports zero findings at every severity. Before this review it reported 16 (3 low, 13 moderate), all in build and lint tooling, propagated from advisories in three packages. No packaged app dependency was affected.

| Package | Resolved version | Advisory | How it is fixed |
| --- | --- | --- | --- |
| glob | 15.0.20 | [GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq), [GHSA-w4g8-mp59-hhc3](https://github.com/advisories/GHSA-w4g8-mp59-hhc3) | `overrides` entry |
| tar | 8.2.3 | [GHSA-q375-c72j-q2hj](https://github.com/advisories/GHSA-q375-c72j-q2hj) | raised `overrides` minimum |
| semver | 7.8.6 and 6.3.2 | [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) | lockfile refresh within supported ranges |

The glob override crosses a major version: `@electron/asar` 4.3.4 declares `^14.0.2`, and no fixed 14.x exists. It only calls `glob()` to list files for the app archive, which native packaging and installed-app tests exercise. Remove the override once `@electron/asar` declares glob 15.0.14 or newer. Re-check whenever Electron Forge or `@electron/asar` is updated.

Regenerate the lockfile with the npm version in `packageManager`. Older npm versions remove the `libc` metadata from optional native packages.

## Earlier audit review (2026-10-30)

The current production dependency audit reports zero vulnerabilities. The full development-tool audit reports 23 moderate findings, propagated from two advisories in build/lint tooling: [glob cancellation](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) and [minimatch amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249). These tools operate on the repository during builds and are excluded from packaged app dependencies. No high or critical findings were reported.

Keep the full audit gate at high severity and review upstream fixes as they become compatible. Do not apply npm's suggested major downgrades or force incompatible transitive major versions solely to clear the report.
