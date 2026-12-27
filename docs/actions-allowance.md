# Read the GitHub Actions allowance

The **Limits** tab of Insights has a **GitHub Actions allowance** card. It shows
what's left of the Actions use that comes free with each organization's GitHub
plan, for each organization the GitHub App is installed on. GitHub counts it in
dollars. It isn't the API request budget in the card above.

The bar turns amber under 20% left and red under 5%. At zero, the account gets a
red box: runs in private repositories stop unless it pays for more. The minutes
used this month are under the bar.

Personal accounts have no figures yet, even when linked. Their row says
**Unavailable**. With no GitHub App, there's no card.

## Permissions

Both are optional and read-only. Add them under **Organization permissions** on
the App's settings page, then accept them on each installation's page.

- **Administration** reads the organization's usage.
- **Organization plan** reads the plan's name. Without it, you get what was used,
  and no remaining amount.

## When there is no figure

A missing figure is never shown as zero.

| The card says                 | Why, and what to do                                      |
| ----------------------------- | -------------------------------------------------------- |
| An amount used, and no bar    | The plan is unknown. The row says why.                   |
| Isn't allowed to read         | GitHub refused. Check the **Administration** permission. |
| GitHub's older billing system | That system reports no usage.                            |
| GitHub didn't answer          | The server asks again after a minute.                    |
| Doesn't read personal ones    | Only organizations have figures for now.                 |

## How the figure is worked out

GitHub sends the usage but not what's left, so the server does the subtraction:

- The included amount comes from GitHub's
  [published amounts per plan](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
- The used amount is what GitHub discounted this month, in UTC, on Actions
  compute. Storage and self-hosted runners don't count.
- A public repository's standard runners are free, so their discounts don't
  count. A repository the board doesn't follow, or hasn't read since a restart,
  counts as private, so less can show as left than there is.
- A repository's visibility is read as it is now. Make one public during the
  month and its earlier use drops out. That overstates what's left.
- A reading is kept for 15 minutes, and GitHub's own report lags behind that.

## The notification

With **Included Actions use runs low** on, one
[notification](turn-on-notifications.md) goes out when an account has less than
20% left, once per month (UTC). No figure, no notice. The server checks every 6
hours.

The same figures are served by `GET /api/v1/actions-allowance` and the
`get_actions_allowance` MCP tool.
