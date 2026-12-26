# Failed scheduled runs under Needs you

A scheduled workflow whose last finished run failed adds a line to the **Needs
you** card on the [Branches page](read-the-branches-page.md), after failed
deployments and before new access. The line names the workflow and the
repository, and how long ago the run finished if the forge said. **Open run**
opens it on the forge.

The line goes when a later run of that workflow passes. A cancelled or skipped
run changes nothing. A workflow you delete or disable after it failed keeps its
line, so hide it.

You can [hide the line](leaked-secrets-under-needs-you.md#hide-lines). Hiding
covers the whole streak of failures: a nightly that keeps failing stays hidden,
and after a pass the next failure shows.

With [notifications](turn-on-notifications.md) on, the first failure of a
streak also sends one.

A GitHub repository needs the webhook, so one without it reports none.
