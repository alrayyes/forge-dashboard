# Use a merge queue

A GitHub organization repository can require a merge queue. There, **Merge** adds
the pull request to the queue instead of merging it at once. It stays on the board
until the queue merges it, and its branch is kept. When GitHub refuses it, the
board shows GitHub's own reason.

## While it's queued

The row says **In merge queue** with its position. It has no **Merge** button,
auto-merge or **Update branch**: GitHub merges it when its turn comes and its
checks pass there.

Others leaving or merging moves it up. GitHub takes a moment to renumber its
queue, so the board reads the positions again about 20 seconds after the last
change. That needs the repository's webhook.

If your App isn't allowed to read the queue, the board still lists the pull
request, without that note.

## If the queue drops it

The queue let it go without merging. A box on the row says why, and its
button opens it on GitHub, where you can add it to the queue again. The note
clears after a new commit, or once it's queued again.

GitHub normally tells the board at once. If that message is lost, or the
repository has no webhook, the next refresh reads why from GitHub.

If you removed it yourself, the row goes back to normal. That needs
[GitHub sign-in](sign-in-with-a-forge-account.md): without it, the row says
someone removed it.

To hear about it, see
[Turn on notifications](turn-on-notifications.md#choose-what-you-hear-about).
