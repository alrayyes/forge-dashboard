# Which filter choices a page offers

A dropdown never offers a choice that would give an empty list. Its repo, author
and label choices on the Pull requests, Bots and Issues pages and on
Insights come from what the page can show: the items every other filter lets
through, without the Dependency Dashboard while it's hidden.

## Choices that follow the others

A repo whose only issue is the Dependency Dashboard isn't offered until you
clear **Hide Dependency Dashboard**, and hiding it again clears that pick.

- **Created** and **Updated** list only ranges that have results, plus the one
  you picked. With neither, the dropdown isn't drawn.
- Insights [answers for the tab you're on](what-the-filters-on-insights-offer.md).
- On Pull requests, the repo, author, label and age choices also follow the
  quick pills, **Auto-merge** and the closing-issue choice. On Issues, they
  follow the closing-pull-request choice. An author with nothing on screen
  isn't offered.

See [what replaces **All**](what-a-filter-shows-with-nothing-picked.md).

## Dimmed choices

The quick pills and the
[**Show**](open-what-needs-you.md#only-the-rows-that-need-you), **Auto-merge**,
**Refs**, **From** and **Blocked**
groups never change shape, and neither do the groups on the Branches page: every
choice is drawn. One that matches nothing with the other
filters is dimmed, and its tooltip and a screen reader say why. The picked one
is never dimmed, so you can take it off.

You can still press a dimmed choice, except a **Forge** pill on Pull requests,
Releases, Bots and Issues, which takes focus and shows the reason instead. Each
pill keeps a count from the same pool, so it moves with every filter. **All**,
**Any** and **Anyone** have no count. Every configured forge has a pill, and
there's no **Forge** group when only one is configured. Pull requests, Bot pull
requests and Issues likewise have no **Show** group with no Forgejo connected.

## Filters that leave the bar

A repo, author or label filter leaves the bar only with nothing to list and
nothing picked. With one value it stays, and names that value if every row has
it.

A live update redraws an open panel's choices without moving you. If your
choice is gone, focus moves to the panel's button and a screen reader hears
why.

## Show drafts

Draft pull requests are left out by default. Turning on **Show drafts** brings
them back, marked "Draft", and its muted "N hidden" count says how many are
left out. The button is always drawn, and dimmed while the page has no draft to
show. Each page counts its own, so a draft dependency pull request offers the
button on Bots and dims it on Pull requests.

## Settings, Repositories

A **Forge**, **Ignored** or **Setting** choice appears only if picking it gives
a different, non-empty list, or it's active. The default stays beside it.
Choices but **All** count the repos they'd list. A zero one dims unless
picked.
The search box goes while one repo or fewer is listed. The whole bar goes when
only one repo is tracked, unless it's ignored or a filter is set.
