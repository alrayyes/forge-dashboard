# When an action is refused

Every action on a pull request can be refused: Merge, Close, Update branch,
Enable auto-merge, and the Dependabot and Renovate commands. The dashboard
asks the forge again why, then shows one plain sentence on the row. What
happens to the button depends on whether waiting could fix it.

## The pull request is already done

If the pull request is already merged or closed, the button gives way to plain
text: **Merged** or **Closed**. A short message says "Already merged. Nothing
left to do." or "Already closed. Nothing left to do." The text goes away on
the next refresh, when the row leaves the board. This happens whichever button
you clicked.

## Nothing left to merge

A Forgejo pull request whose change is already on its base branch can't be
squash merged: Forgejo answers with a server error. After such a failed merge
the dashboard compares the files the pull request changes on both branches. If
none of them differs, the row reads "Nothing left to merge: the change is
already on the base branch. Close this pull request." Merge locks, and
auto-merge stops with the same reason. If the files differ, or the dashboard
can't read them all, you see the usual server error line.

## Refusals that lock the action

Most refusals lock that action on that pull request, and no Retry is
offered. Clicking again would get the same answer.

- **A missing permission.** The sentence names what is missing, such as a
  permission on the App. If the server gave no usable sentence, it tells you
  to reconnect the account or check the App permissions in Settings.
- **A spent rate limit.** The sentence says the limit was reached and when
  actions resume, such as `Actions resume at 14:32 (in 12 min).`
- **Anything else the forge refuses.** A conflict, a branch that's behind,
  checks that fail or a protection rule all lock with the sentence the
  server gave.

## Refusals that stay clickable

Some refusals leave the button alone, because trying again may work.

- **The branch moved.** Merge again once the new commits are checked.
- **Auto-merge refused for now.** The forge can turn down a request to
  enable auto-merge while a check is still running, or while a merge of the
  same pull request is under way. Try again once it settles.
- **The forge failed on its own side.** The line reads "The forge had a server
  error. Try again in a moment." and clears by itself.
- **Nothing answered.** The line reads "Couldn't reach the server." and clears
  by itself.

## What the sentence says

The dashboard shows the server's own sentence only when it reads as a
sentence. Raw text, such as an address, a path or JSON, never reaches the row.
In its place you see one of two lines:

- **No reason given.** "The forge refused this action and gave no reason."
  The button stays clickable.
- **A gateway answered 502, 503 or 504.** The row reads
  `The forge didn't answer. Try again in a moment.`
