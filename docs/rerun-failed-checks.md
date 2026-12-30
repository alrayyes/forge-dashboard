# Rerun failed checks

When CI fails, you can start the failed jobs again without leaving the board.

## Rerun the failed jobs

Press **Rerun failed** on the row. If the forge refuses, the row shows its
reason. A row waiting on a bot's rebase, or one whose Dependabot rebase is
locked, keeps that button instead.

You can also press the **Failed** pill to open the pipeline panel. At the top is
**Rerun failed checks**, with the number it will start, such as **Rerun failed
checks (2)**.

A job that passed isn't started again. When the
forge has queued them, the button reads **Rerun queued** and stays that way
until the pull request stops failing, is updated, or ten minutes pass. That
keeps the same rerun from being queued twice. The new results show after the
next refresh.

**The dashboard estimates this.** **Rerun queued** is its
memory of your press, not something it reads from the forge. It can end before
a job starts.

A failed check that isn't a workflow job, such as one from an outside CI, can't
be rerun here. The panel says how many can't. With none left to rerun there is
no button, only a line saying so.

## If it doesn't work

Rerunning needs write access to workflow runs: Actions (read and write) on the
GitHub App, or on Forgejo a linked account that can write to the repo. If the
forge refuses, the panel shows its reason and the button stays so you can try
again.

A Forgejo older than version 17 has no way to rerun checks. The panel says "This
Forgejo is older than version 17 and has no way to rerun checks. Rerun them on
the forge." and the button isn't drawn.

Forgejo restarts one job at a time. If it refuses part way, the panel names the
jobs that restarted and the ones that didn't. Press the button again and it
starts only what is still failed.

## When Retry appears

If an action fails for a reason that waiting might fix, such as a bad gateway,
its button turns into **Retry**. When a forge's request limit is used up, its
buttons aren't drawn at all. A banner at the top says when they come back.

## Runs that wait or don't start

A pull request whose only problem is runs held until someone allows them
doesn't read Failed. The pill says **Waiting for workflow approval**. In the
pipeline panel, press **Approve run**, check the changes and confirm. The
**Approve** button on the row opens the same panel.

A workflow can also fail to start. The panel lists it as a failed row with "The
workflow didn't start, so it ran no jobs." and a link to the run. Start it again
from the forge, or push a new commit.

A required check that nothing reported shows as **Not reported**, with
"Required check build hasn't reported." It blocks the merge but doesn't count as
failed, so there is nothing to rerun.
