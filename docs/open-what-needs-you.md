# Open what needs you

When something waits for you, a bell next to your picture, at the top right on a
phone, says how many. With nothing waiting there is no bell.

It opens the **Needs you** page. Your picture's menu links there too, as does
**More** on a phone. A line for:

- [leaked secrets and vulnerability reports](leaked-secrets-under-needs-you.md)
- [offline runners](offline-runners-under-needs-you.md)
- failed [deployments](read-the-deployed-line.md), and
  [scheduled runs](failed-scheduled-runs-under-needs-you.md) that failed or were
  missed
- [schedules GitHub turned off](schedules-turned-off-under-needs-you.md)
- [new access](review-new-access.md) to a repository
- [failing push mirrors](failing-push-mirrors-under-needs-you.md)
- [mentions, assignments, and review requests](mentions-and-review-requests-under-needs-you.md)
- [access tokens about to expire](expiring-access-tokens-under-needs-you.md)
- [runs and deployments you can approve](approve-from-needs-you.md)

The number counts the open lines you haven't hidden. It's red
with an exclamation mark when something is broken or exposed, and amber when
every line is amber: a notification, an approval, a missed or turned-off
schedule or an expiring token. Above 99 it reads 99+.

## Marks on rows

A row elsewhere waiting for you has a chip with a bell and the reason.

- On **Pull requests**, **Bot pull requests**, **Issues**, and **Releases**, an
  amber chip reads "Review requested", "Assigned to you", or "Mentions you", and
  names all that apply. The details pop-up shows the same chip. These marks are
  Forgejo only, and need
  [notifications](mentions-and-review-requests-under-needs-you.md#turn-it-on) on.
- On **Branches**, a red chip says something failed, an amber one that
  something else needs you. "Deployment failed" opens the
  [Deployments tab](read-the-deployments-tab.md), and the scheduled runs chip
  opens [Scheduled runs](open-scheduled-runs-from-a-branch-row.md).

A screen reader adds "(needs you)". The mark goes when its line goes or you hide
it, and stays if a later read fails. Closed issues, closed pull requests, and
leaked secrets have none.

## Only the rows that need you

To drop other rows, open **Filters** and pick **Needs you** under **Show**,
on **Branches**, **Pull requests**, **Bot pull requests**, or **Issues**. The
pill counts the marked rows, and is dimmed at 0. The
pick is [remembered](remember-your-filters.md): the pull request pages and
**Issues** share one, and **Branches** has its own.

On the pull request pages and **Issues**, the marks come from your Forgejo
[notifications](mentions-and-review-requests-under-needs-you.md#turn-it-on).
Without Forgejo connected, those pages have no **Show** group, and a saved pick
waits until you connect it.

If the notifications can't be read, the pill has no number and picking it says
so. It never says that nothing needs you.

## Filter by type

With lines of more than one type, **Type** above them narrows the list
to **Pull requests**, **Issues**, **Branches**, or **Repositories**. Deployments
and scheduled runs are under Branches. Secrets, reports, runners,
access, mirrors, and tokens are under Repositories.

## Hide a line

See [Hide lines](leaked-secrets-under-needs-you.md#hide-lines).

## When a list can't be read

A failed read never looks empty. An amber line names what couldn't
be checked, and **Retry** reads it again. Lines from the last good read can stay,
and the amber line says they may be out of date.

The bell shows **?** when nothing is known to be open and something couldn't be
checked. With other lines open, it counts those and its name adds "some not
checked".
