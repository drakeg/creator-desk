Creator Desk 0.22.0 — Cleaner Shorts, AI models you already have, and a catch-up card

Spend less time trimming Shorts, use the AI models already on your computer, and see what changed since you last looked.

New: Cleaner Shorts
- Suggested clips start and end on whole sentences, and no longer overlap. "Move to whole sentences" does the same for a clip you set by hand.
- Optionally remove pauses over 0.6 seconds at export. Captions move to match, and your original file is not changed.
- Optional word-by-word captions. When your speech provider gives no word times, they are estimated from word length.

New: AI providers
- AI models already installed on this computer are found and listed first.
- Presets for nine online services, plus Claude. Online services receive the text you send them and may charge you.
- Servers that refuse JSON mode, such as LM Studio, now work.

New: Since you last looked (Dashboard)
- New comments, competitor changes and agent proposals in one place, from data already saved on your computer.

Permissions
- No new Google permission and no extra YouTube requests.

Before you upgrade
- Back up your workspace. There is no database migration.
- macOS packages are ad hoc signed and not notarized. Windows builds are unsigned.

Not yet verified
- Tested with synthetic data, not real footage with background noise, a real speech model or real accounts with each online provider.

---
Creator Desk 0.21.0 — What viewers ask for, chapters, competitor alerts and agent access

See what your viewers keep asking, add chapters from a transcript, hear about changes on the channels you watch, and let your own AI agents leave suggestions.

New: What viewers ask for (Comments)
- Questions, requests and problems in your saved comments, and topics raised by at least three viewers. Each links to its comment or starts an idea.
- It uses English word rules on your computer, not AI.

New: Chapters (Optimize)
- Draft chapters from an SRT or VTT file, using the longest pauses or your own AI provider. Every time comes from the file.
- YouTube's chapter rules are checked. The list goes into your local description draft, and nothing is published until you approve it.

New: Competitor alerts
- Views per hour between checks, and a list of new uploads, breakouts, videos speeding up, and title or thumbnail changes, kept for 30 days.
- Optional checks every 6, 12 or 24 hours while the app is open, with a desktop notification. The daily limit is now 80 checks, and 15 are kept for you.

New: AI agents (Settings)
- Let Paperclip or another AI agent on this computer read your saved channel data and leave draft versions and ideas. It is off until you turn it on, with one key per agent and an activity list.
- Agents cannot publish, reply, delete or change settings. See docs/AGENT-ACCESS.md.

New: Shorts
- Show the whole picture over a blurred background.

Permissions
- No new Google permission. Scheduled competitor checks use YouTube quota only if you turn them on. Agents share up to 100 YouTube lookups a day.

Before you upgrade
- Back up your workspace. There is no database migration. Agent keys are not part of backups.
- macOS packages are ad hoc signed and not notarized. Windows builds are unsigned.

Not yet verified
- Tested with synthetic data, not a live Google account, a real AI model or a real Paperclip agent.

---
Creator Desk 0.20.0 — What is working, and what changed

See which of your videos to look at first, what happened after you changed one, and how a new version compares before you approve it.

New: Where to look first
- Each video shows its saved click-through rate beside your own videos of similar length, and how many viewers are still watching at 30 seconds.
- A list covers every synced upload, most impressions first. It is not a score, and it says when there is too little data to compare.

New: What happened after a change
- Changes made from Creator Desk show equal periods of 7, 14 or 28 days before and after, beside the rest of your channel for the same days.
- A difference is not proof that the change caused it.

New: Compare before you approve
- Keep up to five named versions of a draft per video, and load one with undo.
- See up to three thumbnail images beside the current one, at a large and a small size, on light or dark. Images are not saved or uploaded.

Improved
- Only the build made for a version can publish it, so a later change can never slip into a release.

Permissions
- No new Google permission and no extra YouTube requests. These figures come from Reach and Retention data already saved on your computer.

Before you upgrade
- Back up your workspace. There is no database migration.
- macOS packages are ad hoc signed and not notarized. Windows builds are unsigned.

Not yet verified
- Tested with synthetic Reach and Retention data, not a live Google account.

---
Creator Desk 0.19.0 — Title, description and tag suggestions

Improve videos you have already published. Suggestions fill a local draft, and YouTube changes only after you approve each field.

New: Suggestions from your own AI provider
- Up to five editable titles, each with its length and the reason for it.
- A description draft added above or below your current text, which stays in place.
- Tags to add and remove, each with a reason.
- Optional transcript, pasted or from an SRT, VTT or text file. It is kept only until you close the app.
- Suggestions are off until you add a provider and allow them. Ollama works. Video IDs, analytics and Google credentials are not sent.

New: Checks on AI answers
- Links, times and promotions that are not in your material are left out.
- Numbers that are not in your material are marked "Check before using". Other facts are not verified, so read the text before you use it.
- A request stops if the video changed on YouTube since it was loaded.

New: Without AI
- Check up to 500 uploads for empty or short descriptions, sections you expect, and tags to review. Any result opens in the editor.
- See repeated tags, tags your video never mentions, and the 500-character limit.
- The review step warns when an edit would remove links or disclosures.
- See the last 50 changes made from Creator Desk, with before and after text.

