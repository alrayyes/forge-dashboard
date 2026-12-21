# Open a pull request pop-up

The pop-up shows the pull request's description, its comments and the thumbs up
and thumbs down reactions on each. The repository and number at the top are one
link to the item on GitHub (or Forgejo).
From 900 pixels wide, status and footer sit in a right column.
On the Releases page it shows the release notes in place of the description. A
Dependabot or Renovate pull request opens the same pop-up, with its long
generated description folded under **Generated description** until you press it.

## Actions in the footer

The footer holds one action: **Merge** when the pull request can be merged or is
waiting to be, else the one it calls for, such as **Rerun failed checks**.
Closing is in the menu on the state pill, not the footer.

- A locked **Merge** stays in the footer, greyed. The reason is a note at the
  top of the pop-up.
- A failed action is a note at the top, with Retry and Dismiss.
- A confirmed conflict is a red note naming the files, in place of Merge.
- The **More actions** menu next to the X holds the rest: the other actions,
  **Hide this pull request** and **Hide for 7 days**. A Dependabot pull request
  keeps its Rebase and Recreate in the footer.
- Escape first ends an armed confirm, and a second press closes the pop-up.

The footer follows the pull request while it's open. If it has left the board,
the footer says so and keeps only the link to the forge. Merging closes the
pop-up. On a phone it's a full sheet.

## Open one from a link

A page that lists pull requests opens a pop-up when the address ends in `?pr=`
and `forge/owner/name/number`, as the links on the Issues page do. The page then
drops that part of the address.

A pull request that isn't on the board, because it's a draft or you hid it, opens
read only without footer actions, though a hidden one offers to restore it. One
that isn't open any more gets a note over the list.

Closing the pop-up leaves you on the page with focus on that pull request's
title, or on the filters if your filters leave the row out.

## The comment pill

The comment pill on a row opens the pop-up at the newest comment, outlined and
focused. Escape puts focus back on the pill. With no comments to show, it
opens at the top.

The pill also counts review comments on lines of code. The pop-up doesn't list
them. It says how many there are and links to the forge. The pill reads only the
first 30 on GitHub, so it can show fewer than the pop-up, which counts up to 100
threads and then says "At least".

## Back closes a dialog

Where the browser supports `CloseWatcher`, Escape and Android's Back close the
open dialog and leave you on the page. Otherwise the page adds a history entry
while a dialog is open, so Back closes it. With one dialog over another, each
Back closes one.
