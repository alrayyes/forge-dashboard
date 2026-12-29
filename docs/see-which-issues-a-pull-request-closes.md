# See which issues a pull request closes

A pull request that closes issues shows "Closes" once, followed by each issue's
number, after its title on the row and among the attributes in the pop-up. A
pull request that works on a ticket without closing it shows "Refs" once, then
the numbers, in a quieter weight, so the word tells them apart. Its tooltip and
accessible name say it references the ticket and doesn't close it.

## On a row

- The row shows up to three numbers across both words. A "+N" button after them
  opens the pop-up at its Related list, which holds the rest.
- An issue in another repository names its repo.
- A pill's icon shows issue or pull request. A ref or mention the board
  doesn't hold has none, and so does a Forgejo "Closes" it doesn't hold,
  since a closing keyword there may name a pull request.
- Each pill is a button that opens that issue's pop-up on this page, and Escape
  puts focus back on the pill. On a phone the hit area is 44 pixels.
- An issue the board doesn't list still opens, with a link to its forge. If the
  forge can't show it, the pop-up says so.
- A screen reader hears "Closes", the number and "opens the issue". A closed
  issue's number is struck through and a screen reader also hears "closed".

## In the pop-up

Inside a pull request's own pop-up, the pill is a link to the Issues page. A
middle or modified click opens that page in a new tab. A plain click closes this
pop-up and opens the issue's in its place, without leaving the page. The address
and your filters stay as they were.

An issue in a repository the dashboard doesn't track has no pop-up to swap in.
Its pills are links to the forge in a new tab. A plain click leaves the pop-up
open, and the accessible name ends with "opens on the forge in a new tab".

## Closed issues

On GitHub the dashboard knows whether a closing issue is open or closed. It draws
a closed issue's pill with its text struck through and the word "closed" after
it, and the accessible name says it too: `Closes #12, closed, opens the issue`.

Forgejo issues, and every ref or mention read from the text of a pull request,
have unknown state, because asking the forge would cost a request for each. An
unknown state is drawn like an open one, with nothing added. It never means open
or closed.

## What a pill points at

Resting the pointer on a Closes, Refs or Mentions pill shows the title of the
issue or pull request it names, with a line under it saying what the pill does.
The same two lines show on keyboard focus, and Escape hides them. The title comes
from what the board already holds, so it costs the forge nothing, and it's left
out for anything the board doesn't hold. It's shown as text, never as markup.

For how the server finds these tickets, see [How references and mentions are
read](how-references-and-mentions-are-read.md).
