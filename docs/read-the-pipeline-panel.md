# Read the pipeline panel

Press the CI pill on a row to open the pipeline panel. It lists every job and
check on the head commit, each with its state, its name and a link to its page
on the forge. It is read fresh each time you open it.

Under the title sits the same pill the row shows, with its done-over-total
count, and "Updates live". The pill is only a reading: it isn't a button there.
It follows the checks as they change. "Updates live" goes away while updates
are paused, and after a refresh that failed, because the checks on screen may
then be old. A note says why in its place.

## What the states mean

A **Skipped** check never ran, so it is never counted as passed. Four skipped
checks among 44 read "40 checks passed, 4 skipped".

A pull request whose only trouble is a cancelled job reads **Cancelled**, not
**Failed**. Nothing broke. It isn't a pass either, so Merge and auto-merge
still wait for a run to pass. A real failure beside a cancelled job still reads
**Failed**.

On GitHub, a cancelled run that a later run replaced doesn't count. Two events
a few seconds apart can start one workflow twice, and the second run cancels the
first. When the later run of the same workflow has a check of the same name that
passed, failed or is still going, the row follows the later one.

## Failed output

A check that failed or timed out has **Copy output** under it. A cancelled
check doesn't. It copies the whole log, or the last 256 KB when the log is
longer, and the excerpt alone when the log can't be read. A log the forge
doesn't send within 30 seconds counts as unreadable. The line beside the button
says which of these you copied.

**Open full log** opens the log in a wider dialog. Both views open at the first
error line and say "First error on line N."

## The link to the run

Every link that leaves the dashboard opens a new tab. The button at the bottom
opens the run on the forge: **Open run on** the forge's name.

Checks can belong to several runs, such as two workflows or a rerun, and one
link can't open them all. The button then picks one and says which. It takes the
first of these that any run has:

1. **Open latest failed run on** the forge, the newest run with a failed check,
   even when a newer run passed.
2. **Open latest running run on** the forge.
3. **Open latest waiting run on** the forge, for a queued check or one waiting
   for approval.
4. **Open latest run on** the forge.

The choice follows the checks as they change. A branch on the main branches page
uses the same rule. A failed check that belongs to no run, such as a commit
status, gets **Open failed check page** when no run has a failed check.
