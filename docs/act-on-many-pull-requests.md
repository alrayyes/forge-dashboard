# Act on many pull requests

Three header buttons act on the pull requests your filters leave.

| Button                  | Where                  | What it does                              |
| ----------------------- | ---------------------- | ----------------------------------------- |
| **Update all**          | Pull requests          | Updates each out-of-date branch.          |
| **Rebase all**          | Bots                   | Asks each out-of-date bot to rebase.      |
| **Rerun failed checks** | Pull requests and Bots | Restarts the failed jobs of failing ones. |

**Update all** and **Rebase all** stay while the page lists any pull request.
With nothing to do they read **Auto-update all…** and **Auto-rebase all…**.
**Rerun failed checks** shows only while a failed pull request is listed.

## Once, or keep updating

**Update all** and **Rebase all** first ask how long for:

- **Once, now** acts on the pull requests in the list, and stops there.
- **Keep updating** (**Keep rebasing** on Bots) saves a setting for the whole
  page. [What it covers](keep-a-page-up-to-date.md). Updates can start many CI runs.

With nothing to do, **Once, now** is off and neither choice is selected.

## Update all

**Update all (4)** counts the pull requests whose **Update branch** the server
offers. One the dashboard already updates by itself isn't counted. Neither is
one on a forge that is out of budget or can't be reached.

Press it to open a list with a box for each pull request, all ticked and
grouped by repository. Clear a box to leave one out. **Cancel** is focused, and
Escape updates nothing. The button then reads **Updating 2 of 4** as it goes.

## Rebase all

**Rebase all (6)** asks Dependabot and Renovate to rebase, through the same
actions the rows use. The dashboard pushes nothing itself. The dialog lists
the pull requests it will rebase, then a **Left out** group with a reason for
each, such as a rebase already requested. Progress reads **Rebasing 3 of 6**.

## Rerun failed checks

The page can't tell by itself which failing pull requests have a job to
restart, so it asks when you press the button. On GitHub the server often
answers from checks it already holds. Otherwise it asks the forge, which costs
requests. The dialog reads `Checking 2 of 5.` meanwhile, then shows **Will rerun**
and **Can't rerun**, each with its reason.

**Can't rerun** covers a rerun already queued, a locked forge
and an external CI job. If every answer is no, the
dialog is titled **Nothing to rerun**. Progress reads **Rerunning 2 of 3**.
When it ends, a notice offers **View details** with each refusal and its
reason.

## How a run goes

- Requests go a few at a time, two per forge, so a page of rows takes seconds.
- A failure on one pull request doesn't stop the rest. Its reason shows on its
  own row.
- A pull request you act on by hand during the run is skipped, not sent twice.
- A forge that is out of budget gets no new request. Unsent updates and rebases
  are queued for the reset. A rerun can't be queued, so it is only counted.
- A screen reader hears the result, such as `Update requested for 3 of 4. 1
failed.`
