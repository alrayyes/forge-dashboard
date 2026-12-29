# Filter pull requests by status

The pills above the list are four groups: **Forge** (GitHub, Forgejo), **CI**
(Failing, Running, Passing, Cancelled, No checks), **Merge** (Conflicting, Out of
date) and **Review** (Ready, Needs review, Review requested). Each group is
single choice with its own **All**, and the groups combine. Forgejo with Failing
shows the failing Forgejo pull requests.

Each pill carries a count: what you'd see if you picked it, with the other
groups' picks applied. The pills are the only CI filter. Every pill is drawn. One
that matches nothing is dimmed, keeps its count and says why in its tooltip and
to a screen reader. You can still press it, so a status can be picked before its
first pull request arrives. A **Forge** pill that matches nothing takes focus but
isn't picked. The Forge group goes only when one forge is configured.

## What the CI pills mean

- **Queued:** nothing runs; unfinished checks wait for a runner. A ring turns
  round the icon if a check already passed.
- **Running:** a pull request with one check running and one queued is here
  only. A run held for approval counts as Running, not Failing.
- **Cancelled:** the only non-passing runs were cancelled. A pull request doesn't
  read Passing while its row counts a cancelled job.
- **No checks:** no CI is configured.
- **Out of date:** on Pull requests and Bots, the base branch has moved on. Rows
  carry no label for it. An empty pull request is left out.

The Insights CI chart draws the same pills, so its bars add up to the number of
open pull requests.

## Auto-merge and Refs issue

**Auto-merge** has Any, **On** and **Off**, the last two each with the number of
pull requests it would list. On shows only pull requests with auto-merge armed,
Off only those without. **Refs issue** has Any, **Has issue**, **Closes**,
**Refs only** and **No issue**, the last four each with the number of pull
requests it would list. **Has issue** keeps the pull requests with a "Closes" or
"Refs" pill. **Closes** keeps those that close an issue, even if they also ref
another, and **Refs only** those that ref an issue and close none.

The choice named **From** has Anyone and **Outside contributors**, which keeps
the rows marked as [outside
contributors](who-is-marked-as-an-outside-contributor.md) and shows how many
those are.

All three are drawn as labelled pill groups, like Forge, CI, Merge and Review.
They are saved with your other filters, come back after a reload and are
emptied by **Clear filters**. Every choice is drawn, and one no row has is
dimmed and says why. You can still press it, and the active one is never
dimmed.

## On a phone

The pills sit in the Filters sheet above the Repository, Author and Label
dropdowns, each with its name above it. Each pill keeps its 32px drawing
inside a 44px tap area, and the footer button reads **Show N results**.

When the filters leave no row, see [When no pull request
matches](when-no-pull-request-matches.md).
