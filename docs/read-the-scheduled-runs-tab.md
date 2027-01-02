# Read the Scheduled runs tab

The [Branches page](read-the-branches-page.md) has more than one tab.
**Scheduled runs** lists every workflow with a schedule, in every repository you
track. It has its own address to bookmark.

## What a row shows

- The repository, the workflow's name, its schedule and its file.
- When it last ran and when it runs next, such as `last run 3 h ago` and
  `next run in 5h`. Hover or tap either for the exact date.
- A status pill, which [opens the run's checks](open-a-scheduled-runs-checks.md).
- **Run workflow** on a **Missed** or **No runs yet** row you can
  [run by hand](run-a-workflow-by-hand.md), beside any rerun.
- **Rerun failed checks** on a failed run the forge can rerun.
- **Open workflow** where there's no run, or on a missed or turned-off row. The
  pill's panel links to the run; only **Not known** rows have **Open run**.

The schedule reads in words, such as "Every day at 03:00 UTC". One with no
plain wording stays as written, with its time zone. Three or more read as a
count, such as "3 schedules".

## The statuses

- **Failed**: the last scheduled run failed. "Failing for 3 days" says since
  when. The row notes a later
  [run by hand that passed](run-a-workflow-by-hand.md#after-a-failed-scheduled-run).
- **Missed**: a run was due and never started, over a day ago on GitHub or
  two hours on Forgejo. The row says
  since when, and how many, if more than one. Only a
  scheduled run ends it.
- **Turned off**: the forge won't run it. GitHub does this itself after 60
  days without activity in the repository, and in forks. Someone can also turn
  it off by hand. Forgejo doesn't say whether a workflow is off, so a missed one
  there may be.
- **Running**, or **Queued** or **Approval** (waiting for approval) before it
  starts.
- **Passed**, **Cancelled** or **Skipped**: how the last run ended.
- **No runs yet**: the schedule hasn't run.
- **Not known**: the run couldn't be read. The row says why.

## Rerun a failed run

**Rerun failed checks** runs that run's failed jobs again. The button then reads
**Rerun queued** until that run ends. A refusal shows on the row. A passing
rerun ends the streak. While the row shows a newer run, rerun the older failure
from [Needs you](failed-scheduled-runs-under-needs-you.md).

[Some runs can't be rerun](failed-scheduled-runs-under-needs-you.md). Their row
says why, also once a press finds that your connection may not rerun.

## Sort, filter and search

**Sort** offers **Status**, **Next run**, **Last run** and **Repository**.
**Status** puts what's failing or missed first and what you turned off last.
Filter by
**Status**, **Forge** and **Repository**, or search by workflow name, file or
repository. Press **/** to jump to the search box. Your choices are saved, apart
from the Branches tab's own.

## When a forge can't be read

A banner names the forge and why: unreachable, or out of requests. Its rows stay
as last read, marked **stale**. It names repositories whose workflows
couldn't be listed.

A row is also **stale** when its repository or runs couldn't be re-read. The ⓘ
button beside the chip says which, and how old the row is.

## Next

[Failed scheduled runs under Needs you](failed-scheduled-runs-under-needs-you.md).
