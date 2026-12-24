# Find a pull request by number

The title box on the Pull requests, Bots and Releases pages also takes a number.
`2509` or `#2509` lists the pull requests whose number starts with it, one per
repo that has it. `25` lists 25, 250, 2509 and so on. The `#` is optional. The
box still matches titles, so `2024` also finds a pull request with 2024 in its
title.

Each row marks what matched, in its title, numbers and milestone. A title cut
short shows whole when the match is past the cut.

## Find a pull request by its issue

The same number also lists the pull requests that close or ref an issue with
that number, the ones with a "Closes" or a "Refs" pill on their row. `881` or
`#881` finds the pull request that will close that issue. An issue a pull
request only mentions doesn't count. On Pull requests and Bots the box reads
`Title, #PR or #issue`.

It's the same box as the title search, so it's remembered with the other filters
and **Clear filters** empties it.

## Clear the box

Once the box holds text, a **Clear title filter** button appears inside it, where
the `/` hint was. The button and Escape, while the box has focus, empty it and
reset the title filter alone. Other filters stay and focus stays in the box.
Escape on an empty box does nothing. The Insights title box works the same, and
so does the search box on Main branches, where the button reads **Clear search**.

## Hiding the box

The title box hides on its own when the other filters leave exactly one row,
since it has nothing to narrow. It never hides while it holds text, so a query
that leaves one row can still be edited. It comes back when a second row arrives.
