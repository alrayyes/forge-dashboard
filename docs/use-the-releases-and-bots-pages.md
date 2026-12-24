# Use the Releases and Bots pages

Release pull requests and dependency updates each have their own page, reached
from **Releases** and **Bots** in the navigation. Each is the pull request board
over its own pull requests, with the same filters, rows and actions as the main
page. The main page lists none of them and doesn't count them.

## Releases

The Releases page lists the pull requests the server marks as releases. That's
release-please's, found by its `autorelease:` label, or by its
`release-please--branches--<base>` head branch when it failed before it could
label the pull request, as long as the pull request is from the same repository
and aimed at that base.

**The dashboard estimates this.** Neither forge marks a pull
request as a release, so one that release-please didn't open or label is
missed. The same goes for the Bots page, which goes by author and branch names.
It misses a self-hosted bot until you add its account in Settings.

Each row leads with its forge's logo and shows the version being released next
to the title, as a button named "Release v1.2.3, open details". It opens the
pull request's details, as the title does.

- Merge is offered when the release can merge, or greyed out with the reason.
- A release behind its base branch gets **Update branch**. Where its repo has
  auto-update on and the pull request's own switch is off, a line says it follows
  its own switch, not the repo's.
- With no release pull requests open, the page says nothing is waiting to ship.

The pop-up shows the release notes in place of the description.

## Bots

The Bots page lists Dependabot and Renovate pull requests, which the server marks
as dependency updates. Its rows leave out the **Bot** pill, since every row is a
bot's. The pop-up still shows it. Like every row, a Bots row always has its
forge mark, because the mark says where a merge goes.

There are no **Hide** buttons on a bot pull request, and the page has no **Show
hidden**. Close those instead. With no bot pull requests open, the page says
there's nothing to review.

## Filters and counts

Both pages share the filter pills, **Auto-merge** and **Refs issue** controls with
the main page. A pick made on one page applies on the others, so it can leave
Releases or Bots empty. The control shows the pick, and **Any** or **Clear
filters** brings the rows back. See [Filter pull requests by
status](filter-pull-requests-by-status.md).
