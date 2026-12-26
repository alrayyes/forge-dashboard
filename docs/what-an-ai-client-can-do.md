# What an AI client can do

The dashboard's MCP endpoint offers these tools. To reach them,
[connect an AI client](connect-an-ai-client.md) first.

## The tools

| Tool                                                                                                                | What it does                                                             |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `get_dashboard`, `get_main_branches`                                                                                | Your pull requests, and default-branch CI.                               |
| `get_pull_request_details`, `get_pull_request_checks`, `get_pull_request_merge_state`                               | One pull request's description, checks and merge state.                  |
| `get_issue_details`, `get_release_details`                                                                          | One issue's conversation, and one release's notes.                       |
| `list_releases`                                                                                                     | Every published release, filtered, sorted and paged.                     |
| `list_milestones`, `get_milestone_issues`                                                                           | Every milestone with its counts, and the issues in one.                  |
| `list_closed_issues`, `list_closed_pull_requests`                                                                   | What closed or merged in the last 90 days.                               |
| `get_main_branch_checks`, `get_check_log`                                                                           | A branch's jobs, and one job's output.                                   |
| `get_repository_advisories`                                                                                         | A GitHub repository's open advisories.                                   |
| `list_queued_actions`                                                                                               | Actions waiting on a rate-limited forge.                                 |
| `get_forge_api_stats`, `get_webhook_fact_stats`, `get_memory_stats`, `get_server_events`, `get_server_event_facets` | Request counters, webhook agreement, memory use and the server's events. |
| `get_version`, `get_settings`                                                                                       | The release tag, and your settings.                                      |
| `set_pull_request_auto_update`                                                                                      | Turns branch update on or off for one pull request.                      |
| `retry_pull_request_auto_update`                                                                                    | Retries a failed automatic branch update.                                |
| `set_repo_default`                                                                                                  | Sets the Auto-update or Rebase bots default.                             |
| `set_page_auto_update`                                                                                              | Keeps every pull request on a page up to date.                           |
| `request_pull_request_bot_rebase`, `cancel_pull_request_bot_rebase`                                                 | Asks Dependabot or Renovate to rebase, or takes it back.                 |
| `close_issue`, `reopen_issue`, `comment_on_issue`                                                                   | Closes, reopens or comments on an issue.                                 |
| `rerun_main_branch_checks`, `cancel_workflow_run`                                                                   | Reruns failed default branch checks, or cancels a run.                   |
| `queue_action`, `cancel_queued_action`                                                                              | Queues an action for a rate limited forge, or removes it.                |
| `ignore_repo`, `unignore_repo`                                                                                      | Hides a repository from the board, or shows it again.                    |
| `enable_auto_update_branch`, `disable_auto_update_branch`                                                           | Turns Auto-update on or off for one repository.                          |
| `enable_rebase_bots`, `disable_rebase_bots`                                                                         | Turns Rebase bots on or off for one repository.                          |
| `refresh_dashboard`                                                                                                 | Fetches the board from the forges now.                                   |

`set_pull_request_auto_update` and `set_repo_default` change only this app's
own settings.
`set_page_auto_update` changes a setting too, and turning it on writes to the
forge for every pull request it covers. The retry tool, the two bot rebase tools,
the issue tools and the run tools write to the forge and take the same checks as
the buttons. An action `queue_action` stores writes to the forge later, and
Auto-update and Rebase bots write to it once they are on. Several of the reads
spend forge request budget, as does `refresh_dashboard`.
