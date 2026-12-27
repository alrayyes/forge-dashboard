# Read the age charts

The **Pull requests** tab has a **Pull request age** chart and the **Issues**
tab an **Issue age** chart. Rows count the open items that have waited that long.

Point at a row, or tap it, to see its share of the total, such as "9 of 39 ·
23%". The other bars fade while you do. Tap elsewhere to clear it.

An empty range keeps its row, with a muted **0**.

Each chart takes one press of Tab. Arrow keys move between rows, Home and End
jump to the ends, and Escape hides the label.

Screen readers hear each row's share; tables have a **Share** column.

The **Time to close**, **Time to merge** and **CI status** charts work the same
way, **Share** column included. On the first two the label is the running total,
such as "81% within 3 days".

The **API rate limits** list is one chart too, with a row for each budget a
forge reports. Its label says how much of the budget is
left, such as "84% left". A screen reader hears the forge, the count, and that
share when it reads the row.

Both tabs have a **Backlog** card, with no hover label. It draws how many issues
or pull requests were open at the end of each day as a line, with those that
opened each day as bars going up and those that closed as bars going down from
one zero line. **Open
now** and **Typical age** sit above it: how the open count compares with the
start of the period, and how old half of the open ones are.

**The dashboard estimates this.** No forge keeps a history of what was open, so
the Backlog line works back from today's open count. A reopened issue's earlier
close isn't counted, and closes older than 90 days aren't known.

A panel above the bars shows one day's date and counts, starting on today. Point
at a day, tap it, or move to it with the arrow keys, and the panel shows that
day while the other bars fade. Move away, or press Escape, and it goes back to
the day the **Previous day** and **Next day** buttons picked. Those buttons sit
above the panel, beside the totals for the period. Every
close counts, whatever its reason, including not planned. For pull requests,
closed includes merged.

**Time to merge** says how long the merged pull requests had been open. Those
closed without merging are only counted.

The 7, 30 and 90 day buttons on Backlog, Time to close and Time to merge are one
pick: choose on any card and the others follow.

A loading chart shows a placeholder, so nothing moves.

On the two **Busiest repos** lists the label gives the repo's share of
everything open in that list, such as "31% of 39 open", and it sits beside the
count. They have no table, so a screen reader hears the same share when it reads
the row.
