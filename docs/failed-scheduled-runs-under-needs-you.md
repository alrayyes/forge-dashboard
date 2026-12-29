# Failed scheduled runs under Needs you

A scheduled workflow whose last finished run failed adds a line to the
[Needs you page](open-what-needs-you.md), after failed deployments and before
new access. The line names the workflow and the
repository, and how long ago the run finished if the forge said. **Open run**
opens it on the forge.

## Copy error details

**Copy error details** puts what you need for a bug report or an AI chat on the
clipboard: the forge, the repository, the workflow, the run's link, the commit,
when it finished, and the output of up to five failed jobs. The line under the
text says how it went.

- If some output can't be read, the copy still holds the rest, and each job
  without output says why. The token may not be allowed to read it, or the
  forge may have dropped it.
- If no output can be read, you get the run's details and the reason.
- A long output is cut to its last 256 KB.
- If more than five jobs failed, the line says how many were left out.
- If the browser refuses the clipboard, the text appears under the line,
  selected, so you can copy it yourself.

## Rerun the failed jobs

The line has no rerun button. An [AI client](what-an-ai-client-can-do.md) can
start the run's failed jobs again, and so can the API. If the rerun passes, the
line goes.

It can't rerun a GitHub run over 30 days old, a workflow that's turned off or a
run on a Forgejo older than version 17. Nor can it while the forge is
unreachable or out of requests, or with a connection that isn't allowed to
rerun. It says which.

## When the line goes

The line goes when a later run of that workflow passes. A cancelled or skipped
run changes nothing. A workflow you delete or disable after it failed keeps its
line, so hide it.

You can [hide the line](leaked-secrets-under-needs-you.md#hide-lines). Hiding
covers the whole streak of failures: a nightly that keeps failing stays hidden,
and after a pass the next failure shows.

With [notifications](turn-on-notifications.md) on, the first failure of a
streak also sends one.

A GitHub repository needs the webhook, so one without it reports none.
