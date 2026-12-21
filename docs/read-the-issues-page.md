# Read the Issues page

**Issues** lists every open issue of the repositories you track. The
navigation item carries a count badge: the open issues, without Renovate's
Dependency Dashboard, which the page hides by default. Issues your
[settings hide](hide-issues-you-dont-want.md) aren't counted.

The list is complete, however many issues a repository has. A repository that
can't be read keeps its last good list and shows as failed.

## What a row shows

Each row has the repo, the issue's title and its labels. Under the title you
get the author's avatar and name, then one dated line of activity. The narrow
layout drops that cell, avatar included.

- The avatar and name are one link to the person's page on the forge, in a new
  tab. A deleted account has no link.
- When the forge sends no picture, the row draws the person's initial on a
  neutral circle. Your browser never contacts the forge for avatars: the
  server fetches them.
- On Forgejo, avatars load only from your instance, Gravatar and Libravatar.
- [Someone else's issue](who-is-marked-as-an-outside-contributor.md) is
  marked after the labels.
- A due date shows as a chip with a calendar, such as "Due 24 Dec", with the
  year when it isn't this one. Once the day has passed it says "Overdue since"
  in bold, on an amber fill. Forgejo has due dates on issues; GitHub doesn't.
  Forgejo sends no webhook when a due date is set, changed or removed, so the
  row can take until the next full refresh to follow: 20 minutes by default,
  and up to 80 when every repository has a working webhook. The
  `REFRESH_INTERVAL` setting changes it.
- A milestone shows as a dashed chip with a flag, after the labels. Press it
  to [read the milestone](read-a-milestone-dialog.md). It doesn't open the
  issue.
- An issue with sub-issues shows "3 of 7 done" and a bar after the labels. An
  open blocker shows "Blocked by" and its number. Both are GitHub only.

Press the title to open the [issue's pop-up](read-an-issue-pop-up.md).

## Pull requests on a row

A row lists the open pull requests that point at the issue.
[Which pull requests count](which-pull-requests-fix-an-issue.md) depends on
how they refer to it.

- **Closed by** marks a pull request that closes the issue when it merges.
- **Refs** marks one that only references it.

Each pull request is a pill with its number, `draft` when it is one, and a
glyph for its checks: a check for passed, a cross for failed, an arc for
running. A pull request with no checks has no glyph. A pull request in another
repository adds the repo name before the number.

A row shows the first three numbers. When there are more, a "+N" button
opens the pop-up at its Related list. Press a pill to open that pull
request's pop-up on this page, so your filters and place in the list stay as
they were. Escape returns focus to the pill.

## Find the issue you want

Use the filter bar to [find an issue](find-an-issue.md) by title, number,
milestone, label, repo or author.