Improved
- Save up to 50 drafts per workspace, up from 8.

Permissions
- No new Google permission. Updating a video still uses the existing, separate editing permission.

Before you upgrade
- Back up your workspace. There is no database migration.
- macOS packages are ad hoc signed and not notarized. Windows builds are unsigned.

Not yet verified
- Suggestions are tested with synthetic YouTube and AI responses, not a live Google account or a real AI model.

---
Creator Desk 0.18.0 — Comment inbox and replies

Read whole conversations, catch up on older comments, and answer them without leaving the app. Nothing is posted until you confirm the exact text.

New: Replies
- Write a reply in the inbox, or ask your own AI provider for a draft you can edit. AI drafts are off until you allow them for comment replies.
- A review step shows the channel, video, parent comment and exact text. Only "Confirm and post this reply" sends anything.
- Before sending, the app rereads the comment and stops if it was deleted, edited or closed to replies. An uncertain post is never sent again automatically.

New: Comment checks
- Optional checks every 15, 30, 60 or 180 minutes, per channel, only while the app is open. They are off by default and never post anything.

Improved: Comments inbox
- "Show all replies" reads up to 500 replies in a conversation and settles an unknown response status.
- Load the newest 100, 300 or 500 conversations. A shorter refresh keeps older saved ones and their reviewed marks.
- Filter by video or last activity, search video titles, mark all matching comments reviewed with Undo, and open the exact comment on YouTube.
- An empty inbox is now distinct from conversations YouTube no longer returns, and your own reply no longer marks a conversation as new.
- Reviews made while a refresh is running are no longer lost.

Permissions
- Reading comments needs nothing new. Posting a reply uses the existing, separate Google editing permission.

Before you upgrade
- Back up your workspace. Reply records and check settings are included in backups. There is no database migration.
- macOS packages are ad hoc signed and not notarized. Windows builds are unsigned.

Not yet verified
- Replies and checks are tested with synthetic YouTube responses, not a live Google account or a real AI model.

---
Creator Desk 0.17.0 — Projects, Competitors and Audience

Three working areas replace the last placeholder tabs. Everything runs on your computer with the YouTube access you already granted. No new Google permission or paid service is needed.

New: Projects
- Keep video ideas with a hook, angle, notes, checklist and status. Search them, or sort by how close they are to done.
- Save an idea straight from a Research or Competitors result, with its source kept as a citation. A source video's title cannot be reused as your idea's title.

New: Competitors
- Watch up to 15 public channels. Each recent upload is compared with the typical (median) views of at least five uploads from the same channel with similar length and age. When there is not enough to compare, the app says why.
- Checks run only when you ask, up to 40 per workspace per UTC day. Saved results are cleared after 30 days.

New: Dashboard → Audience
- See countries, devices, subscription status, and age and gender for a date range you choose.
- Groups YouTube withholds are shown as "Not reported", never as 0%.
- The 12 most recently refreshed date ranges stay available offline.

Fixed
- Important: versions 0.15.0 to 0.16.1 could stop opening, and could not create backups, after saving about 40 or more comments. If this happened to you, install 0.17.0 and open it. Your workspace, comments and reviewed marks are recovered automatically.
- Settings and the sidebar now show the app's real version.
- Working tabs no longer say "Planned".

Security and maintenance
- All known npm audit findings are fixed. They affected build tools, not the installed app.
- Electron is updated to 45.8.3, with lint tooling and icon updates.
- Build jobs that GitHub cancels before they start are retried automatically. Jobs that ran and failed are not.

Before you upgrade
- Back up your workspace. Projects, Competitors and Audience data are included in backups. There is no database migration.
- macOS packages are ad hoc signed and not notarized. Windows builds are unsigned.

Not yet verified
- Projects, Competitors and Audience are tested with synthetic YouTube responses, not a live Google account.

---
Creator Desk 0.16.1 — Draft operation reliability

Patch checkpoint; publication is gated on the four native build/install/test jobs and verified release downloads.

- Prevent overlapping Save, Remove and Publish operations for the same video.
- Prevent concurrent publishes across videos even before the interface updates; correctly show pending Save/Remove operations and disable review/confirm while the selected video is busy.
- Add regression tests for same-video contention, cross-video local operation independence, global publish exclusion and retry after failure.
- Preserve workspace data and exact per-video/per-field approval. No new permissions, dependencies or paid services.
- Live Google-account acceptance remains unverified. Preserve a workspace backup before upgrading. macOS packages are ad hoc signed and not notarized; Windows builds are unsigned.

---
Creator Desk 0.16.0 — Saved drafts and creator workflow refinements

Published December 26, 2026: https://github.com/drakeg/creator-desk/releases/tag/v0.16.0. This checkpoint predates the draft-operation fixes in PRs #171 and #172.

