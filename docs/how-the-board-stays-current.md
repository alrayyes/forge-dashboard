# How the board stays current

The board polls on a schedule the server sets, 30 seconds today, and takes
pushes over a live stream. Until your first refresh has finished it asks every
2 seconds. A webhook delivery refreshes the repository it names right away.

## Rows don't move under you

A change to a row's own content (CI, merge status, behind, labels, title)
updates that row where it stands. It never reorders the list. Rows that are
added, removed or reordered land together in one render, with nothing to press.

They wait only while something would be disturbed, and land the moment it ends:

- a row action waits for its answer, or a **Merge** waits for its second click,
- a pop-up other than the pull request pop-up is open,
- the mouse rests on the list, or a control in it has focus, until you leave,
- a finger just touched or scrolled the page, for about a second.

A refresh you asked for, with **Refresh now** or after your own merge, lands at
once. When rows land ahead of what you read, the page scrolls by the same
amount. A screen reader hears "List updated: 1 added, 2 removed".

Rows that join or leave fade, and the rows below glide, unless more than five
come or go.

A row that changed where it stands gets an accent bar and a faint tint for
two seconds, and the pill that changed rings for a second. With reduced motion
on, they appear and clear at once.

The pull request pop-up doesn't hold the board. It follows its own pull
request and ignores changes to other rows.

## The live control

Every list card has one live control in its header: a status word, the time of
the last update, a **Live updates** switch and a refresh button. On Pull
requests, Bots, Releases and Issues the header stays at the top while the list
scrolls.

The word is one of **Live**, **Paused**, **Slow to answer**, **Starting up**
or **Not updating**. [Read the live control](read-the-live-control.md) explains
them.

The switch is yours. Turning it off stops automatic updates until you turn it on
again, which applies what waited. **Refresh now** still works while
paused. The pause isn't saved: a reload goes back to live.

## When nobody is looking

The server rests its schedule after 15 minutes with no one using the
dashboard. A tab counts as use only while it's visible and you've touched it
recently. The first visible tab afterwards makes one refresh, which the
stream pushes to the board. A client with no stream gets the data from before
the rest. A webhook still refreshes the repository it
names.

## Your own changes and page switches

Hiding a pull request, ignoring a repository and changing an auto-update switch
go out on every open stream once saved. Moving to another page draws the last
answer first, so rows don't blank. The live control
says "last snapshot, may be out of date" until the server answers.
