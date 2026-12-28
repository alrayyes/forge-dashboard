# Merge stacked pull requests

A stacked pull request is built on another open one. It targets that pull
request's branch, not main, so it has to merge after it.

## Spot a stack

A stack shows as one group on the Pull requests list, in a box with a bar down
its left side. Its header says how big it is, such as **Stack of 3**, then the
repository, the base branch, how many are open and one CI state for the whole
stack: failed if any member failed, else running, waiting or passed. Press the
ⓘ in the header for how a stack merges.

Under the header, the pull requests are numbered steps, bottom first. A filter
that matches any one of them keeps the whole stack on screen, mutes the rest and
says how many are hidden. Once the server reports that some have merged, the
header says so too.

**The dashboard estimates this.** It works stacks out from
the base and head branch names. It doesn't read GitHub's own stacked pull
requests, and Forgejo has none. A chain of branches you didn't mean as a stack
still reads as one, and pull requests from forks are left out.

## Merge them in order

Start at step 1. It's the only one that can have a Merge button, and it has none
while its CI is failing. The steps above it have
nothing to press for merging, and a screen reader hears why:
`Stacked on #11. Merge that one first.` Once the step below merges and the next
pull request is retargeted, it becomes step 1 and gets its Merge button.

Merging a child early would land it in its parent's branch, not in main. That's
why there's no button for it. **Auto-merge** is unavailable until then too.

In a repository with a merge queue, Merge adds the bottom step to the queue. The
rest wait until the queue has merged it, so **Merge stack** stops there and says
so. When the queued step is the last one, the job is done. That step isn't merged
yet: the queue merges it if its checks pass there, and drops it if they don't.
A dropped pull request's row says **Stopped** and why.

## Auto-merge on a stack

An armed child waits. Its chip reads **Waiting for parent** and says it merges
after its parent. It merges by itself once the parent has gone and its checks
pass.

## Keep the parent's branch

If you ask for the source branch to be deleted when you merge the parent, the
dashboard leaves it alone while another open pull request uses it as its base.