Changes since 0.15.1:
- Save workspace-scoped editable optimization drafts across restarts; remove saved copies without losing active edits.
- Optional session-only per-video local autosave, with race protection for manual saves, deletion and cleanup after approved metadata updates.
- Field-by-field conflict resolution when refreshed YouTube metadata differs from saved local drafts.
- Filter uploaded videos by basic metadata gaps or unfinished local draft work. Optionally prioritize conflicts, unsaved edits and saved copies without inventing reach scores.
- Faster local comment review, including context copying, search and sorting; no automatic YouTube replies.
- Improved Google permission and API error guidance, while continuing exact per-video, per-field approval before any metadata changes.
- Continued dependency, platform packaging, CI and security maintenance, including the high-severity npm audit gate and patched plist compatibility. No paid services introduced.

Test limitations:
- A live Google account and real-video approved metadata edits require explicit owner acceptance; do not treat synthetic CI fixtures as live approval.
- Optimize loads up to eight owned, synced uploads; no guaranteed rank or keyword-volume estimates.
- macOS installers are ad hoc signed and not notarized; Windows builds are unsigned. Preserve workspace backups and a known-good installer when testing upgrades.
- White-label installer identity, complete comment history pagination, advanced Shorts workflows and validated customer demand remain planned.

---
Creator Desk 0.15.1 — Selective approval and improved optimization drafts

Patch release for individually approved YouTube metadata updates:
- The Optimize editor now has separate title, description and tags approval checkboxes, all unchecked by default. Edit drafts freely and select only the fields to update.
- Review selected changes presents the exact before/after values for checked fields only. Changing a draft or checkbox clears the previous confirmation. No automatic posting occurs.
- The main process independently rejects any update request that modifies an unchecked field. The authorized YouTube snippet update preserves unselected title, description and tags and still verifies current ownership, freshness and readback.
- The local audit record includes the individually approved field names.
- Optimize now offers factual title/description-alignment and chapter-start checks. Empty descriptions can use an editable title-grounded starter; v0.15.1 fixes starter paragraph breaks. The placeholder cannot be submitted unchanged.
- Google editing permission remains optional, broad, and separate from read-only recommendations. See docs/YOUTUBE-EDITING.md. Don't apply edits to a real video without checking the exact diff first.
- Electron cross-platform CI must pass on macOS ARM64/Intel, Windows x64, and Linux x64 before release publication; installers/checksums must be verified independently. No new dependencies or paid services.

---
Previous release notes

Creator Desk 0.15.0 — Comments and proactive YouTube optimization

New: Automatic vidIQ-style Optimize feed
- For a connected channel, Creator Desk opens Optimize on launch instead of making you choose a video or request an analysis.
- The latest eight synced uploads receive individually loaded, factual rule-based quality suggestions. Each card puts the channel's video thumbnail on the left and the recommendations on the right.
- Advice currently covers title clarity, empty/short descriptions, repeated tags and candidate phrases from the title. It does not claim search-volume scores, guaranteed ranking improvements or AI-generated alternatives.
- Per-video editable drafts, review and refresh are available. Thumbnails may be unavailable if the YouTube image service cannot be reached.

New: Explicitly approved YouTube metadata updates (advanced testing)
- You may separately enable Google YouTube editing permission and apply exact reviewed title, description and tag changes to a video belonging to the connected channel.
- Every update is preceded by an exact before/after confirmation and a fresh ownership/metadata check. The app sends a single update, reads the result back and records verified changes in a local audit trail.
- Google grants the broad `youtube.force-ssl` permission, which can also authorize video/comment deletion. Creator Desk uses this privilege for individually approved metadata changes; it is not an edit-only Google scope. Declining permission leaves read-only analysis available.
- The app does not auto-publish recommendations, perform bulk edits, retry uncertain updates, or change privacy settings. Treat the first live-channel edit as an explicitly authorized acceptance test on a suitable owned video, not a proven production deployment.
- See docs/YOUTUBE-EDITING.md before enabling editing.

New: Recent comments inbox
- Read the connected channel's latest comment threads with manual refresh and new/updated, needs-response, replied and unknown-replies filters.
- Mark a comment reviewed locally. A conservative unknown status is displayed when YouTube did not return enough replies to establish whether the channel responded.
- The snapshot is bounded at two pages (up to 100 threads). This release does not post replies or guarantee coverage of older threads.

Updated runtime/dependencies
- Electron 45.3.3 and typescript-eslint 8.73.0 updates are merged.
- Existing Research, Shorts local-media workflow, Analytics, Reach, Retention and offline workspace tools remain present.

Still planned
- Richer recommendations grounded in actual video contents and audience needs rather than simple metadata checks.
- Full comment pagination, reply authoring/review, richer saved drafts and competitor/outlier research.
- Direct own-upload media editing without needing to select an authorized local copy.

Test and distribution
- Four-platform CI covers macOS ARM64, macOS Intel, Windows x64 and Debian/Ubuntu Linux x64. Verify installed-app checks, checksums and release assets before calling v0.15.0 published.
- macOS remains unnotarized (ad hoc signed); Windows remains unsigned.
- The new write-back functionality was exercised with synthetic Google API fixtures in CI and needs explicit real-owner acceptance before reliance on a live channel. Keep backups before first-time testing.
- Feature PR builds are available as short-lived artifacts so future patch/minor releases need not wait for a full sprint.
