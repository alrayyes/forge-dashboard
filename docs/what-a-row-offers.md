# What a row offers

A pull request row has at most two controls in its action column, in fixed
places. The main action is always in the right-hand place, so it lines up down
the list. The rest are in the details pop-up, which a click on the row opens.

At most one control on a row is filled. It is the one that finishes the job.
A switch is a setting, not an action: **Auto-merge** and **Auto-update** keep
their names when you turn them on, and say which way they are set by the
thumb's side, not by colour alone.

## By state

| The row is                  | It offers                                                                     |
| --------------------------- | ----------------------------------------------------------------------------- |
| Ready                       | **Merge**                                                                     |
| Behind, update not required | **Merge** (filled). **↻ Update** sits beside the **Behind main** chip         |
| Behind, update required     | **↻ Update** beside the **Behind main** chip                                  |
| Running checks              | The **Auto-update** and **Auto-merge** switches                               |
| Running checks, Merge live  | The **Auto-update** switch, left of **Merge** (filled)                        |
| Armed and behind            | The **Auto-merge** switch, turned on. **↻ Update** sits beside the chip       |
| Conflict                    | **Resolve** (filled), a link to the pull request on the forge                 |
| Checks failing              | **Rerun failed** (filled)                                                     |
| Checks failing, stacked     | **Rerun failed** (filled). Merge stays locked: "Stacked on #N"                |
| Stopped by a refused merge  | **Open** (filled), a link to the pull request on the forge, beside the switch |
| Waiting for the forge       | The switches only                                                             |
| Nothing left to merge       | **Close pull request**, which asks again before it acts on the row            |
| Draft                       | Nothing                                                                       |

Where Merge is live while checks run, **Auto-merge** isn't offered, since
**Merge** itself is, so the two places hold **Auto-update** and **Merge**. A row
that already has an armed **Auto-merge** the forge didn't run, and **Merge**,
keeps **Auto-update** in the details pop-up only.

Rows of Dependabot and Renovate pull requests swap their own rebase button in
for **↻ Update**.

## On a phone

The switches and the buttons share one line. **↻ Update** is 44 pixels tall on
a phone (30 pixels on a desktop) and keeps the name **Update branch** for
assistive technology. **Merge** is not full width.

## Related pages

- [Why can't I merge this?](why-cant-i-merge-this.md)
- [Merge when checks pass](merge-when-checks-pass.md)
- [Update branches automatically](update-branches-automatically.md)
- [When a pull request is empty](when-a-pull-request-is-empty.md)
