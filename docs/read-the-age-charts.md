# Read the age charts

Insights has a **Pull request age** and an **Issue age** chart. Each row counts
the open items that have waited that long.

Point at a row, or tap it, to see its share of the total, such as "9 of 39 ·
23%". The other bars fade while you do. Tap elsewhere to clear it.

A range with nothing in it keeps its row and shows a muted **0**.

With a keyboard, each chart takes one press of Tab. The arrow keys move between
its rows, Home and End jump to the first and last, and Escape hides the label.

A screen reader reads each row with its share, and each chart's table has a
**Share** column.

The **Time to close** and **CI status** charts behave the same way: the same
hover, tap and keyboard controls, and the same **Share** column in their
tables. On Time to close the label is the running total, such as "81% within 3
days".

The **API rate limits** list is one chart too, with a row for each budget a
forge reports. Its label says how much of the budget is left, such as "84%
left". A screen reader hears the forge, the count, and that share when it reads
the row.

The **Backlog** card has no hover label. It draws how many issues were open at
the end of each day as a line, with the issues that opened each day as bars going
up and the ones that closed as bars going down from one zero line. **Open now**
and **Typical age** sit above it: how the open count compares with the start of
the period, and how old half of the open issues are.

**The dashboard estimates this.** No forge keeps a history of
open issues, so the Backlog line works back from today's open count. A reopened
issue's earlier close isn't counted, and closes older than 90 days aren't
known.

A panel above the bars always shows one day: its date and how many issues were
open, opened and closed. It sits over that day's bar. It starts on today. Point
at a day, tap it, or move to it with the arrow keys, and the panel shows that
day while the other bars fade. Move away, or press Escape, and it goes back to
the day the **Previous day** and **Next day** buttons picked. Those buttons sit
at the right of the row above the panel, beside the totals for the period.
Every close counts, whatever its reason, including not planned. The 7, 30 and 90
day buttons are the same ones Time to close uses.

A chart that's still loading shows a placeholder, and the cards below it don't
move.

The two **Busiest repos** lists work like this too, with one difference. Their
label gives the repo's share of everything open in that list, such as "31% of
39 open", and it sits beside the count. They have no table, so a screen reader
hears the same share when it reads the row.
