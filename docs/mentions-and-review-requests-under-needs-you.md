# Mentions and review requests under Needs you

An unread Forgejo notification can put a line on the
[Needs you page](open-what-needs-you.md). It shows on a repository you track,
for an issue or pull request that:

- mentions you
- has you as an assignee
- asks for your own review. A request made of a team doesn't count.

Each item gets one line, after the other lines, newest first. **Open**
goes to it on Forgejo. Read it there, or mark it done, and the line goes the next
time the page reads. The dashboard never marks anything as read. It reuses what
it read for a minute, so give it that long.

Merge or close the item and its line goes at once, from the page and from the
count. That works from the dashboard, and on Forgejo once the repository's
webhook is set up. A line that mentions you stays until you read it.

The **…** menu hides a line, as for the
[other lines](leaked-secrets-under-needs-you.md). A later mention shows again.

The pull request or issue also gets a chip on its own row and in its details,
as [marks on rows](open-what-needs-you.md#marks-on-rows) says.

## Notifications

A new mention or assignment can also
[notify your devices](turn-on-notifications.md). A review request has its own
switch there. Each is sent once. Nothing for a hidden line, an item ignored for
its kind (pull requests or issues), or one already unread at the first check. A
mention added by editing an older comment or description sends nothing.

## Turn it on

It is off until you allow it. Forgejo adds a permission only to a new
connection, so the board's access has to be removed first.

1. Open **Account** and find the Forgejo card under **Linked accounts**.
2. Press **Open Forgejo's applications**, then revoke the board's access under
   **Authorized OAuth2 applications**. The board stops reading Forgejo now, so
   do the next step straight away.
3. Come back and press **Sign in again**. Forgejo asks if the board may read your
   notifications.

If you sign in again without revoking first, Forgejo keeps the old access and
nothing changes. Revoke it, then sign in again.

## GitHub

GitHub notifications aren't shown. GitHub only shares them with a classic
personal access token, and the dashboard doesn't use one.
