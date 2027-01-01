# How fast the board reacts to a webhook

A webhook closes the gap between a change on the forge and the board. Without
one, the dashboard still refreshes on its own schedule (`REFRESH_INTERVAL`, 20
minutes by default) and your browser tab polls every 30 seconds.

## What a push does

One push sends several deliveries within a moment: the push, the pull request
update and a check suite per CI system. Refreshing once per delivery would fetch
the same data several times, so the dashboard waits for a repo's deliveries to
go quiet and refreshes once.

- The refresh runs 2 seconds after the latest delivery.
- A repo that never goes quiet is refreshed 5 seconds after its first delivery.
- A repo is refreshed at most once every 30 seconds. A delivery inside that
  interval waits, and the one refresh reads everything that arrived meanwhile.
  After a rerun, a check change can show up to 30 seconds late.

Set `WEBHOOK_MIN_INTERVAL` (a Go duration such as `10s`) to change the 30
seconds. `0s` turns it off, at the price of a refresh per burst. Two repos are
held back independently. Only deliveries wait: the periodic refresh, the CI
poll, the refresh button and anything you do on a pull request run at once. A
delivery that arrives during a refresh causes exactly one more when it ends.

## Deliveries that fetch nothing

Some deliveries are answered and fetch nothing, because nothing on the board can
have changed:

- a tag push, or a push to a branch that isn't the default branch or any listed
  pull request's head or base;
- a draft or pre-release, unless the row shows it;
- a Dependabot alert's assignees changing;
- a ruleset for tags, pushes or repositories;
- a workflow run in progress or succeeded;
- a Forgejo release. The Branches row takes it from the delivery itself. A
  published GitHub release does the same, once earlier releases have agreed with
  what GitHub listed;
- an archived GitHub repo, once earlier archives have agreed the same way. It
  leaves the board as soon as the delivery arrives.

A repo that's renamed, transferred, deleted or archived otherwise refreshes
everything, since only a full refresh takes the old row off the board. A deleted
GitHub repo doesn't wait for it: its pull requests, issues and rows leave as
soon as the delivery arrives.

## Verified first

Every delivery's signature is checked against the dashboard's secret before
anything acts on it. A wrong or missing signature is refused outright. A
delivery that names no repo, such as the first "ping", refreshes everything.
