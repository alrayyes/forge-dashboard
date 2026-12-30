# Read the Deployed line

A GitHub repo on the Branches page shows where it is deployed. The **Deployed**
line lists each environment, the tag or commit it runs and how long ago it went
out, for example "production v2.4.1 2 d ago", or the date once it's more than
30 days back. The version is a pill, like the
branch and release tag on the row, with a tag icon when it's a tag.

When the default branch is ahead of an environment, the entry says by how much,
as "5 commits behind". After a failed deploy it counts from the version still
on. No count shows when the environment has the newest commit, or when the forge
can't compare the two.

## A failed deploy

A failed deploy shows in the failure colour: "production v1.12.1 failed 20 min
ago, still on v1.12.0". The version after "still on" is what's live. **Open
run** goes to the deployment's log. The row keeps its status colour, since the
branch itself didn't fail.

The failure is also listed on the
[Needs you page](open-what-needs-you.md), as "Deployment to
production failed for demo/gadgets. Still on v1.12.0." with the same
**Open run** link. It shows whatever filters are set, and it goes away when the
next deploy to that environment succeeds.

**The dashboard estimates this.** The forge lists each
deployment, but not what is live after a failure. "Still on" is the last
success among the newest 50 deployments, so an older one is missed.

## Many environments

The line names two environments and counts the rest, as "and 2 more". A failed
one always shows. Press the count to see every one of them on the
[Deployments tab](read-the-deployments-tab.md).

## When nothing shows

A repo with no deployments has no line. So does one the dashboard can't read.
An environment that was torn down is left off.
Reading deployments needs the optional **Deployments** permission on the GitHub
App (see [Set the GitHub App's permissions](set-the-github-app-permissions.md)).
A deploy that finishes shows at once: the webhook's **Deployment statuses** event
has the repo read again. A hook made before that event existed is
repaired at the next check, as for any new event. Without the webhook, answers
are kept for five minutes, so a new deploy can take that long to appear.
