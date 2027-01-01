# Title, description and tag suggestions

Everything here is in **Optimize** and edits a local draft. Updating YouTube still needs the separate permission, per-field approval and confirmation described in [approved changes](YOUTUBE-EDITING.md).

## Without AI

- **Tag check** lists repeated tags, tags whose words appear nowhere in the title, description or transcript, and the length against YouTube's 500 characters. It cannot know whether a tag suits the video, so it only asks you to look.
- **Check more of your channel** reads the first 50, 200 or 500 synced uploads (one quota unit per 50) and lists empty or short descriptions, sections you expect, and tags to check. **Open** brings a video into the editor.
- **Description rules** are yours: a minimum length and up to 12 phrases every description should include. Nothing else is treated as missing. Rules are kept per workspace and included in backups.
- **Changes made from Creator Desk** lists the last 50 confirmed updates with their before and after text.

## With your own AI provider

Off until you add a provider under **Video suggestions** and allow it. It is separate from the Shorts and reply providers. Ollama works. Each request sends that video's title, description, tags, up to 10 of your other titles, your note, and the transcript if you added one. IDs, analytics and Google credentials are not sent.

| Button | Result |
| --- | --- |
| Suggest titles | Up to five editable alternatives with a length count and reason |
| Draft a description | Text to add above or below your current description, which stays in place |
| Suggest tag changes | Tags to add, and existing tags to remove, each with a reason |

Checks applied to every answer:

- Titles and tags with a link, time or promotion that is not in your material are dropped. In descriptions, only those sentences are left out, and the count is shown.
- Numbers that are not in your material are marked **Check before using**. Other facts are not verified, so read the text before using it.
- Reasons that promise views, clicks or ranking are replaced with a note that no supported reason was given.
- If the video changed on YouTube since it was loaded, the request stops and asks you to refresh.

## Transcripts

Paste text, or choose an SRT, VTT or text file under 2 MB. Creator Desk does not download captions. The transcript is kept until you close the app and is not saved or backed up. If it is too long for the provider's **Characters per request**, passages from across the video are sent and the share is shown.

## Limits

- The review step warns if a description change would remove links or disclosure lines.
- Up to 50 drafts can be saved per workspace. A very long description may be too large to save locally. It can still be copied or approved.
- Tested with synthetic YouTube and AI responses only, not a live channel or a real model.
