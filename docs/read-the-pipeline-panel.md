# Read the pipeline panel

Press the CI pill on a row to open the pipeline panel. It lists every check on
the head commit, each with its state, its name and a link to its page
on the forge. It is read fresh each time you open it, and may first show the
checks the forge already reported, marked "Still loading the full list".

Under the title sits the same pill the row shows, with its done-over-total
count, and "Updates live". The pill isn't a button there.
It follows the checks as they change. "Updates live" goes away while updates
are paused, and after a refresh that failed, because the checks on screen may
then be old. A note says why in its place.

Closing the panel keeps the row on the word it showed, such as **Queued** after
a rerun, for a minute or until newer checks arrive.

## What the states mean

A **Skipped** check never ran, so it is never counted as passed. Four skipped
checks among 44 read "40 checks passed, 4 skipped".

A pull request whose only trouble is a cancelled job reads **Cancelled**, not
**Failed**. It isn't a pass either, so Merge and auto-merge
still wait for a run to pass. A real failure beside a cancelled job still reads
**Failed**.

On GitHub, a cancelled run that a later run replaced doesn't count. Two events
can start one workflow twice, and the second run cancels the first. When the
later run of the same workflow has a check of the same name that passed, failed
or is still going, the row follows the later one.

## Failed output

A check that failed or timed out has **Copy output** under it. A cancelled
check doesn't. It copies the whole log, or the last 256 KB when the log is
longer, and the excerpt alone when the log can't be read. A log not sent within
30 seconds counts as unreadable. The line beside the button says which you
copied.

**Open full log** opens the log in a wider dialog. Both views open at the first
error line and say "First error on line N."

## The link to the run

Links open a new tab. The bottom button, **Open run on** the forge's name,
opens the run.

Checks can belong to several runs, such as two workflows or a rerun. The button
picks the first of these that any run has, and says which:

1. **Open latest failed run on** the forge, the newest run with a failed check,
   even when a newer run passed.
2. **Open latest running run on** the forge.
3. **Open latest waiting run on** the forge, for a queued check or one waiting
   for approval.
4. **Open latest run on** the forge.

The choice follows the checks as they change, as on the main branches page. A
failed check that belongs to no run, such as a commit status, gets **Open failed
check page** when no run has a failed check.
