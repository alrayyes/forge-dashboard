# Failed scheduled runs under Needs you

A scheduled workflow whose last finished run failed adds a line to the
[Needs you page](open-what-needs-you.md), after failed deployments and before
new access. The line names the workflow and the
repository, and how long ago the run finished if the forge said. **Open run**
opens it on the forge.

## Copy error details

**Copy error details** puts what you need for a bug report or an AI chat on the
clipboard: the forge, the repository, the workflow, the run's link, the commit,
when it finished, and the output of up to five failed jobs. A line says how it went.

- Where output can't be read, the copy holds the rest and says why: the token
  may not be allowed to read it, or the forge may have dropped it.
- A long output is cut to its last 256 KB.
- If more than five jobs failed, the line says how many were left out.
- If the browser refuses the clipboard, the text appears under the line,
  selected, so you can copy it yourself.

## Rerun the failed jobs

**Rerun failed checks** asks the forge to run the run's failed jobs again. The
button then reads **Rerun queued** and can't be pressed again. If the forge
refuses, the line says why. If the rerun passes, the line goes. [AI clients](what-an-ai-client-can-do.md)
and the API can rerun too.

There's no button for a GitHub run over 30 days old, a workflow that's turned
off, a run on a Forgejo older than version 17, or a forge that's unreachable or
out of requests. The line says which. A connection that isn't allowed to rerun
is only found when you press the button, which then goes.

## Missed runs

A workflow that was due and never started gets an amber line
after the failed ones: a day late on GitHub, which starts runs late, two hours
on Forgejo, where it may be turned off. The line says when it was due and when
the last scheduled run was, if ever.

**Run workflow** opens the [run form](run-a-workflow-by-hand.md) on the default
branch. It's there when the workflow has a `workflow_dispatch` trigger and
your connection may run it. **Last run** and **Open workflow** open them on the
forge.

A run by hand doesn't clear the line: the next scheduled run does. You can
[hide it](leaked-secrets-under-needs-you.md#hide-lines) until then. No
notification is sent.

## When the line goes

The line goes when a later scheduled run or a rerun of the failed one passes.
A cancelled or skipped run changes nothing, and a
[run by hand that passed](run-a-workflow-by-hand.md#after-a-failed-scheduled-run)
is only noted. A workflow you delete or disable after it failed keeps its
line, so hide it.

You can [hide the line](leaked-secrets-under-needs-you.md#hide-lines). Hiding
covers the whole streak of failures: a nightly that keeps failing stays hidden,
and after a pass the next failure shows.

[Notifications](turn-on-notifications.md) cover a streak's first failure.

A GitHub repository needs the webhook, so one without it reports none.
