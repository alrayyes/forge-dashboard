# Open a scheduled run's checks

Press a row's status pill on the
[Scheduled runs tab](read-the-scheduled-runs-tab.md) to open **Pipeline checks**
on that run's jobs, not the branch's latest. The panel names the repository, the
workflow, when the run started and its commit. A failed job shows the step that
failed and the end of its log, and **Open run** takes you to the forge. Where
you may start runs, **Run a workflow** opens the form on the default branch,
with this run's workflow chosen if it can be run by hand.

A row with **No runs yet** or **Not known** doesn't have a run to open, so its
pill isn't a button.

## Rerun from the panel

On a failed run the forge can rerun, **Rerun failed checks** sits above the
jobs. It does what the button on the row does, and reads **Rerun queued** until
the run ends. Where the run can't be rerun, the panel says why.

## Next

[Read the Scheduled runs tab](read-the-scheduled-runs-tab.md).
