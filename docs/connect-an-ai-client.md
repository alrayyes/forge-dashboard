# Connect an AI client

The same API token works on the dashboard's MCP endpoint, so an AI client can
read and act on your pull requests. Create the token first (see [Use an API
token](use-an-api-token.md)) and keep it out of the address. It goes in a header
only.

## The address

Settings, then Integrations, has a "Use with an AI client" section
with the address for the page you are on and a copy button. It is your
dashboard's own origin plus `/api/v1/mcp`:

```text
https://<your-dashboard-host>/api/v1/mcp
```

The client sends `Authorization: Bearer <token>` on every request.

## Add the connection

### Claude Code

Right after you generate a token, the box that shows it has a **Copy command
with token** button. It copies the command below with your token and address
filled in. The command stays in your shell history, so revoke the token in
Settings if it leaks.

```sh
claude mcp add -s user --transport http forge-dashboard \
  https://<your-dashboard-host>/api/v1/mcp \
  --header "Authorization: Bearer <token>"
```

`-s user` installs it for every project. Drop it to install for one project.
Check with `claude mcp list` or `/mcp`. Claude Code saves the entry without
testing the token, so a wrong one shows up there, not when you add it.

More in the [Claude Code docs](https://code.claude.com/docs/en/mcp).

### Claude on the web and Claude Desktop

1. Open Customize, then Connectors, then **Add custom connector**.
2. Paste the address and choose "No sign in", since this endpoint uses the token
   and not OAuth.
3. Put the header under "Request headers".

Claude connects from the cloud, so the dashboard has to be reachable from the
internet on port 443. Free plans allow one custom connector. On Team and
Enterprise plans only an Owner can add one, under Organization settings, then
Connectors. See the
[custom connectors guide](https://support.claude.com/en/articles/11175166).

## The tools

| Tool                                                                                            | What it does                                                 |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `get_dashboard`, `get_main_branches`                                                            | Your pull requests, and default-branch CI.                   |
| `get_pull_request_details`, `get_pull_request_checks`                                           | One pull request's description and its checks.               |
| `get_issue_details`, `get_release_details`                                                      | One issue's conversation, and one release's notes.           |
| `list_releases`                                                                                 | Every published release, filtered, sorted and paged.         |
| `list_milestones`                                                                               | Every milestone, open and closed, with counts and due date.  |
| `get_main_branch_checks`, `get_check_log`                                                       | A branch's jobs, and one job's output.                       |
| `get_repository_advisories`                                                                     | A GitHub repository's open advisories.                       |
| `list_queued_actions`                                                                           | Actions waiting on a rate-limited forge.                     |
| `get_forge_api_stats`, `get_webhook_fact_stats`, `get_server_events`, `get_server_event_facets` | Request counters, webhook agreement and the server's events. |
| `get_version`, `get_settings`                                                                   | The release tag, and your settings.                          |
| `set_pull_request_auto_update`                                                                  | Turns branch update on or off for one pull request.          |
| `retry_pull_request_auto_update`                                                                | Retries a failed automatic branch update.                    |
| `set_repo_default`                                                                              | Sets the Auto-update or Rebase bots default.                 |
| `set_page_auto_update`                                                                          | Keeps every pull request on a page up to date.               |
| `request_pull_request_bot_rebase`, `cancel_pull_request_bot_rebase`                             | Asks Dependabot or Renovate to rebase, or takes it back.     |
| `merge_pull_request`, `close_pull_request`, `reopen_pull_request`                               | Merges, closes or reopens it.                                |
| `enable_pull_request_auto_merge`, `cancel_pull_request_auto_merge`                              | Arms or cancels auto-merge.                                  |
| `update_pull_request_branch`, `rerun_pull_request_checks`                                       | Updates the branch, reruns checks.                           |
| `hide_pull_request`, `unhide_pull_request`                                                      | Hides or shows it.                                           |

Some tools write, with the same checks as the buttons. A merge can't be undone,
so let your client ask first. `set_page_auto_update` can write to many pull
requests, and several reads spend forge request budget.
