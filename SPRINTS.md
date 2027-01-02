# Creator Desk — Agile sprint roadmap

This plan is scoped to Creator Desk only. [GitHub roadmap #31](https://github.com/drakeg/creator-desk/issues/31), issue acceptance criteria, and [tasks/plan.md](tasks/plan.md) provide the historical detailed implementation record. This file is the current delivery overview; do not infer a feature shipped simply because code was merged.

## Product goal

Build a usable, privacy-aware **vidIQ alternative** for creators and small content businesses: discover opportunities, improve their own videos, review comments, and produce Shorts, while reducing routine manual work. A creator must explicitly select and confirm every YouTube metadata change before publication. Revenue and demand remain unvalidated hypotheses.

## Current Sprint — Creator workflow, security and repository standards

**Status:** Active. **Scope:** Work through reviewable PRs; no invented calendar commitments.

| Priority | Work | Evidence / outcome | Gate |
| --- | --- | --- | --- |
| P0 | Restore green native CI and maintain accurate README badges | PRs [#99](https://github.com/drakeg/creator-desk/pull/99), [#101](https://github.com/drakeg/creator-desk/pull/101), [#102](https://github.com/drakeg/creator-desk/pull/102), [#103](https://github.com/drakeg/creator-desk/pull/103), [#104](https://github.com/drakeg/creator-desk/pull/104); follow-up [#105](https://github.com/drakeg/creator-desk/issues/105) | CI / audit / documentation validator |
| P0 | One-click add suggested tags to **local draft**, not YouTube | PR [#99](https://github.com/drakeg/creator-desk/pull/99) in review | Tag remains unapproved, exact-diff approval still required; all native jobs green |
| P1 | Reversible needs-review filter on owned-video Optimize feed | [#106](https://github.com/drakeg/creator-desk/issues/106), [PR #107](https://github.com/drakeg/creator-desk/pull/107) in review | Count only actionable metadata gaps; preserve local drafts and approval state |
| P1 | Next reviewable creator optimization slice | [Optimization story #83](https://github.com/drakeg/creator-desk/issues/83) | Ground recommendations in actual owner-provided context; do not invent volume/rankings |
| P1 | Validate opt-in YouTube editing against explicitly selected own test video | [Approval story #89](https://github.com/drakeg/creator-desk/issues/89) | No bulk updates, unapproved fields unchanged, precise audit, owner acceptance |
| P1 | Define first creator/SMB pilot and pricing hypotheses | [BACKLOG.md](BACKLOG.md) | Customer interviews/real usage evidence, not fabricated validation |

**Dependency security compatibility (current repair):** Keep the high-severity npm audit gate enforced while adapting Electron Forge/Packager plist imports to patched plist 5 via a bounded, verified bootstrap step. Remove this compatibility shim when supported upstream tooling no longer requires it.

**Definition of done:** PR linked; acceptance tests, lint, typecheck, unit tests, installed-app E2E, packaging, and high-severity npm audit gate green; badge validator green where applicable; documentation updated; security and release impact noted. An incomplete macOS/Windows/Linux job is not a successful release.

## Keywords and channel audit increment (in review, for v0.23.0)

- **Channel audit:** subscribers gained and lost per video, traffic sources and YouTube search terms for chosen dates, beside the same number of days before.
- **Keyword ideas:** from those search terms, topics in comments and phrases that watched channels share. Each idea names its evidence.
- **Keyword checks and rank tracking:** best rank in the first 50 results per country, plain counts of the first 10, and opt-in checks every 1, 3 or 7 days with a notification and a Dashboard entry for large moves.
- **Agents:** `channel_audit`, `keyword_ideas` and `keyword_ranks`, all read only.
- **Searches:** the daily limit is now 40 per channel, shared by topics, checks and tracking, with 15 kept for manual use. Google now gives searches their own allowance of 100 a day.
- **Boundaries:** no search volume, no combined score, no new Google permission, dependency, database migration or paid service. See [keywords and channel audit](docs/KEYWORDS-AND-AUDIT.md).
- **Open verification:** a real channel's audit, search terms and ranks. CI uses synthetic data.

## Release checkpoint — v0.22.0 (published January 1, 2027)

- **Scope:** Minor release with cleaner Shorts cuts, installed AI models, more AI providers and the catch-up card ([#194](https://github.com/drakeg/creator-desk/pull/194)).
- **Published:** [v0.22.0](https://github.com/drakeg/creator-desk/releases/tag/v0.22.0) from `ca99f70`, with all four native builds green. All seven downloads match `SHA256SUMS.txt`.
- **Open verification:** real footage, a real speech model and real provider accounts.

## Cleaner Shorts and catch-up increment (merged in [#194](https://github.com/drakeg/creator-desk/pull/194), for v0.22.0)

- **Sentence-aware edges:** suggested clips start and end on whole sentences, and **Move to whole sentences** does the same for a clip set by hand. Uses punctuation, or pauses when there is none.
- **No overlapping suggestions:** when two share video, only the higher-ranked one is offered.
- **Pause removal:** optional at export. Cuts near-silent moments over 0.6 seconds and moves captions to match. The original is not changed.
- **Word-by-word captions:** word times come from the speech provider, and are estimated from word length when it gives none.
- **Since you last looked:** new comments, competitor changes and agent proposals at the top of Dashboard, from saved data.
- **More AI providers:** presets for nine online services, native Claude support, and **Installed models** found on this computer listed first. Servers that refuse JSON mode, such as LM Studio, now work.
- **Boundaries:** no new Google permission, API request to YouTube, dependency, database migration or paid service. Filler-word removal is not included.
- **Open verification:** real footage with background noise, a real speech model's word times, and real accounts with each online provider.

## Release checkpoint — v0.21.0 (published January 1, 2027)

- **Scope:** Minor release with comment insights, chapters, competitor alerts, agent access and the blurred Shorts background ([#192](https://github.com/drakeg/creator-desk/pull/192)).
- **Published:** [v0.21.0](https://github.com/drakeg/creator-desk/releases/tag/v0.21.0) from `d27efff`, with all four native builds green. All seven downloads match `SHA256SUMS.txt`.
- **Open verification:** a real channel, a real AI model and a real Paperclip agent.

## Channel insight and agent access increment (merged in [#192](https://github.com/drakeg/creator-desk/pull/192), for v0.21.0)

- **What viewers ask for:** questions, requests and problems in saved comments, and topics raised by at least three viewers, each linked to its comments. Word rules on the computer, no AI.
- **Chapters:** drafts from an SRT or VTT file, from the longest pauses or the creator's own AI provider. Times come only from the file, and the list goes into the local description draft.
- **Competitors:** views per hour between checks, a list of new uploads, breakouts, speeding-up videos and title or thumbnail changes, and opt-in checks every 6, 12 or 24 hours with a desktop notification. The daily limit is now 80 checks, 15 of them kept for manual use.
- **Agents:** named keys for Paperclip or other local AI agents, read only or read and suggest, with an activity list. See [agent access](docs/AGENT-ACCESS.md).
- **Shorts:** whole picture over a blurred background.
- **Boundaries:** no new Google permission, dependency, database migration or paid service. Agents cannot publish, reply, delete or change settings.
- **Open verification:** a real channel's comments and watchlist, a real AI model, and a real Paperclip agent. CI uses synthetic data.

## Release checkpoint — v0.20.0 (published January 1, 2027)

- **Scope:** Minor release with saved performance, change results, draft versions and thumbnail comparison ([#190](https://github.com/drakeg/creator-desk/pull/190)).
- **Release safety:** only the commit that changes the version can publish it, each `main` commit has its own build queue, and the runner retry also covers a release build with later merges behind it.
- **Published:** [v0.20.0](https://github.com/drakeg/creator-desk/releases/tag/v0.20.0) from `a94a92d`, with all four native builds green. All seven downloads match `SHA256SUMS.txt`.
- **Open verification:** a real channel's Reach and Retention data.

## Saved performance increment (merged in [#190](https://github.com/drakeg/creator-desk/pull/190), for v0.20.0)

- **Where to look ([#83](https://github.com/drakeg/creator-desk/issues/83)):** each video shows its saved click-through rate against the channel's own similar-length videos, and how many viewers remain at 30 seconds against YouTube's rating. A list covers every synced upload, most impressions first.
- **What happened next:** confirmed changes show equal windows of 7, 14 or 28 days before and after, beside the rest of the channel.
- **Compare before approving:** up to five named versions of a draft, and up to three local thumbnail images at viewing sizes.
- **Boundaries:** reads data already saved on the computer. No new Google permission, API request, dependency, database migration or paid service. Nothing is published.
- **Open verification:** a real channel's Reach and Retention data; CI uses synthetic data.
- **Market check:** see the [January 2027 review](docs/COMPETITIVE-REVIEW.md) of vidIQ and similar open-source projects.

## Release checkpoint — v0.19.0 (published January 1, 2027)

- **Scope:** Minor release with title, description and tag suggestions and the channel check ([#188](https://github.com/drakeg/creator-desk/pull/188)).
- **Published:** [v0.19.0](https://github.com/drakeg/creator-desk/releases/tag/v0.19.0) from `0bb7e44`, with all four native builds green. All seven downloads match `SHA256SUMS.txt`.
- **Open verification:** Suggestions on a real channel with a real AI model. Issues [#45](https://github.com/drakeg/creator-desk/issues/45), [#46](https://github.com/drakeg/creator-desk/issues/46) and [#47](https://github.com/drakeg/creator-desk/issues/47) stay open until the owner confirms them.

## Video suggestions increment (merged in [#188](https://github.com/drakeg/creator-desk/pull/188), for v0.19.0)

- **Titles, descriptions and tags ([#47](https://github.com/drakeg/creator-desk/issues/47), [#46](https://github.com/drakeg/creator-desk/issues/46), [#45](https://github.com/drakeg/creator-desk/issues/45)):** optional suggestions from the creator's own AI provider, grounded in current metadata and a transcript the creator adds. Invented links, times and promotions are left out, and unsupported numbers are marked for checking.
- **Channel check:** up to 500 uploads for empty or short descriptions, creator-defined sections and tags to review. Any flagged video opens in the editor.
- **Safeguards:** existing text is kept, the review step warns when links or disclosures would be removed, and confirmed changes can be read back from the local record.
- **Boundaries:** suggestions only fill local drafts. No new Google permission, dependency, database migration or paid service.
- **Open verification:** live Google-account behavior and a real AI model; CI uses synthetic responses.

## Release checkpoint — v0.18.0 (published December 31, 2026)

- **Scope:** Minor release with the comments inbox ([#183](https://github.com/drakeg/creator-desk/pull/183)) and confirmed replies with opt-in checks ([#186](https://github.com/drakeg/creator-desk/pull/186)).
- **Published:** [v0.18.0](https://github.com/drakeg/creator-desk/releases/tag/v0.18.0) from `8b5209f`, with all four native builds green. All seven downloads match `SHA256SUMS.txt`.
- **Open verification:** Live posting and checks. Issues [#48](https://github.com/drakeg/creator-desk/issues/48) and [#49](https://github.com/drakeg/creator-desk/issues/49) stay open until the owner confirms them on a real channel.

## Comments inbox increment (merged in [#183](https://github.com/drakeg/creator-desk/pull/183), for v0.18.0)

- **Full replies ([#84](https://github.com/drakeg/creator-desk/issues/84), [#48](https://github.com/drakeg/creator-desk/issues/48)):** **Show all replies** reads up to 500 replies for one thread and settles an unknown response status. The answer is kept until the conversation changes.
- **History:** a refresh can load the newest 100, 300 or 500 threads. A shorter refresh keeps older saved threads and labels them as not rechecked.
- **Triage:** filter by video or last activity, search video titles, mark all matching comments reviewed, undo, and open the exact comment on YouTube.
- **Boundaries:** read-only, user-triggered, existing permissions only. Replies are shown but not saved. Posting replies stays in [#49](https://github.com/drakeg/creator-desk/issues/49); background checks stay in #48.
- **Open verification:** live Google-account behavior is untested; CI uses synthetic YouTube responses.

## Release checkpoint — v0.17.0 (published December 31, 2026)

- **Scope:** Minor release with Projects and Competitors ([#175](https://github.com/drakeg/creator-desk/pull/175)), Audience and the unassigned-runner retry ([#177](https://github.com/drakeg/creator-desk/pull/177)), the npm audit fixes ([#180](https://github.com/drakeg/creator-desk/pull/180)), and the comments storage fix that lets affected apps open again ([#182](https://github.com/drakeg/creator-desk/pull/182)).
- **Publishing:** Merging the version bump to `main` publishes the release once all four native builds pass. Verify the seven downloads and `SHA256SUMS.txt` on the release page before calling it complete.
- **Open verification:** Live Google-account behavior for all three features. Issues #37, #38, #39, #81 and #82 stay open until the published release is tested.

## Audience increment (merged in [#177](https://github.com/drakeg/creator-desk/pull/177), for v0.17.0)

- **Dashboard → Audience ([#37](https://github.com/drakeg/creator-desk/issues/37), [#38](https://github.com/drakeg/creator-desk/issues/38), [#39](https://github.com/drakeg/creator-desk/issues/39)):** country, device, subscription and age/gender tables for a chosen date range. Volume shares are out of the listed views, with the channel total shown when it differs. Age and gender percentages are YouTube's own and are kept separate; withheld groups say "Not reported", never 0%.
- **Storage:** the 12 most recently refreshed date ranges per workspace are kept for offline use and validated on open, backup and restore. Uses the existing analytics permission.
- **CI reliability:** `retry-unassigned-runners.yml` re-runs a build job only when GitHub cancelled it before it started (up to three times). Jobs that ran and failed are never retried.
- **Open verification:** live Google-account behavior is untested; CI uses synthetic YouTube responses.

## Projects and Competitors increment (merged in [#175](https://github.com/drakeg/creator-desk/pull/175), for v0.17.0)

- **Projects ([#82](https://github.com/drakeg/creator-desk/issues/82)):** the placeholder tab is now a local idea board with hook, angle, notes, checklist, status, search and source citations. **Save an idea** is available on Research and Competitors results. A source video's title cannot be reused as the idea's title. "Closest to done" sorts by the creator's own status and finished steps only.
- **Competitors ([#81](https://github.com/drakeg/creator-desk/issues/81)):** the placeholder tab is now a watchlist of up to 15 public channels. Each upload is compared with the median of at least five uploads from the same channel with similar length and age; otherwise the reason for no comparison is shown. Limited to 40 user-triggered checks per workspace per UTC day; saved results are cleared after 30 days.
- **Storage:** both use workspace-scoped records in the existing SQLite settings table, validated on open, backup and restore. No schema migration, OAuth scope, dependency or paid service was added.
- **Repairs:** the app now reports its real version (it was fixed at 0.15.1 in Settings and 0.12 in the sidebar), and working tabs no longer say "Planned".
- **Open verification:** live Google-account behavior is untested; CI uses synthetic YouTube responses. Issues close only after a release is tested.

## Release checkpoint — v0.16.1 (published December 28, 2026)

- **Scope:** Patch release incorporating merged [#171](https://github.com/drakeg/creator-desk/pull/171) and [#172](https://github.com/drakeg/creator-desk/pull/172): synchronous draft-operation exclusion and regression coverage. The previously published [v0.16.0](https://github.com/drakeg/creator-desk/releases/tag/v0.16.0) predates those fixes.
- **Acceptance:** All four platform CI build/install/E2E tests, badge validation, high-severity npm audit, signed/unsigned artifact disclosures, SHA256 manifest and exact release tag verified before publishing as complete.
- **Open verification:** Google account access and first explicitly approved real-video metadata edit remain unverified; preserve full per-field consent.
- **Distribution:** Use successful 14-day GitHub Actions preview artifacts until a matching v0.16.1 release has genuinely been published. Do not confuse preview success with published installers.

## Completed implementation milestones

- **Foundation:** workspace persistence and backups, sandboxed Electron bridge and installable cross-platform desktop packaging.
- **Analytics:** channel history, reports and Reach/Retention slices with explicit data coverage limits.
- **Creator MVP through v0.15.1:** topic Research, proactive owned-video Optimize feed, recent comments inbox, locally owned media Shorts, exact per-field YouTube approval, readback and audit. See [docs/release-notes.md](docs/release-notes.md).
- **Recent merge work:** PRs #96–#98 improved metadata advice, added individual approval controls and created the v0.15.1 checkpoint. Merged code does not automatically prove publication or real-channel acceptance.

## White-label foundation — current release increment

- Publisher build-time product name and light/dark accent configuration with strict JSON validation, default Creator Desk identity and UI title/sidebar updates (current PR).
- Installer icons, package identities, upgrade paths, OAuth publisher ownership, third-party notices and end-to-end branded release tests are **not yet complete**. See [white-label roadmap](docs/WHITE-LABEL.md). Do not describe this release as fully white-label.

## Next Sprint — Better creator recommendations

**Goal:** Give a creator a practical, reviewable list of improvements that actually helps decide what to change, beyond character-count checks.

- Distinguish factual metadata observations from title/description proposals and missing context.
- Preserve unsubmitted local draft edits when refreshing video metadata; warn when the same field changed remotely, and invalidate previous field approvals (current feature slice).
- Save/restore individual owner-video drafts in workspace-scoped SQLite settings with explicit Save/Remove actions, bounded to eight videos per workspace; compare saved baseline against current metadata before showing edits (current feature slice).
- Add per-video proposed-field and unsaved-since-save indicators, and explicit field-by-field restore-to-current-YouTube controls (current feature slice).
- Require explicit per-field Keep local / Use current YouTube resolution for conflicting saved/refresh drafts, preventing approval or saving until resolved (current PR).
- Add session opt-in, debounced local autosave for edited video drafts; skip unresolved remote conflicts, preserve exact per-video approval requirement (current PR).
- Drain in-flight autosaves before removing drafts or cleaning up successfully published video drafts; prevent queued saves during removal (current CI repair slice).
- Serialize explicit manual Save draft after any in-flight older autosave so the creator's chosen draft remains the latest persisted copy (current reliability slice).
- Prevent overlapping per-video Save/Remove/Publish operations with immediate lock and disabled draft action controls; review app-level race tests and manual installed-app behavior before the next release (current reliability slice).
- Add direct regression coverage of the synchronous operation guard, prevent duplicate publishes across videos before a render, and disable review/confirm during pending local draft operations (current reliability slice).
- Add broader app-level cancellation/race tests and persistent preferences if pilot demand supports it (future slice).
- Validate chapter timestamp components (seconds and hour-format minutes below 60) with read-only warnings and regression fixtures (current feature slice).
- Add a mutually exclusive local-draft-work filter to find saved drafts, unsaved edits and unresolved conflicts across owned videos without extra API calls (current feature slice).
- Add optional action-first ordering of already loaded owned videos (conflicts, unsaved edits, saved copies, metadata gaps); stable input order and no invented performance score (current increment).
- Provide per-video progress states and prioritization, with honest unknown metrics.
- Verify via fake/owned metadata fixtures and installed Electron tests. No autonomous YouTube writes.
- Validate first pilot usability before expanding API cost or adding paid inference.

## Current comment triage slice

- Add a per-comment "Copy reply context" action with author, comment text, video ID and thread comment ID, for manual reply drafting; no YouTube write or new API access (current feature PR).

- Add local search across author, text and video ID and an explicit attention-first or recent sort for the already loaded inbox; no new API requests or automatic replies (current PR).
- [PR #128](https://github.com/drakeg/creator-desk/pull/128) merged with improved Google denial diagnostics and guarded use of previously authorized channel access. Real-channel success is not verified.

## Comment replies and checks — in review

- Write a reply in the inbox, optionally drafted by a chosen AI provider (Ollama or compatible) under its own permission ([#49](https://github.com/drakeg/creator-desk/issues/49)).
- Post one reviewed reply at a time using the separate Google editing permission. Recheck the comment first, record every attempt, never resend an uncertain post, and read the result back.
- Check for new comments every 15 minutes to 3 hours while the app is open, off by default, with backoff and quota waits ([#48](https://github.com/drakeg/creator-desk/issues/48)).
- Tell an empty inbox apart from conversations YouTube no longer returns.
- Tested with synthetic YouTube responses only. Posting from a live channel still needs owner acceptance.

## Following Sprint — Comments and Shorts time savings

- Improve unanswered/new comments triage without mislabeling incomplete YouTube reply data.
- Shorten the path from a creator's **own** uploaded video/local media to usable Shorts while respecting YouTube media access constraints.
- Test offline/failure handling, privacy, cancellation and cross-platform packaging.

## Release cadence

Use [RELEASES.md](RELEASES.md) and [docs/VERSIONING.md](docs/VERSIONING.md) for semantic versioning, installed-app gates and evidence. Continue to the next ready backlog item after a completed sprint or merge; do not interpret pending CI as a green release.
