# Read the GitHub Actions allowance

The **Limits** tab of Insights has a **GitHub Actions allowance** card. It shows
what's left of the Actions use that comes free with a GitHub plan, for each
account the GitHub App is installed on. GitHub counts it in
dollars. It isn't the API request budget in the card above.

The bar turns amber under 20% left and red under 5%. At zero, the account gets a
red box: runs in private repositories stop unless it pays for more. The minutes
used this month are under the bar.

GitHub shows a personal account's use only to its owner, so that row has figures
only when it's your [linked account](connect-github.md#link-your-account). With
no GitHub App, there's no card.

## Permissions

All are optional and read-only. Add them under the App's
**Permissions & events**.

For organizations, under **Organization permissions**, then accept them on each
installation's page:

- **Administration** reads the organization's usage.
- **Organization plan** reads the plan's name. Without it, you get only what was
  used.

For your own account:

1. Under **Account permissions**, set **Plan** to **Read-only** and save.
   An App made from Settings asks for it; add it to an older one.
2. If you added it, authorize the App again. GitHub sends no email. Already
   linked? Disconnect GitHub on **Account**, link it, then turn
   [sign in with GitHub](sign-in-with-a-forge-account.md) back on. If
   **Disconnect** is locked, add or use a passkey first.
3. Install the App on your account, and
   [link that account](connect-github.md#link-your-account).

## When there is no figure

A missing figure is never shown as zero.

| The card says                 | Why, and what to do                          |
| ----------------------------- | -------------------------------------------- |
| An amount used, and no bar    | The plan is unknown. The row says why.       |
| Isn't allowed to read         | GitHub refused. Check the permissions above. |
| Authorize the new permission  | On **Account**, disconnect and link again.   |
| GitHub's older billing system | That system reports no usage.                |
| GitHub didn't answer          | The server asks again after a minute.        |
| Only when that account linked | Link that account, or sign in again.         |

## How the figure is worked out

GitHub doesn't send what's left, so the server subtracts:

- The included amount comes from GitHub's
  [published amounts per plan](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
- The used amount is what GitHub discounted this month, in UTC, on Actions
  compute. Storage and self-hosted runners don't count.
- A public repository's standard runners are free, so their discounts don't
  count. A repository the board doesn't follow, or hasn't read since a restart,
  counts as private, so less can show as left than there is.
- Free
  [Dependabot runs](https://docs.github.com/en/code-security/concepts/supply-chain-security/dependabot-on-actions)
  in private repositories count as used, as the report can't tell them apart.
- Make a repository public mid-month and its earlier use drops out, which
  overstates what's left.
- A reading is kept for 15 minutes; GitHub's report lags further.

The same figures are served by `GET /api/v1/actions-allowance` and the
`get_actions_allowance` MCP tool.

## The notification

With **Included Actions use runs low** on, one
[notification](turn-on-notifications.md) goes out when an account has less than
20% left, once per month (UTC). No figure, no notice. The server checks every 6
hours.
