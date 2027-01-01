# vidIQ and open-source review, January 2027

Checked January 1, 2027, from vidIQ's [plan and credit table](https://support.vidiq.com/en/articles/13928456-features-credits-by-plan), [feature page](https://vidiq.com/features/) and the projects' own README files. Some pages were stored copies from October to December 2026. The projects' source and screenshots were read. None was installed or tested.

Creator Desk builds its features independently. No code was copied from these projects.

## What changed at vidIQ

- Most AI tools now use one monthly credit balance.
- vidIQ data is available inside Claude, ChatGPT and other assistants through an MCP connector.
- Instagram planning and research were added.
- The connector also covers clipping, voiceover, music, motion graphics and video generation.

## Gaps

| vidIQ feature | Creator Desk | Plan |
| --- | --- | --- |
| Optimize suggestions, title and description generators, recommended tags | Included | — |
| Outliers, competitor tracking | Included, up to 15 channels, with opt-in checks, views per hour and alerts | — |
| Comment replies | Included, confirmed one at a time | — |
| Clipping | Included in Studio | Smarter framing: [#73](https://github.com/drakeg/creator-desk/issues/73) |
| Compare thumbnails | Included | — |
| Comment analysis | Included: questions, requests, problems and shared topics | — |
| Chapter generator | Included, from a timed transcript | — |
| Keyword scores, keyword tracking | Keyword ideas, plain measures and rank tracking, in review for v0.23.0 | No invented volume or score |
| Title and thumbnail change history | Own changes, and watched competitors for 30 days | — |
| Channel audit, subscriber analysis | Channel audit, in review for v0.23.0 | Done once released |
| Trend alerts, most viewed | Watched channels only | Wider trends: P2 |
| Script writer, daily ideas, AI coach | Missing | P2, with the creator's own AI provider |
| Title and description translations | Missing | P2 |
| Best time to post | Missing | P2, needs research on available data |
| MCP connector | Included, [on this computer only](AGENT-ACCESS.md) | — |
| Title and thumbnail scores | Left out on purpose | Creator Desk shows measured results instead |
| Instagram, video generation, voice cloning, human coaching, browser extension | Missing | Not planned now |

vidIQ [says it has no dedicated A/B testing tool](https://vidiq.com/compare/tubebuddy-alternatives/) and points to YouTube Studio's own test.

## Similar open-source projects

| Project | License | What it is | Worth learning from |
| --- | --- | --- | --- |
| [youtube-studio](https://github.com/ahmedmostafa147/youtube-studio) | MIT | Closest match. Local Python dashboard with an Arabic interface | Keyword measures with stated limits, chapters, rank tracking, undo log |
| [youtube-niche-finder](https://github.com/pandich93/youtube-niche-finder) | MIT | Self-hosted niche and outlier research, needs Docker and PostgreSQL | Visible scoring terms, title and thumbnail change alerts, comment gaps |
| [ViralMint](https://github.com/openclaw-easy/ViralMint) | AGPL-3.0 | Local video pipeline: trends, clipping, voiceover | Timeline clipping. It also downloads other people's videos, which Creator Desk does not do |
| [youtube-marketing-skills](https://github.com/adityaarsharma/youtube-marketing-skills) | MIT | Commands for AI coding assistants, with live channel tools | Comment mining, hooks, traffic sources |
| [openoutlier](https://github.com/codelasak/openoutlier) | MIT | Outliers across five social networks | Not reviewed beyond its description |
| [Open-Tube-SEO](https://github.com/BizMapper/Open-Tube-SEO) | MIT | Describes itself as a vidIQ alternative | Not reviewed beyond its description |

Creator Desk's differences are signed-in channel data in an installed app, no server or Docker to run, per-field approval with verified readback, and measured results after each change.

## What their dashboards show, and how

| Project | What it presents | How |
| --- | --- | --- |
| youtube-niche-finder | Totals, what happened in the last 24 hours (new outliers, speeding up, rising channels, title and thumbnail swaps), outlier channels, future competition | Six number tiles, one digest card, then two columns of ranked rows, each ending in one multiplier. Below a minimum sample it says so instead of showing a number |
| youtube-studio | Views per hour, channel audit, milestones, earnings estimate, per-video report | One page per job. Checks are pass, warning or fail with a tip, and add up to a score out of 100 |
| openoutlier | Every post as a multiple of its account's median, best days and times | Badges on the post itself, number tiles and a day by hour heat map. Slots with few posts are not ranked |
| Open-Tube-SEO | Title, description and tag score | Side panel on YouTube with an 18-point checklist |

**Used here:** the change digest, one multiplier per row, and "not enough data" instead of a guess. **Left out:** combined 0–100 scores and estimated earnings, because neither can be checked. **Added since:** a "since you last looked" card at the top of Dashboard. **Worth adding:** posting times from the creator's own uploads.

## How ViralMint makes Shorts

1. Transcribes the video on the computer with Whisper, keeping the time of each word.
2. Asks an AI model for the best moments, judged on the opening line, whether the clip makes sense alone, density, clean start and end, and payoff. It scores each one.
3. Moves each start and end to the nearest sentence, then drops clips that overlap or repeat a topic.
4. Cuts the clips, and optionally removes silence and filler words.
5. Makes them vertical with a crop box the person draws, or the whole picture over a blurred copy. It does not follow a speaker.
6. Burns in word-by-word captions, then picks a thumbnail frame and writes a title, description and tags.

The creator can also mark clips by hand on a timeline that shows the video's own frames.

| Step | Creator Desk |
| --- | --- |
| Transcript, AI moments, captions, export | Included |
| Whole picture over a blurred background | Added in this update |
| Sentence-aware edges, no overlapping suggestions | Included |
| Silence removal, word-by-word captions | Included |
| Filler word removal | Not planned yet |
| Timeline with video frames | Planned |
| Following the speaker | [#73](https://github.com/drakeg/creator-desk/issues/73). ViralMint does not do this either |

ViralMint is licensed under AGPL-3.0, so its code cannot be used here without putting Creator Desk under the same terms. These are ideas to build independently.
