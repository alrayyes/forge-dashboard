# Read an issue's pop-up

Press an issue's title to open its pop-up. It shows the description and
comments.

The header shows whether the issue is open or closed, who filed it with their
avatar, and its labels. **Open on GitHub** (or **Open on Forgejo**) in the header
opens the issue on its forge. Escape or
**Close details** returns you to the issue's row.

A Forgejo issue with logged time shows **Time spent**. If your token can't
write issues, that's only your own time.

It also lists an issue's open blockers under **Blocked by**, above the
description. A GitHub issue's sub-issues come after it, with a progress bar.
Finished ones sit behind **Show N done**. Press a row to open that issue.

If the forge can't be read, the pop-up says why and offers **Try again**.

The status follows the forge while the pop-up is open. Close or reopen the
issue there and the badge turns to **Closed** or **Open** without reopening
the pop-up. To close it from here, see [Close an
issue](close-an-issue.md).

## The Related band

The band lists the pull requests and issues around this one.

- **Closed by**: pull requests that close it.
- **Referenced by**: items that refer to it with `Refs`, `Related to`, `See`
  or `Part of`.
- **Mentioned by**: items that only link it.
- **Closes**, **Refs** and **Mentions**: what this issue's own title and
  description point at. Up to 20 are shown.

An item that appears under two relations is drawn once, under the strongest:
closes, then refs, then mentions. An issue nothing refers to has no band.
Commits that mention the issue aren't listed.

Every pill says its state in words: **Open**, **Merged**, **Closed**, or
**Draft** for an open draft. Press one to swap the pop-up for that item's.

- **A pull request that's no longer on the board** (merged or closed) opens
  read only, with its real title, who opened it and how it ended. It has no
  pipeline, merge status or actions.
- **A repository you don't track** opens on the forge, in a new tab, and the
  pop-up stays open.
- **If the forge can't show it**, the pop-up stays and says why.

On Forgejo, a long thread can leave out the newest references. A timeline
that fails part way keeps what was read.

## A `#12` in the text

A `#12` in a description or comment can be a pull request. The pop-up then
becomes that pull request's, read only, with the Merged, Open or Closed chip
and its own Related band.

## Closing the pop-up

Escape or the close button ends the whole chain of pop-ups. Focus returns to
the control on the page that opened the first one. If a refresh removed that
row, focus goes to the first filter control.

## Open one from a link

`/issues.html?issue=github/example-org/example-repo/12` opens that issue's
pop-up. The address loses `?issue=` so a reload doesn't open it again. If the
issue is closed, hidden by your settings or in an untracked repo, no pop-up
opens and a note over the list says why.
