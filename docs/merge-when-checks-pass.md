# Merge when checks pass

Turn on **Auto-merge** and the pull request merges by itself once its checks
pass. You don't have to watch it.

## Turn it on

Press **Auto-merge** on the row, or switch it on in the pull request's pop-up.
It is offered on any pull request that doesn't have a conflict. A check that is
still running doesn't hide it, because arming it before CI finishes is the
point.

In the pop-up, Auto-merge is the first row of the **Automation** card, with
**Auto-update** under it. While auto-merge waits or has stopped, the row says
what it waits for or why it stopped. A **Stopped** chip and its reason are at
the top of the pop-up instead, as on the pull request list. On a closed pull
request the switch is off and says that the pull request is closed.

It stays hidden when the forge itself refuses it. A pull request stacked on
another one targets that branch, not main, so it usually has nothing to wait
for. Merge the pull request it depends on first.

## Who does the merge

On some forges the forge merges it. On Forgejo, Codeberg included, Forge
Dashboard does. It keeps your choice, and after the next refresh it merges the
pull request once its checks have passed and Forgejo says it can. The pop-up
shows **Managed by Forge Dashboard** beside the switch.

For that merge, Forge Dashboard has to be running: nothing merges while it's
stopped. It merges with your Forgejo or Codeberg token, so the token needs
permission to merge.

Either way the pull request is merged with a method the repository allows. A
pull request you didn't arm is never merged. A merge you scheduled on Forgejo
itself also shows as auto-merging.

On a GitHub repository with a merge queue, checks passing adds the pull request
to the queue, and the queue merges it if its checks pass there.

When it merges, the board says
`Auto-merged example-org/example-repo#12 after checks passed`.

## While it waits

The chip says what it waits for:

- **Waiting for CI**: checks are still running.
- **Waiting for parent**: the pull request it is stacked on hasn't merged.
- **Waiting for update**: the base branch needs this branch to be up-to-date.
  Press **Update branch**. See
  [Bring a branch up to date](bring-a-branch-up-to-date.md).
- **Rate limited**: it tries again after the limit resets.

## When it stops

A **Stopped** chip means the forge refused the merge, your connection can't
merge, or the pull request went empty. The forge's reason is beside it, and an
**Open** button takes you to the pull request there. Fix that, or merge the
pull request yourself.

A failed check shows on the **Failed** pill and a conflict on its own chip, not
as **Stopped**. If the forge holds the merge and it still hasn't happened five
minutes after the checks passed, **Merge** comes back beside the switch. A new
push starts the wait again.

To cancel, press **Auto-merge** again. Closing or merging the pull request
elsewhere clears it too.
