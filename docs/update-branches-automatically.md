# Update branches automatically

A pull request behind its base branch can be updated without a click, for a
whole repository or for one pull request.

## Turn it on for a repository

Open Settings, then Repositories, and switch on **Auto-update** for the
repository. The **Update branch** button then leaves that repository's rows,
except to flag a conflict. The **Behind** reason on Merge says whether the
dashboard or you will update the branch.

**Update branch** pauses auto-update there until the new commit arrives, or for
five minutes.

Draft pull requests are never updated. A release-please pull request ignores
the repository's setting: it is updated only if you switched it on yourself.

## Rebase only the bots

Switch on **Rebase bots** beside Auto-update to rebase only bot pull
requests. A behind Dependabot or Renovate pull request then gets its own
rebase, as its button sends, never a generic update. Human, draft and
release-please pull requests are left alone.

## Set it for every repository

Each switch also has a default, under **Default for all repos** above the list.
A repository follows it until you choose otherwise on its row:
[Defaults for every repository](defaults-for-every-repository.md).

## Keep a whole page up to date

One setting can also cover every pull request on the Pull requests or Bots page:
[Keep a whole page up to date](keep-a-page-up-to-date.md).

## Choose for one pull request

In the details pop-up, the switch **Auto-update** is the second row of the
**Automation** card, under **Auto-merge**. It shows the value in force, and the
line under it says whether that is the repository's setting or a choice made
for this pull request. Where it follows the repository, **repo's setting** in
that line links to Settings, Repositories. Changes save at once, for this pull
request only.

On a running row where **Merge** is live, the same switch is drawn on the row,
left of **Merge**, and saves the same per-pull-request choice. It replaces the
**Auto-update on** marker there. A row with open review threads keeps the marker;
its switch is only in the details pop-up.

**Use the repo's setting** appears while the pull request has a choice of its
own. A row carries an **Auto-update on** or **Auto-update off** marker only
where the choice is its own.

## When auto-merge asks for it

If a pull request is behind, its base branch needs an up-to-date branch, and
auto-merge is on, the dashboard updates it even with Auto-update off. Switching
Auto-update off for that pull request still wins.

Where the row has the switch, it prints **On because auto-merge is set**.

## When an update fails

A refused update is named on the pull request's row, and under the switch in the
details pop-up, with its reason. A conflict or a missing permission waits an hour
before another try, and anything else waits five minutes. **Retry** on the row,
**Update branch** or a push to the pull request tries again at once.

The line goes when an attempt is accepted. A rebase asked of Dependabot or
Renovate never shows one.
