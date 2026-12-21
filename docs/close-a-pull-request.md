# Close a pull request

Close a pull request without merging it, from the pop-up's state pill.

1. Open the pull request's pop-up. The pill beside its title reads **Open**.
2. Choose the pill. A menu headed **Change state** opens, with **Close pull
   request** and **Close with a comment**.
3. **Close pull request** closes it at once. There is no confirm step, so the
   notice that follows carries **Undo**.
4. **Close with a comment** swaps the pop-up for a comment box. Write the
   comment, then choose **Comment and close**. The comment is posted first, and
   the pull request closes after it. **Cancel**, or the Escape key, goes back to
   the pop-up with focus on the pill, and the pop-up stays open. An empty
   comment is refused with a note pointing at **Close pull request**. If the
   comment posts but the close can't go ahead, the pop-up says "Comment posted"
   and why, so choose **Close pull request** rather than writing it again.

After a close the pop-up stays open. The pill reads **Closed**, and the notice
says **Closed #N** with an **Undo** button, which reopens the pull request. The
pill's menu offers **Reopen pull request** as well. If the forge refuses the
reopen, the notice says why, in red.

On a row with nothing left to merge, **Close pull request** is the row's own
button and still asks once more before it acts. A Close the forge refused has
no menu item: the pop-up shows "Close pull request is locked" and the reason in
a note at the top.

See also [what a row offers](what-a-row-offers.md) and [read a pull request
row](read-a-pull-request-row.md).
