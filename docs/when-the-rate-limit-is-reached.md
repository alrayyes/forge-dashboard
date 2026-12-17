# When the rate limit is reached

A spent budget locks only the actions it blocks. The live status details have a
**Why?** that explains the limit and a **What still works** list.

## What stays open

- **Both the REST and the GraphQL budget spent:** the forge goes read-only.
- **Only REST spent:** Merge, Update branch, Close, the bot rebases and the
  pipeline actions are unavailable. Enable auto-merge still works.
- **Only GraphQL spent:** only Enable auto-merge and Cancel auto-merge are
  unavailable. An armed row shows an auto-merge chip in place of the toggle.
- **A forge with no auto-merge of its own, such as Forgejo:** every action spends
  REST.
- **A forge that doesn't answer, or refuses without reporting a budget:** every
  action is locked.

Controls that can't work aren't drawn. Nothing queued or armed runs unattended
on rows that show an earlier answer. To act anyway, see
[Queue an update for the rate limit](queue-an-update-for-the-rate-limit.md).

## What you can do

- **Wait.** The reset time is in the live status details and the header. The
  page recovers by itself, with no reload.
- **Connect a GitHub App installation** instead of a token, or give the token
  to the dashboard alone, so nothing else spends its budget. A saved token still
  posts every comment.
- **Track fewer repositories.** Each one adds to every refresh.
- **Keep the webhooks working.** A delivery refreshes only the repository that
  changed, which costs far less than a full refresh, and with every webhook
  healthy the full refresh runs four times less often. See
  [How fast the board reacts to a webhook](how-fast-the-board-reacts-to-a-webhook.md).
- **Refresh less often.** Raise `REFRESH_INTERVAL` if background work uses too
  much. There is no setting for the reserve.

See [Why a forge limits your requests](why-the-forge-limits-your-requests.md)
for what spends the budget in the first place.
