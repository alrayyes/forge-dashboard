# When a pull request is empty

A pull request goes empty when its branch has already landed on the base
branch some other way, for example through a merge from another pull request
or a direct push. There is nothing left to merge.

## What the dashboard does

If auto-merge was armed on the pull request, the dashboard cancels it. Left
on, it would try to merge an empty commit. On a forge with its own
auto-merge, the dashboard turns that off on the forge. Where the dashboard
holds the auto-merge itself, it drops its own record of it.

The row then shows `Auto-merge was cancelled: there is nothing left to merge.`
for ten minutes, so you can tell why it stopped.

## What it leaves alone

A pull request that isn't empty is never touched, and neither is an empty one
without auto-merge armed. The dashboard doesn't close an empty pull request.
Close it yourself on the forge once you've checked that nothing is missing.

A change can also reach the base branch through another pull request without
this one reading as empty. You find that out when you merge it. See
[When an action is refused](when-an-action-is-refused.md#nothing-left-to-merge).

## While the cancel is still pending

Until the cancel goes through, the auto-merge line reads
`Auto-merge stopped: nothing left to merge.`
