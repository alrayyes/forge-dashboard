# Run a workflow by hand

Some workflows only run when you ask. You can start one from the pipeline
panel, without leaving the board.

## Start it

Press a row's pipeline pill to open the panel. **Run a workflow** sits beside
the link to the run. It's there when the repository has a workflow that can be
started by hand and your token may start it. On GitHub and Forgejo that's a
workflow with a `workflow_dispatch` trigger.

The form starts on the branch the panel is about. A pull request from a fork
has no branch here, so type one. Change **Branch or tag** and the form reads
what the workflow asks for there. Then press **Run workflow**.

## From a scheduled run

On the [Scheduled runs tab](read-the-scheduled-runs-tab.md), a **Missed** or
**No runs yet** row has **Run workflow**. It opens the same form with that
workflow chosen, on the repository's default branch. The button then reads
**Run started**, there and on the run's line under Needs you.

Some minutes later the row says how it went, such as "run by hand 2 min ago:
passed". The row stays **Missed** and offers **Run workflow** again, because
the schedule still hasn't fired. Once the run passes, its line leaves
Needs you. The row only reports runs on the default
branch. **Run workflow** is also on a missed run's line
under [Needs you](failed-scheduled-runs-under-needs-you.md#missed-runs).

A row that can't be run has **Open workflow** and says why: it has no
`workflow_dispatch` trigger, it's turned off, or the GitHub App installation
is missing the Actions permission. The dashboard can't tell ahead of time what
else a connection may not do. The forge refuses when you press **Run
workflow**, and you're told why.

A missed row whose last run failed offers the
[rerun](read-the-scheduled-runs-tab.md) too.

## After a failed scheduled run

If a run by hand on the default branch passes after a scheduled run failed, the
failed line under [Needs you](failed-scheduled-runs-under-needs-you.md) and the
row on the tab say so, such as "A run by hand on main passed at 11:46 UTC",
with a link to that run. It shows up within a few minutes. A newer run by hand
that failed, was cancelled or is still going takes the note away, and a run on
another branch never adds one. The workflow still counts as failed until a
scheduled run, or a rerun of the failed one, passes.

## Follow the run

The forge starts the run, so it isn't on the board at once. A run on a branch
or tag the panel doesn't show may never appear there. Open the workflow on the
forge, with the link in the form, to follow it.
