# Who is marked as an outside contributor

A row someone else wrote carries an **Outside contributor** mark, so it isn't
lost among your own. It sits under a pull request's title and after an issue's
labels, and a milestone's open issues carry it too. Open a pull request or an
issue and the same mark, wait included, sits in the pop-up's header.
**First-time contributor** replaces it when GitHub says this is the author's
first contribution.

## Who counts

- Your own rows and bot rows are never marked. A bot is an account the forge
  calls one, a well-known one such as Dependabot, or a bot account you set in
  Settings.
- A pull request on a `renovate/` branch of the repository itself counts as a
  bot's, whatever its account is called.
- "You" is the username saved for Forgejo and the linked account on
  GitHub. Without one for a forge, nothing on that forge is marked.
- Everyone else counts, including people who belong to the repository's
  organisation.

## How long it has waited

On GitHub and Forgejo, the mark adds **no reply for N days** once more than a
day has passed since its author last spoke, counting from when the issue or pull
request was opened when nobody has commented. It says nothing when you wrote
the latest comment, when the item is newer than a day, or when the forge
doesn't report comments. On a pull request, a comment is one in the
conversation or on a line of code. A review that carries no comment doesn't
count as a reply. Without a configured account for the forge, it can't tell
whether you answered, so the wait still shows.

**The dashboard estimates this.** Neither forge tracks whose turn it is, so
**no reply for N days** goes by the newest comment. A reaction, or a review with
no comment, doesn't count as an answer.

## Show only these

Pull requests and Issues have a choice named **From**: **Anyone** or **Outside
contributors**. The second keeps the rows that carry either mark, and shows how
many it would list. It is saved with your other filters, applies on both pages,
shows in the Filters sheet on a phone, and **Clear filters** resets it. A choice
no row has is dimmed with a reason.

## On Forgejo

Forgejo doesn't say whether this is someone's first contribution, or whether an
account is a bot. Its rows say **Outside contributor** only, so add your bots'
account names in Settings to keep them unmarked.

Forgejo's lists carry only a comment count, so the wait costs extra requests
there: one `GET` of the newest comment per issue or pull request, at most 10 in
a refresh, then none until the item changes. Rows not yet read show no wait for
a refresh or two. A pull request with comments on lines of code, and a draft,
shows none: Forgejo gives no time for a line comment, and a guess could
call an answered pull request unanswered.
