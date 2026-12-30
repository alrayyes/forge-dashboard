# Read the Deployments tab

The [Branches page](read-the-branches-page.md) has a **Deployments** tab beside
**Scheduled runs**. It lists every environment of every repository you track,
one row each. It has its own address, so you can bookmark it or share it.

Only GitHub records deployments. The tab shows when GitHub is connected, and not
with Forgejo alone.

## What a row shows

- The repository and the environment. The environment's name opens its
  deployments on GitHub.
- The version: a tag, or a short commit.
- How many commits the default branch is ahead of what is live, or **up to
  date**. Nothing when that isn't known.
- The address the deployment reports, when it has one. It opens in a new tab.
- Who started it and when.
- A status, and **Open run**, or **Open on GitHub** when there is no run.

## The statuses

- **Failed**: the last deployment failed.
- **Approval**: it waits for a reviewer.
- **Waiting**: something else holds it, such as a wait timer.
- **Running**: it's queued or under way.
- **Deployed**: the last deployment succeeded.

A failed, waiting or running row says **still on** the version that is live,
**nothing live before it**, or **no earlier success in the last 50
deployments**. A running row whose last attempt failed adds that failure.

## Approve a waiting deployment

A row waiting for approval gets an **Approve** button when you're one of its
reviewers, the dashboard may write deployments and, with a GitHub App, your
account is linked. It asks first. One approval covers the whole run, so it
deploys to every environment in that run that's waiting for you,
and the question names them.

After **Yes, approve run**, those rows read **Approved** and stay
where they are, under the **Waiting for approval** filter too, until the run
gets further. Reload the page before then and they read **Waiting**.

Without **Approve**, the row keeps **Open run** and says why:

- **You're not one of its reviewers.** Ask one of them, or add yourself in the
  environment's protection rules on GitHub.
- **Your GitHub account isn't linked.** [Link it](connect-github.md#link-your-account)
  on **Account**.
- **The GitHub App may not write deployments.** Allow **Deployments: Read and
  write**, starting from **Settings**.

You can also approve from [Needs you](approve-from-needs-you.md) and the
[checks panel](when-a-run-is-held-or-doesnt-start.md#a-deployment-waiting-for-review).

## Sort, filter and search

**Sort** offers **Status**, **Newest**, **Most behind** and **Repository**.
**Most behind** leaves out rows whose distance isn't known. Filter by
**Status**, narrow to one environment or repository, or search by repository,
environment or version. Press **/** to jump to the search box. Your choices are
saved, apart from the other tabs'.

## When GitHub can't be read

A banner says why: it can't be reached, its request limit is used up, or Forge
Board may not read deployments. For that last one, allow **Deployments** for the
token or the App, starting from **Settings**. Rows that can't be refreshed are
marked **stale**.

A repository with more than ten environments shows the failed and waiting ones
and those used last, and says how many it has.

## Next

[Read the Branches page](read-the-branches-page.md), or see
[the Deployed line](read-the-deployed-line.md).
