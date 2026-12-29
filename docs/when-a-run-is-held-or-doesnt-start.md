# When a run is held or doesn't start

A workflow run can wait for someone to approve it, or end before it starts any
job. Neither is a red check, so the board words them differently.

## A run held for approval

A pull request whose runs wait for approval doesn't read **Failed**. The CI
pill says `Waiting for workflow approval`, and the row has an **Approve**
button that opens the pipeline panel. So does a default branch with held runs.

## Approving a run

In the panel, press **Approve run**, or **Approve all** for every held run.
Approving runs code that may come from a fork you don't control, so the panel
asks first. Read the changes behind **See the changes**, above all in
`.github/workflows`, then press **Yes, approve run** or **Not now**.

If the branch has moved since you were shown the commit, nothing is approved;
look again.

The Merge button locks and says `Workflow runs are waiting for approval`. With
auto-merge armed, its status line reads
`Auto-merge is waiting for workflow approval.`

The panel lists each held workflow as **Waiting for approval**, with a link to
it. A held required check that never reported says **Blocking**. The Failing
count leaves out pull requests whose only problem is held runs.

## A deployment waiting for review

A job waiting for a deployment review reads the same way. Cancel run and Update
branch stay available. A job waiting only on a wait timer is still queued. When
one run waits for both, GitHub doesn't say which job is which.

This includes a run you started by hand. A default branch waiting for a review
says so even if every other check on its newest commit passed.

**Approve run** approves every environment of that run you may approve, so
**Approve all** leaves deployments out. The panel offers it only if you're a
required reviewer and the dashboard may write deployments. With a GitHub App,
that takes the optional **Deployments: Read and write** permission and a linked
account. Otherwise, open the job on the forge.

The bell also counts a waiting deployment you can approve when a tag or another
branch started it, once per run. It goes when you approve it or it stops
waiting. The dashboard looks among the repository's newest 50 deployments, so it
needs the [Deployments permission](set-the-github-app-permissions.md).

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
