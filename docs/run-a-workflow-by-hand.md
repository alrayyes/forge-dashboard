# Run a workflow by hand

Some workflows only run when you ask. You can start one from the pipeline
panel, without leaving the board.

## Start it

Press a row's pipeline pill to open the panel. **Run a workflow** sits beside
the link to the run. It's there when the repository has a workflow that can be
started by hand and your token may start it. On GitHub and Forgejo that's a
workflow with a `workflow_dispatch` trigger.

The form starts on the branch the panel is about. A pull request from a fork
has no branch here, so type one. Change **Branch or tag** and the form reads
what the workflow asks for there. Then press **Run workflow**.

## Follow the run

The forge starts the run, so it isn't on the board at once. A run on a branch
or tag the panel doesn't show may never appear there. Open the workflow on the
forge, with the link in the form, to follow it.
