# Remember your filters

To link to a filtered page, see [Link to a filtered
page](link-to-a-filtered-page.md).

## Remembered filters

Filters are remembered per account, in a cookie and in a copy on the server, so
they follow you to another browser. Each page offers its own repo, author,
label, created and updated choices. When you open a page that doesn't offer a
saved choice, such as an author who wrote no pull request on the Pull requests
page, that page shows its list without it and leaves the saved choice alone. It
says `Saved author "x" is not on this page.` under the filter bar with a
**Clear** button. The **Clear filters** button ends it too.

Text typed in the title search or the hide-titles pattern is sent half a second
after the last key, and at once when you leave the page. The title search stops
at 200 characters.

Whether the filters are open above phone width is remembered too, in this
browser only.

Not remembered: the page you were on, the page size, the open **Filters** sheet
on a phone, held updates, open menus and pop-ups, the hidden pull requests
panel and the expanded rows on Branches.

### When the cookie is full

The browser keeps the filters in one cookie of about 4 KB. A pick holds up to
20 values and 1000 characters, and the page stops ticking more once the room is
gone. Labels in a script that takes several bytes a letter run out sooner.

A saved pick over a limit is cut down when the page loads, and a notice names
each filter and the choices dropped. Tick the rest again. On a save that would
overflow, the page cuts the title search first, then the largest pick one name
at a time, and a notice names what was cut. The server's copy stays whole. If
the server refuses a save, the page says the filter wasn't saved.
