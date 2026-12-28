# Use the Releases and Bots pages

Release pull requests and dependency updates each have their own page, reached
from **Releases** and **Bots** in the navigation. Bots is the pull request board
over its own pull requests. Releases adds the releases already published, and
filters itself. The main page lists neither kind of pull request and doesn't
count them.

## Releases

One list in two parts: **Waiting to ship** above **Published**. The header counts
both, as "12 releases", or "3 of 12 releases" with a filter on.

**Waiting to ship** is every open pull request the server marks as a release,
drafts included, on one page. That's release-please's, found by its
`autorelease:` label, or by its `release-please--branches--<base>` head branch
when it failed before it could label the pull request, as long as the pull
request is from the same repository and aimed at that base.

**The dashboard estimates this.** Neither forge marks a pull request as a
release, so one that release-please didn't open or label is missed. The same
goes for the Bots page, which goes by author and branch names. It misses a
self-hosted bot until you add its account in Settings.

Each of these rows leads with its forge's logo and shows the version being
released next to the title, as a button named "Release v1.2.3, open details". It
opens the pull request's details, as the title does, with the release notes in
place of the description.

- Merge is offered when the release can merge, or greyed out with the reason.
- A release behind its base branch gets **Update branch**. Where its repo has
  auto-update on and the pull request's own switch is off, a line says it follows
  its own switch, not the repo's.
- With none open, it says "No release pull requests are open."

**Published** lists what your repositories have released, below the waiting
rows. [Find and open a release](find-and-open-a-release.md) covers that list,
the search box and the filters.

## Bots

The Bots page lists Dependabot and Renovate pull requests, which the server marks
as dependency updates. Its rows leave out the **Bot** pill, since every row is a
bot's. The pop-up still shows it. Like every row, a Bots row always has its
forge mark, because the mark says where a merge goes.

There are no **Hide** buttons on a bot pull request, and the page has no **Show
hidden**. Close those instead. With no bot pull requests open, the page says
there's nothing to review.

When the same update is open in several repositories, the Bots page groups it.
See [Merge the same update in several
repositories](merge-the-same-update-in-several-repositories.md).

## Filters and counts on Bots

Bots shares the filter pills, **Auto-merge** and **Refs issue** controls with the
main page. A pick made on one page applies on the other, so it can leave Bots
empty. The control shows the pick, and **Any** or **Clear filters** brings the
rows back. See [Filter pull requests by
status](filter-pull-requests-by-status.md).
