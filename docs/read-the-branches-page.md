# Read the Branches page

**Branches** is the first item in the navigation and the page you land on. It
shows the default branch's CI status for every repository you track. A repo you
ignore for pull requests is left out.

See also [Scheduled runs](read-the-scheduled-runs-tab.md),
[Deployments](read-the-deployments-tab.md) and
[tab counts](read-the-counts-on-the-branches-tabs.md).

## What a row shows

A wide window shows columns: repository, commit, author and date, CI. A narrow
one stacks them. A running branch is amber with a spinner. A finished one reads
**Passed**, **Failed** or, if cancellation is its only trouble, **Cancelled**. A
branch with no pipeline gets a quiet **No pipeline** note. A row's left edge
repeats the status in colour.

The commit column has the subject, branch and short SHA. By the author is when
the run finished and how long it ran, or, until then, when the commit was made.
Failing jobs show as chips that open the pipeline.

- On GitHub, the newest commit whose workflow runs wait for someone to approve
  them reads **Waiting for approval**, with an **Approve** button. See [When a
run is held or doesn't start](when-a-run-is-held-or-doesnt-start.md).
- A repo with a published release shows its tag as a pill. Press it for
  notes and a link. Drafts and pre-releases don't count.
- A GitHub repo with unreleased work gets an **Unreleased** line.
- A **Deployed** line: [what it shows](read-the-deployed-line.md).
- A public repo shows its star and fork counts under its name. Zeros and phones
  leave them out.
- A repo with open advisories shows a pill with the count and the worst
  severity. See [Read the advisory dialog](read-the-advisory-dialog.md).

See [Leaked secrets under Needs
you](leaked-secrets-under-needs-you.md).

**The dashboard estimates this.** No forge marks work
as unreleased, so the **Unreleased** line counts the commits since the latest
published release. That includes commits that would never make a release.

Press the status pill for every job of the newest
pipeline. See [Read the pipeline panel](read-the-pipeline-panel.md).

## Order and paging

**Sort**, beside the search box, picks the order, and the choice is kept for your
next visit.

- **Latest commit** is the default.
- **Status** puts failed first, then running, queued, waiting for approval,
  cancelled, unknown, passed and no pipeline.
- **Repository** goes by name, then forge.

The list shows 25 rows. **Per page** offers 10, 50 or 100. Past seven
pages, the pager numbers the first, last, current and neighbouring ones, with …
for the rest. The size isn't kept. Any filter, search or sort starts again at
page 1.

## Rows that are out of date

A row from a forge that can't be reached, or whose rate limit is spent, keeps
its last known status. It's marked **stale**, and one banner covers them all.
Hover the mark for the reason. See [When a forge can't be
reached](when-a-forge-cant-be-reached.md) and [Read the rate limit
gauges](read-the-rate-limit-gauges.md).

If the live connection drops, it reconnects and rereads. After five failed
attempts in a row it shows what it last read until you reload.

## Next

[Filter the Branches page](filter-the-branches-page.md). To
start a failed pipeline again, see [Rerun or cancel a branch
pipeline](rerun-or-cancel-a-branch-pipeline.md).
