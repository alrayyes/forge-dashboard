# How references and mentions are read

The server reads a pull request's title and description on both forges the same
way and sorts every ticket it finds into one relation. Closing comes first, then
refs, then plain mentions. A ticket is listed under only one.

## Closing

A closing keyword in the description closes the issue only when the pull request
aims at the default branch. On a stacked pull request, `Closes #12` closes
nothing, so it's listed as a mention. A keyword in the title doesn't close
either. The keyword needs an ordinary space before its number.

## Refs

A pull request that works on a ticket without closing it says so with a keyword
in its title or description: `Refs`, `Ref`, `Related to`, `See` or `Part of`
before the number. Case doesn't matter, a colon is fine, and `owner/repo#12`
names another repo. One keyword can take several numbers, as in
`Refs #3, #4 and #5`. A ticket the pull request also closes appears only under closing.

## Mentions

A mention is anything both forges turn into a link: `#12`, `owner/repo#12`, the
address of an issue or pull request page on the forge, and on GitHub `GH-12`.

- It has to stand alone, so `abc#12` and `#12abc` aren't mentions. Bold,
  italics and table markup around one are fine.
- Code and HTML comments are skipped, and a quoted line still counts.
- The text of a link is skipped, so a dependency update's release notes don't
  list another project's tickets. A link counts only by its address, and only
  when it's a page on the forge.
- Only the first 64 KiB of the description is read, and the first 100
  references in it. The list shows at most 20, after the closed ones are taken
  off.
- A ticket the pull request closes is never repeated, and neither is the pull
  request itself.
- Comments, reviews and commit messages aren't read. Without a GitHub token the
  server reads the same text from GitHub's public listing.

## Showing mentions

The pop-up shows each mention among the attributes, after the issues it closes,
as a "Mentions" pill. The first two show, and a "more" button opens the rest. The
rows show no mentions. With nothing mentioned, the pop-up shows no label and no
empty space.

- A ticket the board tracks opens in place of this pop-up on a plain click, or on
  the Issues page in a new tab on a middle click.
- In a tracked repository, a plain click always opens the item's pop-up at once,
  with a loading state, and a screen reader hears "opens its details". If the
  forge can't show it, the pop-up says why and offers the forge link.
- In a repository the dashboard doesn't track, the pill works like a `#12` in the
  description: the pop-up opens, read only, once the forge has answered.

Closing either pop-up puts focus back on the pull request's title.
