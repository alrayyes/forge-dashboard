# When a run is held or doesn't start

Two things stop a pull request's checks without anything having failed. A
workflow run can wait for someone to approve it, and a run can end before it
starts any job. Neither is a red check, so the board words them differently.

## A run held for approval

A pull request whose runs wait for approval doesn't read **Failed**. The CI
pill says `Waiting for workflow approval` and still opens the pipeline panel.
Next to it is an **Approve on {forge}** link that opens the checks page in a
new tab, where the forge's own button approves the runs. The dashboard
doesn't approve anything itself.

The Merge button locks and says `Workflow runs are waiting for approval`. With
auto-merge armed, its status line reads
`Auto-merge is waiting for workflow approval.` It carries on once you approve
the runs.

In the pipeline panel each held workflow is listed as **Waiting for approval**,
with its own **Approve on {forge}** link. When a required check never
reported, the held workflow is what holds the merge back, so it sits with the
required checks and says **Blocking**.

The Failing count leaves these pull requests out when held runs are the only
problem. Nothing failed, someone has to approve.

## A deployment waiting for review

A job that waits for a deployment review reads the same way: the CI pill says
`Waiting for workflow approval`, and the job is listed as
**Waiting for approval**. Cancel run stays available, and so does Update branch.
A job that only waits on a wait timer is still queued. When the same run also
waits for a review, GitHub doesn't say which job is which, so both read as
waiting for approval.

## A run that ends before it starts

A workflow run can end in `startup_failure`. It creates no jobs, so
the forge lists no check for it. The pipeline panel lists it anyway, as a
failed row named for the workflow, with the line
`The workflow didn't start, so it ran no jobs.` and a link to the run.
The row counts toward the Failed number.

A run counts only while it's the newest run of its workflow on the head
commit, so a rerun that did start clears it.

## A required check that never reported

When nothing on the head commit reported a required check, the panel lists it
as **Not reported** with the line `Required check {name} hasn't reported.`

This row blocks the merge but doesn't count as failed. When it's the only
problem, the dialog has no failed check, so it offers no Copy log or Rerun
failed checks, and the Failed number stays at zero.
