# Rerun or cancel a branch pipeline

The pipeline panel on a Branches row can start the failed jobs again and stop a
run that's going. Press the status pill to open it. See [Read the pipeline
panel](read-the-pipeline-panel.md).

## Rerun the failed jobs

When a job in the panel has failed, **Rerun failed checks** appears. It reruns
only the failed jobs of the workflow runs on that same commit. A run with no
failed job isn't touched, and neither is a run that a newer run of its workflow
replaced.

The call returns once the forge has queued the jobs. The button then reads
**Rerun queued** until the row's CI changes or ten minutes pass. The page reads
the branch's checks again after a few seconds, and once more later, so the pill
follows the new attempt. The row says **Rerun queued** beside the repository name
for as long, even after you close the panel, and drops it when the row's commit,
run or status changes.

**The dashboard estimates this.** **Rerun queued** is its
memory of your press, not something it reads from the forge. It can end before
a job starts.

On Forgejo, jobs that need a failed job restart with it, and a job still going
is cancelled first. Forgejo's rerun also marks all the run's artifacts for
deletion, so a job of that run can fail to download one an earlier job uploaded.

When there's nothing left to rerun, the panel says "no failed job to rerun on
this branch".

## Cancel a run

A panel with a queued or running run offers one button over the checks. With
one such run it reads **Cancel run…** and opens straight on a question to
confirm. With more it reads **Cancel runs** and how many, and opens a list to
pick from: each run with its unfinished jobs. You're asked about one run at a
time, and **Yes, cancel run** stops the whole run. **Close** or Escape shuts the
list, and a second Escape closes the panel.

## When the buttons aren't there

- **The forge can't be reached, or its rate limit is spent.** The panel draws no
  button and says why. The button comes back when the limit lifts, or on the
  first refresh that shows the forge healthy. A "Rerun queued" note stays, with
  the reason after it.
- **Forgejo older than version 17.** It has no rerun route. The button shows
  until you press it, and then the panel says so in a sentence and draws no
  button.
- **Your connection can't write.** Rerunning and cancelling need the same
  permission as on a pull request, and a refusal gives the same reason. See
  [Fix a missing token permission](fix-a-missing-token-permission.md).

A refusal from a missing permission stays on screen after the button returns.
A failure caused by an outage or a spent rate limit is dropped, since it's stale
once the forge is back.

## Rerun on a pull request

Pull requests have the same button. See [Rerun failed
checks](rerun-failed-checks.md).
