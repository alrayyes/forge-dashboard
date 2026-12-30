# Use the Releases and Bots pages

Release pull requests and dependency updates each have their own page, reached
from **Releases** and **Bots** in the navigation. Bots is the pull request board
over its own pull requests. Releases also lists the releases already published,
and filters itself. The main page lists neither kind of pull request and doesn't
count them.

## Releases

The page has two tabs, **Waiting** and **Published**, opening on Waiting. Each
has its own heading, count and filters, so the count reads as "3 releases",
or "1 of 3 releases" with a filter on. The tab is in the address
(`#published`), so you can bookmark it, and Back returns to the tab you came
from. With the keyboard, the arrow keys, Home and End move between the tabs.

**Waiting** is every open pull request the server marks as a release, drafts
included, on one page. That's release-please's, found by its `autorelease:`
label, or, if it failed before labelling, by a
`release-please--branches--<base>` head branch in the same repository, aimed at
that base.

**The dashboard estimates this.** Neither forge marks a pull request as a
release, so one that release-please didn't open or label is missed. The same
goes for the Bots page, which goes by author and branch names. It misses a
self-hosted bot until you add its account in Settings.

Each row shows its forge's logo, and the version next to the title as a button
named "Release v1.2.3, open details". It opens the pull request's details, with
the release notes in place of the description.

- Merge is offered when the release can merge, or greyed out with the reason.
- A release behind its base branch gets **Update branch**. With auto-update on
  for its repo and off for the pull request, a line says the pull request's
  switch wins.
- With none open, it says "No release pull requests are open." and offers **See
  published releases**.

**Published** lists what your repositories have released.
[Find and open a release](find-and-open-a-release.md) covers that tab, and the
search box and filters of both.

## Bots

The Bots page lists Dependabot and Renovate pull requests, which the server marks
as dependency updates. Its rows leave out the **Bot** pill, since every row is a
bot's. The pop-up still shows it. Like every row, a Bots row always has its
forge mark, because the mark says where a merge goes.

A bot pull request has no **Hide** button, and the page has no **Show hidden**.
Close them instead. With none open, the page says there's nothing to review.

When the same update is open in several repositories, the Bots page groups it.
See [Merge the same update in several
repositories](merge-the-same-update-in-several-repositories.md).

## Filters and counts on Bots

Bots shares the filter pills, **Auto-merge** and **Refs issue** controls with the
main page. A pick made on one page applies on the other, so it can leave Bots
empty. The control shows the pick, and **Any** or **Clear filters** brings the
rows back. See [Filter pull requests by
status](filter-pull-requests-by-status.md).
