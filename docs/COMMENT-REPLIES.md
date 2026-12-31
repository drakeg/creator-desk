# Replying to comments and checking for new ones

## Posting a reply

Reading comments works without posting permission. To post, open **Comments → Posting replies** and allow it. This is the same Google permission used for [approved video edits](YOUTUBE-EDITING.md), so granting one grants both.

1. Choose **Write a reply** on a comment. Replies can be up to 3,000 characters.
2. Choose **Review reply**. The review shows the channel, video, comment and exact text.
3. Choose **Confirm and post this reply**.

Before sending, Creator Desk reads the comment again and stops if it was deleted, edited, moved or closed to replies. It then sends the reply once and reads it back.

| Status | Meaning |
| --- | --- |
| Posted and confirmed | YouTube returned the reply with the same text, under the right comment |
| Accepted, not yet confirmed | YouTube took the reply, but it could not be read back yet |
| Not confirmed / Interrupted | No clear answer arrived. The reply may or may not be posted |
| Not posted | YouTube refused it, or it was still missing at least 10 minutes later |

An unconfirmed reply is never sent again automatically. New replies to that comment are blocked until the first one is found, or has been missing for 10 minutes. **Check YouTube for this reply** looks again without posting. The same text is not posted twice in one conversation.

The last 500 attempts per workspace are kept on your computer and included in backups. Unsent text is kept while the app is open, not after it closes.

## Drafting with AI

This is optional and off until you add a provider under **Posting replies**. It is separate from the Shorts providers and has its own permission. Choosing **Draft with AI** sends that comment, up to 10 of its replies, the video title and your note. Names, IDs and Google credentials are not sent. A draft only fills the reply box.

## Checking for new comments

Checks are off by default. You can check every 15, 30, 60 or 180 minutes, per channel. They run only while Creator Desk is open and that channel is selected. There is no background service.

- Each check reads up to 100 threads for about 2 units of Google's daily quota. Every 15 minutes is about 192 units a day.
- After a failure the wait doubles, up to 6 hours. If the quota runs out, the wait is at least 3 hours.
- If Google refuses access, checks pause until you resume them or a manual refresh works.
- Saved comments are kept when a check fails. Disconnecting YouTube turns checks off.
