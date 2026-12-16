# Fix a missing token permission

When the forge refuses an action because your token lacks a permission, the
row says so and locks that action on that pull request. Other pull requests and
other actions stay usable, because a fine-grained token can lack one permission
and have the rest.

## What you see

The row's failure line gives the forge's own sentence when it sent one. The
fallback is `Missing permission — check your token in Settings.` An action
locked this way has no Retry.

The lock lasts as long as the failure line. Dismiss the line, or act on the row
again, and the action is free again with no reload.

## Fix it

Settings, then Accounts, is where the token lives. Grant what the action needs,
then dismiss the line.

| Action                                      | What it needs                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Rerun or cancel a run                       | `repo` on a classic token. Actions (read and write) on a fine-grained token or a GitHub App. |
| Update a branch that changes workflow files | The GitHub App's optional Workflows permission.                                              |

A permission added to a GitHub App that is already installed does nothing until
the owner accepts it on the installation's page. Granting it doesn't retry an
update at once: press **Update branch**, or wait for the retry time.

A refused permission to cancel a run also removes the button from every run in
that repository for five minutes, so a fixed token works without a reload.

## Dependabot buttons

Dependabot only listens to a user with push access, and it ignores GitHub App
accounts whatever permissions the App holds. So with an App connected, the
Dependabot commands go out as you, with your saved personal access token or
your linked GitHub account.

With an App, no saved token and no usable linked account, the Dependabot
buttons are locked. The reason names both ways to unlock them.

## Actions waiting for a reset

An update or a bot rebase that hits a spent rate limit isn't a permission
problem. It is queued for the reset and sent then. A queued action keeps its
own state on the row until it runs.
