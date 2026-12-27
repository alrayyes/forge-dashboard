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
