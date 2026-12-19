# When the pop-up can't reach the forge

The server keeps the last good read of each pull request, issue and release
pop-up, the newest 500. It drops a forge's reads when you disconnect that forge.

## A kept copy

When a read is rate limited or the forge can't be reached and a copy is kept, the
pop-up shows that copy with a note that it may be out of date. The note says why
the read failed and, where the forge said, when the limit lifts. A refused read
or a missing item stays an error.

## Opening a new pop-up

A pop-up this tab hasn't opened yet asks for the kept copy and starts the live
read at the same time. If something is kept, it shows at once with "Showing the
copy kept earlier. Reading the latest." The live answer then replaces it in
place, with no scroll jump or loss of focus. If nothing is kept, you see the
loading state. If the live read fails, the kept copy stays with the out-of-date
note.

When the server could only build the answer from a webhook delivery, it carries
the description and no conversation (`partial`). The pop-up shows the
description and says "Loading comments." in place of the comments, never "No
comments." The live answer then fills them in. If the live read fails, the pop-up
says the comments could not be read instead of showing an empty conversation.

## When the copy is current

For a pull request or issue, the server can vouch that a kept copy hasn't
changed, and the page may then skip the live read. That holds when all of these
are true:

- No comment, review, label, edit, close or reopen delivery named the item
  since the read began or in the 5 seconds before it.
- The read is less than 60 seconds old, because a reaction sends no event.
- The repository's webhook was working when the read began and since.

A webhook seen broken, or one the dashboard had to create or repair, withdraws
every earlier read of that repository. This never applies on Forgejo, which
doesn't send those events, after a restart or to a release. The server holds at
most 64 such reads, in memory.

To fix a webhook that isn't working, see [Fix a webhook that isn't
updating](fix-a-webhook-that-isnt-updating.md).
