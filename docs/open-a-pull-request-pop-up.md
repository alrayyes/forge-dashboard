# Open a pull request pop-up

The pop-up shows the pull request's description, its comments and the thumbs up
and thumbs down reactions on each. The repository and number at the top are one
link to the item on GitHub (or Forgejo).
On the Releases page it shows the release notes in place of the description. A
Dependabot or Renovate pull request opens the same pop-up, with its long
generated description folded under **Generated description** until you press it.

## Actions in the footer

The footer has every action the pull request offers, while the row draws only
the main one. The main action comes first, then the others, with **Close pull
request** last. It sits alone under a divider, as an outlined red button, so it
can't pass for the pop-up's own X. It asks twice before it closes anything.

- A locked button stays on screen, greyed, with the reason beside it.
- **Rerun failed checks** shows when CI is failing and the server offers it.
- The **More actions** menu next to the X holds **Hide this pull request**, **Hide
  for 7 days** and, on a Renovate pull request, its rebase or the cancel of one.
- Escape first ends an armed confirm, and a second press closes the pop-up.

The footer follows the pull request while it's open. If it has left the board,
the footer says so and keeps only the link to the forge. Merging from the pop-up
closes it. On a phone the pop-up is a full-height sheet.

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
