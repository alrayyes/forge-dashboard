# When a Forgejo conflict isn't confirmed

A Forgejo pull request can read **Checking for conflicts**, then **Conflict
not confirmed**. The dashboard can't tell a real conflict from the other
reasons Forgejo reports, so it waits for proof before it says "conflict".

## Why Forgejo can't say

GitHub reports a conflict itself, and the dashboard shows it as soon as it
reads the row. Forgejo gives one yes-or-no flag, `mergeable`, and it is no for
four different reasons: a conflict, a conflict check still running, a failed
check, and a draft. The API adds no status beside it and no list of conflicted
files.

**The dashboard estimates this.** **Checking for
conflicts** and **Conflict not confirmed** come from watching the flag over
time, so a real conflict can sit unconfirmed.

## What you see

- **Checking for conflicts**: the base branch moved, so Forgejo restarted its
  check on every open pull request. This lasts about 90 seconds.
- **Conflict not confirmed**: the flag is still no after that. A new push
  starts the 90 seconds again.
- **Blocked**, or only the CI pill: the base hasn't moved. The flag is no, but
  the dashboard has no sign of a conflict. CI that is pending or failing shows
  as its own pill.

A draft is the one other state the API tells apart, so a draft reads as a
draft.

## What settles it

Only a refusal does. When a merge or an update is refused with a conflict, the
row says **Merge conflict** at once and lists the files git named. Reading the
flag alone never settles it, and the server doesn't run git against both
branches. That would need a clone of every repository.

So when you see **Conflict not confirmed**, press **Update branch**, on the row
or in the pop-up. If neither has that button, open the pull request on Forgejo.
See
[Why can't I merge this?](why-cant-i-merge-this.md) for the other reasons.

## Upstream

Forgejo has open requests for the missing facts: a list of conflicted files on
the pull request ([Forgejo issue 10796](https://codeberg.org/forgejo/forgejo/issues/10796))
and a webhook event when a mergeability check finishes
([Forgejo issue 15128](https://codeberg.org/forgejo/forgejo/issues/15128)).
Gitea's equivalent is
[Gitea issue 40543](https://github.com/go-gitea/gitea/issues/40543). When
either lands, the wait and the "not confirmed" state can go.
