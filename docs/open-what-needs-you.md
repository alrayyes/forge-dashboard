# Open what needs you

A bell next to your picture, on every signed-in page, says how many things wait
for you. On a phone it sits at the top right. It opens the **Needs you** page,
with one line each for:

- [leaked secrets and vulnerability reports](leaked-secrets-under-needs-you.md)
- [offline runners](offline-runners-under-needs-you.md)
- failed [deployments](read-the-deployed-line.md) and
  [scheduled runs](failed-scheduled-runs-under-needs-you.md)
- [new access](review-new-access.md) to a repository
- [failing push mirrors](failing-push-mirrors-under-needs-you.md)
- [mentions, assignments, and review requests](mentions-and-review-requests-under-needs-you.md)
- [access tokens about to expire](expiring-access-tokens-under-needs-you.md)

The number counts every open line, and leaves out the ones you hid. It is red
with an exclamation mark when something is broken or exposed, and amber when
every line is a person asking for you or a token running out. With nothing open
there is no number. Above 99 it reads 99+.

It counts [waiting approvals](when-a-run-is-held-or-doesnt-start.md), and every
[deployment waiting for your review](when-a-run-is-held-or-doesnt-start.md#a-deployment-waiting-for-review),
from any branch or tag. Neither is listed yet.

## Marks on rows

A row elsewhere that waits for you carries one chip with a bell and the reason,
so you don't have to open this page to spot it.

- On **Pull requests**, **Bot pull requests**, **Issues**, and **Releases**, an
  amber chip reads "Review requested", "Assigned to you", or "Mentions you", and
  names all that apply. The details pop-up shows the same chip. These marks are
  Forgejo only, and need
  [notifications](mentions-and-review-requests-under-needs-you.md#turn-it-on) on.
- On **Branches**, a red chip says a deployment or a scheduled run failed.

A screen reader adds "(needs you)". The mark goes when its line goes or you hide
it. If a later read fails, the marks from the last good one stay. Closed issues
and pull requests have none, and neither do leaked secrets.

## Only the rows that need you

To drop every other row, open **Filters** and pick **Needs you** under **Show**,
on **Branches**, **Pull requests**, **Bot pull requests**, or **Issues**. The
pill shows how many rows are marked. With none, it shows 0 and is dimmed. The
pick is [remembered](remember-your-filters.md): the pull request pages and
**Issues** share one, and **Branches** has its own.

On the pull request pages and **Issues**, the marks come from your Forgejo
[notifications](mentions-and-review-requests-under-needs-you.md#turn-it-on).
Without Forgejo connected, those pages have no **Show** group, and a saved pick
waits until you connect it.

If the notifications can't be read, the pill has no number and picking it says
so. It never says that nothing needs you.

## Filter by type

When your lines are of more than one type, **Type** above them narrows the list
to **Pull requests**, **Issues**, **Branches**, or **Repositories**. Failed
deployments and scheduled runs are under Branches. Secrets, reports, runners,
access, mirrors, and tokens are under Repositories.

## Hide a line

See [Hide lines](leaked-secrets-under-needs-you.md#hide-lines).

## When a list can't be read

A failed read never looks like an empty page. An amber line names what couldn't
be checked, and **Retry** reads it again. Lines from the last good read can stay,
and the amber line says they may be out of date.

The bell shows **?** when nothing is known to be open and something couldn't be
checked. With other lines open, it counts those and its name adds "some not
checked".
