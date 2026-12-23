# Close an issue

You can close an issue from its pop-up, without leaving the page. The menu is
on the **Open** pill at the top of the pop-up, so it takes no room in the
footer. The menu is headed **Change state**. Each choice has a small icon before
its words. There's no merge or rebase on an issue.

An issue the board doesn't list may already be closed, or may be a pull
request. Its pop-up offers no close until the forge has answered, and none at
all if the forge can't be read.

## Close it

- **Close issue** closes it at once, with no confirm step. A message at the
  bottom offers **Undo** and stays until you dismiss it.
- **Close with a comment** opens a **Comment** field in the footer. **Comment
  and close** posts the comment, then closes the issue. A blank comment isn't
  sent. Escape closes the field and keeps the pop-up open.

On GitHub a close also records why, so the menu offers **Close as completed**
and **Close as not planned** instead of **Close issue**. Forgejo records no
reason.

The pop-up stays open and the pill turns to **Closed**. Its menu holds
**Reopen issue**. The issue leaves the list and the counts as soon as the
forge accepts the close, and an older read doesn't bring it back. After a
reopen or a comment, the dashboard reads that repository again, so the list
follows without waiting for a webhook.

## If only half of it worked

A comment and a close are two requests, so one can work while the other
fails. The pop-up says which:

- "Your comment was posted. The issue is still open." offers **Retry close**.
  It never posts the comment again.
- "Your comment was not posted." offers **Retry comment**.

Your text stays in the field until the close goes through.

## If the forge refuses

The buttons lock and the reason shows beside them. It's one of these:

- your connection has no write access to issues,
- a spent rate limit, with the time it resets,
- the forge can't be reached.

A refusal about permission doesn't clear by clicking again. Fix the permission,
then reopen the pop-up. A forge error that passes by itself keeps the buttons
live. If the forge refuses a reopen, a message says why.

## What the token needs

Closing and commenting need write access to issues, which listing them
doesn't.

| Forge   | Needs                                                        |
| ------- | ------------------------------------------------------------ |
| GitHub  | The GitHub App's Issues permission set to read and write     |
| Forgejo | The `write:issue` scope, which linking your account asks for |

An App that's already installed holds a new permission until the owner accepts
it on the installation. With an App installation, a token you saved for
Dependabot commands also posts the comments, so it needs `Issues: Read and
write` (or the `repo` scope) too.

For a GitHub App, the Connections page in Settings lists the missing
permissions. See [Set the GitHub App's
permissions](set-the-github-app-permissions.md).
