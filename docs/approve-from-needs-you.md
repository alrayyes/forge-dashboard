# Approve a waiting run from Needs you

A GitHub pull request or default branch with a run or deployment you can
approve gets one line on the [Needs you](open-what-needs-you.md) page. You don't
have to open the board to find it.

## A deployment from any branch or tag

A deployment you can approve gets its own line, whichever branch or tag started
it. The line names the environments and the repository, and the tag if there is
one. A run already on a pull request's or the default branch's line isn't listed
twice.

## Approving

**Approve** asks the same question the
[checks panel](when-a-run-is-held-or-doesnt-start.md#approving-a-run) asks, and
nothing starts until you say yes. With several runs it reads **Approve all**
and counts them. If one is a deployment, it reads **Review approvals** and
opens the panel.

## When the line goes

The line goes once GitHub accepts. If it refuses, the line stays and says why.
You can hide it. It comes back after a new push, or, for a deployment from a
branch or tag, when a new run waits. A run you can't approve has no line, and
neither does anything on Forgejo.

## The CI pill

A line about a pull request or a default branch shows the same CI pill as its
row on **Pull requests** or **Branches**, so a running pipeline reads "Running".
Press it to open the checks.

That covers approvals, mentions, assignments, review requests, failed
deployments, failed and missed scheduled runs, and turned-off schedules. A
branch line shows how the default branch stands now, with the branch's name
beside the pill, for example "main". That can be "Passed" beside an older
scheduled run that failed. A line with no pipeline behind it has no pill, and
neither do the other kinds of line.
