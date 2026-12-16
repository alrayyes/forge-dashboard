# Merge stacked pull requests

A stacked pull request is built on another open one. It targets that pull
request's branch, not main, so it has to merge after it.

## Spot a stack

A stacked row shows a chip with its place, such as **Stack 2 of 3**. Press the
chip to list every pull request in the stack, with the current one marked.

Under the chip, a note names the pull request this one depends on. It reads
`Depends on #11.` and `Targets #11's branch, not main.` It adds that
**Auto-merge** is unavailable until the pull request is retargeted to main.

The members of a stack sit together in order, bottom first. A filter that
matches any one of them keeps the whole stack on screen and dims the rest. On a
wide screen the chip and note sit in a band under the row, and on a phone they
sit under the title.

## Merge them in order

Start at the bottom. The pull request above it keeps Merge locked and says
`Stacked on #11. Merge that one first.`

Merging a child early would land it in its parent's branch, not in main. When
the parent has merged and the child's base moves to the branch it lands on, the
lock goes at the next refresh. Then you can merge the child.

## Auto-merge on a stack

An armed child waits. Its chip reads **Waiting for parent** and says it merges
after its parent. It merges by itself once the parent has gone and its checks
pass.

## Keep the parent's branch

If you ask for the source branch to be deleted when you merge the parent, the
dashboard leaves it alone while another open pull request uses it as its base.
