# Find an issue

The filter bar on **Issues** narrows the list. Every filter is saved with your
others, and **Clear filters** empties them.

## Title, milestone or number

The list marks what matched.
One box does three jobs. It's labelled **Filter by title or milestone**.

- **Title.** `2024` finds an issue with 2024 in its title.
- **Milestone.** `spring` lists every issue in a milestone called "Spring
  release", even when the title doesn't hold the word. An issue in no
  milestone matches on title and number only.
- **Number.** `1884` or `#1884` lists issues whose number starts with it, one
  per repo that has it. `18` lists 18, 180, 1884 and so on. The `#` is
  optional.

The Pull requests and Bots pages take a number in their title box the same
way.

## The milestone filter

The milestone filter, **All milestones**, sits beside **All labels**, and in
the Filters sheet on a phone. Tick one or several to list the issues in any of them.

- **No milestone** comes first and lists the issues in none, with how many.
- Each open milestone follows as the same pill its rows show, filled to the
  share that's closed, with a count such as 3/8 and its repository under it.
  A name that exists in several repos is one choice and lists them all.
- Closed milestones aren't offered.

The choices come from the issues your other filters leave, so every choice
lists at least one issue. Each ticked milestone becomes a chip in the active
filters. The pick applies to Issues only. The Pull requests, Bots and
Insights pages keep it for when you come back.

## Blocked

The Blocked choice on the Issues page narrows the list by what holds an issue
up. Pick Can start for issues with nothing open blocking them, or Blocked for
those with at least one open blocker, each with its count. Any shows both.
Issues on Forgejo count as Can start, since that forge has no blocker links yet.

## Refs PR

**Refs PR** can keep the issues an open pull request will close
(**Closes**), or the ones it only references (**Refs only**).

## Hide titles with a pattern

**Hide titles matching (regex)** hides the issues whose title matches a
regular expression. The match ignores case and can fall anywhere in the
title, so `^Weekly report` hides every title that starts with those words.
Empty hides nothing. A note says how many issues the pattern hides.

A pattern the page can't use is ignored and the list stays as it was.

- "That pattern isn't valid." means a syntax error.
- "That pattern is too complex to check safely. Try a simpler one." means the
  page estimates too many ways to match. Patterns over 200 characters, with
  two or more open-ended repeats (`*`, `+`, `{2,}`), or with nested repeats
  such as `(a+)+` are refused. `start.*end` is fine. `.*foo.*bar` isn't.

Only the first 128 characters of a title are tested. This applies to the
Issues board only. Insights charts ignore it. To hide issues everywhere, use
a [setting](hide-issues-you-dont-want.md).
