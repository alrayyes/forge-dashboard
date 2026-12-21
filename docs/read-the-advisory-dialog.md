# Read the advisory dialog

A repo with open advisories on its default branch shows a pill on its row, such
as "3 advisories, critical". The word is the highest severity, so the tint (red
for high and critical, amber for medium, grey for low) is never the only
signal. A repo with none shows nothing.

A repo whose alerts couldn't be read is never shown as zero, because unknown
isn't an answer. Its row carries a small grey dash, read aloud as "Advisories
unknown". When every GitHub repo is unknown, one notice ahead of the list says
why. See [Fix advisories that can't be
read](fix-advisories-that-cant-be-read.md).

## The list

Press the pill to open the repo's advisories, the worst first, then the newest first.
Each row shows the severity, the title, the package and its ecosystem, whether
it's a runtime or development dependency and a direct or transitive one, the
file that pulled it in, and how long ago it opened. The **Severity** pills ahead
of the list narrow it, and a level with none open has no pill.

## Leaked secrets

A leaked secret joins the pill ("1 leaked secret, 3 advisories"), and the
dialog, titled **Security alerts**, lists it first. The secret is never shown.
See [Leaked secrets](leaked-secrets-under-needs-you.md).

## One advisory

Pick a row to read its detail:

- the GHSA and CVE ids, the package and the file;
- the vulnerable and patched versions;
- the severity score with its CVSS vector, the weaknesses and the exploit
  probability (EPSS) when GitHub states one;
- the description and the references.

**Back to alerts** returns to the same list, scroll position and row.
**Open on GitHub** goes to the alert. Escape or the close button closes the
dialog and puts focus back on the pill.

## How fresh it is

The dashboard keeps each list for 15 minutes, as long as it keeps the row's
count. The dialog opens at once on the kept list, with no read of the forge.
Only a list that has aged out, or **Refresh**, reads the forge again.

**Refresh** leaves the list on show while it reads. If nothing changed, the page
stays as it was. If the read fails or hits a rate limit, the last good list
stays, and a line above it says it couldn't refresh and when that list was read.
A failure never swaps the list for an empty one.

Resting the pointer on the pill, or tabbing to it, starts the read early when
nothing is kept, so a first open is usually ready. Nothing is read while live
updates are paused.

## Forgejo rows

The pill on a Forgejo row opens the same dialog, filled from OSV. It leaves out
what OSV doesn't state, such as the exploit probability and whether a dependency
is direct. See [Check advisories on Forgejo](check-advisories-on-forgejo.md).

## For scripts

`GET /api/v1/main-branches/advisories?forge=github&fullName=owner/repo` returns
the same list, and the `get_repository_advisories` MCP tool reads it too. A list
that can't be read comes back as unknown with the reason, never as an empty one.
