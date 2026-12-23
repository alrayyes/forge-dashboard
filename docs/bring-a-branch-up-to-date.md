# Bring a branch up to date

A row that reads **Behind main** means the base branch has changes this pull
request doesn't have yet. If your base branch isn't main, the chip shows its
name instead.

## Update it yourself

Press **↻ Update**, the button beside the **Behind main** chip, on the row or
in the pop-up. Assistive technology reads it as **Update branch**. The forge
adds the base branch to yours. The chip itself is plain status and does nothing
when pressed. The same button sits beside **Conflict not confirmed** and beside
**Stopped**, when the branch is behind too.

The button goes as soon as you press it, and an **Updating branch** chip takes
its place with a countdown to the next refresh. When the branch is current, the
chip turns into **Settled** for a moment and the row goes back to normal. While
it waits, CI reads Running, because the old result belongs to the commit being
replaced.

If the update hasn't landed after five minutes, the row says it timed out and
offers **Retry**. If the request fails at once, the button comes back with the
reason in a message.

## Ask a bot

Dependabot and Renovate pull requests have a rebase button of their own, which
stays the main one:

- `Dependabot: Rebase` asks Dependabot to rebase. `Dependabot: Recreate`
  starts the pull request over.
- `Renovate: Rebase` ticks the rebase box in the pull request's description.

A bot acts on its own schedule, usually within a few minutes. The chip reads
**Rebase requested**, then **Rebasing** once the bot has pushed, then
**Settled**. After ten minutes with no sign of the bot, the row says it timed
out and offers **Retry**.

You can't ask twice. While a Renovate rebase is waiting, the button becomes
**Cancel Renovate rebase**. That clears the box, as long as Renovate hasn't
started. While a Dependabot command waits, neither command is offered.

Dependabot refuses a branch that holds a commit it didn't write. On such a pull
request you get **Update branch** and `Dependabot: Recreate` instead of the
rebase. Recreate throws the other commits away.

## Why it matters

A repository can require a branch to be current before it merges. A pull
request on auto-merge then shows **Waiting for update** until you update it.

The Bots page counts the green bot pull requests that are behind in a chip
reading "Behind the base branch" and the count. Press it to list them.
