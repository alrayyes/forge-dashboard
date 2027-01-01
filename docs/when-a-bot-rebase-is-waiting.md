# When a bot rebase is waiting

`Dependabot: Rebase` and `Renovate: Rebase` don't rebase anything
themselves. They ask the bot to do it, and the bot acts on its own schedule.
This page covers what the row shows while you wait.

## What the request does

`Dependabot: Rebase` posts the comment `@dependabot rebase` on the pull
request. `Renovate: Rebase` ticks the rebase box in the pull request
description. The dashboard remembers the request on the server, so a reload
doesn't lose it.

## While you wait

The button goes and the row shows a `Rebase requested` chip with the bot's
name and how long ago you asked. It can take a few minutes. Dependabot marks
that it saw your comment with a thumbs-up, and the chip then reads
`Dependabot got it`. When the bot pushes, the chip changes to `Rebasing`, and
it clears once checks start again, or two minutes after the push.

**The dashboard estimates this.** A bot reports no progress, so the
chip goes by time, the thumbs-up and new pushes. A timeout doesn't prove the
bot refused: it may still be queued.

You can't send a second request while one is waiting. For Dependabot that also
holds back `Dependabot: Recreate`, because recreating would throw away a
rebase in progress.

A rebase the dashboard asked for itself, because
[the page is kept up to date](keep-a-page-up-to-date.md), shows the same chip.
The buttons stay, though: `Dependabot: Rebase` is still offered, and choosing
it posts a second comment. The dashboard's own request doesn't time out, and a
refresh never sends it again. The chip goes once Dependabot pushes or the
branch is up to date.

## Cancel a Renovate rebase

While the rebase box is ticked, the row offers `Cancel Renovate rebase`
instead of the rebase button. It clears the box. Once Renovate has started
rebasing, the cancel is gone, because the dashboard can't tell from the
description alone whether the box is still in use.

## When the bot doesn't answer

After ten minutes with no sign of the bot, the row says it timed out and
offers Retry. For a Dependabot rebase with no thumbs-up, the line reads
`No reply from Dependabot yet. The command may have been dropped or rate
limited.` Choose **Ask again** to post the comment once more.

## Recreate asks first

`Dependabot: Recreate` rebuilds the pull request and discards any edits made
to it. Choosing it swaps the buttons for `Confirm recreate?` and Cancel.
Nothing is posted until you confirm.
