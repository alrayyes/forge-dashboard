# Which filter choices a page offers

A dropdown never offers a choice that would give an empty list. Its repo, author
and label choices on the Pull requests, Releases, Bots and Issues pages and on
Insights come from what the page can show: the items every other filter lets
through, without the Dependency Dashboard while it's hidden.

## Choices that follow the others

A repo whose only issue is the Dependency Dashboard isn't offered until you
clear **Hide Dependency Dashboard**.

- **Created** and **Updated** list only ranges that have results, plus the one
  you picked. With neither, the dropdown isn't drawn.
- On Pull requests, the repo, author, label and age choices also follow the
  quick pills, **Auto-merge** and the closing-issue choice. On Issues, they
  follow the closing-pull-request choice. An author with nothing on screen
  isn't offered.

## The value every result shares

With nothing picked, a filter shows the value that every listed item has, in
place of **All**, **Any** or **Anyone**. If only Forgejo rows are left, **Forge**
shows Forgejo. A dropdown shows it in its button. Nothing is picked or saved, so
**All** returns when the results differ again. A group stays on **All** while
results share two values or more.

## Dimmed choices

The quick pills and the **Auto-merge** and **Refs** groups never change shape,
and neither do the groups on the Branches page apart from **Forge**: every choice
is drawn. One that matches nothing with the other filters is
dimmed, and its tooltip and a screen reader say why. The picked one is never
dimmed, so you can take it off.

You can still press a dimmed choice, except a **Forge** pill, which takes focus
and shows why. Each pill's count moves with every filter. There's no **Forge**
group with only one forge configured.

## Filters that leave the bar

A repo, author or label filter that offers only one value, with nothing picked,
can't narrow the list, so it leaves the bar. It returns as soon as a second
value turns up, and it stays while it holds a pick so you can clear it. If it
had focus, focus moves to the control before it.

A live update redraws an open panel's choices in place. If yours is gone, focus
moves to the panel's button and a screen reader hears why.

## Show drafts

Draft pull requests are left out by default. Turning on **Show drafts** brings
them back, marked "Draft", and its muted "N hidden" count says how many are
left out. The button is always drawn, and dimmed while the page has no draft to
show. Each page counts its own, so a draft dependency pull request offers the
button on Bots and dims it on Releases.

## Settings, Repositories

A choice in **Forge**, **Ignored** or **Setting** appears only if picking it
gives a different, non-empty list, or it's active. The search box goes while one
repo or fewer is listed, and the bar goes when only one repo is tracked, unless
it's ignored or a filter is set.
