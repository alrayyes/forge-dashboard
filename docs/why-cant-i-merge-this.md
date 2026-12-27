# Why can't I merge this?

Find the words you see on the pull request's row, or in its pop-up.

## You need to do something

### Behind main

Main has changes this pull request doesn't have yet. Press **Update branch**,
on the row or in the pop-up. On a Renovate or Dependabot pull request, its
rebase button does the job too.

![A behind row with its Update branch button](pictures/behind-main.webp)

No label says so. A screen reader hears your base branch's name, such as
"Behind main".

### Conflict

Both branches changed the same lines. Press **Resolve** to fix it on GitHub or
Forgejo.

![Conflict label and Resolve button](pictures/conflict.webp)

### Conflict not confirmed

Forgejo can't say whether there is a conflict. Press **Update branch**, on the row
or in the pop-up, to find out. If neither has that button, open the pull request
on Forgejo.

![Conflict not confirmed label and Update branch button](pictures/conflict-not-confirmed.webp)

### Blocked, CI is failing

The row shows **Failed**, and the pop-up adds these words. Press **Failed** to
see what went wrong. Fix it, or press **Rerun failed checks** there to try
again.

### Blocked, the only run was cancelled

Open the pull request on GitHub or Forgejo and run the checks again there.

### Approval

GitHub won't run the checks until someone allows it. Press **Approve** on the
row, check the changes, and approve the runs.

### Blocked by the forge

The repository asks for a check or review that isn't there yet. Open the pull
request on GitHub or Forgejo to see which one.

### A repository with a merge queue

**Merge** adds the pull request to the queue. It stays on the board until the
queue merges it, and its branch is kept. When GitHub refuses it, the board shows
GitHub's own reason.

### Stopped

Auto-merge was on, but GitHub or Forgejo didn't merge it. The reason is beside
the label. Fix that, or open the pull request there and merge it yourself.

### Stacked on another pull request

Merge the steps below it in its group first, starting at step 1. If its own
checks failed, **Rerun failed** is still on the row, and **Rerun failed checks**
in the header includes it.

### Draft pull request

The row shows the **Draft** label, and the pop-up adds these words. Mark it
ready for review on GitHub or Forgejo.

## Wait for it

### Running

Checks are still going. To merge without waiting around, turn on **Auto-merge**.

### Checking for conflicts

Forgejo is checking again after a change. That usually takes about a minute and
a half. Then the board refreshes.

### Waiting for the forge

The checks are done, but GitHub or Forgejo hasn't unlocked Merge yet. If it
stays locked, open the pull request there. It may want a check the board
doesn't list.

With **Earlier data** on the chip, the row itself is old because the forge
hasn't answered. See
[When a forge can't be reached](when-a-forge-cant-be-reached.md).

### Status unknown

GitHub or Forgejo hasn't said yet whether it can merge. If this turns into
**Still waiting**, open the pull request there.
