# Approve from the Deployments tab

A row on the [Deployments tab](read-the-deployments-tab.md) that waits for
approval gets an **Approve** button when you're one of its reviewers, the
dashboard may write deployments and, with a GitHub App, your account is linked.
It asks first. One approval covers the whole run, so it deploys to every
environment in that run that's waiting for you, and the question names them.

After **Yes, approve run**, those rows read **Approved** and stay where they are,
under the **Waiting for approval** filter too, until the run gets further.
Reload the page before then and they read **Waiting**.

Without **Approve**, the row says why, and its status still opens
[its checks](open-a-deployments-checks.md):

- **You're not one of its reviewers.** Ask one of them, or add yourself in the
  environment's protection rules on GitHub.
- **Your GitHub account isn't linked.** [Link it](connect-github.md#link-your-account)
  on **Account**.
- **The GitHub App may not write deployments.** Allow **Deployments: Read and
  write**, starting from **Settings**.

You can also approve from [Needs you](approve-from-needs-you.md) and the
[checks panel](when-a-run-is-held-or-doesnt-start.md#a-deployment-waiting-for-review).
