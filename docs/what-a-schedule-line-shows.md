# What a schedule line shows

A [failed or missed run](failed-scheduled-runs-under-needs-you.md), or a
[schedule turned off](schedules-turned-off-under-needs-you.md), adds a line to
the [Needs you page](open-what-needs-you.md). Under its words the line shows
what the workflow's row on the
[Scheduled runs tab](read-the-scheduled-runs-tab.md) does: its schedule,
workflow file, last and next run, how long it's been failing and the last run
by hand. A missed line's words already say when it last ran.

## What you can press

- The status pill [opens the last run's checks](open-a-scheduled-runs-checks.md),
  which link to it on the forge.
- **Run workflow** opens the [run form](run-a-workflow-by-hand.md) on the
  default branch. It's there when the workflow has a `workflow_dispatch`
  trigger and your connection may run it. The row says why when it can't.
- **Rerun failed checks** is there when the last run can be rerun.
- **Open workflow**, on a missed or turned-off line, opens it on the forge.

## While the row isn't there

While the row is being read, or if it can't be, the line has no schedule or
status pill. An **Open run** link on a failed line, or **Last run** on a missed
one, opens the run on the forge instead.
