# What is left of the included Actions use

The server reports, for each organization the GitHub App is installed on, how
much of the month's included GitHub Actions use is left. It's served by
`GET /api/v1/actions-allowance` and the `get_actions_allowance` MCP tool. No
page shows it yet. It isn't the API request budget on Insights.

## Permissions

Both are optional and read-only. Add them under **Organization permissions** on
the App's settings page, then accept them on each installation's page.

- **Administration** reads the organization's usage.
- **Organization plan** reads the plan's name. Without it, you get what was used,
  and no remaining amount.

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

With notifications on and **Included Actions use runs low** switched on (it is by
default), one notice goes out when an account has less than 20% left. It names
the account, once per calendar month (UTC), and a restart doesn't repeat it. No
figure means no notice.

It costs little. The billing is read every 6 hours, up to three requests for
each organization, and not at all for one already told this month. With no
device subscribed or the switch off, nothing is read.

## When there is no figure

A missing figure is never zero. Each account has a status:

| Status             | Meaning                                                               |
| ------------------ | --------------------------------------------------------------------- |
| `ok`               | All figures are there.                                                |
| `plan_unknown`     | What was used, without a remaining amount.                            |
| `not_allowed`      | GitHub refused. Check the Administration permission.                  |
| `older_billing`    | The account is on GitHub's older billing system, which has no report. |
| `no_answer`        | GitHub didn't answer. It's asked again after a minute.                |
| `personal_account` | Personal accounts aren't read.                                        |
