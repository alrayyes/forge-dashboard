# What a row offers

A pull request row has at most two controls in its action column, in fixed
places. The main action is always in the right-hand place, so it lines up down
the list. The rest are in the details pop-up, which the row's arrow opens.

At most one control on a row is filled. It is the one that finishes the job.
A switch is a setting, not an action: **Auto-merge** and **Auto-update** keep
their names when you turn them on, and say which way they are set by the
thumb's side, not by colour alone.

## By state

| The row is                  | It offers                                                                     |
| --------------------------- | ----------------------------------------------------------------------------- |
| Ready                       | **Merge**                                                                     |
| Behind, update not required | **Update branch** and **Merge** (filled)                                      |
| Behind, update required     | **Update branch** (filled)                                                    |
| Running checks              | The **Auto-update** and **Auto-merge** switches                               |
| Armed and behind            | **Update branch** (filled), beside the **Auto-merge** switch, turned on       |
| Conflict                    | **Resolve** (filled), a link to the pull request on the forge                 |
| Checks failing              | Nothing. **Rerun failed checks** is in the pop-up                             |
| Stopped by a refused merge  | **Open** (filled), a link to the pull request on the forge, beside the switch |
| Waiting for the forge       | The switches only                                                             |
| Nothing left to merge       | **Close pull request**                                                        |
| Draft                       | Nothing                                                                       |

Rows of Dependabot and Renovate pull requests swap their own rebase button in
for **Update branch**.

## Close asks first

**Close pull request** asks again in the row before it acts. Close is never filled.

## On a phone

The switches and the buttons share one line, and **Update branch** keeps its
full name. **Merge** is not full width.

## Related pages

- [Why can't I merge this?](why-cant-i-merge-this.md)
- [Merge when checks pass](merge-when-checks-pass.md)
- [Update branches automatically](update-branches-automatically.md)
- [When a pull request is empty](when-a-pull-request-is-empty.md)
