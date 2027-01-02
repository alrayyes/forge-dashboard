# Read the Deployments tab

The [Branches page](read-the-branches-page.md) has a **Deployments** tab beside
**Scheduled runs**. It lists every environment of every repository you track,
one row each. It has its own address to bookmark or share.

Only GitHub records deployments. The tab shows when GitHub is connected, and not
with Forgejo alone.

## What a row shows

- The repository and the environment. Press the environment's name for its
  [recent deployments](#one-environments-history).
- The version: a tag, or a short commit.
- How many commits the default branch is ahead of what is live, or **up to
  date**. Nothing when that isn't known.
- The deployment's address, if it has one. It opens in a new tab.
- Who started it and when.
- A status. With a run, it opens [its checks](open-a-deployments-checks.md),
  which link to that run. With none, the row offers **Open on GitHub**.

## One environment's history

**Deployments to** the environment lists its recent deployments, newest first:
the status, the tag and commit, who started it and when. The time is when the
deployment succeeded or failed. **Live now** marks the one that's running
there. **Open run** opens its run, or **Open on GitHub** when there is none. For
older ones, follow **All deployments on GitHub** at the bottom.

If the history can't be read, the window says why and offers **Retry**.

## The statuses

- **Failed**: the last deployment failed.
- **Approval**: it waits for a reviewer.
  [Approve it from its row](approve-from-the-deployments-tab.md).
- **Waiting**: something else holds it, such as a wait timer.
- **Running**: it's queued or under way.
- **Deployed**: the last deployment succeeded.

A failed, waiting or running row says **still on** the version that is live,
**nothing live before it**, or **no earlier success in the last 50
deployments**. A running row whose last attempt failed adds that failure.

## Sort, filter and search

**Sort** offers **Status**, **Newest**, **Most behind** and **Repository**.
**Most behind** leaves out rows whose distance isn't known. Filter by
**Status**, narrow to one environment or repository, or search by repository,
environment or version. **/** jumps to the search box. Your choices are saved,
apart from the other tabs'.

## Open it from a branch row

On the Branches tab, press a row's **Deployment failed** mark, or the "and 2
more" on its Deployed line. The tab opens with that repository picked in the
repository filter, counted on **Filters**. It clears your other Deployments
picks, so none of that repository's environments is left out. Your sort stays,
unless it was **Most behind**. A hidden line doesn't count towards the mark,
but the tab still lists that environment.

## When GitHub can't be read

A banner says why: it can't be reached, its request limit is used up, or Forge
Board may not read deployments. For that last one, allow **Deployments** for the
token or the App, starting from **Settings**. Rows that can't be refreshed are
marked **stale**.

With more than ten environments, a repository shows the failed, waiting and
last-used ones, and says how many it has.

## Next

[Read the Branches page](read-the-branches-page.md), or see
[the Deployed line](read-the-deployed-line.md).
