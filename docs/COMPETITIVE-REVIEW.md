# vidIQ and open-source review, January 2027

Checked January 1, 2027, from vidIQ's [plan and credit table](https://support.vidiq.com/en/articles/13928456-features-credits-by-plan), [feature page](https://vidiq.com/features/) and the projects' own README files. Some pages were stored copies from October to December 2026. None of the projects was installed or tested.

Creator Desk builds its features independently. These projects are listed to compare scope, not as a source of code.

## What changed at vidIQ

- Most AI tools now use one monthly credit balance.
- vidIQ data is available inside Claude, ChatGPT and other assistants through an MCP connector.
- Instagram planning and research were added.
- The connector also covers clipping, voiceover, music, motion graphics and video generation.

## Gaps

| vidIQ feature | Creator Desk | Plan |
| --- | --- | --- |
| Optimize suggestions, title and description generators, recommended tags | Included | — |
| Outliers, competitor tracking | Included, up to 15 channels, checked on request | Alerts and views per hour: P1 |
| Comment replies | Included, confirmed one at a time | — |
| Clipping | Included in Studio | Smarter framing: [#73](https://github.com/drakeg/creator-desk/issues/73) |
| Compare thumbnails | In review | — |
| Comment analysis | Missing | P1, next |
| Chapter generator | Missing | P1, next |
| Keyword scores, keyword tracking | Topic search only | P1, with visible measures instead of invented volume |
| Title and thumbnail change history | Own changes only | P1, for watched competitors |
| Channel audit, subscriber analysis | Partly: Audience and metadata checks | P1 |
| Trend alerts, most viewed | Missing | P1, with competitor alerts |
| Script writer, daily ideas, AI coach | Missing | P2, with the creator's own AI provider |
| Title and description translations | Missing | P2 |
| Best time to post | Missing | P2, needs research on available data |
| MCP connector | Missing | P2 |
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
