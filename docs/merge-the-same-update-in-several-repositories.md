# Merge the same update in several repositories

When a bot opens the same pull request in two or more repositories, with the
same title and on the same forge, the Bots page shows them as one group marked
**Same title**, in a box with a bar down its left side.

## Read the group

The header says how many repositories and pull requests there are, and the CI
state of its worst row, in the word that row shows. From worst: **Failed**,
**Failing**, **Running**, **Queued**, **Approval**, **Cancelled**, **unknown**,
**No checks**, **Passed** and **Skipped**. A group says **Queued** when a row is
queued and none has failed or is running. Each row keeps its own **Merge**.

A title that names no package or version, such as "group with 3 updates", isn't
grouped, because the same words can stand for different changes. Grouping is
also off under **Group by** repository or forge.

## Merge the green ones

**Merge 3** counts the pull requests that are green and can merge now. Point at
it to see which are left out and why.

It merges nothing yet. A dialog lists every member with a box, ticked where it
can merge, with **Cancel** focused. Clear a box to leave one out. One that moves
or can no longer be merged while the dialog is open drops off, with a note.

Confirm, and they merge one at a time, each at the commit the dialog showed.
Each is checked again when its turn comes: if its checks, branch or Merge
changed since, it's skipped, its row says why, and the rest go on. A rate limit
stops the run. You can close the dialog, and the run goes on. Where the base
branch merges through a queue, the row says it was added to the queue.
