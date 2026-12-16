# Queue an update for the rate limit

When a forge has used up its request budget, **Update branch** can't run. The
dashboard lets you queue it, so it runs when the budget comes back and you
don't have to return to click again.

## Queue it

On a pull request that is behind its base branch, the button reads **Queue
update for 14:32**, the time the budget resets. For a Dependabot or Renovate
pull request it reads **Queue rebase for 14:32**.

Press it and a notice says **Update branch queued for 14:32**. The row shows
**Queued · 14:32**, with the time left (**Resets in 8m**) and a **Cancel**
button. Cancel takes it back, and the queue button returns.

On an armed pull request the row has no Cancel. Use **Cancel queued update** in
the pull request dialog.

## What runs at the reset

A short while after the reset, the dashboard reads the board again and looks at
the pull request before it does anything. It runs the update only if it still
applies. Otherwise it records why it did nothing:

- the pull request was merged or closed
- the branch is already current
- a conflict appeared
- the same request is already waiting
- the action is no longer offered

If the forge is still limited, the update moves to the new reset time. If the
forge doesn't answer, it tries again every five minutes. An hour after it came
due, the update is recorded as failed.

It uses the forge's saved sign-in. If you removed it, the update is skipped.

A queued update survives a page reload and a server restart. When the outcome
arrives while the page is open, a toast says whether it was done, skipped with
the reason, or failed. The outcome is kept for 24 hours.

## What you can't queue

You can queue **Update branch** and a bot rebase. You can't queue Merge, Close
or Cancel run, because they would act unattended on a pull request that may
have changed. To merge once the limit lifts, turn on Auto-merge instead. See
[Merge when checks pass](merge-when-checks-pass.md).

The button doesn't appear while the forge has budget left, on a pull request
that isn't behind, or while another host of that forge kind is unreachable.
