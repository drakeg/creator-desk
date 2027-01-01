# Creator Desk — Prioritized product and engineering backlog

This is a short, human-readable prioritization view. [GitHub Issues](https://github.com/drakeg/creator-desk/issues) contain individual acceptance criteria and are the authoritative work queue. [SPRINTS.md](SPRINTS.md) assigns active work. Avoid duplicating historical [tasks/todo.md](tasks/todo.md).

| Priority | Outcome / problem | State and link | Customer value / acceptance |
| --- | --- | --- | --- |
| P0 | Diagnose comment refresh API denials without guessing the cause | [PR #128](https://github.com/drakeg/creator-desk/pull/128) merged; live Google-account reproduction pending | Show safe, reason-specific 403 guidance for permissions, quota, disabled API and disabled comments; preserve cached inbox |
| P0 | App could not reopen or back up after saving about 40 or more comments | Fix in review, for v0.17.0; affects v0.15.0–v0.16.1 | One saved row per thread; stuck databases recover on the next start with nothing lost |
| P0 | Trustworthy CI and dependency risk | [#105](https://github.com/drakeg/creator-desk/issues/105), all known findings fixed December 31, 2026; see [audit review](docs/DEPENDENCY-MAINTENANCE.md) | High-severity audit gate active; remove the glob override when `@electron/asar` supports glob 15 |
| P0 | Verified README and central standards adoption | [PR #104](https://github.com/drakeg/creator-desk/pull/104), in review | Live badges and code-backed versions; docs/validation/agent rules |
| P0 | Apply **only** owner-selected YouTube metadata changes | [#89](https://github.com/drakeg/creator-desk/issues/89), merged implementation, acceptance still open | Per-field selection, fresh remote check, audit, no speculative writes |
| P0 | Add title-derived candidate tags into drafts without approval | [PR #99](https://github.com/drakeg/creator-desk/pull/99), in review | Individual add action; never implicitly check approval or publish |
| P1 | Filter videos to those with actionable metadata gaps | [#106](https://github.com/drakeg/creator-desk/issues/106), [PR #107](https://github.com/drakeg/creator-desk/pull/107) in review | Fewer manual clicks; no implied score, no extra API calls or approvals |
| P1 | Cohesive customer white-label packaging | [White-label roadmap](docs/WHITE-LABEL.md), first build-time branding slice in progress | Branding through native app, installers, identity, OAuth and notices must be verified before claiming full white-label readiness |
| P1 | More valuable owner-video recommendations | [#83](https://github.com/drakeg/creator-desk/issues/83), saved performance, change results, draft versions and thumbnail comparison merged in [#190](https://github.com/drakeg/creator-desk/pull/190), for v0.20.0; live-account acceptance pending | Video-specific evidence, helpful editable proposals and clear uncertainty |
| P1 | Title, description and tag suggestions for existing videos | [#45](https://github.com/drakeg/creator-desk/issues/45), [#46](https://github.com/drakeg/creator-desk/issues/46), [#47](https://github.com/drakeg/creator-desk/issues/47) merged in [#188](https://github.com/drakeg/creator-desk/pull/188), published in v0.19.0; live-account and real-model acceptance pending | Grounded, editable ideas; channel-wide gaps found in one check; nothing published without approval |
| P1 | Local persistent optimization drafts | Implemented in merged creator-workflow PRs; v0.16.1 published with draft-operation fixes from #171 and #172; real-user acceptance pending | Restore work across restart, resolve conflicts before approval, no unapproved YouTube writes |
| P1 | New/unanswered comments and reply triage | Roadmap [#31](https://github.com/drakeg/creator-desk/issues/31); full replies, 500-thread history, filters and bulk review merged in [#183](https://github.com/drakeg/creator-desk/pull/183); confirmed replies [#49](https://github.com/drakeg/creator-desk/issues/49) and opt-in checks [#48](https://github.com/drakeg/creator-desk/issues/48) in review; live-account acceptance pending | Accurate reply states, creator time saved, no unauthorized posting |
| P1 | Easier owner-video Shorts workflow | Roadmap, further slice | Only own media, fewer manual steps, permitted access and export reliability |
| P1 | Product-market fit and first SMB pilot | Discovery hypothesis | Recruit 3–5 creator/business pilots; record actual friction, weekly time savings and willingness to pay |
| P2 | Optional consent-based AI alternatives | Title, description and tag ideas in review (#45–#47); thumbnails and other formats future, opt-in | Explicit provider permission/cost disclosure; creator approves every edit |
| P1 | Audience geography, devices, subscription and demographics | [#37](https://github.com/drakeg/creator-desk/issues/37), [#38](https://github.com/drakeg/creator-desk/issues/38), [#39](https://github.com/drakeg/creator-desk/issues/39) merged in [#177](https://github.com/drakeg/creator-desk/pull/177), for v0.17.0; live-account acceptance pending | Stated denominators; withheld data never shown as zero |
| P1 | Competitor/outlier research and idea planning | [#81](https://github.com/drakeg/creator-desk/issues/81) and [#82](https://github.com/drakeg/creator-desk/issues/82) merged in [#175](https://github.com/drakeg/creator-desk/pull/175), for v0.17.0; live-account acceptance pending | Accurate public context, no unsupported scores or guarantees |
| P1 | Comment insights and chapters from a transcript | [January 2027 review](docs/COMPETITIVE-REVIEW.md), planned next | Recurring questions and requests from saved comments, each linked to the comment; chapter drafts from real timestamps only |
| P1 | Competitor alerts, views per hour, and title or thumbnail change history | [January 2027 review](docs/COMPETITIVE-REVIEW.md), planned | Measured between saved checks; opt-in and only while the app is open; shared daily quota limit |
| P1 | Keyword ideas with visible demand and competition measures, plus rank tracking | [January 2027 review](docs/COMPETITIVE-REVIEW.md), planned | No invented search volume; each measure and its quota cost shown |
| P1 | Channel audit: subscribers gained per video and traffic sources | [January 2027 review](docs/COMPETITIVE-REVIEW.md), planned | YouTube Analytics figures with dates; withheld data never shown as zero |
| P2 | Script outlines and daily ideas from your own AI provider; title and description translations | [January 2027 review](docs/COMPETITIVE-REVIEW.md), planned | Opt-in provider; each idea names its source; translations approved per video |
| P2 | Posting-time patterns from your own uploads | [January 2027 review](docs/COMPETITIVE-REVIEW.md), needs research | State sample size; confirm which viewer-activity data the API offers before promising it |
| P2 | Local MCP access for your own AI assistant | [January 2027 review](docs/COMPETITIVE-REVIEW.md), needs design | Off by default, read-only first, authenticated |
| P2 | Shared standards release/tooling updates | [Central standards](https://github.com/drakeg/madmallard-repository-standards) | Adopt tagged, verified tooling without coupling this repository |

## Commercialization hypothesis — not validated

**Buyer:** solo creators, small video agencies and SMB owners running their own YouTube channels. **Pain:** repetitive review and optimization across existing videos, response triage and Shorts preparation. **Promise to test:** save enough creator time to justify a modest monthly subscription or setup-plus-service offer. **Pricing experiment:** ask pilot customers about a $15–$39/month tool and optional assisted setup; this is a hypothesis, not current pricing or revenue. Prioritize demonstrable time saved and explicit consent over speculative growth metrics.

## Triage rules

1. Failed builds, security regressions and data/permission safety are P0.
2. Next, prioritize one usable customer workflow with a measurable acceptance test.
3. Backlog items become current Sprint work only when independently testable and appropriately scoped.
4. Preserve project independence, data, and current PR review gates. No unrequested paid service or production write.
